import { randomBytes } from "node:crypto";
import { join, resolve } from "node:path";
import {
  createConfiguredApprovalSweepRuntime,
  createConfiguredBillingSweepRuntime,
  createConfiguredHeldWakeReleaseRuntime,
  createConfiguredArtefactScanRuntime,
  createConfiguredHandoffExportRuntime,
} from "../apps/worker/src";

import { authorizeWorkerOutbox } from "@nech/auth";
import {
  createPgCredentialLookupStore,
  expandAdapterOutbox,
  expandOutbox,
  listDueOutboxForWorker,
  type DueOutboxTarget,
} from "@nech/db";
import {
  createWorkerDb,
  createSupabaseArtefactObjectStore,
  resolveSupabaseStorageConfigFromEnv,
  runRetentionSweep,
  runWorkspaceExportSweep,
  runExportExpirySweep,
  runWorkspaceDeletionSweep,
} from "@nech/runtime";
export interface E2eSweepStep {
  readonly name:
    | "export"
    | "artefact-scan"
    | "approval-expiry"
    | "billing-expiry"
    | "retention"
    | "export-expiry"
    | "workspace-deletion"
    | "outbox-expansion"
    | "held-wake-release";
  readonly run: () => Promise<unknown>;
}
export interface E2eSweepReport {
  readonly results: readonly {
    readonly name: E2eSweepStep["name"];
    readonly ok: boolean;
  }[];
}
export function createE2eSweepTick(steps: readonly E2eSweepStep[]) {
  let running = false;
  return async (): Promise<E2eSweepReport> => {
    const results: E2eSweepReport["results"][number][] = [];
    if (running) return { results };
    running = true;
    try {
      for (const { name, run } of steps) {
        try {
          await run();
          results.push({ name, ok: true });
        } catch {
          results.push({ name, ok: false });
        }
      }
      return { results };
    } finally {
      running = false;
    }
  };
}
const REPO_ROOT = resolve(import.meta.dir, "..");
const SUPABASE_WORKDIR = join(REPO_ROOT, "packages", "supabase");
const NEXT_BIN = join(REPO_ROOT, "node_modules", ".bin", "next");
const PLAYWRIGHT_BIN = join(REPO_ROOT, "node_modules", ".bin", "playwright");
const DOCS_PORT = 3702;
const DOCS_ORIGIN = `http://127.0.0.1:${DOCS_PORT}`;
const API_PORT = 3701;
const WEB_PORT = 3700;
const API_ORIGIN = `http://127.0.0.1:${API_PORT}`;
const WEB_ORIGIN = `http://localhost:${WEB_PORT}`;
const DEFAULT_ADMIN_DB_URL =
  "postgresql://postgres:postgres@127.0.0.1:55322/postgres";
const DEFAULT_RUNTIME_DB_URL =
  "postgresql://nech_runtime:nech_local_runtime@127.0.0.1:55322/postgres";
const DEFAULT_WORKER_DB_URL =
  "postgresql://nech_worker_runtime:nech_local_worker_runtime@127.0.0.1:55322/postgres";
const MAX_TAIL_BYTES = 16_384;

interface LocalSupabaseEnv {
  readonly apiUrl: string;
  readonly anonKey: string;
  readonly serviceRoleKey: string;
}

interface ManagedChild {
  readonly proc: ReturnType<typeof Bun.spawn>;
  readonly getTail: () => string;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function drainStream(
  stream: ReadableStream<Uint8Array> | number | undefined,
  append: (chunk: string) => void,
): void {
  if (stream === undefined || typeof stream === "number") return;
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  void (async () => {
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value !== undefined) {
          append(decoder.decode(value, { stream: true }));
        }
      }
      const rest = decoder.decode();
      if (rest.length > 0) append(rest);
    } catch {
      return;
    } finally {
      reader.releaseLock();
    }
  })();
}

export function spawnDrainedProcess(
  cmd: readonly string[],
  options: {
    readonly cwd: string;
    readonly env: Readonly<Record<string, string | undefined>>;
  },
): ManagedChild {
  let tail = "";
  const append = (chunk: string): void => {
    tail += chunk;
    if (tail.length > MAX_TAIL_BYTES) {
      tail = tail.slice(tail.length - MAX_TAIL_BYTES);
    }
  };
  const proc = Bun.spawn([...cmd], {
    cwd: options.cwd,
    stdout: "pipe",
    stderr: "pipe",
    env: options.env,
  });
  drainStream(proc.stdout, append);
  drainStream(proc.stderr, append);
  return {
    proc,
    getTail: () => tail.trim(),
  };
}

