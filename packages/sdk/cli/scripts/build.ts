import { chmodSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";

const packageRoot = realpathSync(resolve(import.meta.dir, ".."));
const srcRoot = realpathSync(join(packageRoot, "src"));
const outDir = join(packageRoot, "dist");

function isInside(base: string, candidate: string): boolean {
  const rel = relative(base, candidate);
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

function assertCleanSourceTree(dir: string): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const fullPath = join(dir, entry.name);
    if (entry.isSymbolicLink()) {
      throw new Error(
        `MIT boundary violation: symlink not allowed in src (${fullPath})`,
      );
    }
    if (entry.isDirectory()) {
      assertCleanSourceTree(fullPath);
      continue;
    }
    if (entry.name.toLowerCase() === "package.json") {
      throw new Error(
        `MIT boundary violation: nested package.json not allowed in src (${fullPath})`,
      );
    }
  }
}

function stripCommentsPreservingStrings(source: string): string {
  let out = "";
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === "/" && next === "/") {
      i += 2;
      while (i < source.length && source[i] !== "\n" && source[i] !== "\r") {
        i += 1;
      }
      out += " ";
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      while (
        i + 1 < source.length &&
        !(source[i] === "*" && source[i + 1] === "/")
      ) {
        i += 1;
      }
      i += 2;
      out += " ";
      continue;
    }
    if (ch === "'" || ch === '"' || ch === "`") {
      const quote = ch;
      out += ch;
      i += 1;
      while (i < source.length) {
        const current = source[i];
        out += current;
        i += 1;
        if (current === "\\" && i < source.length) {
          out += source[i];
          i += 1;
        } else if (current === quote) {
          break;
        }
      }
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function decodeUnicodeEscapes(text: string): string {
  return text
    .replace(/\\u\{([0-9a-fA-F]+)\}/g, (_, hex: string) =>
      String.fromCodePoint(Number.parseInt(hex, 16)),
    )
    .replace(/\\u([0-9a-fA-F]{4})/g, (_, hex: string) =>
      String.fromCharCode(Number.parseInt(hex, 16)),
    );
}

function assertNoMacroImportAttributes(filePath: string, source: string): void {
  const normalized = decodeUnicodeEscapes(
    stripCommentsPreservingStrings(source),
  );
  const pattern =
    /\b(?:import|export)\b[^;]*?\b(?:with|assert)\s*\{[^}]*(?:\btype|["']type["'])\s*:\s*["']macro["']/gs;
  if (pattern.test(normalized)) {
    throw new Error(
      `MIT boundary violation: forbidden macro import attribute in ${filePath}`,
    );
  }
  const dynamicPattern =
    /\bimport\s*\([^)]*,\s*\{[^}]*(?:\b(?:with|assert)|["'](?:with|assert)["'])\s*:\s*\{[^}]*(?:\btype|["']type["'])\s*:\s*["']macro["']/gs;
  if (dynamicPattern.test(normalized)) {
    throw new Error(
      `MIT boundary violation: forbidden dynamic macro import in ${filePath}`,
    );
  }
}

function loaderForPath(filePath: string): Bun.Loader {
  const lower = filePath.toLowerCase();
  if (lower.endsWith(".tsx")) return "tsx";
  if (lower.endsWith(".jsx")) return "jsx";
  if (
    lower.endsWith(".js") ||
    lower.endsWith(".mjs") ||
    lower.endsWith(".cjs")
  ) {
    return "js";
  }
  return "ts";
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
        return { path: entry };
      }
      const resolved = realpathSync(
        Bun.resolveSync(args.path, dirname(args.importer)),
      );
      if (!isInside(srcRoot, resolved)) {
        throw new Error(
          `MIT boundary violation: ${args.path} imported from ${args.importer} resolves outside ${srcRoot} (${resolved})`,
        );
      }
      return { path: resolved };
    });
    build.onLoad({ filter: /.*/ }, (args) => {
      const real = realpathSync(args.path);
      if (!isInside(srcRoot, real)) {
        throw new Error(
          `MIT boundary violation: loaded file ${args.path} resolves outside ${srcRoot} (${real})`,
        );
      }
      const contents = readFileSync(real, "utf8");
      assertNoMacroImportAttributes(real, contents);
      return { contents, loader: loaderForPath(real) };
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
