import { expect, test } from "bun:test";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { scanSdkMitBoundaryAst } from "../tooling/check-imports";

test("[control:b18-sdk-build-guards] the pack smoke and build refuse linked sources and package preloads", () => {
  const repo = resolve(import.meta.dir, "..");
  const root = realpathSync(mkdtempSync("/tmp/nech-sdk-"));
  const cli = join(root, "packages/sdk/cli");
  const dist = join(cli, "dist");
  try {
    symlinkSync(join(repo, "node_modules"), join(root, "node_modules"));
    mkdirSync(join(root, "tooling"));
    for (const file of [
      "sdk-pack-smoke.ts",
      "check-imports.ts",
      "generate-contracts.ts",
    ])
      cpSync(join(repo, "tooling", file), join(root, "tooling", file));
    cpSync(join(repo, "packages/sdk/cli"), cli, {
      recursive: true,
      filter: (_, dest) => dest !== dist,
    });
    expect(scanSdkMitBoundaryAst(root)).toEqual([]);
    function refuse(violation: string, reason: string) {
      expect(scanSdkMitBoundaryAst(root)).toEqual([violation]);
      const pack = Bun.spawnSync(["bun", "tooling/sdk-pack-smoke.ts"], {
        cwd: root,
        env: { ...process.env, NECH_NODE22_BIN: join(root, "no-node") },
      });
      expect(pack.exitCode).toBe(1);
      expect(pack.stderr.toString().trim()).toBe(violation);
      expect(pack.stdout.toString()).toBe("");
      expect(existsSync(dist)).toBe(false);
      const build = Bun.spawnSync(["bun", "scripts/build.ts"], { cwd: cli });
      expect(build.exitCode).toBe(1);
      expect(build.stderr.toString()).toContain(
        "MIT boundary violation: " + reason,
      );
      expect(existsSync(dist)).toBe(false);
      return build.stdout.toString();
    }
    const src = join(cli, "src");
    const source = join(cli, "source");
    renameSync(src, source);
    symlinkSync(source, src);
    refuse("src: symlink", "symlink " + src);
    unlinkSync(src);
    renameSync(source, src);
    const config = join(cli, "bunfig.toml");
    writeFileSync(join(root, "preload.ts"), 'console.log("preload ran")');
    writeFileSync(config, 'preload = ["' + join(root, "preload.ts") + '"]\n');
    expect(
      refuse("bunfig.toml: bunfig.toml forbidden", "bunfig.toml " + config),
    ).toContain("preload ran");
    renameSync(config, join(cli, ".bunfig.toml"));
    expect(scanSdkMitBoundaryAst(root)).toEqual([
      ".bunfig.toml: bunfig.toml forbidden",
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
