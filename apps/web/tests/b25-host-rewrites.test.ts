import { expect, test } from "bun:test";
import config from "../next.config";

test("docs.nech.ai and status.nech.ai root rewrites run in beforeFiles ahead of the homepage", async () => {
  expect(config.rewrites).toBeDefined();
  const rewrites = await config.rewrites?.();
  expect(Array.isArray(rewrites)).toBe(false);
  if (!rewrites || Array.isArray(rewrites)) {
    throw new Error("expected object-form rewrites with beforeFiles");
  }
  expect(rewrites.beforeFiles).toEqual([
    {
      source: "/",
      has: [{ type: "host", value: "docs.nech.ai" }],
      destination: "/docs",
    },
    {
      source: "/",
      has: [{ type: "host", value: "status.nech.ai" }],
      destination: "/status",
    },
  ]);
});
