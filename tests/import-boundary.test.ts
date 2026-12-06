import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";
import {
  checkImportBoundary,
  checkWorkspaceDependencyClosure,
  scanClientSourceTreeAst,
  scanDirectoryForEffectReferences,
  scanNextBuildOutputs,
  type ImportBoundaryReport,
} from "../tooling/check-imports";

describe("tooling/check-imports Effect and direct-DB boundary enforcement", () => {
  test("[control:import-boundary] real web/client packages emit 0 direct or transitive effect or DB imports in source, declarations, and client bundle", async () => {
    const report: ImportBoundaryReport = await checkImportBoundary();
    expect(report.ok).toBe(true);
    expect(report.violations).toEqual([]);
    expect(report.scannedSourceFiles).toBeGreaterThanOrEqual(2);
    expect(report.scannedDeclarationFiles).toBeGreaterThanOrEqual(2);
    expect(report.bundledOutputBytes).toBeGreaterThan(0);
    expect(report.generatedContractsFresh).toBe(true);
  });

  test("[control:import-boundary-negative] rejects direct effect, DB, relative-escape, dynamic import, transitive closure, declaration, and Next build output leaks", () => {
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
      rmSync(dtsFile);

      const webRoot = join(dir, "repo");
      mkdirSync(join(webRoot, "apps", "web", "src"), { recursive: true });
      mkdirSync(join(webRoot, "packages", "db", "src"), { recursive: true });
      writeFileSync(
        join(webRoot, "apps", "web", "src", "leak.ts"),
        [
          'import postgres from "postgres";',
          'import { createRlsDb } from "../../../packages/db/src";',
          "export const dyn = (m: string) => import(m);",
          "export const used = [postgres, createRlsDb];",
        ].join("\n"),
        "utf8",
      );
      const astViolations = scanClientSourceTreeAst(
        join(webRoot, "apps", "web", "src"),
        webRoot,
        { forbidDbAndServer: true },
      );
      expect(astViolations.some((v) => v.includes('"postgres"'))).toBe(true);
      expect(
        astViolations.some((v) =>
          v.includes('forbidden server package "packages/db"'),
        ),
      ).toBe(true);
      expect(
        astViolations.some((v) => v.includes("non-literal dynamic import()")),
      ).toBe(true);

      mkdirSync(join(webRoot, "apps", "web", ".next", "server", "chunks"), {
        recursive: true,
      });
      writeFileSync(
        join(webRoot, "apps", "web", ".next", "server", "chunks", "leaked.js"),
        'const p = require("drizzle-orm/postgres-js"); module.exports = p;\n',
        "utf8",
      );
      const nextScan = scanNextBuildOutputs(
        join(webRoot, "apps", "web"),
        webRoot,
      );
      expect(nextScan.scannedFiles).toBe(1);
      expect(
        nextScan.violations.some((v) => v.includes("Next build output")),
      ).toBe(true);

      const transitiveRoot = join(dir, "workspace");
      mkdirSync(join(transitiveRoot, "packages", "contracts"), {
        recursive: true,
      });
      mkdirSync(join(transitiveRoot, "packages", "helper"), {
        recursive: true,
      });
      mkdirSync(join(transitiveRoot, "apps", "web"), { recursive: true });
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
      writeFileSync(
        join(transitiveRoot, "apps", "web", "package.json"),
        JSON.stringify({
          name: "@nech/web",
          dependencies: { "@nech/db": "workspace:*" },
        }),
        "utf8",
      );
      expect(
        checkWorkspaceDependencyClosure(transitiveRoot, "@nech/contracts"),
      ).toEqual([
        "dependency closure @nech/contracts -> @nech/helper -> effect reaches effect",
      ]);
      expect(
        checkWorkspaceDependencyClosure(transitiveRoot, "@nech/web"),
      ).toEqual([
        "dependency closure @nech/web -> @nech/db reaches forbidden DB/server package @nech/db",
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
