const DATABASES = [
  "NECH_TEST_ADMIN_DB_URL",
  "NECH_TEST_RUNTIME_DB_URL",
  "NECH_TEST_WORKER_DB_URL",
] as const;
const FILE_STORE = ["NECH_STORAGE_URL", "NECH_STORAGE_SERVICE_KEY"] as const;
const SIGN_IN = ["NECH_TEST_SUPABASE_JWT_SECRET"] as const;
const BROWSER = [
  "NECH_E2E_SUPABASE_URL",
  "NECH_E2E_SUPABASE_ANON_KEY",
  "NECH_E2E_SUPABASE_SERVICE_ROLE_KEY",
] as const;
const BROWSER_DATABASE = ["NECH_E2E_ADMIN_DB_URL"] as const;
const GROUPS = [
  DATABASES,
  FILE_STORE,
  SIGN_IN,
  BROWSER,
  BROWSER_DATABASE,
] as const;

export const STACK_SETTINGS = [
  ...DATABASES,
  ...FILE_STORE,
  ...SIGN_IN,
  ...BROWSER,
] as const;

export type StackSetting = (typeof GROUPS)[number][number];
export type Environment = Readonly<Record<string, string | undefined>>;

function isMissing(name: StackSetting, env: Environment): boolean {
  return (env[name] ?? "").trim() === "";
}

function missingSettingText(name: StackSetting, env: Environment): string {
  const group = GROUPS.find((names) => names.some((each) => each === name));
  const missing = (group ?? [name]).filter((each) => isMissing(each, env));
  return [
    `Not set: ${missing.join(", ")}.`,
    "This run connects to a local stack, so it must know which one. It did not connect to any.",
    "- One stack on this machine: bun run supabase:start, and then bun run with-stack <your command>. All checkouts share this stack.",
    "- A stack of your own: bun run with-stack --workdir=<folder of the stack> <your command>, or set these names yourself.",
  ].join("\n");
}

export function stackSetting(
  name: StackSetting,
  env: Environment = process.env,
): string {
  if (isMissing(name, env)) throw new Error(missingSettingText(name, env));
  return (env[name] ?? "").trim();
}