export async function stopChildProcessGroup(
  child: ReturnType<typeof Bun.spawn> | undefined,
): Promise<void> {
  if (
    child === undefined ||
    child.exitCode !== null ||
    child.signalCode !== null
  ) {
    return;
  }
  const waitExit = async (timeoutMs: number): Promise<boolean> => {
    let settled = false;
    await Promise.race([
      child.exited.then(() => {
        settled = true;
      }),
      Bun.sleep(timeoutMs),
    ]);
    return settled || child.exitCode !== null || child.signalCode !== null;
  };
  try {
    child.kill("SIGTERM");
  } catch {
    return;
  }
  if (await waitExit(5000)) return;
  try {
    child.kill("SIGKILL");
  } catch {
    return;
  }
  await waitExit(2000);
}

function readLocalSupabaseEnv(): LocalSupabaseEnv {
  const envUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const envAnon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const envService = process.env.NECH_E2E_SUPABASE_SERVICE_ROLE_KEY;
  if (
    envUrl !== undefined &&
    envUrl.trim() !== "" &&
    envAnon !== undefined &&
    envAnon.trim() !== "" &&
    envService !== undefined &&
    envService.trim() !== ""
  ) {
    return {
      apiUrl: envUrl.trim(),
      anonKey: envAnon.trim(),
      serviceRoleKey: envService.trim(),
    };
  }

  const proc = Bun.spawnSync(
    ["supabase", "status", "--workdir", SUPABASE_WORKDIR, "--output", "json"],
    { stdout: "pipe", stderr: "pipe" },
  );
  if (proc.exitCode !== 0) {
    throw new Error(
      `local Supabase is not running; start it with bun run supabase:start (${proc.stderr.toString().trim()})`,
    );
  }
  const stdout = proc.stdout.toString();
  const jsonStart = stdout.indexOf("{");
  const parsed: unknown = JSON.parse(
    jsonStart >= 0 ? stdout.slice(jsonStart) : stdout,
  );
  if (
    !isRecord(parsed) ||
    typeof parsed.API_URL !== "string" ||
    typeof parsed.ANON_KEY !== "string" ||
    typeof parsed.SERVICE_ROLE_KEY !== "string"
  ) {
    throw new Error(
      "supabase status JSON missing API_URL, ANON_KEY, or SERVICE_ROLE_KEY",
    );
  }
  return {
    apiUrl: parsed.API_URL,
    anonKey: parsed.ANON_KEY,
    serviceRoleKey: parsed.SERVICE_ROLE_KEY,
  };
}

async function waitForHttpReady(
  url: string,
  expectedStatuses: readonly number[],
  timeoutMs: number,
  label: string,
  managed?: ManagedChild,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (managed !== undefined && managed.proc.exitCode !== null) {
      const logs = managed.getTail();
      throw new Error(
        `${label} exited early with code ${String(managed.proc.exitCode)}${logs !== "" ? `\n${logs}` : ""}`,
      );
    }
    try {
      const response = await fetch(url, { redirect: "manual" });
      if (expectedStatuses.includes(response.status)) {
        return;
      }
    } catch {
      void 0;
    }
    await Bun.sleep(150);
  }
  const logs = managed?.getTail() ?? "";
  throw new Error(
    `timed out waiting for ${label} at ${url}${logs !== "" ? `\n${logs}` : ""}`,
  );
}

export const E2E_PARTS = ["app-1", "app-2", "website-1", "website-2"] as const;
type E2ePart = (typeof E2E_PARTS)[number];

export interface E2ePlan {
  readonly builds: readonly ("apps/app" | "apps/web")[];
  readonly appTestArgs: readonly string[] | null;
  readonly websiteTestArgs: readonly string[] | null;
}

function isE2ePart(value: string): value is E2ePart {
  return E2E_PARTS.some((part) => part === value);
}

export function planE2eRun(args: readonly string[]): E2ePlan {
  const flag = args.find((arg) => arg.startsWith("--part="));
  const testArgs = args.filter((arg) => arg !== flag);
  if (flag === undefined)
    return {
      builds: ["apps/app", "apps/web"],
      appTestArgs: testArgs,
      websiteTestArgs: [],
    };
  const part = flag.slice("--part=".length);
  if (!isE2ePart(part))
    throw new Error(
      `unknown part ${part}, use app-1, app-2, website-1 or website-2`,
    );
  switch (part) {
    case "app-1":
    case "app-2":
      return {
        builds: ["apps/app"],
        appTestArgs: [
          part === "app-1" ? "--shard=1/2" : "--shard=2/2",
          ...testArgs,
        ],
        websiteTestArgs: null,
      };
    case "website-1":
    case "website-2":
      return {
        builds: ["apps/app", "apps/web"],
        appTestArgs: null,
        websiteTestArgs: [
          ...(part === "website-1"
            ? ["--project=chromium", "--project=mobile-390"]
            : ["--project=walk", "--project=webkit"]),
          ...testArgs,
        ],
      };
    default: {
      const unhandled: never = part;
      return unhandled;
    }
  }
}

