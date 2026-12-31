import { deepStrictEqual, equal, match } from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { isRecord } from "@nech/runtime";
import { scanSdkDistAst, scanSdkMitBoundaryAst } from "./check-imports";

const root = resolve(import.meta.dir, "..");
const violations = scanSdkMitBoundaryAst(root);
if (violations.length) {
  console.error(violations.join("\n"));
  process.exit(1);
}
const { CLI_OPERATIONS } = await import("../packages/sdk/cli/src/operations");
const cli = join(root, "packages/sdk/cli");
const node = Bun.which(process.env.NECH_NODE22_BIN ?? "node");
const version = node ? Bun.spawnSync([node, "--version"]) : null;
if (
  !node ||
  !version ||
  version.exitCode !== 0 ||
  !/^v22\.22\.\d+$/.test(version.stdout.toString().trim())
) {
  console.error(
    "Node 22.22 is required for the pack smoke. Set NECH_NODE22_BIN.",
  );
  process.exit(1);
}
const bin = dirname(node);
const env = { ...process.env, PATH: bin + ":" + process.env.PATH };
function run(cwd: string, cmd: string, args: string[]) {
  return execFileSync(cmd, args, { cwd, env, encoding: "utf8" }).trim();
}
const temp = mkdtempSync(join(tmpdir(), "nech-pack-"));
try {
  run(root, "bun", ["run", "--cwd", "packages/sdk/cli", "build"]);
  const tarball = join(temp, "cli.tgz");
  run(cli, "bun", ["pm", "pack", "--filename", tarball]);
  const inventory = run(temp, "tar", ["-tzf", tarball]).split("\n").sort();
  deepStrictEqual(
    inventory,
    [
      "package/package.json",
      "package/LICENSE",
      "package/README.md",
      "package/dist/nech.js",
      "package/dist/operations.js",
      "package/dist/operations.d.ts",
    ].sort(),
  );
  run(temp, "tar", ["-xzpf", tarball]);
  const pkg = join(temp, "package");
  const dist = join(pkg, "dist");
  const main = join(dist, "nech.js");
  match(readFileSync(main, "utf8"), /^#!\/usr\/bin\/env node\n/);
  equal(statSync(main).mode & 0o777, 0o755);
  const manifest: unknown = JSON.parse(
    readFileSync(join(pkg, "package.json"), "utf8"),
  );
  if (!isRecord(manifest)) throw new Error("Invalid package manifest");
  equal(manifest.license, "MIT");
  equal(CLI_OPERATIONS.length, 102);
  for (const key of [
    "dependencies",
    "optionalDependencies",
    "peerDependencies",
    "bundledDependencies",
    "bundleDependencies",
    "devDependencies",
  ])
    equal(Object.hasOwn(manifest, key), false);
  deepStrictEqual(manifest.bin, { nech: "./dist/nech.js" });
  deepStrictEqual(manifest.exports, {
    "./operations": {
      types: "./dist/operations.d.ts",
      default: "./dist/operations.js",
    },
  });
  deepStrictEqual(scanSdkDistAst(dist), []);
  const project = join(temp, "consumer");
  mkdirSync(project);
  writeFileSync(join(project, "package.json"), '{"private":true}');
  run(project, node, [
    join(bin, "npm"),
    "install",
    "--offline",
    "--no-audit",
    "--no-fund",
    tarball,
  ]);
  const executable = join(project, "node_modules/.bin/nech");
  equal(run(project, executable, ["--version"]), "0.1.0");
  match(run(project, executable, ["--help"]), /whoami/);
  const probe =
    'import {CLI_OPERATIONS} from "@nech/cli/operations"; console.log(JSON.stringify(CLI_OPERATIONS))';
  for (const runtime of [node, "bun"]) {
    const output = run(project, runtime, [
      ...(runtime === node ? ["--input-type=module"] : []),
      "-e",
      probe,
    ]);
    deepStrictEqual(JSON.parse(output), CLI_OPERATIONS);
  }
  console.log(
    "[control:b16-cli-pack]",
    version.stdout.toString().trim(),
    inventory.length,
    "files,",
    CLI_OPERATIONS.length,
    "operations, Node and Bun passed",
  );
} finally {
  rmSync(temp, { recursive: true, force: true });
}
