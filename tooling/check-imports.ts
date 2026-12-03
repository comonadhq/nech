import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { isRecord } from "@nech/runtime";
import { isGeneratedContractsFresh } from "./generate-contracts";

const REPO_ROOT = resolve(import.meta.dir, "..");
const CONTRACTS_DIR = join(REPO_ROOT, "packages", "contracts");

const EFFECT_REFERENCE_PATTERNS: readonly RegExp[] = [
  /\bfrom\s+["']effect(?:\/[^"']*)?["']/,
  /\bimport\s*\(\s*["']effect(?:\/[^"']*)?["']\s*\)/,
  /\brequire\s*\(\s*["']effect(?:\/[^"']*)?["']\s*\)/,
  /\bimport\s+["']effect(?:\/[^"']*)?["']/,
  /reference\s+types=["']effect(?:\/[^"']*)?["']/,
  /~effect\//,
];

function listCodeFiles(dir: string): readonly string[] {
  const results: string[] = [];
  if (!existsSync(dir)) return results;
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      results.push(...listCodeFiles(full));
      continue;
    }
    if (/\.(?:ts|tsx|mts|cts|js|mjs|cjs)$/.test(entry)) {
      results.push(full);
    }
  }
  return results;
}

export function scanDirectoryForEffectReferences(
  dir: string,
  rootLabel: string = dir,
): readonly string[] {
  const violations: string[] = [];
  for (const file of listCodeFiles(dir)) {
    const content = readFileSync(file, "utf8");
    for (const pattern of EFFECT_REFERENCE_PATTERNS) {
      if (pattern.test(content)) {
        violations.push(
          `${relative(rootLabel, file) || file}: forbidden effect reference (${pattern.source})`,
        );
        break;
      }
    }
  }
  return violations;
}

interface WorkspaceManifest {
  readonly name: string;
  readonly dir: string;
  readonly deps: readonly string[];
}

function readWorkspaceManifests(
  repoRoot: string,
): ReadonlyMap<string, WorkspaceManifest> {
  const manifests = new Map<string, WorkspaceManifest>();
  for (const group of ["packages", "apps"]) {
    const groupDir = join(repoRoot, group);
    if (!existsSync(groupDir)) continue;
    for (const entry of readdirSync(groupDir)) {
      const pkgPath = join(groupDir, entry, "package.json");
      if (!existsSync(pkgPath)) continue;
      const parsed: unknown = JSON.parse(readFileSync(pkgPath, "utf8"));
      if (!isRecord(parsed) || typeof parsed.name !== "string") continue;
      const deps: string[] = [];
      for (const field of [
        "dependencies",
        "optionalDependencies",
        "peerDependencies",
      ]) {
        const table = parsed[field];
        if (!isRecord(table)) continue;
        for (const depName of Object.keys(table)) {
          deps.push(depName);
        }
      }
      manifests.set(parsed.name, {
        name: parsed.name,
        dir: join(groupDir, entry),
        deps,
      });
    }
  }
  return manifests;
}

function checkManifestDependencyClosure(
  packageName: string,
  manifests: ReadonlyMap<string, WorkspaceManifest>,
): readonly string[] {
  const violations: string[] = [];
  const visited = new Set<string>();
  const stack: { readonly name: string; readonly trail: readonly string[] }[] =
    [{ name: packageName, trail: [packageName] }];

  while (stack.length > 0) {
    const current = stack.pop();
    if (current === undefined || visited.has(current.name)) continue;
    visited.add(current.name);
    const manifest = manifests.get(current.name);
    if (manifest === undefined) continue;
    for (const dep of manifest.deps) {
      if (dep === "effect" || dep.startsWith("@effect/")) {
        violations.push(
          `dependency closure ${[...current.trail, dep].join(" -> ")} reaches ${dep}`,
        );
      } else if (manifests.has(dep) && !visited.has(dep)) {
        stack.push({ name: dep, trail: [...current.trail, dep] });
      }
    }
  }
  return violations;
}

export function checkWorkspaceDependencyClosure(
  repoRoot: string,
  packageName: string,
): readonly string[] {
  const manifests = readWorkspaceManifests(repoRoot);
  return checkManifestDependencyClosure(packageName, manifests);
}

export interface ImportBoundaryReport {
  readonly ok: boolean;
  readonly violations: readonly string[];
  readonly scannedSourceFiles: number;
  readonly scannedDeclarationFiles: number;
  readonly bundledOutputBytes: number;
  readonly generatedContractsFresh: boolean;
}

const CLIENT_PACKAGES: readonly string[] = [
  "@nech/contracts",
  "@nech/web",
  "@nech/marketing",
  "@nech/ui",
];

const NO_DIRECT_EFFECT_PACKAGES: readonly string[] = [
  "@nech/api",
  "@nech/worker",
  "@nech/protocols",
];

