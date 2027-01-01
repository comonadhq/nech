import { execFileSync } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { isRecord } from "@nech/runtime";

const SHA_PATTERN = /^[0-9a-f]{40}$/u;
const SEMVER_PATTERN =
  /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/u;
const SCANNER_PREFIX = "infrastructure/scanner/";
const DEPLOY_TITLE_PREFIX = "deploy ";
const CLI_PACKAGE_NAME = "@nech/cli";

export interface DeploySurfaceState {
  readonly authorized: boolean;
  readonly deployDb: boolean;
  readonly deployScanner: boolean;
  readonly deployApi: boolean;
  readonly deployWorker: boolean;
  readonly deployApp: boolean;
  readonly deployWeb: boolean;
  readonly publishCli: boolean;
}

export type DeployTriggerInput =
  | {
      readonly eventName: "workflow_run";
      readonly workflowName: string;
      readonly conclusion: string;
      readonly triggeringEvent: string;
      readonly headBranch: string;
      readonly headSha: string;
    }
  | {
      readonly eventName: "workflow_dispatch";
      readonly refName: string;
      readonly sha: string;
    }
  | {
      readonly eventName: "other";
    };

export type DeployTriggerAuth =
  | { readonly authorized: true; readonly sha: string }
  | { readonly authorized: false; readonly reason: string };

export interface DatabaseDeployInput {
  readonly trigger: DeployTriggerInput;
  readonly skipMigrations: boolean;
}

export interface ScannerDeployInput {
  readonly changedFiles: readonly string[] | null;
  readonly forceScanner: boolean;
}

export interface CliPublishInput {
  readonly enabled: boolean;
  readonly version: string;
  readonly alreadyPublished: boolean;
}

export interface DeployPlanInput {
  readonly trigger: DeployTriggerInput;
  readonly changedFiles: readonly string[] | null;
  readonly forceScanner: boolean;
  readonly skipMigrations: boolean;
  readonly enableCliPublish: boolean;
  readonly cliVersion: string;
  readonly cliVersionPublished: boolean;
}

export interface DeployPlan extends DeploySurfaceState {
  readonly sha: string | null;
  readonly reason: string | null;
  readonly cliVersion: string;
}

export interface LiveEndpointTargets {
  readonly api: string;
  readonly app: string;
  readonly web: string;
  readonly scanner: string;
}

type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

export function isAuthorizedDeployTrigger(
  trigger: DeployTriggerInput,
): DeployTriggerAuth {
  switch (trigger.eventName) {
    case "workflow_run": {
      if (trigger.workflowName !== "check") {
        return { authorized: false, reason: "unexpected_workflow" };
      }
      if (trigger.conclusion !== "success") {
        return { authorized: false, reason: "check_not_success" };
      }
      if (trigger.triggeringEvent !== "push") {
        return { authorized: false, reason: "non_push_event" };
      }
      if (trigger.headBranch !== "main") {
        return { authorized: false, reason: "non_main_branch" };
      }
      if (!SHA_PATTERN.test(trigger.headSha)) {
        return { authorized: false, reason: "invalid_sha" };
      }
      return { authorized: true, sha: trigger.headSha };
    }
    case "workflow_dispatch": {
      if (trigger.refName !== "main") {
        return { authorized: false, reason: "non_main_ref" };
      }
      if (!SHA_PATTERN.test(trigger.sha)) {
        return { authorized: false, reason: "invalid_sha" };
      }
      return { authorized: true, sha: trigger.sha };
    }
    case "other":
      return { authorized: false, reason: "unsupported_event" };
    default: {
      const unhandled: never = trigger;
      return unhandled;
    }
  }
}

export function shouldDeployDatabase(input: DatabaseDeployInput): boolean {
  if (input.trigger.eventName === "workflow_dispatch" && input.skipMigrations) {
    return false;
  }
  return true;
}

export function resolveScannerDiffBase(
  lastDeployedRef: string | undefined,
): string | null {
  const trimmed = lastDeployedRef?.trim() ?? "";
  const candidate = trimmed.startsWith(DEPLOY_TITLE_PREFIX)
    ? trimmed.slice(DEPLOY_TITLE_PREFIX.length).trim()
    : trimmed;
  return SHA_PATTERN.test(candidate) ? candidate : null;
}

