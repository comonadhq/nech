import { test, expect } from "bun:test";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  rmSync,
  readFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { scanSdkMitBoundaryAst } from "../tooling/check-imports";
import { CLI_OPERATIONS } from "../packages/sdk/cli/src/operations";

test("[control:b21-cli-mit-boundary] the MIT package has no private imports or dependencies", () => {
  const root = resolve(import.meta.dir, "..");
  const temp = mkdtempSync(resolve(tmpdir(), "cli-boundary-"));
  try {
    const dir = resolve(temp, "packages/sdk/cli/src");
    mkdirSync(dir, { recursive: true });
    const file = resolve(dir, "a.ts");
    writeFileSync(file, 'import "@nech/db"');
    const errors = scanSdkMitBoundaryAst(temp);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain("src/a.ts");
    expect(errors[0]).toContain("@nech/db");
    writeFileSync(file, 'import "node:path"');
    expect(scanSdkMitBoundaryAst(temp)).toEqual([]);
    expect(scanSdkMitBoundaryAst(root)).toEqual([]);
    const manifest = JSON.parse(
      readFileSync(resolve(root, "packages/sdk/cli/package.json"), "utf8"),
    );
    expect(manifest.license).toBe("MIT");
    expect(manifest.dependencies ?? {}).toEqual({});
    expect(manifest.files).toEqual(["dist", "LICENSE", "README.md"]);
    expect(CLI_OPERATIONS).toHaveLength(106);
    expect(new Set(CLI_OPERATIONS.map((op) => op.id)).size).toBe(
      CLI_OPERATIONS.length,
    );
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
});
