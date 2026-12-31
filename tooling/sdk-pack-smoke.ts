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
  equal(CLI_OPERATIONS.length, 108);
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
  const sandboxProbe = join(project, "probe.mjs");
  const sandboxId = "a1234567-1111-4222-8333-444444444444";
  const sample = "nech_sbx_" + "x".repeat(43);
  writeFileSync(
    sandboxProbe,
    `
    process.env.NECH_WORKSPACE_ID="${sandboxId}";
    process.env.NECH_TOKEN="fixture";
    process.env.NECH_API_URL="https://api.example.test";
    process.env.HOME=process.cwd();
    globalThis.fetch=async(url,init)=>{
      const expected="/v1/connection-credentials/sandbox";
      if((url.pathname==="/v1/inbox"||url.pathname==="/v1/inbox/wait")&&url.searchParams.get("groupPrefix")==="ops")
        return Response.json({changed:false,timedOut:true,items:[],hasMore:false,nextCursor:"9"});
  if(url.pathname==="/v1/workspace-shell"&&url.searchParams.get("groupPrefix")==="ops")return Response.json({channels:[{conversationId:"${sandboxId}",groupPath:"ops/billing",archivedAt:null}]});
 if(url.pathname==="/v1/channels"&&JSON.parse(init.body).groupPath==="ops/billing")return Response.json({groupPath:"ops/billing"},{status:201});
      if(url.pathname===expected&&init.method==="POST")return Response.json({token:"${sample}"},{status:201});
      if(url.pathname===expected&&init.method==="GET")return Response.json({items:[]});
      if(url.pathname===expected+"/${sandboxId}"&&init.method==="DELETE")return Response.json({credentialId:"${sandboxId}"});
      throw Error("Unexpected sandbox request");
    };
  `,
  );
  for (const runtime of [node, "bun"]) {
    const cli = (...args: string[]): string =>
      run(project, runtime, [
        runtime === node ? "--import" : "--preload",
        sandboxProbe,
        main,
        ...args,
      ]);
    for (const args of [
      ["wait", "--timeout", "0"],
      ["inbox", "poll"],
    ]) {
      match(
        cli(...args, "--prefix", "ops"),
        /Next: nech wait --after 9 --prefix ops$/,
      );
    }
    const sandbox = (...args: string[]) => cli("sandbox", ...args);
    deepStrictEqual(
      JSON.parse(
        cli(
          "channels",
          "create",
          "--slug",
          "invoices",
          "--name",
          "Invoices",
          "--group",
          "ops/billing",
          "--json",
        ),
      ),
      { groupPath: "ops/billing" },
    );
    equal(
      JSON.parse(cli("channels", "list", "--prefix", "ops", "--json"))
        .channels[0].conversationId,
      sandboxId,
    );
    equal(
      sandbox(
        "mint",
        "--channel-prefix",
        "ops",
        "--scope",
        "messages:read",
        "--format",
        "env",
      ),
      "NECH_URL=https://api.example.test\nNECH_TOKEN=" + sample,
    );
    equal(
      sandbox(
        "mint",
        "--conversation",
        sandboxId,
        "--scope",
        "messages:read",
        "--format",
        "env",
      ),
      "NECH_URL=https://api.example.test\nNECH_TOKEN=" + sample,
    );
    deepStrictEqual(JSON.parse(sandbox("list", "--json")), { items: [] });
    deepStrictEqual(JSON.parse(sandbox("revoke", sandboxId, "--json")), {
      credentialId: sandboxId,
    });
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
