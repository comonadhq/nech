import { stackSetting } from "../../../tooling/stack-settings";

export const ANON_KEY =
  process.env.NECH_TEST_ANON_KEY ??
  "sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH";

export const FILE_STORE = {
  url: stackSetting("NECH_STORAGE_URL"),
  serviceRoleKey: stackSetting("NECH_STORAGE_SERVICE_KEY"),
  anonKey: ANON_KEY,
};

export const REST_URL = `${FILE_STORE.url}/rest/v1`;
