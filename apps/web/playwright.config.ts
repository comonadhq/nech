import { defineConfig, devices } from "@playwright/test";

const ONLY_THIS_MACHINE = {
  server: "http://127.0.0.1:9",
  bypass: "127.0.0.1,localhost",
};

const PAGE_WALK = /page-walk\.spec\.ts/;

export default defineConfig({
  testDir: "./e2e",
  retries: 0,
  workers: 1,
  use: {
    baseURL: process.env.NECH_DOCS_ORIGIN ?? "http://127.0.0.1:3702",
    proxy: ONLY_THIS_MACHINE,
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "chromium",
      testIgnore: PAGE_WALK,
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "mobile-390",
      testIgnore: PAGE_WALK,
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
      },
    },
    {
      name: "walk",
      testMatch: PAGE_WALK,
      use: { ...devices["Desktop Chrome"] },
    },
    {
      name: "webkit",
      testMatch: /page-(actions|formats|frame|walk)\.spec\.ts/,
      use: { ...devices["Desktop Safari"] },
    },
  ],
});