export function shouldDeployScanner(input: ScannerDeployInput): boolean {
  if (input.forceScanner || input.changedFiles === null) return true;
  return input.changedFiles.some((file) => file.startsWith(SCANNER_PREFIX));
}

export function shouldPublishCli(input: CliPublishInput): boolean {
  return (
    input.enabled &&
    SEMVER_PATTERN.test(input.version) &&
    !input.alreadyPublished
  );
}

export function planProductionDeploy(input: DeployPlanInput): DeployPlan {
  const auth = isAuthorizedDeployTrigger(input.trigger);
  if (!auth.authorized) {
    return {
      authorized: false,
      sha: null,
      reason: auth.reason,
      deployDb: false,
      deployScanner: false,
      deployApi: false,
      deployWorker: false,
      deployApp: false,
      deployWeb: false,
      publishCli: false,
      cliVersion: input.cliVersion,
    };
  }
  return {
    authorized: true,
    sha: auth.sha,
    reason: null,
    deployDb: shouldDeployDatabase({
      trigger: input.trigger,
      skipMigrations: input.skipMigrations,
    }),
    deployScanner: shouldDeployScanner({
      changedFiles: input.changedFiles,
      forceScanner: input.forceScanner,
    }),
    deployApi: true,
    deployWorker: true,
    deployApp: true,
    deployWeb: true,
    publishCli: shouldPublishCli({
      enabled: input.enableCliPublish,
      version: input.cliVersion,
      alreadyPublished: input.cliVersionPublished,
    }),
    cliVersion: input.cliVersion,
  };
}

function normalizeOrigin(value: string): string {
  const url = new URL(value);
  const isLocal = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  if (
    (url.protocol !== "https:" && !(isLocal && url.protocol === "http:")) ||
    url.username !== "" ||
    url.password !== "" ||
    url.pathname !== "/" ||
    url.search !== "" ||
    url.hash !== ""
  ) {
    throw new Error(`Expected clean HTTPS origin, received "${value}"`);
  }
  return url.origin;
}

