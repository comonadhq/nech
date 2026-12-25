import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  STACK_SETTINGS,
  type Environment,
  type StackSetting,
} from "./stack-settings";

const WORKDIR_FLAG = "--workdir=";
const DEFAULT_WORKDIR = join(
  resolve(import.meta.dir, ".."),
  "packages/supabase",
);

type StackSettings = Readonly<Record<(typeof STACK_SETTINGS)[number], string>>;

function databaseUrlOf(adminUrl: string, role: string, password: string) {
  const url = new URL(adminUrl);
  url.username = role;
  url.password = password;
  return url.toString();
}

export function settingsOfStack(status: unknown): StackSettings {
  const read = (key: string): string => {
    const value: unknown =
      typeof status === "object" && status !== null
        ? Reflect.get(status, key)
        : undefined;
    if (typeof value !== "string" || value === "")
      throw new Error(`supabase status gives no ${key}`);
    return value;
  };
  const admin = read("DB_URL");
  const api = read("API_URL");
  const serviceKey = read("SERVICE_ROLE_KEY");
  return {
    NECH_TEST_ADMIN_DB_URL: admin,
    NECH_TEST_RUNTIME_DB_URL: databaseUrlOf(
      admin,
      "nech_runtime",
      "nech_local_runtime",
    ),
    NECH_TEST_WORKER_DB_URL: databaseUrlOf(
      admin,
      "nech_worker_runtime",
      "nech_local_worker_runtime",
    ),
    NECH_STORAGE_URL: api,
    NECH_STORAGE_SERVICE_KEY: serviceKey,
    NECH_TEST_SUPABASE_JWT_SECRET: read("JWT_SECRET"),
    NECH_E2E_SUPABASE_URL: api,
    NECH_E2E_SUPABASE_ANON_KEY: read("ANON_KEY"),
    NECH_E2E_SUPABASE_SERVICE_ROLE_KEY: serviceKey,
  };
}

export function settingsOfADifferentStack(
  settings: StackSettings,
  env: Environment,
): readonly StackSetting[] {
  return STACK_SETTINGS.filter((name) => {
    const value = (env[name] ?? "").trim();
    return value !== "" && value !== settings[name];
  });
}

export interface RunningStack {
  readonly project: string;
  readonly workdir: string;
  readonly port: string;
}

export function nechStacks(
  dockerLines: string,
  project: string,
): readonly RunningStack[] {
  return dockerLines
    .split("\n")
    .map((line) => line.split("|"))
    .flatMap(([name = "", workdir = "", ports = ""]) =>
      name === project || name.startsWith(`${project}-`)
        ? [
            {
              project: name,
              workdir,
              port: /:(\d+)->5432\/tcp/.exec(ports)?.[1] ?? "not known",
            },
          ]
        : [],
    )
    .toSorted((a, b) => a.project.localeCompare(b.project));
}

export function chooseStackText(stacks: readonly RunningStack[]): string {
  return [
    `${stacks.length} stacks of Nech run on this machine, so say which one:`,
    ...stacks.map(
      ({ project, workdir, port }) =>
        `- ${project}, port ${port}: bun run with-stack --workdir=${workdir} <your command>`,
    ),
    "Use only a stack that you started, or that its owner lets you use.",
  ].join("\n");
}

function projectOf(workdir: string): string {
  const file = join(workdir, "supabase/config.toml");
  if (!existsSync(file))
    throw new Error(`${workdir} has no supabase/config.toml, so no stack.`);
  const config: unknown = Bun.TOML.parse(readFileSync(file, "utf8"));
  const project: unknown =
    typeof config === "object" && config !== null
      ? Reflect.get(config, "project_id")
      : undefined;
  if (typeof project !== "string" || project === "")
    throw new Error(`${file} has no project_id.`);
  return project;
}

function runningStacks(project: string): readonly RunningStack[] {
  const docker = Bun.spawnSync(
    [
      "docker",
      "ps",
      "--filter",
      "name=^supabase_db_",
      "--format",
      '{{.Label "com.supabase.cli.project"}}|{{.Label "com.supabase.cli.workdir"}}|{{.Ports}}',
    ],
    { stdout: "pipe", stderr: "pipe" },
  );
  if (docker.exitCode !== 0)
    throw new Error(
      `Docker does not say which stacks run.\n${docker.stderr.toString().trim()}`,
    );
  return nechStacks(docker.stdout.toString(), project);
}

function readStatus(workdir: string): unknown {
  const status = Bun.spawnSync(
    ["supabase", "status", "--workdir", workdir, "--output", "json"],
    { stdout: "pipe", stderr: "pipe" },
  );
  const text = status.stdout.toString();
  if (status.exitCode !== 0 || !text.includes("{"))
    throw new Error(
      `No stack runs for ${workdir}. Start it with ${workdir === DEFAULT_WORKDIR ? "bun run supabase:start" : `supabase start --workdir ${workdir}`}.\n${status.stderr.toString().trim()}`,
    );
  return JSON.parse(text.slice(text.indexOf("{")));
}

async function main(args: readonly string[]): Promise<number> {
  const flag = args[0]?.startsWith(WORKDIR_FLAG) === true ? args[0] : undefined;
  const command = flag === undefined ? args : args.slice(1);
  if (command.length === 0)
    throw new Error("Use: bun run with-stack [--workdir=<folder>] <command>");
  const workdir =
    flag === undefined
      ? DEFAULT_WORKDIR
      : resolve(flag.slice(WORKDIR_FLAG.length));
  const project = projectOf(workdir);
  if (flag === undefined) {
    const stacks = runningStacks(project);
    if (stacks.length > 1) throw new Error(chooseStackText(stacks));
  }
  const settings = settingsOfStack(readStatus(workdir));
  const different = settingsOfADifferentStack(settings, process.env);
  if (different.length > 0)
    throw new Error(
      `These settings name a different stack: ${different.join(", ")}. Remove them, or run the command without with-stack.`,
    );
  console.error(
    `with-stack: stack ${project}, database ${new URL(settings.NECH_TEST_ADMIN_DB_URL).host}`,
  );
  const child = Bun.spawn([...command], {
    stdio: ["inherit", "inherit", "inherit"],
    env: { ...process.env, ...settings },
  });
  const forward = (signal: NodeJS.Signals) => child.kill(signal);
  process.on("SIGINT", forward);
  process.on("SIGTERM", forward);
  return await child.exited;
}

if (import.meta.main) {
  try {
    process.exit(await main(Bun.argv.slice(2)));
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  }
}
