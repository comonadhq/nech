import {
  chmodSync,
  lstatSync,
  readdirSync,
  readFileSync,
  realpathSync,
} from "node:fs";
import {
  basename,
  dirname,
  isAbsolute,
  join,
  relative,
  resolve,
  sep,
} from "node:path";
import { parseSync } from "oxc-parser";

for (const name of ["src", "scripts"]) {
  const path = join(process.cwd(), name);
  if (lstatSync(path).isSymbolicLink())
    throw new Error("MIT boundary violation: symlink " + path);
}
for (const name of ["bunfig.toml", ".bunfig.toml"]) {
  const path = join(process.cwd(), name);
  if (lstatSync(path, { throwIfNoEntry: false }))
    throw new Error("MIT boundary violation: bunfig.toml " + path);
}

const packageRoot = realpathSync(resolve(import.meta.dir, ".."));
const srcRoot = realpathSync(join(packageRoot, "src"));
const outDir = join(packageRoot, "dist");

const TS_EXTENSIONS = [".ts", ".mts", ".cts"] as const;
const JS_EXTENSIONS = [".js", ".mjs", ".cjs"] as const;
const ALLOWED_SOURCE_EXTENSIONS: readonly string[] = [
  ...TS_EXTENSIONS,
  ...JS_EXTENSIONS,
];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isInside(base: string, candidate: string): boolean {
  const rel = relative(base, candidate);
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

function assertNoForbiddenSegments(filePath: string): void {
  const rel = relative(srcRoot, filePath);
  for (const segment of rel.split(sep)) {
    const lower = segment.toLowerCase();
    if (lower === "node_modules" || lower === "dist") {
      throw new Error(
        `MIT boundary violation: forbidden path segment "${segment}" (${filePath})`,
      );
    }
  }
}

function loaderForPath(filePath: string): Bun.Loader {
  const name = basename(filePath);
  if (TS_EXTENSIONS.some((ext) => name.endsWith(ext))) return "ts";
  if (JS_EXTENSIONS.some((ext) => name.endsWith(ext))) return "js";
  throw new Error(
    `MIT boundary violation: disallowed source file extension (${filePath})`,
  );
}

function assertCleanSourceTree(dir: string): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name);
    const lower = entry.name.toLowerCase();
    if (entry.isSymbolicLink()) {
      throw new Error(
        `MIT boundary violation: symlink not allowed in src (${fullPath})`,
      );
    }
    if (entry.isDirectory()) {
      if (lower === "node_modules" || lower === "dist") {
        throw new Error(
          `MIT boundary violation: forbidden directory "${entry.name}" in src (${fullPath})`,
        );
      }
      assertCleanSourceTree(fullPath);
      continue;
    }
    if (lower === "package.json") {
      throw new Error(
        `MIT boundary violation: nested package.json not allowed in src (${fullPath})`,
      );
    }
    if (!ALLOWED_SOURCE_EXTENSIONS.some((ext) => entry.name.endsWith(ext))) {
      throw new Error(
        `MIT boundary violation: disallowed file in src (${fullPath})`,
      );
    }
  }
}

function unwrapExpression(node: unknown): unknown {
  let current = node;
  while (isRecord(current)) {
    const type = String(current.type);
    if (
      type === "ParenthesizedExpression" ||
      type === "TSAsExpression" ||
      type === "TSTypeAssertion" ||
      type === "TSNonNullExpression" ||
      type === "TSSatisfiesExpression" ||
      type === "TSInstantiationExpression" ||
      type === "ChainExpression"
    ) {
      current = current.expression;
      continue;
    }
    if (
      type === "SequenceExpression" &&
      Array.isArray(current.expressions) &&
      current.expressions.length > 0
    ) {
      current = current.expressions[current.expressions.length - 1];
      continue;
    }
    break;
  }
  return current;
}

function readStaticString(raw: unknown): string | undefined {
  const node = unwrapExpression(raw);
  if (!isRecord(node)) return undefined;
  if (node.type === "Literal" && typeof node.value === "string") {
    return node.value;
  }
  if (
    node.type === "TemplateLiteral" &&
    Array.isArray(node.expressions) &&
    node.expressions.length === 0 &&
    Array.isArray(node.quasis) &&
    node.quasis.length === 1
  ) {
    const first = node.quasis[0];
    if (
      isRecord(first) &&
      isRecord(first.value) &&
      typeof first.value.cooked === "string"
    ) {
      return first.value.cooked;
    }
  }
  return undefined;
}

