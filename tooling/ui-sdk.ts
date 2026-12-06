import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { renderDesignTokensCss } from "@nech/design-tokens";
import { parseSync } from "oxc-parser";

const REPO_ROOT = resolve(import.meta.dir, "..");

const FORBIDDEN_LEGACY_PACKAGES: readonly string[] = [
  "radix-ui",
  "cmdk",
  "sonner",
  "tw-animate-css",
];

const FORBIDDEN_LEGACY_PREFIXES: readonly string[] = [
  "@radix-ui/",
  "@headlessui/",
  "@base-ui/",
];

const FORBIDDEN_BARE_TAGS: ReadonlySet<string> = new Set([
  "button",
  "select",
  "textarea",
  "dialog",
  "label",
]);

const FORBIDDEN_INTERACTIVE_ROLES: ReadonlySet<string> = new Set([
  "alertdialog",
  "button",
  "checkbox",
  "combobox",
  "dialog",
  "listbox",
  "menu",
  "menubar",
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "option",
  "radio",
  "radiogroup",
  "slider",
  "spinbutton",
  "switch",
  "tab",
  "tablist",
  "tabpanel",
  "tree",
  "treeitem",
]);

const REACT_FACTORY_NAMES: ReadonlySet<string> = new Set([
  "createElement",
  "jsx",
  "jsxs",
  "jsxDEV",
  "_jsx",
  "_jsxs",
  "_jsxDEV",
]);

const NON_UI_APPS: ReadonlySet<string> = new Set(["api", "worker"]);

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isExactPinnedVersion(version: string): boolean {
  return /^[0-9]+\.[0-9]+\.[0-9]+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(
    version.trim(),
  );
}

function isForbiddenLegacySpecifier(specifier: string): boolean {
  if (FORBIDDEN_LEGACY_PACKAGES.includes(specifier)) return true;
  return FORBIDDEN_LEGACY_PREFIXES.some((prefix) =>
    specifier.startsWith(prefix),
  );
}

function listFilesByExtension(dir: string, pattern: RegExp): readonly string[] {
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
      results.push(...listFilesByExtension(full, pattern));
      continue;
    }
    if (pattern.test(entry)) {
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
  if (node.type === "JSXExpressionContainer") {
    return readStaticString(node.expression);
  }
  return undefined;
}

function readJsxAttrName(attr: unknown): string | undefined {
  if (!isRecord(attr) || attr.type !== "JSXAttribute") return undefined;
  if (isRecord(attr.name) && attr.name.type === "JSXIdentifier") {
    return typeof attr.name.name === "string" ? attr.name.name : undefined;
  }
  return undefined;
}