async function main(): Promise<number> {
  const plan = planE2eRun(Bun.argv.slice(2));
  const supa = readLocalSupabaseEnv();
  await waitForHttpReady(
    `${supa.apiUrl}/auth/v1/health`,
    [200],
    10_000,
    "Supabase Auth",
  );

  for (const app of plan.builds) {
    const buildProc = Bun.spawnSync(["bun", "run", "--cwd", app, "build"], {
      cwd: REPO_ROOT,
      stdout: "inherit",
      stderr: "inherit",
      env: {
        ...process.env,
        NEXT_PUBLIC_SUPABASE_URL: supa.apiUrl,
        NEXT_PUBLIC_SUPABASE_ANON_KEY: supa.anonKey,
        NECH_API_URL: API_ORIGIN,
        NECH_PUBLIC_API_URL: API_ORIGIN,
        NECH_WEB_ORIGIN: WEB_ORIGIN,
        NEXT_PUBLIC_NECH_API_URL: API_ORIGIN,
        NEXT_PUBLIC_NECH_WAITLIST_OPEN: "true",
      },
    });
    if (buildProc.exitCode !== 0) {
      return buildProc.exitCode ?? 1;
    }
  }

  if (plan.builds.includes("apps/web")) {
    const importCheckProc = Bun.spawnSync(
      ["bun", "tooling/check-imports.ts", "--require-web-build"],
      {
        cwd: REPO_ROOT,
        stdout: "inherit",
        stderr: "inherit",
      },
    );
    if (importCheckProc.exitCode !== 0) {
      return importCheckProc.exitCode ?? 1;
    }
  }

  let apiManaged: ManagedChild | undefined;
  let docsManaged: ManagedChild | undefined;
  let webManaged: ManagedChild | undefined;
  let pwProc: ReturnType<typeof Bun.spawn> | undefined;
  let stopWorkerLoop: (() => Promise<void>) | undefined;

  const cleanup = async (): Promise<void> => {
    if (stopWorkerLoop !== undefined) {
      const stop = stopWorkerLoop;
      stopWorkerLoop = undefined;
      await stop().catch(() => undefined);
    }
    await Promise.all([
      stopChildProcessGroup(pwProc),
      stopChildProcessGroup(docsManaged?.proc),
      stopChildProcessGroup(webManaged?.proc),
      stopChildProcessGroup(apiManaged?.proc),
    ]);
  };

  const handleSignal = (): void => {
    void cleanup().finally(() => {
      process.exit(143);
    });
  };
  process.once("SIGINT", handleSignal);
  process.once("SIGTERM", handleSignal);

  try {
    const stripeWebhookSecret = "whsec_" + randomBytes(24).toString("base64");
    const e2eSecretKey = randomBytes(32).toString("base64");
    apiManaged = spawnDrainedProcess(["bun", "apps/api/src/main.ts"], {
      cwd: REPO_ROOT,
      env: {
        ...process.env,
        PORT: String(API_PORT),
        NECH_TRUST_PROXY: "1",
        NECH_BILLING_MODE: "beta",
        NECH_BILLING_PROVIDER: "offline",
        NECH_STRIPE_WEBHOOK_SECRETS: stripeWebhookSecret,
        DATABASE_URL:
          process.env.NECH_TEST_RUNTIME_DB_URL ?? DEFAULT_RUNTIME_DB_URL,
        DATABASE_DIRECT_URL:
          process.env.NECH_TEST_RUNTIME_DB_URL ?? DEFAULT_RUNTIME_DB_URL,
        NECH_REALTIME_ALLOWED_ORIGINS: WEB_ORIGIN,
        NECH_PUBLIC_API_URL: API_ORIGIN,
        NECH_WEB_ORIGIN: WEB_ORIGIN,
        NECH_WEBSITE_ORIGIN: DOCS_ORIGIN,
        NECH_RESEND_API_KEY: "",
        NECH_WAITLIST_FROM: "",
        NECH_WAITLIST_SEGMENT_ID: "",
        NECH_WAITLIST_NEWS_TOPIC_ID: "",
        NECH_SECRET_KEYS:
          process.env.NECH_SECRET_KEYS ?? `e2e1:${e2eSecretKey}`,
        NECH_SECRET_ACTIVE_KEY_ID:
          process.env.NECH_SECRET_ACTIVE_KEY_ID ?? "e2e1",
        SUPABASE_URL: supa.apiUrl,
        SUPABASE_SERVICE_ROLE_KEY: supa.serviceRoleKey,
        NECH_STORAGE_URL: supa.apiUrl,
        NECH_STORAGE_SERVICE_KEY: supa.serviceRoleKey,
        SUPABASE_JWT_ISSUER: `${supa.apiUrl}/auth/v1`,
        SUPABASE_JWKS_URL: `${supa.apiUrl}/auth/v1/.well-known/jwks.json`,
        SUPABASE_JWT_AUDIENCE: "authenticated",
      },
    });
    await waitForHttpReady(
      `${API_ORIGIN}/health`,
      [200],
      15_000,
      "apps/api",
      apiManaged,
    );

    const workerDbUrl =
      process.env.NECH_TEST_WORKER_DB_URL ?? DEFAULT_WORKER_DB_URL;
    const workerEnv = {
      NECH_AV_LOCAL_ONLY: "1",
      WORKER_DATABASE_URL: workerDbUrl,
      NECH_STORAGE_URL: supa.apiUrl,
      NECH_STORAGE_SERVICE_KEY: supa.serviceRoleKey,
    };
    const storageConfig = resolveSupabaseStorageConfigFromEnv(workerEnv);
    if (!storageConfig.ok) throw Error(storageConfig.error.reason);
    const storage = createSupabaseArtefactObjectStore(storageConfig.value);
    const scanWorker = createConfiguredArtefactScanRuntime(workerEnv);
    const exportWorker = createConfiguredHandoffExportRuntime(workerEnv);
    const billingWorker = createConfiguredBillingSweepRuntime(workerEnv);
    const approvalWorker = createConfiguredApprovalSweepRuntime(workerEnv);
    const workerDb = createWorkerDb(workerDbUrl);
    const lookup = createPgCredentialLookupStore(workerDb);
    async function deliveryNotifier({
      workspaceId,
      outboxId,
    }: DueOutboxTarget) {
      const actor = await authorizeWorkerOutbox(lookup, workspaceId, outboxId);
      if (!actor.ok) throw Error(actor.error._tag);
      const adapter = await expandAdapterOutbox(workerDb, actor.value);
      if (!adapter.ok)
        throw Error("Adapter expansion failed", { cause: adapter.error });
      const result = await expandOutbox(workerDb, actor.value, outboxId);
      if (!result.ok) throw Error(result.error._tag);
    }
    const releaseWorker = createConfiguredHeldWakeReleaseRuntime(workerEnv, {
      deliveryNotifier,
    });
    const tick = createE2eSweepTick([
      { name: "export", run: () => exportWorker.runtime.runExportSweep() },
      {
        name: "artefact-scan",
        run: () => scanWorker.runtime.runArtefactSweep(),
      },
      {
        name: "approval-expiry",
        run: () => approvalWorker.runtime.runApprovalSweep(),
      },
      {
        name: "outbox-expansion",
        run: async () => {
          const due = await listDueOutboxForWorker(workerDb, 500);
          if (!due.ok) throw Error(due.error._tag);
          for (const target of due.value) await deliveryNotifier(target);
        },
      },
      {
        name: "held-wake-release",
        run: () => releaseWorker.runtime.runHeldWakeRelease(),
      },
      {
        name: "billing-expiry",
        run: () => billingWorker.runtime.runBillingSweep(),
      },
      {
        name: "retention",
        run: () => runRetentionSweep(workerDb, storage),
      },
      {
        name: "export-expiry",
        run: async () => {
          await runWorkspaceExportSweep(workerDb, storage);
          await runExportExpirySweep(workerDb, storage);
        },
      },
      {
        name: "workspace-deletion",
        run: () => runWorkspaceDeletionSweep(workerDb, storage),
      },
    ]);
    let workerStopped = false;
    let sweepInFlight: Promise<E2eSweepReport> | null = null;
    const workerTimer = setInterval(() => {
      if (workerStopped) return;
      sweepInFlight ??= tick().finally(() => {
        sweepInFlight = null;
      });
    }, 250);
    stopWorkerLoop = async () => {
      workerStopped = true;
      clearInterval(workerTimer);
      if (sweepInFlight !== null) {
        await sweepInFlight.catch(() => undefined);
      }
      await Promise.all([
        workerDb.close().catch(() => undefined),
        billingWorker.close().catch(() => undefined),
        approvalWorker.close().catch(() => undefined),
        releaseWorker.close().catch(() => undefined),
        exportWorker.close().catch(() => undefined),
        scanWorker.close().catch(() => undefined),
      ]);
    };

    webManaged = spawnDrainedProcess(
      [
        NEXT_BIN,
        "start",
        "--hostname",
        "127.0.0.1",
        "--port",
        String(WEB_PORT),
      ],
      {
        cwd: join(REPO_ROOT, "apps", "app"),
        env: {
          ...process.env,
          NEXT_PUBLIC_SUPABASE_URL: supa.apiUrl,
          NEXT_PUBLIC_SUPABASE_ANON_KEY: supa.anonKey,
          NECH_API_URL: API_ORIGIN,
          NECH_PUBLIC_API_URL: API_ORIGIN,
          NECH_WEB_ORIGIN: WEB_ORIGIN,
          NECH_OAUTH_COOKIE_SECRET:
            process.env.NECH_OAUTH_COOKIE_SECRET ??
            randomBytes(32).toString("base64url"),
        },
      },
    );
    await waitForHttpReady(
      `${WEB_ORIGIN}/login`,
      [200],
      20_000,
      "apps/app (next start)",
      webManaged,
    );

    if (plan.websiteTestArgs !== null) {
      docsManaged = spawnDrainedProcess(
        [
          NEXT_BIN,
          "start",
          "--hostname",
          "127.0.0.1",
          "--port",
          String(DOCS_PORT),
        ],
        {
          cwd: join(REPO_ROOT, "apps", "web"),
          env: {
            ...process.env,
            NECH_STATUS_ORIGINS: JSON.stringify([
              { name: "API", url: API_ORIGIN },
            ]),
          },
        },
      );
      await waitForHttpReady(
        DOCS_ORIGIN + "/api/ready",
        [200],
        20_000,
        "apps/web (next start)",
        docsManaged,
      );
    }

    if (plan.appTestArgs !== null) {
      pwProc = Bun.spawn(
        [
          PLAYWRIGHT_BIN,
          "test",
          "--config",
          "apps/app/playwright.config.ts",
          ...plan.appTestArgs,
        ],
        {
          cwd: REPO_ROOT,
          stdout: "inherit",
          stderr: "inherit",
          env: {
            ...process.env,
            NECH_WEB_ORIGIN: WEB_ORIGIN,
            NECH_API_URL: API_ORIGIN,
            NECH_E2E_SUPABASE_URL: supa.apiUrl,
            NECH_E2E_SUPABASE_ANON_KEY: supa.anonKey,
            NECH_E2E_SUPABASE_SERVICE_ROLE_KEY: supa.serviceRoleKey,
            NECH_E2E_ADMIN_DB_URL:
              process.env.NECH_TEST_ADMIN_DB_URL ?? DEFAULT_ADMIN_DB_URL,
            NECH_E2E_STRIPE_WEBHOOK_SECRET: stripeWebhookSecret,
            NECH_E2E_WORKER_DB_URL: workerDbUrl,
          },
        },
      );
      const exitCode = await pwProc.exited;
      if (exitCode !== 0) {
        const apiTail = apiManaged.getTail();
        const webTail = webManaged.getTail();
        if (apiTail !== "") console.error(`[apps/api tail]\n${apiTail}`);
        if (webTail !== "") console.error(`[apps/app tail]\n${webTail}`);
        return exitCode;
      }
    }
    if (plan.websiteTestArgs === null) return 0;

    pwProc = Bun.spawn(
      [
        PLAYWRIGHT_BIN,
        "test",
        "--config",
        "apps/web/playwright.config.ts",
        ...plan.websiteTestArgs,
      ],
      {
        cwd: REPO_ROOT,
        stdout: "inherit",
        stderr: "inherit",
        env: {
          ...process.env,
          NECH_API_URL: API_ORIGIN,
          NECH_WEB_ORIGIN: WEB_ORIGIN,
          NECH_DOCS_ORIGIN: DOCS_ORIGIN,
        },
      },
    );
    const docsExitCode = await pwProc.exited;
    if (docsExitCode !== 0) {
      const apiTail = apiManaged.getTail();
      const docsTail = docsManaged?.getTail() ?? "";
      if (apiTail !== "") console.error(`[apps/api tail]\n${apiTail}`);
      if (docsTail !== "") console.error(`[apps/web tail]\n${docsTail}`);
    }
    return docsExitCode;
  } finally {
    process.off("SIGINT", handleSignal);
    process.off("SIGTERM", handleSignal);
    await cleanup();
  }
}

if (import.meta.main) {
  process.exit(await main());
}