export async function checkImportBoundary(
  repoRoot: string = REPO_ROOT,
): Promise<ImportBoundaryReport> {
  const violations: string[] = [];
  const manifests = readWorkspaceManifests(repoRoot);

  for (const clientPkg of CLIENT_PACKAGES) {
    const manifest = manifests.get(clientPkg);
    if (manifest === undefined) continue;
    violations.push(...checkManifestDependencyClosure(clientPkg, manifests));
    violations.push(
      ...scanDirectoryForEffectReferences(join(manifest.dir, "src"), repoRoot),
    );
  }

  for (const edgePkg of NO_DIRECT_EFFECT_PACKAGES) {
    const manifest = manifests.get(edgePkg);
    if (manifest === undefined) continue;
    if (
      manifest.deps.some(
        (dep) => dep === "effect" || dep.startsWith("@effect/"),
      )
    ) {
      violations.push(
        `${edgePkg} must not declare direct effect dependencies; keep effect inside domain, application, and runtime`,
      );
    }
    violations.push(
      ...scanDirectoryForEffectReferences(join(manifest.dir, "src"), repoRoot),
    );
  }

  const contractsDir = join(repoRoot, "packages", "contracts");
  const contractsSrcDir = join(contractsDir, "src");
  const scannedSourceFiles = listCodeFiles(contractsSrcDir).length;
  const generatedContractsFresh = isGeneratedContractsFresh(
    join(contractsSrcDir, "contracts.generated.ts"),
  );
  if (!generatedContractsFresh) {
    violations.push(
      "packages/contracts/src/contracts.generated.ts is out of date with ContractBridge",
    );
  }

  const workDir = mkdtempSync(join(tmpdir(), "nech-check-imports-"));
  let scannedDeclarationFiles = 0;
  let bundledOutputBytes = 0;

  try {
    const dtsOutDir = join(workDir, "dts");
    const tmpTsConfig = join(workDir, "tsconfig.contracts.emit.json");
    writeFileSync(
      tmpTsConfig,
      JSON.stringify(
        {
          extends: join(repoRoot, "tsconfig.base.json"),
          compilerOptions: {
            types: [],
            noEmit: false,
            declaration: true,
            emitDeclarationOnly: true,
            outDir: dtsOutDir,
            rootDir: contractsSrcDir,
          },
          include: [join(contractsSrcDir, "**", "*.ts")],
        },
        null,
        2,
      ),
      "utf8",
    );

    const tscProc = Bun.spawnSync(
      ["bunx", "--no-install", "tsc", "-p", tmpTsConfig],
      { cwd: repoRoot, stdout: "pipe", stderr: "pipe" },
    );
    if (tscProc.exitCode !== 0) {
      violations.push(
        `tsc declaration emit failed: ${tscProc.stderr.toString().trim() || tscProc.stdout.toString().trim()}`,
      );
    } else {
      const dtsFiles = listCodeFiles(dtsOutDir);
      scannedDeclarationFiles = dtsFiles.length;
      if (scannedDeclarationFiles === 0) {
        violations.push("tsc declaration emit produced 0 files");
      }
      violations.push(
        ...scanDirectoryForEffectReferences(dtsOutDir, dtsOutDir),
      );
    }

    const clientEntry = join(workDir, "client-entry.ts");
    const bundleOutDir = join(workDir, "bundle");
    writeFileSync(
      clientEntry,
      [
        `import { SEND_MESSAGE_INPUT_JSON_SCHEMA, SEND_MESSAGE_RESPONSE_JSON_SCHEMA, type SendMessageInputDto, type SendMessageResponseDto } from ${JSON.stringify(join(contractsSrcDir, "index.ts"))};`,
        "export function describeContracts(): { inputTitle: string; outputTitle: string; sample: SendMessageInputDto; sampleRes?: SendMessageResponseDto } {",
        '  return { inputTitle: SEND_MESSAGE_INPUT_JSON_SCHEMA.title, outputTitle: SEND_MESSAGE_RESPONSE_JSON_SCHEMA.title, sample: { conversationId: "00000000-0000-0000-0000-000000000000", idempotencyKey: "k", blocks: [{ type: "text", text: "hi" }] } };',
        "}",
      ].join("\n"),
      "utf8",
    );

    const buildResult = await Bun.build({
      entrypoints: [clientEntry],
      outdir: bundleOutDir,
      target: "browser",
      format: "esm",
      minify: false,
    });
    if (!buildResult.success) {
      violations.push(
        `client bundle build failed: ${buildResult.logs.map((l) => l.message).join("; ")}`,
      );
    } else {
      for (const artifact of buildResult.outputs) {
        const text = await artifact.text();
        bundledOutputBytes += Buffer.byteLength(text, "utf8");
      }
      violations.push(
        ...scanDirectoryForEffectReferences(bundleOutDir, bundleOutDir),
      );
    }
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }

  return {
    ok: violations.length === 0,
    violations,
    scannedSourceFiles,
    scannedDeclarationFiles,
    bundledOutputBytes,
    generatedContractsFresh,
  };
}

if (import.meta.main) {
  const report = await checkImportBoundary();
  if (!report.ok) {
    for (const violation of report.violations) {
      console.error(`FAIL check:imports: ${violation}`);
    }
    process.exit(1);
  }
  console.log(
    `PASS check:imports (source=${report.scannedSourceFiles}, dts=${report.scannedDeclarationFiles}, bundleBytes=${report.bundledOutputBytes}, effectImports=0, fresh=${String(report.generatedContractsFresh)}).`,
  );
}

export { CONTRACTS_DIR };
