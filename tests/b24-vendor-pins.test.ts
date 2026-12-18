import { resolve } from "node:path";
import {
  scanServerEgressBoundaryAst,
  scanDirectoryForEffectReferences,
} from "../tooling/check-imports";
import { expect, test } from "bun:test";
import root from "../package.json";

test("[control:b24-vendor-pins] catalog and lock select the audited vendor releases", async () => {
  const lock = await Bun.file(new URL("../bun.lock", import.meta.url)).text();
  for (const [name, version] of Object.entries({
    ai: "7.0.187",
    "@sentry/node": "10.78.2",
    "@upstash/redis": "1.41.1",
  })) {
    expect(Object.entries(root.workspaces.catalog)).toContainEqual([
      name,
      version,
    ]);
    expect(lock).toContain('"' + name + "@" + version + '"');
  }
  expect(lock).not.toMatch(/"(?:sentry@|@sentry\/node@11\.)/);
});

test("observability sources pass both registered server guards", async () => {
  const source = await Bun.file(
    new URL("../tooling/check-imports.ts", import.meta.url),
  ).text();
  for (const name of [
    "NO_DIRECT_EFFECT_PACKAGES",
    "SERVER_EGRESS_GUARDED_PACKAGES",
  ]) {
    expect(
      source.match(new RegExp("const " + name + "[^=]*= \\[([^\\]]*)\\]"))?.[1],
    ).toContain('"@nech/observability"');
  }
  const rootDir = resolve(import.meta.dir, "..");
  const dir = resolve(rootDir, "packages/observability/src");
  expect(scanServerEgressBoundaryAst(dir, rootDir)).toEqual([]);
  expect(scanDirectoryForEffectReferences(dir, rootDir)).toEqual([]);
});
