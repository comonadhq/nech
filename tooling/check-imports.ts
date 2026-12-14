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
import { dirname, join, relative, resolve } from "node:path";
import { isRecord } from "@nech/runtime";
import { parseSync } from "oxc-parser";
import { isGeneratedContractsFresh } from "./generate-contracts";

const REPO_ROOT = resolve(import.meta.dir, "..");
const CONTRACTS_DIR = join(REPO_ROOT, "packages", "contracts");

const EFFECT_REFERENCE_PATTERNS: readonly RegExp[] = [
  /\bfrom\s+["']effect(?:\/[^"']*)?["']/,
  /\bfrom\s+["']@effect\/[^"']*["']/,
  /\bimport\s*\(\s*["'](?:effect|@effect\/)[^"']*["']\s*\)/,
  /\brequire\s*\(\s*["'](?:effect|@effect\/)[^"']*["']\s*\)/,
  /\bimport\s+["'](?:effect|@effect\/)[^"']*["']/,
  /reference\s+types=["'](?:effect|@effect\/)[^"']*["']/,
  /~effect\//,
];

const FORBIDDEN_DB_AND_SERVER_PACKAGES: readonly string[] = [
  "postgres",
  "drizzle-orm",
  "pg",
  "@nech/db",
  "@nech/runtime",
  "@nech/application",
  "@nech/domain",
  "@nech/auth",
  "@nech/protocols",
];

const FORBIDDEN_SERVER_PACKAGE_DIRS: readonly string[] = [
  "packages/db",
  "packages/runtime",
  "packages/application",
  "packages/domain",
  "packages/auth",
  "packages/protocols",
];

const BUILD_OUTPUT_FORBIDDEN_PATTERNS: readonly RegExp[] = [
  ...EFFECT_REFERENCE_PATTERNS,
  /\bfrom\s+["'](?:postgres|drizzle-orm|pg|@nech\/db|@nech\/runtime|@nech\/application|@nech\/domain|@nech\/auth|@nech\/protocols)(?:\/[^"']*)?["']/,
  /\brequire\s*\(\s*["'](?:postgres|drizzle-orm|pg|@nech\/db|@nech\/runtime|@nech\/application|@nech\/domain|@nech\/auth|@nech\/protocols)(?:\/[^"']*)?["']\s*\)/,
  /node_modules\/(?:effect|postgres|drizzle-orm)\//,
  /packages\/(?:db|runtime|application|domain)\/src\//,
];

function isEffectSpecifier(specifier: string): boolean {
  return (
    specifier === "effect" ||
    specifier.startsWith("effect/") ||
    specifier.startsWith("@effect/") ||
    specifier.includes("~effect/")
  );
}

function isForbiddenDbOrServerSpecifier(specifier: string): boolean {
  return FORBIDDEN_DB_AND_SERVER_PACKAGES.some(
    (pkg) => specifier === pkg || specifier.startsWith(`${pkg}/`),
  );
}

function listCodeFiles(dir: string): readonly string[] {
  const results: string[] = [];
  if (!existsSync(dir)) return results;
  for (const entry of readdirSync(dir)) {
    if (
      entry === "node_modules" ||
      entry === ".next" ||
      entry === "dist" ||
      entry === ".turbo"
    ) {
      continue;
    }
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      results.push(...listCodeFiles(full));
      continue;
    }
    if (/\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/.test(entry)) {
      results.push(full);
    }
  }
  return results;
}

function listBuildJsFiles(dir: string): readonly string[] {
  const results: string[] = [];
  if (!existsSync(dir)) return results;
  for (const entry of readdirSync(dir)) {
    if (entry === "cache" || entry === "trace") continue;
    const full = join(dir, entry);
    const stat = statSync(full);
    if (stat.isDirectory()) {
      results.push(...listBuildJsFiles(full));
      continue;
    }
    if (/\.(?:js|mjs|cjs)$/.test(entry)) {
      results.push(full);
    }
  }
  return results;
}