async function fetchJsonProbe(
  fetchImpl: FetchLike,
  url: URL,
): Promise<Readonly<Record<string, unknown>>> {
  const response = await fetchImpl(url, {
    method: "GET",
    headers: { accept: "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  if (response.status !== 200) {
    throw new Error(
      `${url.toString()}: expected HTTP 200, received ${response.status}`,
    );
  }
  const body: unknown = await response.json();
  if (!isRecord(body) || body.ok !== true) {
    throw new Error(`${url.toString()}: expected JSON { ok: true }`);
  }
  return body;
}

export async function verifyApiReadiness(
  apiOrigin: string,
  fetchImpl: FetchLike = fetch,
): Promise<void> {
  const origin = normalizeOrigin(apiOrigin);
  await fetchJsonProbe(fetchImpl, new URL("/health", origin));
  const ready = await fetchJsonProbe(fetchImpl, new URL("/ready", origin));
  const checks = ready.checks;
  if (
    !isRecord(checks) ||
    checks.db !== true ||
    checks.realtime !== true ||
    checks.storage !== true ||
    checks.draining === true
  ) {
    throw new Error(`${origin}/ready: service checks are not healthy`);
  }
}

export function countHealthyMachines(machineList: string): number {
  let machines: unknown;
  try {
    machines = JSON.parse(machineList);
  } catch {
    machines = undefined;
  }
  if (!Array.isArray(machines))
    throw new Error("flyctl gave no list of machines");
  return machines.filter(
    (machine: unknown) =>
      isRecord(machine) &&
      machine.state === "started" &&
      Array.isArray(machine.checks) &&
      machine.checks.length > 0 &&
      machine.checks.every(
        (check: unknown) => isRecord(check) && check.status === "passing",
      ),
  ).length;
}

export const SCANNER_LOOKS = 8;
const SCANNER_PAUSE_MS = 15_000;

export async function verifyScanner(
  scannerOrigin: string,
  fetchImpl: FetchLike = fetch,
  wait: (ms: number) => Promise<unknown> = Bun.sleep,
): Promise<void> {
  const origin = normalizeOrigin(scannerOrigin);
  let reason = "";
  for (let look = 1; look <= SCANNER_LOOKS; look += 1) {
    try {
      await fetchJsonProbe(fetchImpl, new URL("/health", origin));
      return;
    } catch (error) {
      reason = error instanceof Error ? error.message : String(error);
    }
    if (look < SCANNER_LOOKS) await wait(SCANNER_PAUSE_MS);
  }
  throw new Error(`the virus scanner does not work: ${reason}`);
}

export async function verifyLiveHealthAndReadiness(
  targets: LiveEndpointTargets,
  fetchImpl: FetchLike = fetch,
): Promise<void> {
  await verifyApiReadiness(targets.api, fetchImpl);

  const appOrigin = normalizeOrigin(targets.app);
  await fetchJsonProbe(fetchImpl, new URL("/api/health", appOrigin));
  const appReady = await fetchJsonProbe(
    fetchImpl,
    new URL("/api/ready", appOrigin),
  );
  if (!isRecord(appReady.checks) || appReady.checks.api !== true) {
    throw new Error(`${appOrigin}/api/ready: api dependency check failed`);
  }

  const webOrigin = normalizeOrigin(targets.web);
  await fetchJsonProbe(fetchImpl, new URL("/api/health", webOrigin));
  const webReady = await fetchJsonProbe(
    fetchImpl,
    new URL("/api/ready", webOrigin),
  );
  if (!isRecord(webReady.checks) || webReady.checks.reference !== true) {
    throw new Error(
      `${webOrigin}/api/ready: reference dependency check failed`,
    );
  }

  await verifyScanner(targets.scanner, fetchImpl);
}

export async function checkNpmVersionPublished(
  version: string,
  fetchImpl: FetchLike = fetch,
): Promise<boolean> {
  if (!SEMVER_PATTERN.test(version)) {
    throw new Error(`Invalid @nech/cli semver version "${version}"`);
  }
  const encodedPkg = encodeURIComponent(CLI_PACKAGE_NAME);
  const url = new URL(
    `https://registry.npmjs.org/${encodedPkg}/${encodeURIComponent(version)}`,
  );
  const response = await fetchImpl(url, {
    method: "GET",
    headers: { accept: "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  await response.body?.cancel();
  if (response.status === 200) return true;
  if (response.status === 404) return false;
  throw new Error(
    `npm registry check for ${CLI_PACKAGE_NAME}@${version} returned HTTP ${response.status}`,
  );
}

function readCliVersion(repoRoot: string): string {
  const raw: unknown = JSON.parse(
    readFileSync(resolve(repoRoot, "packages/sdk/cli/package.json"), "utf8"),
  );
  if (!isRecord(raw) || typeof raw.version !== "string") {
    throw new Error("Missing version string in packages/sdk/cli/package.json");
  }
  return raw.version;
}

export function readChangedFilesSinceBase(
  repoRoot: string,
  lastDeployedRef: string | undefined,
): readonly string[] | null {
  const baseSha = resolveScannerDiffBase(lastDeployedRef);
  if (baseSha === null) {
    return null;
  }
  try {
    execFileSync("git", ["merge-base", "--is-ancestor", baseSha, "HEAD"], {
      cwd: repoRoot,
      stdio: "ignore",
    });
    const output = execFileSync(
      "git",
      ["diff", "--name-only", "--no-renames", baseSha, "HEAD"],
      { cwd: repoRoot, encoding: "utf8" },
    );
    return output
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0);
  } catch {
    return null;
  }
}

function readTriggerFromEnv(env: NodeJS.ProcessEnv): DeployTriggerInput {
  const eventName = env.GITHUB_EVENT_NAME ?? "";
  if (eventName === "workflow_run") {
    return {
      eventName: "workflow_run",
      workflowName: env.WORKFLOW_RUN_NAME ?? "",
      conclusion: env.WORKFLOW_RUN_CONCLUSION ?? "",
      triggeringEvent: env.WORKFLOW_RUN_EVENT ?? "",
      headBranch: env.WORKFLOW_RUN_HEAD_BRANCH ?? "",
      headSha: env.WORKFLOW_RUN_HEAD_SHA ?? "",
    };
  }
  if (eventName === "workflow_dispatch") {
    return {
      eventName: "workflow_dispatch",
      refName: env.GITHUB_REF_NAME ?? "",
      sha: env.GITHUB_SHA ?? "",
    };
  }
  return { eventName: "other" };
}

function writeGitHubOutputs(
  outputPath: string | undefined,
  values: Readonly<Record<string, string>>,
): void {
  const lines = Object.entries(values).map(([key, value]) => `${key}=${value}`);
  if (outputPath !== undefined && outputPath !== "") {
    appendFileSync(outputPath, `${lines.join("\n")}\n`, "utf8");
  }
  console.log(lines.join("\n"));
}

async function runCli(argv: readonly string[]): Promise<void> {
  const [command, ...rest] = argv;
  if (command === "plan") {
    const repoRoot = resolve(import.meta.dir, "..");
    const trigger = readTriggerFromEnv(process.env);
    const cliVersion = readCliVersion(repoRoot);
    const auth = isAuthorizedDeployTrigger(trigger);
    const enableCliPublish = process.env.PUBLISH_CLI !== "false";
    const cliVersionPublished =
      auth.authorized && enableCliPublish
        ? await checkNpmVersionPublished(cliVersion)
        : true;
    const plan = planProductionDeploy({
      trigger,
      changedFiles: auth.authorized
        ? readChangedFilesSinceBase(repoRoot, process.env.LAST_DEPLOYED_SHA)
        : [],
      forceScanner: process.env.FORCE_SCANNER === "true",
      skipMigrations: process.env.SKIP_MIGRATIONS === "true",
      enableCliPublish,
      cliVersion,
      cliVersionPublished,
    });
    writeGitHubOutputs(process.env.GITHUB_OUTPUT, {
      should_deploy: String(plan.authorized),
      sha: plan.sha ?? "",
      deploy_db: String(plan.deployDb),
      deploy_scanner: String(plan.deployScanner),
      publish_cli: String(plan.publishCli),
      cli_version: plan.cliVersion,
    });
    return;
  }
  if (command === "verify-api") {
    const { values } = parseArgs({
      args: [...rest],
      options: { api: { type: "string" } },
    });
    if (values.api === undefined) {
      throw new Error("verify-api requires --api <origin>");
    }
    await verifyApiReadiness(values.api);
    console.log("API readiness verified");
    return;
  }
  if (command === "healthy-machines") {
    const { values } = parseArgs({
      args: [...rest],
      options: { count: { type: "string" } },
    });
    const wanted = Number(values.count);
    if (!Number.isSafeInteger(wanted) || wanted < 1) {
      throw new Error("healthy-machines requires --count <number>");
    }
    const healthy = countHealthyMachines(await Bun.stdin.text());
    if (healthy < wanted) {
      throw new Error(`${healthy} of ${wanted} machines are healthy`);
    }
    console.log(`${healthy} machines are healthy`);
    return;
  }
  if (command === "verify") {
    const { values } = parseArgs({
      args: [...rest],
      options: {
        api: { type: "string" },
        app: { type: "string" },
        web: { type: "string" },
        scanner: { type: "string" },
      },
    });
    if (
      values.api === undefined ||
      values.app === undefined ||
      values.web === undefined ||
      values.scanner === undefined
    ) {
      throw new Error(
        "verify requires --api, --app, --web, and --scanner origins",
      );
    }
    await verifyLiveHealthAndReadiness({
      api: values.api,
      app: values.app,
      web: values.web,
      scanner: values.scanner,
    });
    console.log("Live health and readiness verified");
    return;
  }
  throw new Error(
    "Usage: bun tooling/deploy.ts <plan|verify-api|healthy-machines|verify>",
  );
}

if (import.meta.main) {
  runCli(process.argv.slice(2)).catch((error) => {
    console.error(
      error instanceof Error ? error.message : "Deploy check failed",
    );
    process.exitCode = 1;
  });
}
