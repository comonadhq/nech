import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { builtinModules } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { expect, test } from "bun:test";
import { parseSync, Visitor } from "oxc-parser";

const ROOT = resolve(import.meta.dir, "..");
const RUNTIME = join(ROOT, "packages/runtime/src");
const NODE_MODULES = new Set(builtinModules);

const isOfBun = (name: string): boolean =>
  name === "bun" || name.startsWith("bun:");
const isOfNode = (name: string): boolean =>
  name.startsWith("node:") || NODE_MODULES.has(name);

function importsThatStay(path: string, text: string): readonly string[] {
  const names: string[] = [];
  const addValue = (value: unknown): void => {
    if (typeof value === "string") names.push(value);
  };
  new Visitor({
    ImportDeclaration: ({ importKind, source }) => {
      if (importKind !== "type") addValue(source.value);
    },
    ExportNamedDeclaration: ({ exportKind, source }) => {
      if (exportKind !== "type") addValue(source?.value);
    },
    ExportAllDeclaration: ({ exportKind, source }) => {
      if (exportKind !== "type") addValue(source.value);
    },
    ImportExpression: ({ source }) => {
      if (source.type === "Literal") addValue(source.value);
    },
    CallExpression: ({ callee, arguments: [first] }) => {
      if (
        callee.type === "Identifier" &&
        callee.name === "require" &&
        first?.type === "Literal"
      )
        addValue(first.value);
    },
  }).visit(parseSync(path, text).program);
  return names;
}

async function filesBehind(entries: readonly string[]) {
  const files = new Set(entries);
  const ofBun: string[] = [];
  for (const file of files) {
    for (const name of importsThatStay(file, await Bun.file(file).text())) {
      if (isOfBun(name)) ofBun.push(`${relative(ROOT, file)}: ${name}`);
      else if (!isOfNode(name)) {
        const target = Bun.resolveSync(name, dirname(file));
        if (!target.includes("/node_modules/") && /\.[cm]?tsx?$/.test(target))
          files.add(target);
      }
    }
  }
  return { files, ofBun };
}

const filesIn = (folder: string): readonly string[] =>
  readdirSync(folder)
    .filter((name) => name.endsWith(".ts"))
    .map((name) => join(folder, name));

test("[control:worker-node-imports] no file behind a task of the worker imports a module of Bun, because the worker runs on Node", async () => {
  const { files, ofBun } = await filesBehind([
    join(ROOT, "apps/worker/trigger.config.ts"),
    ...filesIn(join(ROOT, "apps/worker/src")),
  ]);
  for (const path of ["index.ts", "runtime.ts", "picture-maker.ts"])
    expect(files).toContain(join(RUNTIME, path));
  expect(ofBun).toEqual([]);
});

test("[control:worker-node-imports-seen] the search finds each import that stays in a bundle, also one with only types", async () => {
  const child = await filesBehind([join(RUNTIME, "picture-child.ts")]);
  expect(child.ofBun).toEqual([
    "packages/runtime/src/process-limits.ts: bun:ffi",
  ]);
  const folder = mkdtempSync(join(tmpdir(), "nech-imports-"));
  try {
    const kept = [
      'import { type A } from "./last";',
      'import "./last";',
      'export * from "./last";',
      'export { type A } from "./last";',
      'const a = await import("./last");',
      'const a = require("./last");',
    ];
    const dropped = [
      'import type { A } from "./last";',
      'export type { A } from "./last";',
      "",
    ];
    writeFileSync(join(folder, "last.ts"), 'import { $ } from "bun";');
    for (const [line, count] of [
      ...kept.map((text) => [text, 1] as const),
      ...dropped.map((text) => [text, 0] as const),
    ]) {
      const first = join(folder, "first.ts");
      writeFileSync(first, line);
      const { ofBun } = await filesBehind([first]);
      expect([line, ofBun.length]).toEqual([line, count]);
    }
  } finally {
    rmSync(folder, { recursive: true });
  }
});
