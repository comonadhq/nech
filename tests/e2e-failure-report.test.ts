import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { closeContext } from "../apps/app/e2e/support/harness";
import appConfig from "../apps/app/playwright.config";
import websiteConfig from "../apps/web/playwright.config";

const REPO_ROOT = resolve(import.meta.dir, "..");
const DIRECT_CLOSE = /\b\w*(?:ctx|context)\.close\(\)/i;

test("[control:e2e-first-error] a context that does not close leaves the first error of the test in place", async () => {
  const brokenClose = {
    pages: () => [],
    unrouteAll: async () => {},
    close: async () => {
      throw new Error("the close failed");
    },
  };
  const failingTest = async () => {
    try {
      throw new Error("the button is not there");
    } finally {
      await closeContext(brokenClose);
    }
  };
  await expect(failingTest()).rejects.toThrow("the button is not there");
});

test("[control:e2e-one-close] each browser test of the app closes a context with the function that keeps the first error", () => {
  const root = join(REPO_ROOT, "apps/app/e2e");
  const specs = [...new Bun.Glob("*.spec.ts").scanSync(root)];
  expect(specs.length).toBeGreaterThan(30);
  expect(
    specs.filter((file) =>
      DIRECT_CLOSE.test(readFileSync(join(root, file), "utf8")),
    ),
  ).toEqual([]);
  expect("await mismatchCtx.close();").toMatch(DIRECT_CLOSE);
  expect("await guestPage.close();").not.toMatch(DIRECT_CLOSE);
});

test("[control:e2e-failure-files] a browser job that fails or reaches its time limit keeps only the files of its failed tests, for 7 days", () => {
  const workflow = readFileSync(
    join(REPO_ROOT, ".github/workflows/check.yml"),
    "utf8",
  );
  const steps = workflow.split(/\n {6}- /);
  const uploads = steps.filter((step) => step.includes("upload-artifact@"));
  expect(uploads).toHaveLength(1);
  const upload = uploads[0] ?? "";
  expect(upload).toContain("\n        if: failure() || cancelled()\n");
  expect(upload).toContain(
    "name: failed-browser-tests-${{ matrix.part }}-${{ github.run_attempt }}\n",
  );
  expect(upload).toContain("path: apps/*/test-results/\n");
  expect(upload).toMatch(/retention-days: 7$/);
  expect(upload).not.toContain("include-hidden-files");
  expect(steps[steps.indexOf(upload) - 1]).toContain("bun run test:e2e:ui");
  expect(appConfig.use?.trace).toBe("retain-on-failure");
  expect(websiteConfig.use?.trace).toBe("retain-on-failure");
  expect(appConfig.outputDir).toBeUndefined();
  expect(websiteConfig.outputDir).toBeUndefined();
  expect(appConfig.use?.screenshot).toBe("only-on-failure");
});
