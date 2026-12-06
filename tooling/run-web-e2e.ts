import { join, resolve } from "node:path";

const REPO_ROOT = resolve(import.meta.dir, "..");
const SUPABASE_WORKDIR = join(REPO_ROOT, "packages", "supabase");
const API_PORT = 3701;
const WEB_PORT = 3700;
const API_ORIGIN = `http://127.0.0.1:${API_PORT}`;
const WEB_ORIGIN = `http://localhost:${WEB_PORT}`;
const DEFAULT_ADMIN_DB_URL =
  "postgresql://postgres:postgres@127.0.0.1:55322/postgres";
const DEFAULT_RUNTIME_DB_URL =
  "postgresql://nech_runtime:nech_local_runtime@127.0.0.1:55322/postgres";

interface LocalSupabaseEnv {
  readonly apiUrl: string;
  readonly anonKey: string;
  readonly serviceRoleKey: string;
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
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
  child?: ReturnType<typeof Bun.spawn>,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (child !== undefined && child.exitCode !== null) {
      throw new Error(
        `${label} exited early with code ${String(child.exitCode)}`,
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
  throw new Error(`timed out waiting for ${label} at ${url}`);
}

async function stopChild(
  child: ReturnType<typeof Bun.spawn> | undefined,
): Promise<void> {
  if (child === undefined || child.exitCode !== null) return;
  try {
    child.kill("SIGTERM");
  } catch {
    return;
  }
  const deadline = Date.now() + 5000;
  while (child.exitCode === null && Date.now() < deadline) {
    await Bun.sleep(50);
  }
  if (child.exitCode === null) {
    try {
      child.kill("SIGKILL");
    } catch {
      return;
    }
  }
}

async function main(): Promise<number> {
  const supa = readLocalSupabaseEnv();
  await waitForHttpReady(
    `${supa.apiUrl}/auth/v1/health`,
    [200],
    10_000,
    "Supabase Auth",
  );

  const buildProc = Bun.spawnSync(
    ["bun", "run", "--cwd", "apps/web", "build"],
    {
      cwd: REPO_ROOT,
      stdout: "inherit",
      stderr: "inherit",
      env: {
        ...process.env,
        NEXT_PUBLIC_SUPABASE_URL: supa.apiUrl,
        NEXT_PUBLIC_SUPABASE_ANON_KEY: supa.anonKey,
        NECH_API_URL: API_ORIGIN,
        NECH_WEB_ORIGIN: WEB_ORIGIN,
      },
    },
  );
  if (buildProc.exitCode !== 0) {
    return buildProc.exitCode ?? 1;
  }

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

  let apiProc: ReturnType<typeof Bun.spawn> | undefined;
  let webProc: ReturnType<typeof Bun.spawn> | undefined;

  const cleanup = async (): Promise<void> => {
    await Promise.all([stopChild(webProc), stopChild(apiProc)]);
  };

  const handleSignal = (): void => {
    void cleanup().finally(() => {
      process.exit(143);
    });
  };
  process.once("SIGINT", handleSignal);
  process.once("SIGTERM", handleSignal);

  try {
    apiProc = Bun.spawn(["bun", "apps/api/src/main.ts"], {
      cwd: REPO_ROOT,
      stdout: "pipe",
      stderr: "pipe",
      env: {
        ...process.env,
        PORT: String(API_PORT),
        DATABASE_URL:
          process.env.NECH_TEST_RUNTIME_DB_URL ?? DEFAULT_RUNTIME_DB_URL,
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
      apiProc,
    );

    webProc = Bun.spawn(
      [
        "bunx",
        "--no-install",
        "next",
        "start",
        "--hostname",
        "127.0.0.1",
        "--port",
        String(WEB_PORT),
      ],
      {
        cwd: join(REPO_ROOT, "apps", "web"),
        stdout: "pipe",
        stderr: "pipe",
        env: {
          ...process.env,
          NEXT_PUBLIC_SUPABASE_URL: supa.apiUrl,
          NEXT_PUBLIC_SUPABASE_ANON_KEY: supa.anonKey,
          NECH_API_URL: API_ORIGIN,
          NECH_WEB_ORIGIN: WEB_ORIGIN,
        },
      },
    );
    await waitForHttpReady(
      `${WEB_ORIGIN}/login`,
      [200],
      20_000,
      "apps/web (next start)",
      webProc,
    );

    const extraArgs = Bun.argv.slice(2);
    const pwProc = Bun.spawn(
      [
        "bunx",
        "--no-install",
        "playwright",
        "test",
        "--config",
        "apps/web/playwright.config.ts",
        ...extraArgs,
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
        },
      },
    );
    return await pwProc.exited;
  } finally {
    process.off("SIGINT", handleSignal);
    process.off("SIGTERM", handleSignal);
    await cleanup();
  }
}

if (import.meta.main) {
  process.exit(await main());
}
