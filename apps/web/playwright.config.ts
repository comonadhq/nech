import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  retries: 0,
  workers: 1,
  use: {
    baseURL: process.env.NECH_DOCS_ORIGIN ?? "http://127.0.0.1:3702",
    ...devices["Desktop Chrome"],
    trace: "retain-on-failure",
  },
});
