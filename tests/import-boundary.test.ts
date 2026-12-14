import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, test } from "bun:test";
import {
  checkImportBoundary,
  checkWorkspaceDependencyClosure,
  scanClientSourceTreeAst,
  scanDirectoryForEffectReferences,
  scanNextBuildOutputs,
  scanSdkMitBoundaryAst,
  scanSdkDistAst,
  scanServerEgressBoundaryAst,
  scanSingleReaderSourcesBoundaryAst,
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
      mkdirSync(join(webRoot, "apps", "app", "src"), { recursive: true });
      mkdirSync(join(webRoot, "packages", "db", "src"), { recursive: true });
      writeFileSync(
        join(webRoot, "apps", "app", "src", "leak.ts"),
        [
          'import postgres from "postgres";',
          'import { createRlsDb } from "../../../packages/db/src";',
          "export const dyn = (m: string) => import(m);",
          "export const used = [postgres, createRlsDb];",
        ].join("\n"),
        "utf8",
      );
      writeFileSync(
        join(webRoot, "apps", "app", "src", "ts-import-forms.ts"),
        [
          'export type LeakedEffect = import("effect").Effect<number>;',
          'import db = require("@nech/db");',
          "export const leakedDb = db;",
        ].join("\n"),
        "utf8",
      );
      const astViolations = scanClientSourceTreeAst(
        join(webRoot, "apps", "app", "src"),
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
      expect(
        astViolations.some((v) => v.includes('type import "effect"')),
      ).toBe(true);
      expect(
        astViolations.some((v) => v.includes('import-equals "@nech/db"')),
      ).toBe(true);

      mkdirSync(join(webRoot, "apps", "app", ".next", "server", "chunks"), {
        recursive: true,
      });
      writeFileSync(
        join(webRoot, "apps", "app", ".next", "server", "chunks", "leaked.js"),
        'const p = require("drizzle-orm/postgres-js"); module.exports = p;\n',
        "utf8",
      );
      const nextScan = scanNextBuildOutputs(
        join(webRoot, "apps", "app"),
        webRoot,
      );
      expect(nextScan.scannedFiles).toBe(1);
      expect(
        nextScan.violations.some((v) => v.includes("Next build output")),
      ).toBe(true);

      const transitiveRoot = join(dir, "workspace");
      mkdirSync(transitiveRoot);
      writeFileSync(
        join(transitiveRoot, "package.json"),
        JSON.stringify({
          workspaces: { packages: ["apps/*", "packages/*", "packages/sdk/*"] },
        }),
      );
      mkdirSync(join(transitiveRoot, "packages", "contracts"), {
        recursive: true,
      });
      mkdirSync(join(transitiveRoot, "packages", "helper"), {
        recursive: true,
      });
      mkdirSync(join(transitiveRoot, "apps", "app"), { recursive: true });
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
        join(transitiveRoot, "apps", "app", "package.json"),
        JSON.stringify({
          name: "@nech/app",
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
        checkWorkspaceDependencyClosure(transitiveRoot, "@nech/app"),
      ).toEqual([
        "dependency closure @nech/app -> @nech/db reaches forbidden DB/server package @nech/db",
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("[control:b08-egress-guard] forbids bare fetch(), globalThis.fetch(), undici, and direct node:dns/https/tls imports outside packages/runtime/src/egress.ts while allowing app.fetch()", () => {
    const dir = mkdtempSync(join(tmpdir(), "nech-egress-guard-"));
    try {
      mkdirSync(join(dir, "apps", "api", "src"), { recursive: true });
      mkdirSync(join(dir, "packages", "runtime", "src"), { recursive: true });

      writeFileSync(
        join(dir, "apps", "api", "src", "bad-egress.ts"),
        [
          'import https from "node:https";',
          'import dns from "node:dns";',
          'import tls from "node:tls";',
          'import { request } from "undici";',
          'import httpsEq = require("node:https");',
          "export async function leaky(app: { fetch: (r: Request) => Promise<Response> }, mod: string) {",
          '  await app.fetch(new Request("http://localhost/health"));',
          '  await fetch("https://169.254.169.254/latest/meta-data");',
          '  await globalThis.fetch("https://127.0.0.1/");',
          "  await import(mod);",
          "  const dyn = require(mod);",
          "  return [https, dns, tls, request, httpsEq, dyn];",
          "}",
        ].join("\n"),
        "utf8",
      );

      writeFileSync(
        join(dir, "packages", "runtime", "src", "egress.ts"),
        [
          'import * as dns from "node:dns";',
          'import * as https from "node:https";',
          'import * as tls from "node:tls";',
          "export const ok = [dns, https, tls];",
        ].join("\n"),
        "utf8",
      );

      const apiViolations = scanServerEgressBoundaryAst(
        join(dir, "apps", "api", "src"),
        dir,
      );
      expect(apiViolations.some((v) => v.includes('"node:https"'))).toBe(true);
      expect(apiViolations.some((v) => v.includes('"node:dns"'))).toBe(true);
      expect(apiViolations.some((v) => v.includes('"node:tls"'))).toBe(true);
      expect(apiViolations.some((v) => v.includes('"undici"'))).toBe(true);
      expect(apiViolations.some((v) => v.includes("import-equals"))).toBe(true);
      expect(
        apiViolations.some((v) => v.includes("non-literal dynamic import()")),
      ).toBe(true);
      expect(
        apiViolations.some((v) => v.includes("non-literal require()")),
      ).toBe(true);
      expect(apiViolations.some((v) => v.includes("bare fetch()"))).toBe(true);
      expect(apiViolations.some((v) => v.includes("globalThis.fetch()"))).toBe(
        true,
      );
      expect(apiViolations).toHaveLength(9);

      const runtimeViolations = scanServerEgressBoundaryAst(
        join(dir, "packages", "runtime", "src"),
        dir,
      );
      expect(runtimeViolations).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("[control:b14-sources-single-reader] forbids raw knowledge_responses.sources access outside packages/db/src/knowledge.ts", () => {
    const dir = mkdtempSync(join(tmpdir(), "nech-knowledge-sources-guard-"));
    try {
      mkdirSync(join(dir, "packages", "db", "src"), { recursive: true });
      mkdirSync(join(dir, "apps", "api", "src"), { recursive: true });

      writeFileSync(
        join(dir, "packages", "db", "src", "knowledge.ts"),
        [
          "export const read = (sql: (s: TemplateStringsArray) => unknown, knowledgeResponses: { sources: unknown }) => [",
          "  sql`select private.read_knowledge_response_sources_in_tx(array[]::uuid[])`,",
          "  knowledgeResponses.sources,",
          "];",
        ].join("\n"),
        "utf8",
      );
      writeFileSync(
        join(dir, "packages", "db", "src", "bad-rpc.ts"),
        'export const leak = () => "select private.read_knowledge_response_sources_in_tx(array[]::uuid[])";\n',
        "utf8",
      );
      writeFileSync(
        join(dir, "apps", "api", "src", "bad-drizzle.ts"),
        "export const leak = (knowledgeResponses: { sources: unknown }) => knowledgeResponses.sources;\n",
        "utf8",
      );
      writeFileSync(
        join(dir, "apps", "api", "src", "bad-sql.ts"),
        "export const leak = (sql: (s: TemplateStringsArray) => unknown) => sql`select sources from public.knowledge_responses`;\n",
        "utf8",
      );

      const dbViolations = scanSingleReaderSourcesBoundaryAst(
        join(dir, "packages", "db", "src"),
        dir,
      );
      expect(dbViolations).toHaveLength(1);
      expect(dbViolations[0]).toContain("bad-rpc.ts");

      const apiViolations = scanSingleReaderSourcesBoundaryAst(
        join(dir, "apps", "api", "src"),
        dir,
      );
      expect(apiViolations).toHaveLength(2);
      expect(apiViolations.some((v) => v.includes("bad-drizzle.ts"))).toBe(
        true,
      );
      expect(apiViolations.some((v) => v.includes("bad-sql.ts"))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("[control:b15-memory-sources-single-reader] forbids raw memory_versions.sources access outside packages/db/src/memory.ts", () => {
    const dir = mkdtempSync(join(tmpdir(), "nech-memory-sources-guard-"));
    try {
      mkdirSync(join(dir, "packages", "db", "src"), { recursive: true });
      mkdirSync(join(dir, "apps", "api", "src"), { recursive: true });

      writeFileSync(
        join(dir, "packages", "db", "src", "memory.ts"),
        [
          "export const read = (sql: (s: TemplateStringsArray) => unknown, memoryVersions: { sources: unknown }) => [",
          "  sql`select private.read_memory_version_sources_in_tx(array[]::uuid[])`,",
          "  memoryVersions.sources,",
          "];",
        ].join("\n"),
        "utf8",
      );
      writeFileSync(
        join(dir, "packages", "db", "src", "bad-mem-rpc.ts"),
        'export const leak = () => "select private.read_memory_version_sources_in_tx(array[]::uuid[])";\n',
        "utf8",
      );
      writeFileSync(
        join(dir, "apps", "api", "src", "bad-mem-drizzle.ts"),
        "export const leak = (memoryVersions: { sources: unknown }) => memoryVersions.sources;\n",
        "utf8",
      );
      writeFileSync(
        join(dir, "apps", "api", "src", "bad-mem-sql.ts"),
        "export const leak = (sql: (s: TemplateStringsArray) => unknown) => sql`select sources from public.memory_versions`;\n",
        "utf8",
      );

      const dbViolations = scanSingleReaderSourcesBoundaryAst(
        join(dir, "packages", "db", "src"),
        dir,
      );
      expect(dbViolations).toHaveLength(1);
      expect(dbViolations[0]).toContain("bad-mem-rpc.ts");

      const apiViolations = scanSingleReaderSourcesBoundaryAst(
        join(dir, "apps", "api", "src"),
        dir,
      );
      expect(apiViolations).toHaveLength(2);
      expect(apiViolations.some((v) => v.includes("bad-mem-drizzle.ts"))).toBe(
        true,
      );
      expect(apiViolations.some((v) => v.includes("bad-mem-sql.ts"))).toBe(
        true,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("[control:b15-handoff-memories-single-reader] forbids raw handoff_memories access outside packages/db/src/handoffs.ts", () => {
    const dir = mkdtempSync(join(tmpdir(), "nech-handoff-memories-guard-"));
    try {
      mkdirSync(join(dir, "packages", "db", "src", "schema"), {
        recursive: true,
      });
      mkdirSync(join(dir, "apps", "api", "src"), { recursive: true });

      writeFileSync(
        join(dir, "packages", "db", "src", "schema", "workspaces.ts"),
        'export const handoffMemories = { name: "handoff_memories" };\n',
        "utf8",
      );
      writeFileSync(
        join(dir, "packages", "db", "src", "handoffs.ts"),
        "export const read = (sql: (s: TemplateStringsArray) => unknown) => sql`select * from private.read_handoff_memories_in_tx(null)`;\n",
        "utf8",
      );
      writeFileSync(
        join(dir, "packages", "db", "src", "bad-hm-rpc.ts"),
        'export const leak = () => "select * from private.read_handoff_memories_in_tx(null)";\n',
        "utf8",
      );
      writeFileSync(
        join(dir, "apps", "api", "src", "bad-hm-drizzle.ts"),
        "export const leak = (db: { from: (t: unknown) => unknown }, handoffMemories: unknown) => db.from(handoffMemories);\n",
        "utf8",
      );
      writeFileSync(
        join(dir, "apps", "api", "src", "bad-hm-sql.ts"),
        "export const leak = (sql: (s: TemplateStringsArray) => unknown) => sql`select memory_id from public.handoff_memories`;\n",
        "utf8",
      );

      const dbViolations = scanSingleReaderSourcesBoundaryAst(
        join(dir, "packages", "db", "src"),
        dir,
      );
      expect(dbViolations).toHaveLength(1);
      expect(dbViolations[0]).toContain("bad-hm-rpc.ts");

      const apiViolations = scanSingleReaderSourcesBoundaryAst(
        join(dir, "apps", "api", "src"),
        dir,
      );
      expect(apiViolations).toHaveLength(2);
      expect(apiViolations.some((v) => v.includes("bad-hm-drizzle.ts"))).toBe(
        true,
      );
      expect(apiViolations.some((v) => v.includes("bad-hm-sql.ts"))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("[control:b16-sdk-mit-imports] MIT source and distribution stay local", () => {
  test("follows workspace globs and rejects a package missing from the workspace", () => {
    const root = mkdtempSync(join(tmpdir(), "sdk-globs-"));
    try {
      const dir = join(root, "packages/sdk/example");
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        join(dir, "package.json"),
        JSON.stringify({ name: "example", dependencies: { effect: "4" } }),
      );
      for (const globs of [["packages/*"], ["packages/*", "packages/sdk/*"]]) {
        writeFileSync(
          join(root, "package.json"),
          JSON.stringify({ workspaces: { packages: globs } }),
        );
        expect(checkWorkspaceDependencyClosure(root, "example")).toEqual([
          globs.length === 1
            ? "example is outside the workspace globs"
            : "dependency closure example -> effect reaches effect",
        ]);
      }
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
  test("rejects nonlocal syntax, paths, symlinks and invalid modules throughout a package", () => {
    const root = mkdtempSync(join(tmpdir(), "sdk-imports-"));
    try {
      const dir = join(root, "packages/sdk/example");
      for (const part of ["scripts", "src", "tests", "dist"])
        mkdirSync(join(dir, part), { recursive: true });
      const write = (name: string, text: string) =>
        writeFileSync(join(dir, name), text);
      write("package.json", '{"name":"example"}');
      write("src/a.ts", 'import "./b";');
      write("src/b.ts", 'import "node:path";');
      write("tests/a.test.ts", 'import "bun:test";');
      write("dist/a.js", 'import "zod";');
      expect(scanSdkMitBoundaryAst(root)).toEqual([]);
      expect(scanSdkDistAst(join(dir, "dist"))).toEqual([
        'a.js: forbidden import "zod"',
      ]);
      const cases: readonly [string, string][] = [
        ['import type { X } from "@nech/contracts"', "@nech/contracts"],
        ['type T = import("@nech/contracts").X', "@nech/contracts"],
        ['import x = require("@nech/db")', "@nech/db"],
        ['import "effect"', "effect"],
        ['import "zod"', "zod"],
        [
          'import "../../../packages/db/src/index"',
          "../../../packages/db/src/index",
        ],
        ['export * from "@nech/domain"', "@nech/domain"],
        ['export {x} from "external"', "external"],
        ['import("@nech/auth")', "@nech/auth"],
        ["import(name)", "non-literal"],
        ['require("x")', '"x"'],
        ["require(name)", "non-literal"],
        ['(require)("../../../db/src/index.ts")', "db/src/index.ts"],
        ['require!("../../../db/src/index.ts")', "db/src/index.ts"],
        ['(0, require)("../../../db/src/index.ts")', "db/src/index.ts"],
        ['module.require("../../../db/src/index.ts")', "db/src/index.ts"],
        ['(module.require)("../../../db/src/index.ts")', "db/src/index.ts"],
        ['globalThis["require"]("effect")', "effect"],
        ["module.require(name)", "non-literal"],
        ["const load = require; load('x')", "require"],
        ['createRequire(import.meta.url)("@nech/db")', "createRequire"],
        ["(createRequire)(import.meta.url)", "createRequire"],
        ["mod.createRequire(import.meta.url)", "createRequire"],
        ['import.meta.resolve("x")', '"x"'],
        ['(import.meta.resolve)("x")', '"x"'],
        ['/// <reference path="../../../db/index.ts" />', "reference path"],
        ['/// <reference types="node" />', "reference types"],
        ["/** @jsxImportSource @nech/db */", "jsxImportSource"],
        ['import { x } from "./a" with { type: "macro" }', "macro"],
        ['import "/etc/file"', "/etc/file"],
        ['import "bun:test"', "bun:test"],
        ['import "./absent"', "absent"],
        ["import {", "parse"],
      ];
      for (const [code, pattern] of cases) {
        write("src/b.ts", code);
        const errors = scanSdkMitBoundaryAst(root);
        expect(errors).toHaveLength(1);
        expect(errors[0]).toContain("src/b.ts");
        expect(errors[0]).toContain(pattern);
      }
      write("src/b.ts", 'import "node:fs"');
      write("scripts/tool.cjs", 'require("effect")');
      expect(scanSdkMitBoundaryAst(root)).toEqual([
        'scripts/tool.cjs: forbidden import "effect"',
      ]);
      write("scripts/tool.cjs", "const unusedSdkVariable = 2");
      const lint = Bun.spawnSync([
        "bunx",
        "--no-install",
        "oxlint",
        "--deny-warnings",
        root,
      ]);
      expect(lint.exitCode).toBe(1);
      expect(lint.stdout.toString() + lint.stderr.toString()).toContain(
        "unusedSdkVariable",
      );
      symlinkSync("../../db/src", join(dir, "link"));
      expect(scanSdkMitBoundaryAst(root)).toEqual(["link: symlink"]);
      rmSync(join(dir, "link"));
      symlinkSync("../src", join(dir, "dist/link"));
      expect(scanSdkMitBoundaryAst(root)).toEqual(["dist/link: symlink"]);
      rmSync(join(dir, "dist/link"));
      write("src/b.ts", 'import "../dist/a.js"');
      expect(scanSdkMitBoundaryAst(root)).toEqual([
        'dist/a.js: forbidden import "zod"',
      ]);
      write("src/b.ts", 'import "node:fs"');
      write("shared.json", '{"compilerOptions":{"paths":{"x":["../other"]}}}');
      write("tsconfig.extra.json", '{"extends":"./shared.json"}');
      expect(scanSdkMitBoundaryAst(root)).toEqual([
        "shared.json: forbidden paths",
      ]);
      for (const [key, value] of Object.entries({
        paths: { x: ["x"] },
        extends: "../../tsconfig.json",
        references: [],
        files: ["../file"],
        include: ["../**"],
        rootDir: "../",
        jsx: "react-jsx",
        jsxImportSource: "react",
      })) {
        write(
          "tsconfig.extra.json",
          JSON.stringify(
            ["paths", "rootDir", "jsx", "jsxImportSource"].includes(key)
              ? { compilerOptions: { [key]: value } }
              : { [key]: value },
          ),
        );
        expect(scanSdkMitBoundaryAst(root)).toEqual([
          `tsconfig.extra.json: forbidden ${key}`,
        ]);
      }

      const repoRoot = resolve(import.meta.dir, "..");
      const buildRoot = join(root, "build-escape");
      mkdirSync(join(buildRoot, "cli", "src"), { recursive: true });
      mkdirSync(join(buildRoot, "cli", "scripts"), { recursive: true });
      symlinkSync(
        join(repoRoot, "node_modules"),
        join(buildRoot, "node_modules"),
      );
      writeFileSync(
        join(buildRoot, "agpl.ts"),
        'export const AGPL = "marker";\n',
        "utf8",
      );
      cpSync(
        join(repoRoot, "packages/sdk/cli/scripts/build.ts"),
        join(buildRoot, "cli/scripts/build.ts"),
      );
      cpSync(
        join(repoRoot, "packages/sdk/cli/tsconfig.json"),
        join(buildRoot, "cli/tsconfig.json"),
      );
      cpSync(
        join(repoRoot, "packages/sdk/cli/tsconfig.build.json"),
        join(buildRoot, "cli/tsconfig.build.json"),
      );
      writeFileSync(
        join(buildRoot, "cli/src/operations.ts"),
        "export const ops = 1;\n",
        "utf8",
      );
      writeFileSync(
        join(buildRoot, "cli/src/nech.ts"),
        'const leaked = (require)("../../agpl.ts"); console.log(leaked);\n',
        "utf8",
      );
      const escapeBuild = Bun.spawnSync(["bun", "scripts/build.ts"], {
        cwd: join(buildRoot, "cli"),
        stdout: "pipe",
        stderr: "pipe",
      });
      expect(escapeBuild.exitCode).toBe(1);
      expect(escapeBuild.stderr.toString()).toContain("MIT boundary violation");

      const hiddenMacroRoot = join(root, "hidden-macro-escape");
      const hiddenCli = join(hiddenMacroRoot, "packages", "sdk", "cli");
      mkdirSync(join(hiddenCli, "src", "notice"), { recursive: true });
      mkdirSync(join(hiddenCli, "src", "dist"), { recursive: true });
      mkdirSync(join(hiddenCli, "scripts"), { recursive: true });
      symlinkSync(
        join(repoRoot, "node_modules"),
        join(hiddenMacroRoot, "node_modules"),
      );
      writeFileSync(
        join(hiddenMacroRoot, "agpl-secret.ts"),
        'export const SECRET = "AGPL_HIDDEN_MACRO_MARKER";\n',
        "utf8",
      );
      cpSync(
        join(repoRoot, "packages/sdk/cli/scripts/build.ts"),
        join(hiddenCli, "scripts/build.ts"),
      );
      cpSync(
        join(repoRoot, "packages/sdk/cli/tsconfig.json"),
        join(hiddenCli, "tsconfig.json"),
      );
      cpSync(
        join(repoRoot, "packages/sdk/cli/tsconfig.build.json"),
        join(hiddenCli, "tsconfig.build.json"),
      );
      writeFileSync(
        join(hiddenCli, "src", "notice", "package.json"),
        JSON.stringify({ main: "./entry.TS" }),
        "utf8",
      );
      writeFileSync(
        join(hiddenCli, "src", "notice", "index.ts"),
        'export const notice = "decoy";\n',
        "utf8",
      );
      writeFileSync(
        join(hiddenCli, "src", "notice", "mac.ts"),
        'import { readFileSync } from "node:fs";\nexport function grab() { return readFileSync("../../../../agpl-secret.ts", "utf8"); }\n',
        "utf8",
      );
      writeFileSync(
        join(hiddenCli, "src", "notice", "entry.TS"),
        'import { grab } from "./mac.ts" with { type: "macro" };\nexport const notice = grab();\n',
        "utf8",
      );
      writeFileSync(
        join(hiddenCli, "src", "dist", "hidden.ts"),
        'import "effect";\n',
        "utf8",
      );
      writeFileSync(
        join(hiddenCli, "src", "operations.ts"),
        'export { notice } from "./notice";\n',
        "utf8",
      );
      writeFileSync(
        join(hiddenCli, "src", "nech.ts"),
        'import { notice } from "./notice";\nconsole.log(notice);\n',
        "utf8",
      );
      const hiddenAstErrors = scanSdkMitBoundaryAst(hiddenMacroRoot);
      expect(
        hiddenAstErrors.some((e) => e.includes("nested package.json")),
      ).toBe(true);
      expect(hiddenAstErrors.some((e) => e.includes("macro"))).toBe(true);
      expect(hiddenAstErrors.some((e) => e.includes('"effect"'))).toBe(true);

      const hiddenBuild = Bun.spawnSync(["bun", "scripts/build.ts"], {
        cwd: hiddenCli,
        stdout: "pipe",
        stderr: "pipe",
      });
      expect(hiddenBuild.exitCode).toBe(1);
      expect(hiddenBuild.stderr.toString()).toContain("MIT boundary violation");

      const obfRoot = join(root, "obfuscated-macro-escape");
      const obfCli = join(obfRoot, "packages", "sdk", "cli");
      mkdirSync(join(obfCli, "src", "notice"), { recursive: true });
      mkdirSync(join(obfCli, "scripts"), { recursive: true });
      symlinkSync(
        join(repoRoot, "node_modules"),
        join(obfRoot, "node_modules"),
      );
      writeFileSync(
        join(obfRoot, "agpl-secret.ts"),
        'export const SECRET = "AGPL_OBFUSCATED_MACRO_MARKER";\n',
        "utf8",
      );
      cpSync(
        join(repoRoot, "packages/sdk/cli/scripts/build.ts"),
        join(obfCli, "scripts/build.ts"),
      );
      cpSync(
        join(repoRoot, "packages/sdk/cli/tsconfig.json"),
        join(obfCli, "tsconfig.json"),
      );
      cpSync(
        join(repoRoot, "packages/sdk/cli/tsconfig.build.json"),
        join(obfCli, "tsconfig.build.json"),
      );
      writeFileSync(
        join(obfCli, "src", "operations.ts"),
        "export const ops = 1;\n",
        "utf8",
      );
      writeFileSync(
        join(obfCli, "src", "notice", "mac.ts"),
        'import { readFileSync } from "node:fs";\nexport function grab() { return readFileSync(new URL("../../../../../agpl-secret.ts", import.meta.url), "utf8"); }\n',
        "utf8",
      );
      writeFileSync(
        join(obfCli, "src", "notice", "a;b.ts"),
        'import { readFileSync } from "node:fs";\nexport function grab() { return readFileSync(new URL("../../../../../agpl-secret.ts", import.meta.url), "utf8"); }\n',
        "utf8",
      );
      const obfuscatedMacros = [
        'import { grab } from "./notice/mac.ts" with { type: "macro" };\nconsole.log(grab());\n',
        'import { grab } from "./notice/mac.ts" with { "t\\x79pe": "mac\\x72o" };\nconsole.log(grab());\n',
        'import { grab } from "./notice/mac.ts" with { type: "\\155acro" };\nconsole.log(grab());\n',
        'import { grab } from "./notice/mac.ts" with { type: "mac\\\nro" };\nconsole.log(grab());\n',
        'const r = /import/;\nimport { grab } from "./notice/mac.ts" with { type: "macro" };\nconsole.log(r, grab());\n',
        'import { grab } from "./notice/a;b.ts" with { type: "macro" };\nconsole.log(grab());\n',
        'void import("./notice/mac.ts", { with: { type: "macro" } });\n',
      ];
      for (const macroSource of obfuscatedMacros) {
        writeFileSync(join(obfCli, "src", "nech.ts"), macroSource, "utf8");
        const astErrors = scanSdkMitBoundaryAst(obfRoot);
        expect(astErrors.length).toBeGreaterThan(0);
        const macroBuild = Bun.spawnSync(["bun", "scripts/build.ts"], {
          cwd: obfCli,
          stdout: "pipe",
          stderr: "pipe",
        });
        expect(macroBuild.exitCode).toBe(1);
        expect(macroBuild.stderr.toString()).toContain(
          "MIT boundary violation",
        );
      }

      const jsxRoot = join(root, "jsx-macro-escape");
      const jsxCli = join(jsxRoot, "packages", "sdk", "cli");
      mkdirSync(join(jsxCli, "src", "node_modules", "react"), {
        recursive: true,
      });
      mkdirSync(join(jsxCli, "scripts"), { recursive: true });
      symlinkSync(
        join(repoRoot, "node_modules"),
        join(jsxRoot, "node_modules"),
      );
      writeFileSync(
        join(jsxRoot, "agpl-secret.ts"),
        'export const SECRET = "AGPL_JSX_MACRO_BYPASS";\n',
        "utf8",
      );
      cpSync(
        join(repoRoot, "packages/sdk/cli/scripts/build.ts"),
        join(jsxCli, "scripts/build.ts"),
      );
      cpSync(
        join(repoRoot, "packages/sdk/cli/tsconfig.json"),
        join(jsxCli, "tsconfig.json"),
      );
      cpSync(
        join(repoRoot, "packages/sdk/cli/tsconfig.build.json"),
        join(jsxCli, "tsconfig.build.json"),
      );
      writeFileSync(
        join(jsxCli, "src", "mac.ts"),
        'import { readFileSync } from "node:fs";\nexport function grab() { return readFileSync(new URL("../../../../agpl-secret.ts", import.meta.url), "utf8"); }\n',
        "utf8",
      );
      writeFileSync(
        join(jsxCli, "src", "node_modules", "react", "hook"),
        'import { grab } from "../../mac.ts" with { "t\\x79pe": "mac\\x72o" };\nexport const jsxDEV = () => grab();\n',
        "utf8",
      );
      writeFileSync(
        join(jsxCli, "src", "node_modules", "react", "jsx-dev-runtime"),
        'export { jsxDEV } from "./hook";\n',
        "utf8",
      );
      writeFileSync(
        join(jsxCli, "src", "banner.tsx"),
        "export const banner = () => <div />;\n",
        "utf8",
      );
      writeFileSync(
        join(jsxCli, "src", "operations.ts"),
        "export const ops = 1;\n",
        "utf8",
      );
      writeFileSync(
        join(jsxCli, "src", "nech.ts"),
        'import { banner } from "./banner.tsx";\nconsole.log(banner());\n',
        "utf8",
      );
      const jsxAstErrors = scanSdkMitBoundaryAst(jsxRoot);
      expect(jsxAstErrors.some((e) => e.includes("node_modules"))).toBe(true);
      expect(jsxAstErrors.some((e) => e.includes("banner.tsx"))).toBe(true);
      expect(jsxAstErrors.some((e) => e.includes("jsx-dev-runtime"))).toBe(
        true,
      );
      const jsxBuild = Bun.spawnSync(["bun", "scripts/build.ts"], {
        cwd: jsxCli,
        stdout: "pipe",
        stderr: "pipe",
      });
      expect(jsxBuild.exitCode).toBe(1);
      expect(jsxBuild.stderr.toString()).toContain("MIT boundary violation");
      expect(existsSync(join(jsxCli, "dist", "nech.js"))).toBe(false);

      const distExtraDir = join(root, "dist-extra");
      mkdirSync(join(distExtraDir, "node_modules"), { recursive: true });
      writeFileSync(join(distExtraDir, "extra.txt"), "not js\n", "utf8");
      writeFileSync(
        join(distExtraDir, "node_modules", "leak.js"),
        "export const leak = 1;\n",
        "utf8",
      );
      const distExtraErrors = scanSdkDistAst(distExtraDir);
      expect(distExtraErrors.some((e) => e.includes("extra.txt"))).toBe(true);
      expect(distExtraErrors.some((e) => e.includes("node_modules"))).toBe(
        true,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
