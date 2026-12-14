import { chmodSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";

const packageRoot = realpathSync(resolve(import.meta.dir, ".."));
const srcRoot = realpathSync(join(packageRoot, "src"));
const outDir = join(packageRoot, "dist");

function isInside(base: string, candidate: string): boolean {
  const rel = relative(base, candidate);
  return rel !== "" && !rel.startsWith("..") && !isAbsolute(rel);
}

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