function memberPropertyName(expr: Record<string, unknown>): string | null {
  if (expr.type !== "MemberExpression" || !isRecord(expr.property)) {
    return null;
  }
  if (expr.computed !== true && expr.property.type === "Identifier") {
    return typeof expr.property.name === "string" ? expr.property.name : null;
  }
  if (expr.computed === true) {
    return readStaticString(expr.property) ?? null;
  }
  return null;
}

function assertValidMitSourceAst(filePath: string, source: string): void {
  const parsed = parseSync(filePath, source);
  if (parsed.errors.length > 0) {
    throw new Error(`MIT boundary violation: parse error in ${filePath}`);
  }
  for (const comment of parsed.comments) {
    if (/^\/\s*<reference\s+(path|types)\s*=/i.test(comment.value)) {
      throw new Error(
        `MIT boundary violation: forbidden reference directive in ${filePath}`,
      );
    }
    if (/@jsxImportSource\b/i.test(comment.value)) {
      throw new Error(
        `MIT boundary violation: forbidden jsxImportSource pragma in ${filePath}`,
      );
    }
  }

  const checkSpecifier = (target: unknown): void => {
    const spec = readStaticString(target);
    if (spec === undefined) {
      throw new Error(
        `MIT boundary violation: non-literal import in ${filePath}`,
      );
    }
    if (spec.startsWith("node:") || /^\.\.?\//.test(spec)) {
      return;
    }
    throw new Error(
      `MIT boundary violation: forbidden import "${spec}" in ${filePath}`,
    );
  };

  const checkedRequireCallees = new Set<object>();
  const walk = (
    node: unknown,
    parent: Readonly<Record<string, unknown>> | null,
    parentKey: string | null,
  ): void => {
    if (Array.isArray(node)) {
      for (const item of node) walk(item, parent, parentKey);
      return;
    }
    if (!isRecord(node)) return;
    if (typeof node.type === "string") {
      if (
        [
          "ImportDeclaration",
          "ExportNamedDeclaration",
          "ExportAllDeclaration",
          "TSImportType",
          "ImportExpression",
        ].includes(node.type) &&
        node.source
      ) {
        checkSpecifier(node.source);
      }
      if (node.type === "ImportAttribute") {
        const value = readStaticString(node.value);
        throw new Error(
          value === "macro"
            ? `MIT boundary violation: forbidden macro import attribute in ${filePath}`
            : `MIT boundary violation: forbidden import attribute in ${filePath}`,
        );
      }
      if (
        node.type === "ImportExpression" &&
        node.options !== null &&
        node.options !== undefined
      ) {
        throw new Error(
          `MIT boundary violation: forbidden dynamic import attributes in ${filePath}`,
        );
      }
      if (node.type === "JSXElement" || node.type === "JSXFragment") {
        throw new Error(
          `MIT boundary violation: forbidden JSX syntax in ${filePath}`,
        );
      }
      if (
        node.type === "TSImportEqualsDeclaration" &&
        isRecord(node.moduleReference) &&
        node.moduleReference.type === "TSExternalModuleReference"
      ) {
        checkSpecifier(node.moduleReference.expression);
      }
      if (
        node.type === "CallExpression" &&
        isRecord(node.callee) &&
        Array.isArray(node.arguments)
      ) {
        const callee = unwrapExpression(node.callee);
        if (isRecord(callee)) {
          const memberName = memberPropertyName(callee);
          if (
            (callee.type === "Identifier" && callee.name === "require") ||
            memberName === "require"
          ) {
            checkedRequireCallees.add(callee);
            checkSpecifier(node.arguments[0]);
          }
          if (
            (callee.type === "Identifier" && callee.name === "createRequire") ||
            memberName === "createRequire"
          ) {
            checkedRequireCallees.add(callee);
            throw new Error(
              `MIT boundary violation: forbidden createRequire in ${filePath}`,
            );
          }
          if (callee.type === "MemberExpression") {
            const targetObject = unwrapExpression(callee.object);
            if (
              isRecord(targetObject) &&
              targetObject.type === "MetaProperty" &&
              memberName === "resolve"
            ) {
              checkSpecifier(node.arguments[0]);
            }
          }
        }
      }
      if (
        node.type === "Identifier" &&
        (node.name === "require" || node.name === "createRequire") &&
        !checkedRequireCallees.has(node)
      ) {
        const isPropertyKey =
          (parent?.type === "Property" &&
            parentKey === "key" &&
            parent.computed !== true) ||
          (parent?.type === "MemberExpression" &&
            parentKey === "property" &&
            parent.computed !== true) ||
          (parent?.type === "MethodDefinition" &&
            parentKey === "key" &&
            parent.computed !== true) ||
          (parent?.type === "PropertyDefinition" &&
            parentKey === "key" &&
            parent.computed !== true) ||
          (parent?.type === "TSPropertySignature" &&
            parentKey === "key" &&
            parent.computed !== true) ||
          parent?.type === "ImportSpecifier" ||
          parent?.type === "ExportSpecifier";
        if (!isPropertyKey) {
          throw new Error(
            `MIT boundary violation: forbidden dynamic require reference "${node.name}" in ${filePath}`,
          );
        }
      }
    }
    for (const [key, value] of Object.entries(node)) {
      if (key === "start" || key === "end" || key === "loc") continue;
      if (typeof value === "object" && value !== null) {
        walk(value, node, key);
      }
    }
  };
  walk(parsed.program, null, null);
}