function readStaticString(node: unknown): string | undefined {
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

function walkAst(
  node: unknown,
  visit: (current: Readonly<Record<string, unknown>>) => void,
): void {
  if (Array.isArray(node)) {
    for (const item of node) {
      walkAst(item, visit);
    }
    return;
  }
  if (!isRecord(node)) return;
  if (typeof node.type === "string") {
    visit(node);
  }
  for (const [key, value] of Object.entries(node)) {
    if (key === "start" || key === "end" || key === "loc") continue;
    if (typeof value === "object" && value !== null) {
      walkAst(value, visit);
    }
  }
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

export function scanClientSourceTreeAst(
  dir: string,
  repoRoot: string,
  options: { readonly forbidDbAndServer: boolean },
): readonly string[] {
  const violations: string[] = [];
  for (const file of listCodeFiles(dir)) {
    const rel = relative(repoRoot, file) || file;
    const content = readFileSync(file, "utf8");

    if (/reference\s+types=["'](?:effect|@effect\/)[^"']*["']/.test(content)) {
      violations.push(`${rel}: forbidden triple-slash effect type reference`);
    }

    const parsed = parseSync(rel, content);
    if (parsed.errors.length > 0) {
      const first = parsed.errors[0];
      violations.push(
        `${rel}: parse error (fail-closed): ${first?.message ?? "invalid syntax"}`,
      );
      continue;
    }

    const checkSpecifier = (specifier: string, kind: string): void => {
      if (isEffectSpecifier(specifier)) {
        violations.push(`${rel}: forbidden effect ${kind} "${specifier}"`);
        return;
      }
      if (
        options.forbidDbAndServer &&
        isForbiddenDbOrServerSpecifier(specifier)
      ) {
        violations.push(
          `${rel}: forbidden direct DB or server-core ${kind} "${specifier}"`,
        );
        return;
      }
      if (
        options.forbidDbAndServer &&
        (specifier.startsWith(".") || specifier.startsWith("/"))
      ) {
        const resolved = resolve(dirname(file), specifier);
        const relTarget = relative(repoRoot, resolved).replace(/\\/g, "/");
        for (const forbiddenDir of FORBIDDEN_SERVER_PACKAGE_DIRS) {
          if (
            relTarget === forbiddenDir ||
            relTarget.startsWith(`${forbiddenDir}/`)
          ) {
            violations.push(
              `${rel}: relative ${kind} "${specifier}" resolves into forbidden server package "${forbiddenDir}"`,
            );
            break;
          }
        }
      }
    };

    walkAst(parsed.program, (node) => {
      if (
        (node.type === "ImportDeclaration" ||
          node.type === "ExportNamedDeclaration" ||
          node.type === "ExportAllDeclaration") &&
        isRecord(node.source) &&
        typeof node.source.value === "string"
      ) {
        checkSpecifier(node.source.value, "import");
        return;
      }

      if (node.type === "TSImportType") {
        const specifier = readStaticString(node.source);
        if (specifier !== undefined) {
          checkSpecifier(specifier, "type import");
        }
        return;
      }

      if (
        node.type === "TSImportEqualsDeclaration" &&
        isRecord(node.moduleReference) &&
        node.moduleReference.type === "TSExternalModuleReference"
      ) {
        const specifier = readStaticString(node.moduleReference.expression);
        if (specifier !== undefined) {
          checkSpecifier(specifier, "import-equals");
        }
        return;
      }

      if (node.type === "ImportExpression") {
        const specifier = readStaticString(node.source);
        if (specifier === undefined) {
          if (options.forbidDbAndServer) {
            violations.push(
              `${rel}: non-literal dynamic import() is forbidden in web/client packages`,
            );
          }
        } else {
          checkSpecifier(specifier, "dynamic import");
        }
        return;
      }

      if (
        node.type === "CallExpression" &&
        isRecord(node.callee) &&
        node.callee.type === "Identifier" &&
        node.callee.name === "require" &&
        Array.isArray(node.arguments) &&
        node.arguments.length > 0
      ) {
        const specifier = readStaticString(node.arguments[0]);
        if (specifier === undefined) {
          if (options.forbidDbAndServer) {
            violations.push(
              `${rel}: non-literal require() is forbidden in web/client packages`,
            );
          }
        } else {
          checkSpecifier(specifier, "require");
        }
      }
    });
  }
  return violations;
}

export function scanNextBuildOutputs(
  webDir: string,
  repoRoot: string = webDir,
): { readonly scannedFiles: number; readonly violations: readonly string[] } {
  const nextDir = join(webDir, ".next");
  if (!existsSync(nextDir)) {
    return { scannedFiles: 0, violations: [] };
  }
  const files = [
    ...listBuildJsFiles(join(nextDir, "static")),
    ...listBuildJsFiles(join(nextDir, "server")),
  ];
  const violations: string[] = [];
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    for (const pattern of BUILD_OUTPUT_FORBIDDEN_PATTERNS) {
      if (pattern.test(text)) {
        violations.push(
          `${relative(repoRoot, file) || file}: forbidden effect or direct DB reference in Next build output (${pattern.source})`,
        );
        break;
      }
    }
  }
  return { scannedFiles: files.length, violations };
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
  options: { readonly forbidDbAndServer: boolean },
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
      if (isEffectSpecifier(dep)) {
        violations.push(
          `dependency closure ${[...current.trail, dep].join(" -> ")} reaches ${dep}`,
        );
      } else if (
        options.forbidDbAndServer &&
        isForbiddenDbOrServerSpecifier(dep)
      ) {
        violations.push(
          `dependency closure ${[...current.trail, dep].join(" -> ")} reaches forbidden DB/server package ${dep}`,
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
  forbidDbAndServer: boolean = true,
): readonly string[] {
  const manifests = readWorkspaceManifests(repoRoot);
  return checkManifestDependencyClosure(packageName, manifests, {
    forbidDbAndServer,
  });
}

export interface ImportBoundaryReport {
  readonly ok: boolean;
  readonly violations: readonly string[];
  readonly scannedSourceFiles: number;
  readonly scannedDeclarationFiles: number;
  readonly scannedWebBuildFiles: number;
  readonly bundledOutputBytes: number;
  readonly generatedContractsFresh: boolean;
}

const CLIENT_PACKAGES: readonly string[] = [
  "@nech/contracts",
  "@nech/design-tokens",
  "@nech/ui",
  "@nech/app",
  "@nech/web",
];

const NO_DIRECT_EFFECT_PACKAGES: readonly string[] = [
  "@nech/api",
  "@nech/worker",
  "@nech/protocols",
];

const SERVER_EGRESS_GUARDED_PACKAGES: readonly string[] = [
  "@nech/auth",
  "@nech/domain",
  "@nech/application",
  "@nech/db",
  "@nech/protocols",
  "@nech/runtime",
  "@nech/api",
  "@nech/worker",
];

const ALLOWED_PINNED_EGRESS_MODULE = "packages/runtime/src/egress.ts";

interface SingleReaderSourceRule {
  readonly reader: string;
  readonly fn: string;
  readonly table: string;
  readonly drizzleTable: string;
  readonly column: string | null;
}

const SINGLE_READER_SOURCE_RULES: readonly SingleReaderSourceRule[] = [
  {
    reader: "packages/db/src/knowledge.ts",
    fn: "read_knowledge_response_sources_in_tx",
    table: "knowledge_responses",
    drizzleTable: "knowledgeResponses",
    column: "sources",
  },
  {
    reader: "packages/db/src/memory.ts",
    fn: "read_memory_version_sources_in_tx",
    table: "memory_versions",
    drizzleTable: "memoryVersions",
    column: "sources",
  },
  {
    reader: "packages/db/src/handoffs.ts",
    fn: "read_handoff_memories_in_tx",
    table: "handoff_memories",
    drizzleTable: "handoffMemories",
    column: null,
  },
] as const;

const DRIZZLE_SCHEMA_FILES = new Set<string>([
  "packages/db/src/schema/workspaces.ts",
  "packages/db/src/index.ts",
]);

const EGRESS_ONLY_NETWORK_SPECIFIERS: readonly string[] = [
  "node:dns",
  "dns",
  "node:https",
  "https",
  "node:http",
  "http",
  "node:tls",
  "tls",
];

function isEgressOnlyNetworkSpecifier(specifier: string): boolean {
  return EGRESS_ONLY_NETWORK_SPECIFIERS.some(
    (entry) => specifier === entry || specifier.startsWith(`${entry}/`),
  );
}

function isUndiciSpecifier(specifier: string): boolean {
  return specifier === "undici" || specifier.startsWith("undici/");
}

export function scanServerEgressBoundaryAst(
  dir: string,
  repoRoot: string,
): readonly string[] {
  const violations: string[] = [];
  for (const file of listCodeFiles(dir)) {
    const rel = (relative(repoRoot, file) || file).replace(/\\/g, "/");
    const isPinnedEgressFile = rel === ALLOWED_PINNED_EGRESS_MODULE;
    const content = readFileSync(file, "utf8");
    const parsed = parseSync(rel, content);
    if (parsed.errors.length > 0) {
      const first = parsed.errors[0];
      violations.push(
        `${rel}: parse error (fail-closed): ${first?.message ?? "invalid syntax"}`,
      );
      continue;
    }

    const checkEgressImport = (specifier: string, kind: string): void => {
      if (isUndiciSpecifier(specifier)) {
        violations.push(
          `${rel}: forbidden outbound client ${kind} "${specifier}" (use @nech/runtime pinned egress)`,
        );
        return;
      }
      if (!isPinnedEgressFile && isEgressOnlyNetworkSpecifier(specifier)) {
        violations.push(
          `${rel}: forbidden direct network ${kind} "${specifier}" outside ${ALLOWED_PINNED_EGRESS_MODULE}`,
        );
      }
    };

    walkAst(parsed.program, (node) => {
      if (
        (node.type === "ImportDeclaration" ||
          node.type === "ExportNamedDeclaration" ||
          node.type === "ExportAllDeclaration") &&
        isRecord(node.source) &&
        typeof node.source.value === "string"
      ) {
        checkEgressImport(node.source.value, "import");
        return;
      }
      if (
        node.type === "TSImportEqualsDeclaration" &&
        isRecord(node.moduleReference) &&
        node.moduleReference.type === "TSExternalModuleReference"
      ) {
        const specifier = readStaticString(node.moduleReference.expression);
        if (specifier !== undefined) {
          checkEgressImport(specifier, "import-equals");
        }
        return;
      }
      if (node.type === "ImportExpression") {
        const specifier = readStaticString(node.source);
        if (specifier === undefined) {
          violations.push(
            `${rel}: non-literal dynamic import() is forbidden in server packages`,
          );
        } else {
          checkEgressImport(specifier, "dynamic import");
        }
        return;
      }
      if (node.type === "CallExpression" && isRecord(node.callee)) {
        if (
          node.callee.type === "Identifier" &&
          node.callee.name === "require" &&
          Array.isArray(node.arguments) &&
          node.arguments.length > 0
        ) {
          const specifier = readStaticString(node.arguments[0]);
          if (specifier === undefined) {
            violations.push(
              `${rel}: non-literal require() is forbidden in server packages`,
            );
          } else {
            checkEgressImport(specifier, "require");
          }
          return;
        }
        if (node.callee.type === "Identifier" && node.callee.name === "fetch") {
          violations.push(
            `${rel}: forbidden bare fetch() call in server package (use @nech/runtime pinned egress)`,
          );
          return;
        }
        if (
          node.callee.type === "MemberExpression" &&
          isRecord(node.callee.object) &&
          node.callee.object.type === "Identifier" &&
          node.callee.object.name === "globalThis" &&
          isRecord(node.callee.property) &&
          ((node.callee.property.type === "Identifier" &&
            node.callee.property.name === "fetch") ||
            readStaticString(node.callee.property) === "fetch")
        ) {
          violations.push(
            `${rel}: forbidden globalThis.fetch() call in server package (use @nech/runtime pinned egress)`,
          );
        }
      }
    });
  }
  return violations;
}

export function scanSingleReaderSourcesBoundaryAst(
  dir: string,
  repoRoot: string,
): readonly string[] {
  const violations: string[] = [];
  for (const file of listCodeFiles(dir)) {
    const rel = (relative(repoRoot, file) || file).replace(/\\/g, "/");
    const activeRules = SINGLE_READER_SOURCE_RULES.filter(
      (rule) => rel !== rule.reader,
    );
    if (activeRules.length === 0) continue;
    const isSchemaDeclarationFile = DRIZZLE_SCHEMA_FILES.has(rel);
    const content = readFileSync(file, "utf8");
    const parsed = parseSync(rel, content);
    if (parsed.errors.length > 0) {
      const first = parsed.errors[0];
      violations.push(
        `${rel}: parse error (fail-closed): ${first?.message ?? "invalid syntax"}`,
      );
      continue;
    }

    const flaggedRules = new Set<string>();
    const recordViolation = (
      rule: SingleReaderSourceRule,
      detail: string,
    ): void => {
      if (flaggedRules.has(rule.table)) return;
      flaggedRules.add(rule.table);
      const target =
        rule.column !== null ? `${rule.table}.${rule.column}` : rule.table;
      violations.push(
        `${rel}: forbidden raw ${target} access outside ${rule.reader} (${detail})`,
      );
    };

    const matchSqlText = (text: string, kind: "literal" | "template"): void => {
      for (const rule of activeRules) {
        if (flaggedRules.has(rule.table)) continue;
        if (text.includes(rule.fn)) {
          recordViolation(rule, `${rule.fn} ${kind}`);
          continue;
        }
        const tablePattern = new RegExp(`\\b${rule.table}\\b`, "i");
        if (!tablePattern.test(text)) continue;
        if (rule.column !== null) {
          const colPattern = new RegExp(`\\b${rule.column}\\b`, "i");
          if (colPattern.test(text)) {
            recordViolation(
              rule,
              `direct SQL ${kind} read of ${rule.table}.${rule.column}`,
            );
          }
        } else if (!isSchemaDeclarationFile) {
          recordViolation(rule, `direct SQL ${kind} read of ${rule.table}`);
        }
      }
    };

    walkAst(parsed.program, (node) => {
      if (node.type === "Identifier" && typeof node.name === "string") {
        for (const rule of activeRules) {
          if (flaggedRules.has(rule.table)) continue;
          if (node.name === rule.fn) {
            recordViolation(rule, `${rule.fn} identifier`);
            continue;
          }
          if (
            rule.column === null &&
            !isSchemaDeclarationFile &&
            node.name === rule.drizzleTable
          ) {
            recordViolation(rule, `${rule.drizzleTable} table reference`);
          }
        }
        return;
      }
      if (node.type === "Literal" && typeof node.value === "string") {
        matchSqlText(node.value, "literal");
        return;
      }
      if (node.type === "TemplateLiteral" && Array.isArray(node.quasis)) {
        const joined = node.quasis
          .map((q) =>
            isRecord(q) &&
            isRecord(q.value) &&
            typeof q.value.cooked === "string"
              ? q.value.cooked
              : "",
          )
          .join(" ");
        matchSqlText(joined, "template");
        return;
      }
      if (
        node.type === "MemberExpression" &&
        isRecord(node.object) &&
        isRecord(node.property)
      ) {
        for (const rule of activeRules) {
          if (flaggedRules.has(rule.table)) continue;
          const isTableObj =
            (node.object.type === "Identifier" &&
              node.object.name === rule.drizzleTable) ||
            (node.object.type === "MemberExpression" &&
              isRecord(node.object.property) &&
              node.object.property.type === "Identifier" &&
              node.object.property.name === rule.drizzleTable);
          if (!isTableObj) continue;
          if (rule.column === null) {
            if (!isSchemaDeclarationFile) {
              recordViolation(rule, `${rule.drizzleTable} column reference`);
            }
            continue;
          }
          const isColumnProp =
            (node.property.type === "Identifier" &&
              node.property.name === rule.column) ||
            readStaticString(node.property) === rule.column;
          if (isColumnProp) {
            recordViolation(
              rule,
              `${rule.drizzleTable}.${rule.column} column reference`,
            );
          }
        }
      }
    });
  }
  return violations;
}

export async function checkImportBoundary(
  repoRoot: string = REPO_ROOT,
  options?: { readonly requireWebBuild?: boolean | undefined },
): Promise<ImportBoundaryReport> {
  const violations: string[] = [];
  const manifests = readWorkspaceManifests(repoRoot);

  for (const clientPkg of CLIENT_PACKAGES) {
    const manifest = manifests.get(clientPkg);
    if (manifest === undefined) continue;
    violations.push(
      ...checkManifestDependencyClosure(clientPkg, manifests, {
        forbidDbAndServer: true,
      }),
    );
    violations.push(
      ...scanClientSourceTreeAst(join(manifest.dir, "src"), repoRoot, {
        forbidDbAndServer: true,
      }),
    );
  }

  for (const edgePkg of NO_DIRECT_EFFECT_PACKAGES) {
    const manifest = manifests.get(edgePkg);
    if (manifest === undefined) continue;
    if (manifest.deps.some((dep) => isEffectSpecifier(dep))) {
      violations.push(
        `${edgePkg} must not declare direct effect dependencies; keep effect inside domain, application, and runtime`,
      );
    }
    violations.push(
      ...scanClientSourceTreeAst(join(manifest.dir, "src"), repoRoot, {
        forbidDbAndServer: false,
      }),
    );
  }

  for (const serverPkg of SERVER_EGRESS_GUARDED_PACKAGES) {
    const manifest = manifests.get(serverPkg);
    if (manifest === undefined) continue;
    violations.push(
      ...scanServerEgressBoundaryAst(join(manifest.dir, "src"), repoRoot),
    );
    violations.push(
      ...scanSingleReaderSourcesBoundaryAst(
        join(manifest.dir, "src"),
        repoRoot,
      ),
    );
  }

  let scannedWebBuildFiles = 0;
  for (const nextAppPkg of ["@nech/app", "@nech/web"] as const) {
    const appManifest = manifests.get(nextAppPkg);
    if (appManifest === undefined) continue;
    const nextScan = scanNextBuildOutputs(appManifest.dir, repoRoot);
    scannedWebBuildFiles += nextScan.scannedFiles;
    violations.push(...nextScan.violations);
    if (
      nextAppPkg === "@nech/app" &&
      options?.requireWebBuild === true &&
      nextScan.scannedFiles === 0
    ) {
      violations.push(
        "apps/app/.next build output is missing; run bun run build before --require-web-build",
      );
    }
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
        `import { SEND_MESSAGE_INPUT_JSON_SCHEMA, SEND_MESSAGE_RESPONSE_JSON_SCHEMA, WORKSPACE_SHELL_RESPONSE_JSON_SCHEMA, type SendMessageInputDto, type SendMessageResponseDto, type WorkspaceShellResponseDto } from ${JSON.stringify(join(contractsSrcDir, "index.ts"))};`,
        "export function describeContracts(): { inputTitle: string; outputTitle: string; shellTitle: string; sample: SendMessageInputDto; sampleRes?: SendMessageResponseDto; sampleShell?: WorkspaceShellResponseDto } {",
        '  return { inputTitle: SEND_MESSAGE_INPUT_JSON_SCHEMA.title, outputTitle: SEND_MESSAGE_RESPONSE_JSON_SCHEMA.title, shellTitle: WORKSPACE_SHELL_RESPONSE_JSON_SCHEMA.title, sample: { conversationId: "00000000-0000-0000-0000-000000000000", idempotencyKey: "k", blocks: [{ type: "text", text: "hi" }] } };',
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
    scannedWebBuildFiles,
    bundledOutputBytes,
    generatedContractsFresh,
  };
}

if (import.meta.main) {
  const requireWebBuild = Bun.argv.includes("--require-web-build");
  const report = await checkImportBoundary(REPO_ROOT, { requireWebBuild });
  if (!report.ok) {
    for (const violation of report.violations) {
      console.error(`FAIL check:imports: ${violation}`);
    }
    process.exit(1);
  }
  console.log(
    `PASS check:imports (source=${report.scannedSourceFiles}, dts=${report.scannedDeclarationFiles}, webBuild=${report.scannedWebBuildFiles}, bundleBytes=${report.bundledOutputBytes}, effectImports=0, dbImports=0, fresh=${String(report.generatedContractsFresh)}).`,
  );
}

export { CONTRACTS_DIR };
