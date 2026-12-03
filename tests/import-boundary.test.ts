import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";
import {
  checkImportBoundary,
  checkWorkspaceDependencyClosure,
  scanDirectoryForEffectReferences,
  type ImportBoundaryReport,
} from "../tooling/check-imports";

describe("tooling/check-imports Effect boundary enforcement", () => {
  test("[control:import-boundary] real packages/contracts emits 0 direct or transitive effect imports in source, declarations, and client bundle", async () => {
    const report: ImportBoundaryReport = await checkImportBoundary();
    expect(report.ok).toBe(true);
    expect(report.violations).toEqual([]);
    expect(report.scannedSourceFiles).toBeGreaterThanOrEqual(2);
    expect(report.scannedDeclarationFiles).toBeGreaterThanOrEqual(2);
    expect(report.bundledOutputBytes).toBeGreaterThan(0);
    expect(report.generatedContractsFresh).toBe(true);
  });

  test("[control:import-boundary-negative] rejects direct effect imports, transitive effect imports, and declaration leaks", () => {
    const dir = mkdtempSync(join(tmpdir(), "nech-import-boundary-"));
    try {
      const directFile = join(dir, "direct.ts");
      writeFileSync(
        directFile,
        'import { Schema } from "effect";\nexport const x = Schema.String;\n',
        "utf8",
      );
      const directViolations = scanDirectoryForEffectReferences(dir);
      expect(directViolations.length).toBeGreaterThan(0);
      expect(directViolations.some((v) => v.includes("direct.ts"))).toBe(true);

      rmSync(directFile);

      const dtsFile = join(dir, "leaked.d.ts");
      writeFileSync(
        dtsFile,
        'import type { Effect } from "effect/Effect";\nexport declare const f: Effect<string>;\n',
        "utf8",
      );
      const dtsViolations = scanDirectoryForEffectReferences(dir);
      expect(dtsViolations.length).toBeGreaterThan(0);
      expect(dtsViolations.some((v) => v.includes("leaked.d.ts"))).toBe(true);

      const transitiveRoot = join(dir, "workspace");
      mkdirSync(join(transitiveRoot, "packages", "contracts"), {
        recursive: true,
      });
      mkdirSync(join(transitiveRoot, "packages", "helper"), {
        recursive: true,
      });
      writeFileSync(
        join(transitiveRoot, "packages", "contracts", "package.json"),
        JSON.stringify({
          name: "@nech/contracts",
          dependencies: { "@nech/helper": "workspace:*" },
        }),
        "utf8",
      );
      writeFileSync(
        join(transitiveRoot, "packages", "helper", "package.json"),
        JSON.stringify({
          name: "@nech/helper",
          dependencies: { effect: "4.2.0" },
        }),
        "utf8",
      );
      const transitiveViolations = checkWorkspaceDependencyClosure(
        transitiveRoot,
        "@nech/contracts",
      );
      expect(transitiveViolations).toEqual([
        "dependency closure @nech/contracts -> @nech/helper -> effect reaches effect",
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
