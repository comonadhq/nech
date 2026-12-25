import { stackSetting } from "../../../tooling/stack-settings";

const env = {
  NECH_STORAGE_URL: process.env.NECH_STORAGE_URL ?? process.env.SUPABASE_URL,
  NECH_STORAGE_SERVICE_KEY:
    process.env.NECH_STORAGE_SERVICE_KEY ??
    process.env.SUPABASE_SERVICE_ROLE_KEY,
};

export const ANON_KEY =
  process.env.NECH_TEST_ANON_KEY ??
  "sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH";

export const FILE_STORE = {
  url: stackSetting("NECH_STORAGE_URL", env),
  serviceRoleKey: stackSetting("NECH_STORAGE_SERVICE_KEY", env),
  anonKey: ANON_KEY,
};

export const REST_URL =
  process.env.NECH_TEST_REST_URL ?? `${FILE_STORE.url}/rest/v1`;