function readObjectPropKey(prop: unknown): string | undefined {
  if (!isRecord(prop) || prop.type !== "Property" || prop.computed === true) {
    return undefined;
  }
  if (isRecord(prop.key)) {
    if (prop.key.type === "Identifier" && typeof prop.key.name === "string") {
      return prop.key.name;
    }
    if (prop.key.type === "Literal" && typeof prop.key.value === "string") {
      return prop.key.value;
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

export interface UiSourceScanOptions {
  readonly allowDirectUiSdkImports: boolean;
  readonly isDesignTokensPackage?: boolean | undefined;
}

export interface UiSourceScanResult {
  readonly violations: readonly string[];
  readonly uiSdkImportCount: number;
}

export function scanUiSdkSourceFile(
  filePath: string,
  content: string,
  options: UiSourceScanOptions,
): UiSourceScanResult {
  const violations: string[] = [];
  let uiSdkImportCount = 0;

  const parsed = parseSync(filePath, content);
  if (parsed.errors.length > 0) {
    const first = parsed.errors[0];
    violations.push(
      `${filePath}: parse error (fail-closed): ${first?.message ?? "invalid syntax"}`,
    );
    return { violations, uiSdkImportCount };
  }

  const reactFactoryIdentifiers = new Set<string>(REACT_FACTORY_NAMES);
  const reactNamespaces = new Set<string>(["React"]);

  const checkImportSpecifier = (specifier: string, context: string): void => {
    if (specifier === "@ui-sdk/core/web.css") {
      violations.push(
        `${filePath}: forbidden @ui-sdk/core/web.css import (${context})`,
      );
    }
    if (isForbiddenLegacySpecifier(specifier)) {
      violations.push(
        `${filePath}: forbidden legacy UI import "${specifier}" (${context})`,
      );
    }
    if (
      specifier === "@ui-sdk/core" ||
      specifier.startsWith("@ui-sdk/core/") ||
      specifier === "@ui-sdk/react" ||
      specifier.startsWith("@ui-sdk/react/")
    ) {
      uiSdkImportCount += 1;
      if (!options.allowDirectUiSdkImports) {
        violations.push(
          `${filePath}: direct "${specifier}" import outside packages/ui; import primitives from @nech/ui`,
        );
      }
    }
    if (
      options.isDesignTokensPackage === true &&
      (specifier === "react" ||
        specifier.startsWith("react/") ||
        specifier === "react-dom" ||
        specifier.startsWith("react-dom/"))
    ) {
      violations.push(
        `${filePath}: packages/design-tokens must stay decoupled from "${specifier}"`,
      );
    }
  };

  walkAst(parsed.program, (node) => {
    if (
      node.type === "ImportDeclaration" &&
      isRecord(node.source) &&
      typeof node.source.value === "string"
    ) {
      const source = node.source.value;
      checkImportSpecifier(source, "import");
      if (
        (source === "react" ||
          source === "react/jsx-runtime" ||
          source === "react/jsx-dev-runtime") &&
        Array.isArray(node.specifiers)
      ) {
        for (const spec of node.specifiers) {
          if (!isRecord(spec) || !isRecord(spec.local)) continue;
          const localName =
            typeof spec.local.name === "string" ? spec.local.name : undefined;
          if (localName === undefined) continue;
          if (
            spec.type === "ImportNamespaceSpecifier" ||
            spec.type === "ImportDefaultSpecifier"
          ) {
            reactNamespaces.add(localName);
          } else if (
            spec.type === "ImportSpecifier" &&
            isRecord(spec.imported) &&
            typeof spec.imported.name === "string" &&
            REACT_FACTORY_NAMES.has(spec.imported.name)
          ) {
            reactFactoryIdentifiers.add(localName);
          }
        }
      }
      return;
    }

    if (
      (node.type === "ExportNamedDeclaration" ||
        node.type === "ExportAllDeclaration") &&
      isRecord(node.source) &&
      typeof node.source.value === "string"
    ) {
      checkImportSpecifier(node.source.value, "re-export");
      return;
    }

    if (node.type === "TSImportType") {
      const specifier = readStaticString(node.source);
      if (specifier !== undefined) {
        checkImportSpecifier(specifier, "type import");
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
        checkImportSpecifier(specifier, "import-equals");
      }
      return;
    }

    if (node.type === "ImportExpression") {
      const specifier = readStaticString(node.source);
      if (specifier === undefined) {
        violations.push(
          `${filePath}: non-literal dynamic import() is forbidden in UI sources`,
        );
      } else {
        checkImportSpecifier(specifier, "dynamic import");
      }
      return;
    }

    if (node.type === "VariableDeclarator" && isRecord(node.init)) {
      const isReactNamespaceInit =
        (node.init.type === "Identifier" &&
          typeof node.init.name === "string" &&
          reactNamespaces.has(node.init.name)) ||
        (node.init.type === "CallExpression" &&
          isRecord(node.init.callee) &&
          node.init.callee.type === "Identifier" &&
          node.init.callee.name === "require" &&
          Array.isArray(node.init.arguments) &&
          node.init.arguments.length > 0 &&
          (readStaticString(node.init.arguments[0]) === "react" ||
            readStaticString(node.init.arguments[0]) === "react/jsx-runtime" ||
            readStaticString(node.init.arguments[0]) ===
              "react/jsx-dev-runtime"));

      if (isReactNamespaceInit && isRecord(node.id)) {
        if (node.id.type === "Identifier" && typeof node.id.name === "string") {
          reactNamespaces.add(node.id.name);
        } else if (
          node.id.type === "ObjectPattern" &&
          Array.isArray(node.id.properties)
        ) {
          for (const prop of node.id.properties) {
            if (!isRecord(prop) || prop.type !== "Property") continue;
            const keyName = readObjectPropKey(prop);
            if (
              keyName !== undefined &&
              REACT_FACTORY_NAMES.has(keyName) &&
              isRecord(prop.value) &&
              prop.value.type === "Identifier" &&
              typeof prop.value.name === "string"
            ) {
              reactFactoryIdentifiers.add(prop.value.name);
            }
          }
        }
      } else if (
        node.init.type === "MemberExpression" &&
        isRecord(node.init.object) &&
        node.init.object.type === "Identifier" &&
        typeof node.init.object.name === "string" &&
        reactNamespaces.has(node.init.object.name) &&
        isRecord(node.id) &&
        node.id.type === "Identifier" &&
        typeof node.id.name === "string"
      ) {
        const propName =
          node.init.computed === true
            ? readStaticString(node.init.property)
            : isRecord(node.init.property) &&
                node.init.property.type === "Identifier" &&
                typeof node.init.property.name === "string"
              ? node.init.property.name
              : undefined;
        if (propName !== undefined && REACT_FACTORY_NAMES.has(propName)) {
          reactFactoryIdentifiers.add(node.id.name);
        }
      }
    }

    if (
      options.isDesignTokensPackage === true &&
      node.type === "MemberExpression" &&
      isRecord(node.object) &&
      node.object.type === "Identifier" &&
      (node.object.name === "window" || node.object.name === "document")
    ) {
      violations.push(
        `${filePath}: packages/design-tokens must not access DOM global "${node.object.name}"`,
      );
      return;
    }

    if (node.type === "JSXOpeningElement" && isRecord(node.name)) {
      const attrs = Array.isArray(node.attributes) ? node.attributes : [];
      if (
        node.name.type === "JSXIdentifier" &&
        typeof node.name.name === "string"
      ) {
        const tag = node.name.name;
        if (FORBIDDEN_BARE_TAGS.has(tag)) {
          violations.push(
            `${filePath}: bare HTML control <${tag}> forbidden; use @nech/ui primitive`,
          );
        } else if (tag === "input") {
          let isHidden = false;
          for (const attr of attrs) {
            if (isRecord(attr) && attr.type === "JSXSpreadAttribute") {
              isHidden = false;
              continue;
            }
            if (readJsxAttrName(attr) === "type" && isRecord(attr)) {
              const typeVal = readStaticString(attr.value);
              isHidden = typeVal === "hidden";
            }
          }
          if (!isHidden) {
            violations.push(
              `${filePath}: bare HTML control <input> forbidden (except type="hidden"); use @nech/ui Input`,
            );
          }
        }
      }

      for (const attr of attrs) {
        const attrName = readJsxAttrName(attr);
        if (attrName === "asChild") {
          violations.push(
            `${filePath}: forbidden Radix-style asChild prop; use UI SDK render prop`,
          );
        } else if (attrName === "role" && isRecord(attr)) {
          const roleVal = readStaticString(attr.value);
          if (
            roleVal !== undefined &&
            FORBIDDEN_INTERACTIVE_ROLES.has(roleVal)
          ) {
            violations.push(
              `${filePath}: hand-rolled interactive ARIA role="${roleVal}" forbidden; use @nech/ui primitive`,
            );
          }
        }
      }
      return;
    }

    if (node.type === "CallExpression" && isRecord(node.callee)) {
      const args = Array.isArray(node.arguments) ? node.arguments : [];
      if (
        node.callee.type === "Identifier" &&
        node.callee.name === "require" &&
        args.length > 0
      ) {
        const spec = readStaticString(args[0]);
        if (spec !== undefined) {
          checkImportSpecifier(spec, "require");
        }
        return;
      }

      let isElementFactory = false;
      if (
        node.callee.type === "Identifier" &&
        typeof node.callee.name === "string" &&
        reactFactoryIdentifiers.has(node.callee.name)
      ) {
        isElementFactory = true;
      } else if (
        node.callee.type === "MemberExpression" &&
        isRecord(node.callee.object) &&
        node.callee.object.type === "Identifier" &&
        typeof node.callee.object.name === "string" &&
        reactNamespaces.has(node.callee.object.name)
      ) {
        const propName =
          node.callee.computed === true
            ? readStaticString(node.callee.property)
            : isRecord(node.callee.property) &&
                node.callee.property.type === "Identifier" &&
                typeof node.callee.property.name === "string"
              ? node.callee.property.name
              : undefined;
        if (propName !== undefined && REACT_FACTORY_NAMES.has(propName)) {
          isElementFactory = true;
        }
      }

      if (!isElementFactory || args.length === 0) return;

      const tagArg = readStaticString(args[0]);
      const propsArg = args[1];
      let hasHiddenType = false;

      if (
        isRecord(propsArg) &&
        propsArg.type === "ObjectExpression" &&
        Array.isArray(propsArg.properties)
      ) {
        for (const prop of propsArg.properties) {
          const key = readObjectPropKey(prop);
          if (key === undefined || !isRecord(prop)) continue;
          if (key === "asChild") {
            violations.push(
              `${filePath}: forbidden asChild prop in element factory call`,
            );
          } else if (key === "role") {
            const roleVal = readStaticString(prop.value);
            if (
              roleVal !== undefined &&
              FORBIDDEN_INTERACTIVE_ROLES.has(roleVal)
            ) {
              violations.push(
                `${filePath}: hand-rolled interactive ARIA role="${roleVal}" in element factory call`,
              );
            }
          } else if (key === "type") {
            if (readStaticString(prop.value) === "hidden") {
              hasHiddenType = true;
            }
          }
        }
      }

      if (tagArg !== undefined) {
        if (FORBIDDEN_BARE_TAGS.has(tagArg)) {
          violations.push(
            `${filePath}: element factory bypass for <${tagArg}> forbidden; use @nech/ui primitive`,
          );
        } else if (tagArg === "input" && !hasHiddenType) {
          violations.push(
            `${filePath}: element factory bypass for <input> forbidden; use @nech/ui Input`,
          );
        }
      }
    }
  });

  return { violations, uiSdkImportCount };
}

function stripCssComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

export function scanUiCssFile(
  filePath: string,
  content: string,
): readonly string[] {
  const violations: string[] = [];
  const stripped = stripCssComments(content);

  if (
    /@import\s+(?:url\(\s*)?["']@ui-sdk\/core\/web\.css["']\s*\)?/.test(
      stripped,
    )
  ) {
    violations.push(
      `${filePath}: forbidden @import "@ui-sdk/core/web.css"; keep Tailwind v4 styles cleanly layered`,
    );
  }

  const tailwindMatch =
    /@import\s+(?:url\(\s*)?["']tailwindcss["']\s*\)?(?:\s+[^;]+)?\s*;/.exec(
      stripped,
    );
  if (tailwindMatch !== null) {
    const layerMatch = /@layer\s+ui-sdk\s*;/.exec(stripped);
    if (layerMatch === null || layerMatch.index > tailwindMatch.index) {
      violations.push(
        `${filePath}: @layer ui-sdk; must appear before @import "tailwindcss";`,
      );
    }
  }

  return violations;
}

function collectManifestDeps(
  parsed: Readonly<Record<string, unknown>>,
): readonly [string, string][] {
  const entries: [string, string][] = [];
  for (const field of [
    "dependencies",
    "devDependencies",
    "peerDependencies",
    "optionalDependencies",
  ]) {
    const table = parsed[field];
    if (!isRecord(table)) continue;
    for (const [dep, version] of Object.entries(table)) {
      if (typeof version === "string") {
        entries.push([dep, version]);
      }
    }
  }
  return entries;
}

export function checkUiSdkManifests(repoRoot: string): readonly string[] {
  const violations: string[] = [];
  const rootPkgPath = join(repoRoot, "package.json");
  if (!existsSync(rootPkgPath)) {
    return ["root package.json not found"];
  }

  const rootPkg: unknown = JSON.parse(readFileSync(rootPkgPath, "utf8"));
  if (!isRecord(rootPkg)) {
    return ["root package.json is not a JSON object"];
  }

  const catalog =
    isRecord(rootPkg.workspaces) && isRecord(rootPkg.workspaces.catalog)
      ? rootPkg.workspaces.catalog
      : undefined;

  for (const requiredPkg of ["@ui-sdk/core", "@ui-sdk/react"]) {
    const pinned = catalog?.[requiredPkg];
    if (typeof pinned !== "string" || !isExactPinnedVersion(pinned)) {
      violations.push(
        `root workspaces.catalog must pin ${requiredPkg} to an exact version`,
      );
    }
  }

  if (catalog !== undefined) {
    for (const dep of Object.keys(catalog)) {
      if (isForbiddenLegacySpecifier(dep)) {
        violations.push(
          `root workspaces.catalog contains forbidden legacy UI package "${dep}"`,
        );
      }
    }
  }

  for (const [dep] of collectManifestDeps(rootPkg)) {
    if (isForbiddenLegacySpecifier(dep)) {
      violations.push(
        `root package.json contains forbidden legacy UI package "${dep}"`,
      );
    }
    if (dep === "@ui-sdk/core" || dep === "@ui-sdk/react") {
      violations.push(
        `root package.json must not declare "${dep}" directly; keep it only in packages/ui`,
      );
    }
  }

  let foundUiPackage = false;
  for (const group of ["packages", "apps"]) {
    const groupDir = join(repoRoot, group);
    if (!existsSync(groupDir)) continue;
    for (const entry of readdirSync(groupDir)) {
      const pkgPath = join(groupDir, entry, "package.json");
      if (!existsSync(pkgPath)) continue;
      const relPkgPath = relative(repoRoot, pkgPath);
      const parsed: unknown = JSON.parse(readFileSync(pkgPath, "utf8"));
      if (!isRecord(parsed)) {
        violations.push(`${relPkgPath}: package.json must be a JSON object`);
        continue;
      }
      const isUiPackage = group === "packages" && entry === "ui";
      if (isUiPackage) foundUiPackage = true;

      const deps = collectManifestDeps(parsed);
      for (const [dep, version] of deps) {
        if (isForbiddenLegacySpecifier(dep)) {
          violations.push(
            `${relPkgPath}: forbidden legacy UI dependency "${dep}"`,
          );
        }
        if (dep === "@ui-sdk/core" || dep === "@ui-sdk/react") {
          if (!isUiPackage) {
            violations.push(
              `${relPkgPath}: "${dep}" may only be declared in packages/ui/package.json`,
            );
          } else if (version !== "catalog:") {
            violations.push(
              `${relPkgPath}: "${dep}" must use "catalog:" (received "${version}")`,
            );
          }
        }
      }

      if (isUiPackage) {
        const runtimeDeps = isRecord(parsed.dependencies)
          ? parsed.dependencies
          : {};
        for (const requiredPkg of ["@ui-sdk/core", "@ui-sdk/react"]) {
          if (runtimeDeps[requiredPkg] !== "catalog:") {
            violations.push(
              `${relPkgPath}: dependencies.${requiredPkg} must be "catalog:"`,
            );
          }
        }
      }
    }
  }

  if (!foundUiPackage) {
    violations.push("packages/ui/package.json not found");
  }

  return violations;
}

export interface UiSdkGateReport {
  readonly ok: boolean;
  readonly violations: readonly string[];
  readonly scannedSourceFiles: number;
  readonly scannedCssFiles: number;
  readonly uiSdkImportsInComponents: number;
  readonly designTokensCssFresh: boolean;
}

export function checkUiSdkGate(repoRoot: string = REPO_ROOT): UiSdkGateReport {
  const violations: string[] = [...checkUiSdkManifests(repoRoot)];
  let scannedSourceFiles = 0;
  let scannedCssFiles = 0;
  let uiSdkImportsInComponents = 0;

  const codeExt = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;
  const cssExt = /\.css$/;

  const scanDirs: {
    readonly dir: string;
    readonly allowDirectUiSdkImports: boolean;
    readonly isDesignTokensPackage?: boolean;
    readonly isUiComponents?: boolean;
  }[] = [
    {
      dir: join(repoRoot, "packages", "ui", "src"),
      allowDirectUiSdkImports: true,
      isUiComponents: true,
    },
    {
      dir: join(repoRoot, "packages", "design-tokens", "src"),
      allowDirectUiSdkImports: false,
      isDesignTokensPackage: true,
    },
  ];

  const appsDir = join(repoRoot, "apps");
  if (existsSync(appsDir)) {
    for (const entry of readdirSync(appsDir)) {
      if (NON_UI_APPS.has(entry)) continue;
      const appSrcDir = join(appsDir, entry, "src");
      if (existsSync(appSrcDir)) {
        scanDirs.push({
          dir: appSrcDir,
          allowDirectUiSdkImports: false,
        });
      }
    }
  }

  for (const target of scanDirs) {
    for (const file of listFilesByExtension(target.dir, codeExt)) {
      scannedSourceFiles += 1;
      const rel = relative(repoRoot, file) || file;
      const res = scanUiSdkSourceFile(rel, readFileSync(file, "utf8"), {
        allowDirectUiSdkImports: target.allowDirectUiSdkImports,
        isDesignTokensPackage: target.isDesignTokensPackage,
      });
      violations.push(...res.violations);
      if (target.isUiComponents === true) {
        uiSdkImportsInComponents += res.uiSdkImportCount;
      }
    }

    for (const cssFile of listFilesByExtension(target.dir, cssExt)) {
      scannedCssFiles += 1;
      const rel = relative(repoRoot, cssFile) || cssFile;
      violations.push(...scanUiCssFile(rel, readFileSync(cssFile, "utf8")));
    }
  }

  if (uiSdkImportsInComponents === 0) {
    violations.push(
      "packages/ui/src must import primitives from @ui-sdk/react or @ui-sdk/core",
    );
  }

  const tokensCssPath = join(
    repoRoot,
    "packages",
    "design-tokens",
    "src",
    "tokens.generated.css",
  );
  let designTokensCssFresh = false;
  if (!existsSync(tokensCssPath)) {
    violations.push(
      "packages/design-tokens/src/tokens.generated.css is missing; run bun run tokens:generate",
    );
  } else {
    const actualCss = readFileSync(tokensCssPath, "utf8");
    const expectedCss = renderDesignTokensCss();
    designTokensCssFresh = actualCss === expectedCss;
    if (!designTokensCssFresh) {
      violations.push(
        "packages/design-tokens/src/tokens.generated.css drifted from designTokens; run bun run tokens:generate",
      );
    }
  }

  return {
    ok: violations.length === 0,
    violations,
    scannedSourceFiles,
    scannedCssFiles,
    uiSdkImportsInComponents,
    designTokensCssFresh,
  };
}

if (import.meta.main) {
  const report = checkUiSdkGate();
  if (!report.ok) {
    for (const violation of report.violations) {
      console.error(`FAIL check:ui-sdk: ${violation}`);
    }
    process.exit(1);
  }
  console.log(
    `PASS check:ui-sdk (source=${report.scannedSourceFiles}, css=${report.scannedCssFiles}, uiSdkImports=${report.uiSdkImportsInComponents}, tokensFresh=${String(report.designTokensCssFresh)}).`,
  );
}