assertCleanSourceTree(srcRoot);

const mitContainmentPlugin: Bun.BunPlugin = {
  name: "mit-package-containment",
  setup(build) {
    build.onResolve({ filter: /.*/ }, (args) => {
      if (args.path.startsWith("node:")) {
        return { path: args.path, external: true };
      }
      if (!args.importer) {
        const entry = realpathSync(resolve(packageRoot, args.path));
        if (!isInside(srcRoot, entry)) {
          throw new Error(
            `MIT boundary violation: entrypoint ${args.path} resolves outside ${srcRoot}`,
          );
        }
        assertNoForbiddenSegments(entry);
        loaderForPath(entry);
        return { path: entry };
      }
      if (!/^\.\.?\//.test(args.path)) {
        throw new Error(
          `MIT boundary violation: forbidden non-relative import "${args.path}" from ${args.importer}`,
        );
      }
      const resolved = realpathSync(
        Bun.resolveSync(args.path, dirname(args.importer)),
      );
      if (!isInside(srcRoot, resolved)) {
        throw new Error(
          `MIT boundary violation: ${args.path} imported from ${args.importer} resolves outside ${srcRoot} (${resolved})`,
        );
      }
      assertNoForbiddenSegments(resolved);
      loaderForPath(resolved);
      return { path: resolved };
    });
    build.onLoad({ filter: /.*/ }, (args) => {
      const real = realpathSync(args.path);
      if (!isInside(srcRoot, real)) {
        throw new Error(
          `MIT boundary violation: loaded file ${args.path} resolves outside ${srcRoot} (${real})`,
        );
      }
      assertNoForbiddenSegments(real);
      const loader = loaderForPath(real);
      const contents = readFileSync(real, "utf8");
      assertValidMitSourceAst(real, contents);
      return { contents, loader };
    });
  },
};

const result = await Bun.build({
  entrypoints: [join(srcRoot, "nech.ts"), join(srcRoot, "operations.ts")],
  outdir: outDir,
  target: "node",
  format: "esm",
  plugins: [mitContainmentPlugin],
});

if (!result.success) {
  for (const log of result.logs) {
    process.stderr.write(`${log.message}\n`);
  }
  process.exit(1);
}

const tsc = Bun.spawnSync(
  ["bunx", "--no-install", "tsc", "-p", "tsconfig.build.json"],
  {
    cwd: packageRoot,
    stdout: "inherit",
    stderr: "inherit",
  },
);
if (tsc.exitCode !== 0) {
  process.exit(tsc.exitCode ?? 1);
}

chmodSync(join(outDir, "nech.js"), 0o755);
