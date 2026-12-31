import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { designTokens, renderDesignTokensCss } from "@nech/design-tokens";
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
  "details",
  "summary",
  "progress",
  "meter",
]);

const FORBIDDEN_APP_STATUS_ROLES: ReadonlySet<string> = new Set([
  "alert",
  "status",
]);

const NATIVE_INTERACTIVE_HTML_TAGS: ReadonlySet<string> = new Set([
  "audio",
  "button",
  "details",
  "dialog",
  "iframe",
  "input",
  "label",
  "meter",
  "optgroup",
  "option",
  "progress",
  "select",
  "summary",
  "textarea",
  "video",
]);

function isNonInteractiveHtmlTag(tag: string, hasHref = false): boolean {
  if ((tag === "a" || tag === "area") && hasHref) return false;
  return (
    /^[a-z][a-z0-9-]*$/.test(tag) && !NATIVE_INTERACTIVE_HTML_TAGS.has(tag)
  );
}

const FORBIDDEN_STATIC_TAG_HANDLERS: ReadonlySet<string> = new Set([
  "onClick",
  "onDoubleClick",
  "onKeyDown",
  "onKeyUp",
  "onPointerDown",
  "onMouseDown",
  "onClickCapture",
  "onKeyDownCapture",
  "onKeyUpCapture",
  "onPointerDownCapture",
  "onMouseDownCapture",
]);

const CLASS_HELPER_NAMES: ReadonlySet<string> = new Set([
  "cn",
  "cva",
  "clsx",
  "twMerge",
]);

function toKebabCase(value: string): string {
  return value.replace(/[A-Z]/g, (match) => `-${match.toLowerCase()}`);
}

export type TokenCatalog = ReadonlySet<string>;
export type OptionalTokenCatalog = TokenCatalog | undefined;

export interface TokenViolation {
  readonly filePath: string;
  readonly tokenClass: string;
  readonly message: string;
}

export type TokenViolationList = readonly TokenViolation[];
export type RepoRoot = string | undefined;

export const ALLOWED_DESIGN_COLOR_TOKENS: TokenCatalog = new Set(
  Object.keys(designTokens.color).map(toKebabCase),
);

const CSS_COLOR_KEYWORDS: ReadonlySet<string> = new Set([
  "transparent",
  "current",
  "inherit",
]);

const NON_COLOR_BG_VALUES: ReadonlySet<string> = new Set([
  "none",
  "auto",
  "cover",
  "contain",
  "fixed",
  "local",
  "scroll",
  "top",
  "bottom",
  "left",
  "right",
  "center",
  "left-top",
  "left-bottom",
  "right-top",
  "right-bottom",
  "top-left",
  "top-right",
  "bottom-left",
  "bottom-right",
  "repeat",
  "no-repeat",
  "repeat-x",
  "repeat-y",
  "repeat-round",
  "repeat-space",
  "origin-border",
  "origin-padding",
  "origin-content",
  "clip-border",
  "clip-padding",
  "clip-content",
  "clip-text",
  "radial",
  "conic",
  "blend-normal",
  "blend-multiply",
  "blend-screen",
  "blend-overlay",
  "blend-darken",
  "blend-lighten",
  "blend-color-dodge",
  "blend-color-burn",
  "blend-hard-light",
  "blend-soft-light",
  "blend-difference",
  "blend-exclusion",
  "blend-hue",
  "blend-saturation",
  "blend-color",
  "blend-luminosity",
]);

const GRADIENT_INTERPOLATION_MOD =
  "(?:\\/(?:srgb|hsl|oklab|oklch|longer|shorter|increasing|decreasing))?";

const NON_COLOR_BG_PATTERNS: readonly RegExp[] = [
  new RegExp(
    `^linear-(?:to-(?:t|tr|r|br|b|bl|l|tl)|-?[0-9]+|\\[[^\\]]+\\])${GRADIENT_INTERPOLATION_MOD}$`,
  ),
  /^gradient-to-(?:t|tr|r|br|b|bl|l|tl)$/,
  new RegExp(`^radial(?:-\\[[^\\]]+\\])?${GRADIENT_INTERPOLATION_MOD}$`),
  new RegExp(
    `^conic(?:--?[0-9]+|-\\[[^\\]]+\\])?${GRADIENT_INTERPOLATION_MOD}$`,
  ),
  /^(?:position|size)-(?:\[[^\]]+\]|\(--[^)]+\))$/,
];

const NON_COLOR_TEXT_SIZE_RE =
  /^(?:xs|sm|base|lg|xl|[2-9]xl)(?:\/(?:none|tight|snug|normal|relaxed|loose|[0-9]+(?:\.[0-9]+)?|\[[^\]]+\]))?$/;

const NON_COLOR_TEXT_SHADOW_RE =
  /^shadow-(?:2xs|xs|sm|md|lg|none|initial|\[[^\]]+\]|\(--[^)]+\))$/;

const NON_NEGATIVE_INT_RE = /^[0-9]+$/;

const NON_COLOR_BORDER_SPACING_RE =
  /^spacing-(?:[xy]-)?(?:[0-9]+(?:\.[0-9]+)?|px|\[[^\]]+\]|\(--[^)]+\))$/;

const NON_COLOR_OUTLINE_OFFSET_RE =
  /^offset-(?:[0-9]+|\[[^\]]+\]|\(--[^)]+\))$/;

type ColorUtilityPrefix = "bg" | "text" | "border" | "outline";

interface ParsedColorUtility {
  readonly prefix: ColorUtilityPrefix;
  readonly directional: boolean;
  readonly rawValue: string;
}

const DIRECTIONAL_BORDER_RE = /^border-(?:t|r|b|l|x|y|s|e|bs|be)-(.+)$/;
const PLAIN_COLOR_UTILITY_RE = /^(bg|text|border|outline)-(.+)$/;

function parseColorUtility(cleaned: string): ParsedColorUtility | undefined {
  const directionalMatch = DIRECTIONAL_BORDER_RE.exec(cleaned);
  if (directionalMatch !== null && directionalMatch[1] !== undefined) {
    return {
      prefix: "border",
      directional: true,
      rawValue: directionalMatch[1],
    };
  }
  const plainMatch = PLAIN_COLOR_UTILITY_RE.exec(cleaned);
  if (plainMatch === null) return undefined;
  const prefix = plainMatch[1];
  const rawValue = plainMatch[2];
  if (rawValue === undefined) return undefined;
  if (
    prefix === "bg" ||
    prefix === "text" ||
    prefix === "border" ||
    prefix === "outline"
  ) {
    return { prefix, directional: false, rawValue };
  }
  return undefined;
}

const NON_COLOR_TEXT_VALUES: ReadonlySet<string> = new Set([
  "xs",
  "sm",
  "base",
  "lg",
  "xl",
  "2xl",
  "3xl",
  "4xl",
  "5xl",
  "6xl",
  "7xl",
  "8xl",
  "9xl",
  "left",
  "center",
  "right",
  "justify",
  "start",
  "end",
  "wrap",
  "nowrap",
  "balance",
  "pretty",
  "ellipsis",
  "clip",
  "shadow",
]);

const NON_COLOR_BORDER_VALUES: ReadonlySet<string> = new Set([
  "0",
  "1",
  "2",
  "4",
  "8",
  "solid",
  "dashed",
  "dotted",
  "double",
  "hidden",
  "none",
  "collapse",
  "separate",
  "t",
  "r",
  "b",
  "l",
  "x",
  "y",
  "s",
  "e",
  "bs",
  "be",
]);

const NON_COLOR_OUTLINE_VALUES: ReadonlySet<string> = new Set([
  "0",
  "1",
  "2",
  "4",
  "8",
  "none",
  "hidden",
  "solid",
  "dashed",
  "dotted",
  "double",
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

const JSX_NAMED_ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  apos: "'",
  gt: ">",
  lt: "<",
  nbsp: " ",
  quot: '"',
};

function decodeJsxEntities(raw: string): string {
  if (!raw.includes("&")) return raw;
  return raw.replace(
    /&(?:#x([0-9a-fA-F]+)|#([0-9]+)|([a-zA-Z]+));/g,
    (
      full,
      hex: string | undefined,
      dec: string | undefined,
      named: string | undefined,
    ) => {
      if (hex !== undefined) {
        const code = Number.parseInt(hex, 16);
        return Number.isFinite(code) && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : full;
      }
      if (dec !== undefined) {
        const code = Number.parseInt(dec, 10);
        return Number.isFinite(code) && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : full;
      }
      if (named !== undefined) {
        return JSX_NAMED_ENTITIES[named] ?? full;
      }
      return full;
    },
  );
}

function normalizeJsxAttrValue(value: unknown): unknown {
  if (
    isRecord(value) &&
    value.type === "Literal" &&
    typeof value.value === "string" &&
    value.value.includes("&")
  ) {
    return { ...value, value: decodeJsxEntities(value.value) };
  }
  return value;
}

function unwrapExpression(node: unknown): unknown {
  let current = node;
  while (isRecord(current)) {
    if (
      current.type === "JSXExpressionContainer" ||
      current.type === "ParenthesizedExpression" ||
      current.type === "TSAsExpression" ||
      current.type === "TSSatisfiesExpression" ||
      current.type === "TSNonNullExpression" ||
      current.type === "TSTypeAssertion"
    ) {
      current = current.expression;
      continue;
    }
    break;
  }
  return current;
}

function readStaticString(node: unknown): string | undefined {
  const target = unwrapExpression(node);
  if (!isRecord(target)) return undefined;
  if (target.type === "Literal" && typeof target.value === "string") {
    return target.value;
  }
  if (
    target.type === "TemplateLiteral" &&
    Array.isArray(target.expressions) &&
    target.expressions.length === 0 &&
    Array.isArray(target.quasis) &&
    target.quasis.length === 1
  ) {
    const first = target.quasis[0];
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

type BindingSource =
  | { readonly kind: "expr"; readonly node: unknown }
  | { readonly kind: "prop"; readonly object: unknown; readonly key: string };

interface LexicalBinding {
  readonly scope: LexicalScope;
  readonly sources: BindingSource[];
  mutated: boolean;
  propMutated: boolean;
  readonly mutatedPropKeys: Set<string>;
  readonly propMutations: Map<string, unknown[]>;
  readonly assignedObjects: unknown[];
  readonly callArgNodes: Set<Readonly<Record<string, unknown>>>;
}

interface LexicalScope {
  readonly parent: LexicalScope | undefined;
  readonly isVarScope: boolean;
  readonly bindings: Map<string, LexicalBinding>;
}

interface LexicalScopeIndex {
  readonly programScope: LexicalScope;
  readonly resolveNameAt: (
    contextNode: unknown,
    name: string,
  ) => LexicalBinding | undefined;
}

function createLexicalScope(
  parent: LexicalScope | undefined,
  isVarScope: boolean,
): LexicalScope {
  return { parent, isVarScope, bindings: new Map() };
}

function nearestVarScope(scope: LexicalScope): LexicalScope {
  let current: LexicalScope = scope;
  while (!current.isVarScope && current.parent !== undefined) {
    current = current.parent;
  }
  return current;
}

function ensureLexicalBinding(
  scope: LexicalScope,
  name: string,
): LexicalBinding {
  const existing = scope.bindings.get(name);
  if (existing !== undefined) return existing;
  const created: LexicalBinding = {
    scope,
    sources: [],
    mutated: false,
    propMutated: false,
    mutatedPropKeys: new Set(),
    propMutations: new Map(),
    assignedObjects: [],
    callArgNodes: new Set(),
  };
  scope.bindings.set(name, created);
  return created;
}

function buildLexicalScopeIndex(program: unknown): LexicalScopeIndex {
  const programScope = createLexicalScope(undefined, true);
  const nodeScopes = new WeakMap<object, LexicalScope>();
  const allBindings: LexicalBinding[] = [];

  const ensureTrackedBinding = (
    scope: LexicalScope,
    name: string,
  ): LexicalBinding => {
    const existing = scope.bindings.get(name);
    if (existing !== undefined) return existing;
    const created = ensureLexicalBinding(scope, name);
    allBindings.push(created);
    return created;
  };

  const bindPattern = (
    pattern: unknown,
    scope: LexicalScope,
    initNode: unknown,
    markUncertain = false,
  ): void => {
    if (!isRecord(pattern)) return;
    if (pattern.type === "Identifier" && typeof pattern.name === "string") {
      const binding = ensureTrackedBinding(scope, pattern.name);
      if (markUncertain) binding.mutated = true;
      if (initNode !== undefined && initNode !== null) {
        binding.sources.push({ kind: "expr", node: initNode });
      }
      return;
    }
    if (pattern.type === "ObjectPattern" && Array.isArray(pattern.properties)) {
      for (const prop of pattern.properties) {
        if (!isRecord(prop)) continue;
        if (prop.type === "RestElement") {
          bindPattern(prop.argument, scope, undefined, markUncertain);
        } else if (prop.type === "Property") {
          const key = readObjectPropKey(prop);
          if (
            initNode !== undefined &&
            initNode !== null &&
            key !== undefined &&
            isRecord(prop.value) &&
            prop.value.type === "Identifier" &&
            typeof prop.value.name === "string"
          ) {
            const binding = ensureTrackedBinding(scope, prop.value.name);
            if (markUncertain) binding.mutated = true;
            binding.sources.push({
              kind: "prop",
              object: initNode,
              key,
            });
          } else if (
            initNode !== undefined &&
            initNode !== null &&
            key !== undefined &&
            isRecord(prop.value) &&
            prop.value.type === "AssignmentPattern" &&
            isRecord(prop.value.left) &&
            prop.value.left.type === "Identifier" &&
            typeof prop.value.left.name === "string"
          ) {
            const binding = ensureTrackedBinding(scope, prop.value.left.name);
            binding.mutated = true;
            binding.sources.push({
              kind: "prop",
              object: initNode,
              key,
            });
            if (prop.value.right !== undefined && prop.value.right !== null) {
              binding.sources.push({ kind: "expr", node: prop.value.right });
            }
          } else {
            bindPattern(prop.value, scope, undefined, markUncertain);
          }
        }
      }
      return;
    }
    if (pattern.type === "ArrayPattern" && Array.isArray(pattern.elements)) {
      for (const el of pattern.elements) {
        bindPattern(el, scope, undefined, markUncertain);
      }
      return;
    }
    if (pattern.type === "RestElement") {
      bindPattern(pattern.argument, scope, undefined, markUncertain);
      return;
    }
    if (pattern.type === "AssignmentPattern") {
      bindPattern(pattern.left, scope, pattern.right, true);
      return;
    }
    if (pattern.type === "TSParameterProperty") {
      bindPattern(pattern.parameter, scope, undefined, markUncertain);
    }
  };

  const indexChildren = (
    node: Readonly<Record<string, unknown>>,
    scope: LexicalScope,
    skipKeys?: ReadonlySet<string>,
  ): void => {
    for (const [key, value] of Object.entries(node)) {
      if (key === "start" || key === "end" || key === "loc") continue;
      if (skipKeys !== undefined && skipKeys.has(key)) continue;
      if (typeof value === "object" && value !== null) {
        indexNode(value, scope);
      }
    }
  };

  const indexNode = (node: unknown, currentScope: LexicalScope): void => {
    if (Array.isArray(node)) {
      for (const item of node) {
        indexNode(item, currentScope);
      }
      return;
    }
    if (!isRecord(node)) return;
    nodeScopes.set(node, currentScope);

    if (node.type === "ImportDeclaration" && Array.isArray(node.specifiers)) {
      for (const spec of node.specifiers) {
        if (
          isRecord(spec) &&
          isRecord(spec.local) &&
          spec.local.type === "Identifier" &&
          typeof spec.local.name === "string"
        ) {
          ensureTrackedBinding(programScope, spec.local.name);
        }
      }
      indexChildren(node, currentScope);
      return;
    }

    if (
      node.type === "VariableDeclaration" &&
      Array.isArray(node.declarations)
    ) {
      const declScope =
        node.kind === "var" ? nearestVarScope(currentScope) : currentScope;
      for (const decl of node.declarations) {
        if (isRecord(decl) && decl.type === "VariableDeclarator") {
          bindPattern(decl.id, declScope, decl.init);
        }
      }
      indexChildren(node, currentScope);
      return;
    }

    if (node.type === "FunctionDeclaration") {
      if (
        isRecord(node.id) &&
        node.id.type === "Identifier" &&
        typeof node.id.name === "string"
      ) {
        ensureTrackedBinding(currentScope, node.id.name).sources.push({
          kind: "expr",
          node,
        });
        indexNode(node.id, currentScope);
      }
      const fnScope = createLexicalScope(currentScope, true);
      if (Array.isArray(node.params)) {
        for (const param of node.params) {
          bindPattern(param, fnScope, undefined);
        }
      }
      indexChildren(node, fnScope, new Set(["id"]));
      return;
    }

    if (
      node.type === "FunctionExpression" ||
      node.type === "ArrowFunctionExpression"
    ) {
      const fnScope = createLexicalScope(currentScope, true);
      if (
        node.type === "FunctionExpression" &&
        isRecord(node.id) &&
        node.id.type === "Identifier" &&
        typeof node.id.name === "string"
      ) {
        ensureTrackedBinding(fnScope, node.id.name);
      }
      if (Array.isArray(node.params)) {
        for (const param of node.params) {
          bindPattern(param, fnScope, undefined);
        }
      }
      indexChildren(node, fnScope);
      return;
    }

    if (node.type === "ClassDeclaration") {
      if (
        isRecord(node.id) &&
        node.id.type === "Identifier" &&
        typeof node.id.name === "string"
      ) {
        ensureTrackedBinding(currentScope, node.id.name);
      }
      indexChildren(node, currentScope);
      return;
    }

    if (node.type === "StaticBlock") {
      indexChildren(node, createLexicalScope(currentScope, true));
      return;
    }

    if (node.type === "CatchClause") {
      const catchScope = createLexicalScope(currentScope, false);
      bindPattern(node.param, catchScope, undefined);
      indexChildren(node, catchScope);
      return;
    }

    if (
      node.type === "BlockStatement" ||
      node.type === "ForStatement" ||
      node.type === "ForInStatement" ||
      node.type === "ForOfStatement" ||
      node.type === "SwitchStatement"
    ) {
      indexChildren(node, createLexicalScope(currentScope, false));
      return;
    }

    indexChildren(node, currentScope);
  };

  indexNode(program, programScope);

  const resolveNameAt = (
    contextNode: unknown,
    name: string,
  ): LexicalBinding | undefined => {
    if (typeof contextNode !== "object" || contextNode === null) {
      return undefined;
    }
    let scope = nodeScopes.get(contextNode);
    while (scope !== undefined) {
      const found = scope.bindings.get(name);
      if (found !== undefined) return found;
      scope = scope.parent;
    }
    return undefined;
  };

  const markPatternMutated = (pattern: unknown): void => {
    if (!isRecord(pattern)) return;
    if (pattern.type === "Identifier" && typeof pattern.name === "string") {
      const binding = resolveNameAt(pattern, pattern.name);
      if (binding !== undefined) binding.mutated = true;
      return;
    }
    if (pattern.type === "ObjectPattern" && Array.isArray(pattern.properties)) {
      for (const prop of pattern.properties) {
        if (!isRecord(prop)) continue;
        if (prop.type === "RestElement") {
          markPatternMutated(prop.argument);
        } else if (prop.type === "Property") {
          markPatternMutated(prop.value);
        }
      }
      return;
    }
    if (pattern.type === "ArrayPattern" && Array.isArray(pattern.elements)) {
      for (const el of pattern.elements) markPatternMutated(el);
      return;
    }
    if (pattern.type === "RestElement") {
      markPatternMutated(pattern.argument);
      return;
    }
    if (pattern.type === "AssignmentPattern") {
      markPatternMutated(pattern.left);
    }
  };

  const resolveMemberRootIdentifier = (
    memberNode: Readonly<Record<string, unknown>>,
  ): Readonly<Record<string, unknown>> | undefined => {
    let current: unknown = memberNode.object;
    while (isRecord(current) && current.type === "MemberExpression") {
      current = current.object;
    }
    if (
      isRecord(current) &&
      current.type === "Identifier" &&
      typeof current.name === "string"
    ) {
      return current;
    }
    return undefined;
  };

  walkAst(program, (node) => {
    if (node.type === "AssignmentExpression" && isRecord(node.left)) {
      if (
        node.left.type === "Identifier" &&
        typeof node.left.name === "string"
      ) {
        const binding = resolveNameAt(node.left, node.left.name);
        if (binding !== undefined) {
          binding.mutated = true;
          if (node.operator === "=") {
            binding.sources.push({ kind: "expr", node: node.right });
          }
        }
      } else if (node.left.type === "MemberExpression") {
        const rootIdent = resolveMemberRootIdentifier(node.left);
        if (rootIdent !== undefined && typeof rootIdent.name === "string") {
          const binding = resolveNameAt(rootIdent, rootIdent.name);
          if (binding !== undefined) {
            binding.propMutated = true;
            if (node.left.object === rootIdent) {
              const propKey = resolveMemberProperty(node.left);
              if (propKey !== undefined) {
                if (node.operator === "=") {
                  const existing = binding.propMutations.get(propKey);
                  if (existing !== undefined) {
                    existing.push(node.right);
                  } else {
                    binding.propMutations.set(propKey, [node.right]);
                  }
                } else {
                  binding.mutatedPropKeys.add(propKey);
                }
              }
            }
          }
        }
      } else {
        markPatternMutated(node.left);
      }
      return;
    }

    if (node.type === "UpdateExpression" && isRecord(node.argument)) {
      if (
        node.argument.type === "Identifier" &&
        typeof node.argument.name === "string"
      ) {
        const binding = resolveNameAt(node.argument, node.argument.name);
        if (binding !== undefined) binding.mutated = true;
      } else if (node.argument.type === "MemberExpression") {
        const rootIdent = resolveMemberRootIdentifier(node.argument);
        if (rootIdent !== undefined && typeof rootIdent.name === "string") {
          const binding = resolveNameAt(rootIdent, rootIdent.name);
          if (binding !== undefined) {
            binding.propMutated = true;
            if (node.argument.object === rootIdent) {
              const propKey = resolveMemberProperty(node.argument);
              if (propKey !== undefined) {
                binding.mutatedPropKeys.add(propKey);
              }
            }
          }
        }
      }
      return;
    }

    if (
      node.type === "UnaryExpression" &&
      node.operator === "delete" &&
      isRecord(node.argument) &&
      node.argument.type === "MemberExpression"
    ) {
      const rootIdent = resolveMemberRootIdentifier(node.argument);
      if (rootIdent !== undefined && typeof rootIdent.name === "string") {
        const binding = resolveNameAt(rootIdent, rootIdent.name);
        if (binding !== undefined) binding.propMutated = true;
      }
      return;
    }

    if (node.type === "CallExpression" && Array.isArray(node.arguments)) {
      for (const arg of node.arguments) {
        const unwrappedArg = unwrapExpression(arg);
        if (
          isRecord(unwrappedArg) &&
          unwrappedArg.type === "Identifier" &&
          typeof unwrappedArg.name === "string"
        ) {
          const argBinding = resolveNameAt(unwrappedArg, unwrappedArg.name);
          if (argBinding !== undefined) {
            argBinding.callArgNodes.add(node);
          }
        }
      }
    }

    if (
      node.type === "CallExpression" &&
      isRecord(node.callee) &&
      node.callee.type === "MemberExpression" &&
      isRecord(node.callee.object) &&
      node.callee.object.type === "Identifier" &&
      Array.isArray(node.arguments) &&
      node.arguments.length >= 1
    ) {
      const objName = node.callee.object.name;
      const methodName = resolveMemberProperty(node.callee);
      const targetArg = unwrapExpression(node.arguments[0]);
      if (
        isRecord(targetArg) &&
        targetArg.type === "Identifier" &&
        typeof targetArg.name === "string"
      ) {
        const binding = resolveNameAt(targetArg, targetArg.name);
        if (binding !== undefined) {
          if (objName === "Object" && methodName === "assign") {
            binding.propMutated = true;
            for (let i = 1; i < node.arguments.length; i += 1) {
              binding.assignedObjects.push(node.arguments[i]);
            }
          } else if (
            (objName === "Object" &&
              (methodName === "defineProperty" ||
                methodName === "defineProperties")) ||
            (objName === "Reflect" &&
              (methodName === "set" || methodName === "deleteProperty"))
          ) {
            binding.propMutated = true;
          }
        }
      }
    }
  });

  const aliasPeers = new Map<LexicalBinding, Set<LexicalBinding>>();
  const linkAlias = (a: LexicalBinding, b: LexicalBinding): void => {
    if (a === b) return;
    let peersA = aliasPeers.get(a);
    if (peersA === undefined) {
      peersA = new Set();
      aliasPeers.set(a, peersA);
    }
    peersA.add(b);
    let peersB = aliasPeers.get(b);
    if (peersB === undefined) {
      peersB = new Set();
      aliasPeers.set(b, peersB);
    }
    peersB.add(a);
  };

  for (const binding of allBindings) {
    for (const source of binding.sources) {
      if (source.kind !== "expr") continue;
      const unwrapped = unwrapExpression(source.node);
      if (
        isRecord(unwrapped) &&
        unwrapped.type === "Identifier" &&
        typeof unwrapped.name === "string"
      ) {
        const targetBinding = resolveNameAt(unwrapped, unwrapped.name);
        if (targetBinding !== undefined) {
          linkAlias(binding, targetBinding);
        }
      }
    }
  }

  const visitedAlias = new Set<LexicalBinding>();
  for (const start of aliasPeers.keys()) {
    if (visitedAlias.has(start)) continue;
    const component: LexicalBinding[] = [];
    const queue: LexicalBinding[] = [start];
    visitedAlias.add(start);
    while (queue.length > 0) {
      const current = queue.pop();
      if (current === undefined) break;
      component.push(current);
      const neighbors = aliasPeers.get(current);
      if (neighbors === undefined) continue;
      for (const peer of neighbors) {
        if (!visitedAlias.has(peer)) {
          visitedAlias.add(peer);
          queue.push(peer);
        }
      }
    }
    const anyPropMutated = component.some((item) => item.propMutated);
    const mergedMutatedKeys = new Set<string>();
    const mergedProps = new Map<string, Set<unknown>>();
    const mergedAssigned = new Set<unknown>();
    const mergedCalls = new Set<Readonly<Record<string, unknown>>>();
    for (const item of component) {
      for (const k of item.mutatedPropKeys) mergedMutatedKeys.add(k);
      for (const [key, vals] of item.propMutations) {
        let bucket = mergedProps.get(key);
        if (bucket === undefined) {
          bucket = new Set();
          mergedProps.set(key, bucket);
        }
        for (const val of vals) bucket.add(val);
      }
      for (const obj of item.assignedObjects) mergedAssigned.add(obj);
      for (const callNode of item.callArgNodes) mergedCalls.add(callNode);
    }
    if (
      !anyPropMutated &&
      mergedMutatedKeys.size === 0 &&
      mergedProps.size === 0 &&
      mergedAssigned.size === 0 &&
      mergedCalls.size === 0
    ) {
      continue;
    }
    for (const item of component) {
      if (anyPropMutated) item.propMutated = true;
      for (const k of mergedMutatedKeys) item.mutatedPropKeys.add(k);
      for (const [key, vals] of mergedProps) {
        const existing = item.propMutations.get(key);
        const existingSet = new Set(existing ?? []);
        for (const val of vals) existingSet.add(val);
        item.propMutations.set(key, [...existingSet]);
      }
      const existingAssigned = new Set(item.assignedObjects);
      for (const obj of mergedAssigned) {
        if (!existingAssigned.has(obj)) {
          item.assignedObjects.push(obj);
        }
      }
      for (const callNode of mergedCalls) {
        item.callArgNodes.add(callNode);
      }
    }
  }

  return {
    programScope,
    resolveNameAt,
  };
}

function resolveObjectPropertyInScope(
  objNode: unknown,
  propKey: string,
  scopeIndex: LexicalScopeIndex,
  visitedNodes: ReadonlySet<unknown> = new Set(),
): readonly unknown[] {
  const target = unwrapExpression(objNode);
  if (!isRecord(target) || visitedNodes.has(target)) return [];
  const nextNodes = new Set(visitedNodes);
  nextNodes.add(target);
  if (target.type === "ObjectExpression" && Array.isArray(target.properties)) {
    const matches: unknown[] = [];
    for (const prop of target.properties) {
      if (isRecord(prop) && prop.type === "SpreadElement") {
        matches.push(
          ...resolveObjectPropertyInScope(
            prop.argument,
            propKey,
            scopeIndex,
            nextNodes,
          ),
        );
      } else if (
        isRecord(prop) &&
        prop.type === "Property" &&
        readObjectPropKey(prop) === propKey
      ) {
        matches.push(prop.value);
      }
    }
    return matches;
  }
  if (target.type === "Identifier" && typeof target.name === "string") {
    const binding = scopeIndex.resolveNameAt(target, target.name);
    if (binding === undefined) return [];
    const matches: unknown[] = [];
    for (const source of binding.sources) {
      if (source.kind === "expr") {
        matches.push(
          ...resolveObjectPropertyInScope(
            source.node,
            propKey,
            scopeIndex,
            nextNodes,
          ),
        );
      } else {
        const parentVals = resolveObjectPropertyInScope(
          source.object,
          source.key,
          scopeIndex,
          nextNodes,
        );
        for (const val of parentVals) {
          matches.push(
            ...resolveObjectPropertyInScope(
              val,
              propKey,
              scopeIndex,
              nextNodes,
            ),
          );
        }
      }
    }
    const mutatedValues = binding.propMutations.get(propKey);
    if (mutatedValues !== undefined) {
      matches.push(...mutatedValues);
    }
    for (const assignedObj of binding.assignedObjects) {
      matches.push(
        ...resolveObjectPropertyInScope(
          assignedObj,
          propKey,
          scopeIndex,
          nextNodes,
        ),
      );
    }
    return matches;
  }
  if (target.type === "ConditionalExpression") {
    return [
      ...resolveObjectPropertyInScope(
        target.consequent,
        propKey,
        scopeIndex,
        nextNodes,
      ),
      ...resolveObjectPropertyInScope(
        target.alternate,
        propKey,
        scopeIndex,
        nextNodes,
      ),
    ];
  }
  if (target.type === "LogicalExpression") {
    if (target.operator === "&&") {
      return resolveObjectPropertyInScope(
        target.right,
        propKey,
        scopeIndex,
        nextNodes,
      );
    }
    return [
      ...resolveObjectPropertyInScope(
        target.left,
        propKey,
        scopeIndex,
        nextNodes,
      ),
      ...resolveObjectPropertyInScope(
        target.right,
        propKey,
        scopeIndex,
        nextNodes,
      ),
    ];
  }
  if (target.type === "MemberExpression") {
    const parentKey = resolveMemberProperty(target);
    if (parentKey === undefined) return [];
    const parentValues = resolveObjectPropertyInScope(
      target.object,
      parentKey,
      scopeIndex,
      nextNodes,
    );
    const matches: unknown[] = [];
    for (const val of parentValues) {
      matches.push(
        ...resolveObjectPropertyInScope(val, propKey, scopeIndex, nextNodes),
      );
    }
    return matches;
  }
  return [];
}

interface StrictPropLookup {
  readonly complete: boolean;
  readonly definite: boolean;
  readonly values: readonly unknown[];
}

function resolveStrictObjectProperty(
  objNode: unknown,
  propKey: string,
  scopeIndex: LexicalScopeIndex,
  visitedNodes: ReadonlySet<unknown> = new Set(),
  isBindingTrusted?: (binding: LexicalBinding) => boolean,
): StrictPropLookup {
  const target = unwrapExpression(objNode);
  if (!isRecord(target) || visitedNodes.has(target)) {
    return { complete: false, definite: false, values: [] };
  }
  const nextNodes = new Set(visitedNodes);
  nextNodes.add(target);

  if (target.type === "ObjectExpression" && Array.isArray(target.properties)) {
    let complete = true;
    let definite = false;
    let values: unknown[] = [];
    for (const prop of target.properties) {
      if (isRecord(prop) && prop.type === "SpreadElement") {
        const sub = resolveStrictObjectProperty(
          prop.argument,
          propKey,
          scopeIndex,
          nextNodes,
          isBindingTrusted,
        );
        if (!sub.complete) {
          complete = false;
          definite = false;
        } else if (sub.definite) {
          values = [...sub.values];
          complete = true;
          definite = true;
        } else if (sub.values.length > 0) {
          values = [...values, ...sub.values];
        }
        continue;
      }
      if (!isRecord(prop) || prop.type !== "Property") {
        complete = false;
        definite = false;
        continue;
      }
      const key = readObjectPropKey(prop);
      if (key === undefined) {
        complete = false;
        definite = false;
      } else if (key === propKey) {
        values = [prop.value];
        complete = true;
        definite = true;
      }
    }
    return { complete, definite, values };
  }

  if (target.type === "Identifier" && typeof target.name === "string") {
    const binding = scopeIndex.resolveNameAt(target, target.name);
    if (
      binding === undefined ||
      binding.mutated ||
      binding.propMutated ||
      binding.sources.length === 0 ||
      (isBindingTrusted !== undefined && !isBindingTrusted(binding))
    ) {
      return { complete: false, definite: false, values: [] };
    }
    let complete = true;
    let definite = true;
    const values: unknown[] = [];
    for (const source of binding.sources) {
      if (source.kind === "expr") {
        const sub = resolveStrictObjectProperty(
          source.node,
          propKey,
          scopeIndex,
          nextNodes,
          isBindingTrusted,
        );
        if (!sub.complete) complete = false;
        if (!sub.definite) definite = false;
        values.push(...sub.values);
      } else {
        const parent = resolveStrictObjectProperty(
          source.object,
          source.key,
          scopeIndex,
          nextNodes,
          isBindingTrusted,
        );
        if (
          !parent.complete ||
          !parent.definite ||
          parent.values.length === 0
        ) {
          complete = false;
          definite = false;
        }
        for (const val of parent.values) {
          const sub = resolveStrictObjectProperty(
            val,
            propKey,
            scopeIndex,
            nextNodes,
            isBindingTrusted,
          );
          if (!sub.complete) complete = false;
          if (!sub.definite) definite = false;
          values.push(...sub.values);
        }
      }
    }
    return { complete, definite, values };
  }

  if (target.type === "MemberExpression") {
    const parentKey = resolveMemberProperty(target);
    if (parentKey === undefined) {
      return { complete: false, definite: false, values: [] };
    }
    const parent = resolveStrictObjectProperty(
      target.object,
      parentKey,
      scopeIndex,
      nextNodes,
      isBindingTrusted,
    );
    if (!parent.complete || !parent.definite || parent.values.length === 0) {
      return { complete: false, definite: false, values: [] };
    }
    let complete = true;
    let definite = true;
    const values: unknown[] = [];
    for (const val of parent.values) {
      const sub = resolveStrictObjectProperty(
        val,
        propKey,
        scopeIndex,
        nextNodes,
        isBindingTrusted,
      );
      if (!sub.complete) complete = false;
      if (!sub.definite) definite = false;
      values.push(...sub.values);
    }
    return { complete, definite, values };
  }

  if (target.type === "ConditionalExpression") {
    const left = resolveStrictObjectProperty(
      target.consequent,
      propKey,
      scopeIndex,
      nextNodes,
      isBindingTrusted,
    );
    const right = resolveStrictObjectProperty(
      target.alternate,
      propKey,
      scopeIndex,
      nextNodes,
      isBindingTrusted,
    );
    return {
      complete: left.complete && right.complete,
      definite: left.definite && right.definite,
      values: [...left.values, ...right.values],
    };
  }

  if (target.type === "LogicalExpression" && target.operator === "&&") {
    const right = resolveStrictObjectProperty(
      target.right,
      propKey,
      scopeIndex,
      nextNodes,
      isBindingTrusted,
    );
    return {
      complete: right.complete,
      definite: false,
      values: right.values,
    };
  }

  return { complete: false, definite: false, values: [] };
}

function collectStaticStrings(
  node: unknown,
  scopeIndex?: LexicalScopeIndex,
  visitedNodes: ReadonlySet<unknown> = new Set(),
): readonly string[] {
  const direct = readStaticString(node);
  if (direct !== undefined) return [direct];
  const target = unwrapExpression(node);
  if (!isRecord(target) || visitedNodes.has(target)) return [];
  const nextNodes = new Set(visitedNodes);
  nextNodes.add(target);
  if (target.type === "ConditionalExpression") {
    return [
      ...collectStaticStrings(target.consequent, scopeIndex, nextNodes),
      ...collectStaticStrings(target.alternate, scopeIndex, nextNodes),
    ];
  }
  if (target.type === "LogicalExpression") {
    return [
      ...collectStaticStrings(target.left, scopeIndex, nextNodes),
      ...collectStaticStrings(target.right, scopeIndex, nextNodes),
    ];
  }
  if (scopeIndex !== undefined && target.type === "MemberExpression") {
    const propKey = resolveMemberProperty(target);
    if (propKey === undefined) return [];
    const matched = resolveObjectPropertyInScope(
      target.object,
      propKey,
      scopeIndex,
      nextNodes,
    );
    const results: string[] = [];
    for (const val of matched) {
      results.push(...collectStaticStrings(val, scopeIndex, nextNodes));
    }
    return results;
  }
  if (
    scopeIndex !== undefined &&
    target.type === "Identifier" &&
    typeof target.name === "string"
  ) {
    const binding = scopeIndex.resolveNameAt(target, target.name);
    if (binding === undefined) return [];
    const results: string[] = [];
    for (const source of binding.sources) {
      if (source.kind === "expr") {
        results.push(
          ...collectStaticStrings(source.node, scopeIndex, nextNodes),
        );
      } else {
        const propValues = resolveObjectPropertyInScope(
          source.object,
          source.key,
          scopeIndex,
          nextNodes,
        );
        for (const val of propValues) {
          results.push(...collectStaticStrings(val, scopeIndex, nextNodes));
        }
      }
    }
    return results;
  }
  return [];
}

function collectStaticNumbers(
  node: unknown,
  scopeIndex?: LexicalScopeIndex,
  visitedNodes: ReadonlySet<unknown> = new Set(),
): readonly (number | undefined)[] {
  const target = unwrapExpression(node);
  if (!isRecord(target) || visitedNodes.has(target)) return [undefined];
  const nextNodes = new Set(visitedNodes);
  nextNodes.add(target);
  if (target.type === "Literal") {
    if (typeof target.value === "number" && Number.isFinite(target.value)) {
      return [target.value];
    }
    if (
      typeof target.value === "string" &&
      /^-?\d+$/.test(target.value.trim())
    ) {
      return [Number(target.value.trim())];
    }
    return [undefined];
  }
  if (target.type === "UnaryExpression") {
    const inner = collectStaticNumbers(target.argument, scopeIndex, nextNodes);
    if (target.operator === "-") {
      return inner.map((val) => (val === undefined ? undefined : -val));
    }
    if (target.operator === "+") {
      return inner;
    }
    return [undefined];
  }
  if (target.type === "ConditionalExpression") {
    return [
      ...collectStaticNumbers(target.consequent, scopeIndex, nextNodes),
      ...collectStaticNumbers(target.alternate, scopeIndex, nextNodes),
    ];
  }
  if (target.type === "LogicalExpression") {
    return [
      ...collectStaticNumbers(target.left, scopeIndex, nextNodes),
      ...collectStaticNumbers(target.right, scopeIndex, nextNodes),
    ];
  }
  if (scopeIndex !== undefined && target.type === "MemberExpression") {
    const propKey = resolveMemberProperty(target);
    if (propKey === undefined) return [undefined];
    const lookup = resolveStrictObjectProperty(
      target.object,
      propKey,
      scopeIndex,
      nextNodes,
    );
    if (!lookup.complete || !lookup.definite || lookup.values.length === 0) {
      return [undefined];
    }
    const results: (number | undefined)[] = [];
    for (const val of lookup.values) {
      results.push(...collectStaticNumbers(val, scopeIndex, nextNodes));
    }
    return results;
  }
  if (
    scopeIndex !== undefined &&
    target.type === "Identifier" &&
    typeof target.name === "string"
  ) {
    const binding = scopeIndex.resolveNameAt(target, target.name);
    if (
      binding === undefined ||
      binding.mutated ||
      binding.sources.length === 0
    ) {
      return [undefined];
    }
    const results: (number | undefined)[] = [];
    for (const source of binding.sources) {
      if (source.kind === "expr") {
        results.push(
          ...collectStaticNumbers(source.node, scopeIndex, nextNodes),
        );
      } else {
        const lookup = resolveStrictObjectProperty(
          source.object,
          source.key,
          scopeIndex,
          nextNodes,
        );
        if (
          !lookup.complete ||
          !lookup.definite ||
          lookup.values.length === 0
        ) {
          results.push(undefined);
        } else {
          for (const val of lookup.values) {
            results.push(...collectStaticNumbers(val, scopeIndex, nextNodes));
          }
        }
      }
    }
    return results;
  }
  return [undefined];
}

function stripVariantPrefixes(rawToken: string): string {
  let lastColon = -1;
  let bracketDepth = 0;
  for (let i = 0; i < rawToken.length; i += 1) {
    const ch = rawToken[i];
    if (ch === "[") bracketDepth += 1;
    else if (ch === "]") bracketDepth = Math.max(0, bracketDepth - 1);
    else if (ch === ":" && bracketDepth === 0) lastColon = i;
  }
  return lastColon >= 0 ? rawToken.slice(lastColon + 1) : rawToken;
}

function isAllowedColorUtility(
  parsed: ParsedColorUtility,
  allowedColorTokens: TokenCatalog,
): boolean {
  const { prefix, directional, rawValue } = parsed;
  if (prefix === "text" && NON_COLOR_TEXT_SIZE_RE.test(rawValue)) {
    return true;
  }
  const value = rawValue.replace(/\/(?:\[[^\]]+\]|[0-9]+)$/, "");
  if (value === "") {
    return false;
  }
  if (
    value.startsWith("[") ||
    value.startsWith("(--") ||
    CSS_COLOR_KEYWORDS.has(value) ||
    allowedColorTokens.has(value)
  ) {
    return true;
  }
  switch (prefix) {
    case "bg":
      return (
        NON_COLOR_BG_VALUES.has(rawValue) ||
        NON_COLOR_BG_PATTERNS.some((pattern) => pattern.test(rawValue))
      );
    case "text":
      if (value.startsWith("shadow-")) {
        const shadowArg = value.slice("shadow-".length);
        if (
          CSS_COLOR_KEYWORDS.has(shadowArg) ||
          allowedColorTokens.has(shadowArg)
        ) {
          return true;
        }
      }
      return (
        NON_COLOR_TEXT_VALUES.has(rawValue) ||
        NON_COLOR_TEXT_SHADOW_RE.test(rawValue)
      );
    case "border":
      if (directional) {
        return NON_NEGATIVE_INT_RE.test(rawValue);
      }
      return (
        NON_NEGATIVE_INT_RE.test(rawValue) ||
        NON_COLOR_BORDER_VALUES.has(rawValue) ||
        NON_COLOR_BORDER_SPACING_RE.test(rawValue)
      );
    case "outline":
      return (
        NON_NEGATIVE_INT_RE.test(rawValue) ||
        NON_COLOR_OUTLINE_VALUES.has(rawValue) ||
        NON_COLOR_OUTLINE_OFFSET_RE.test(rawValue)
      );
    default: {
      const exhaustive: never = prefix;
      return exhaustive;
    }
  }
}

function splitClassTokens(text: string): readonly string[] {
  return text
    .split(/\s+/)
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
}

function extractSafeTemplateTokens(
  node: Readonly<Record<string, unknown>>,
): readonly string[] {
  if (!Array.isArray(node.quasis)) return [];
  const quasis = node.quasis;
  const hasExpressions =
    Array.isArray(node.expressions) && node.expressions.length > 0;
  const tokens: string[] = [];
  for (let i = 0; i < quasis.length; i += 1) {
    const quasi = quasis[i];
    if (
      !isRecord(quasi) ||
      !isRecord(quasi.value) ||
      typeof quasi.value.cooked !== "string"
    ) {
      continue;
    }
    const raw = quasi.value.cooked;
    const parts = splitClassTokens(raw);
    if (!hasExpressions) {
      tokens.push(...parts);
      continue;
    }
    const startIndex = i > 0 && !/^\s/.test(raw) ? 1 : 0;
    const endIndex =
      i < quasis.length - 1 && !/\s$/.test(raw)
        ? Math.max(startIndex, parts.length - 1)
        : parts.length;
    for (let j = startIndex; j < endIndex; j += 1) {
      const part = parts[j];
      if (part !== undefined) tokens.push(part);
    }
  }
  return tokens;
}

function resolveMemberProperty(
  node: Readonly<Record<string, unknown>>,
): string | undefined {
  if (node.computed === true) {
    return readStaticString(node.property);
  }
  if (
    isRecord(node.property) &&
    node.property.type === "Identifier" &&
    typeof node.property.name === "string"
  ) {
    return node.property.name;
  }
  return undefined;
}

type ClassMode = "clsx" | "values";

interface ClassFacts {
  readonly surface: boolean;
  readonly stripe: string | undefined;
}

const NO_CLASSES: ClassFacts = { surface: false, stripe: undefined };

function mergeClassFacts(a: ClassFacts, b: ClassFacts): ClassFacts {
  if (a === NO_CLASSES) return b;
  if (b === NO_CLASSES) return a;
  return { surface: a.surface || b.surface, stripe: a.stripe ?? b.stripe };
}

function isLeftStripe(cleaned: string, colors: TokenCatalog): boolean {
  if (!cleaned.startsWith("border-l-")) return false;
  const value = cleaned.slice("border-l-".length);
  if (value.startsWith("[") || value.startsWith("(--")) return true;
  if (NON_NEGATIVE_INT_RE.test(value)) return Number(value) > 1;
  const color = value.replace(/\/.*$/, "");
  return color !== "edge" && color !== "edge-strong" && colors.has(color);
}

function validateDesignTokenClassesFromProgram(
  filePath: string,
  program: unknown,
  allowedColorTokens: TokenCatalog,
  scopeIndex: LexicalScopeIndex,
): readonly TokenViolation[] {
  const violations: TokenViolation[] = [];
  const seen = new Set<string>();

  const inspectColor = (rawToken: string, cleaned: string): void => {
    const parsedUtility = parseColorUtility(cleaned);
    if (parsedUtility === undefined) return;
    if (isAllowedColorUtility(parsedUtility, allowedColorTokens)) return;
    if (seen.has(rawToken)) return;
    seen.add(rawToken);
    violations.push({
      filePath,
      tokenClass: rawToken,
      message: `${filePath}: undefined design-token color class "${rawToken}"; use a token from @nech/design-tokens`,
    });
  };

  const reportStripe = (tokenClass: string): void => {
    if (seen.has(tokenClass)) return;
    seen.add(tokenClass);
    violations.push({
      filePath,
      tokenClass,
      message: `${filePath}: left stripe "${tokenClass}" on a rounded or shaded surface. Use a uniform border with border-edge or border-edge-strong.`,
    });
  };

  const inspectedValues = new WeakMap<object, ClassFacts>();
  const inspectedClsx = new WeakMap<object, ClassFacts>();

  function readClasses(node: unknown, mode: ClassMode): ClassFacts {
    const target = unwrapExpression(node);
    if (!isRecord(target) && !Array.isArray(target)) return NO_CLASSES;
    const cache = mode === "clsx" ? inspectedClsx : inspectedValues;
    const known = cache.get(target);
    if (known !== undefined) return known;
    cache.set(target, NO_CLASSES);
    let facts = NO_CLASSES;
    visit(target, mode, (next) => {
      if (next.surface && facts.stripe !== undefined)
        reportStripe(facts.stripe);
      if (facts.surface && next.stripe !== undefined) reportStripe(next.stripe);
      facts = mergeClassFacts(facts, next);
    });
    cache.set(target, facts);
    return facts;
  }

  function visit(
    target: Readonly<Record<string, unknown>> | readonly unknown[],
    objectMode: ClassMode,
    include: (facts: ClassFacts) => void,
  ): void {
    function inspectToken(raw: string): void {
      const cleaned = stripVariantPrefixes(raw)
        .replace(/^!/, "")
        .replace(/!$/, "");
      inspectColor(raw, cleaned);
      if (
        (/^rounded(?:-|$)/.test(cleaned) && !cleaned.endsWith("-none")) ||
        (cleaned.startsWith("bg-") &&
          allowedColorTokens.has(cleaned.slice(3).replace(/\/.*$/, "")))
      )
        include({ surface: true, stripe: undefined });
      else if (isLeftStripe(cleaned, allowedColorTokens))
        include({ surface: false, stripe: raw });
    }
    function inspectExpr(child: unknown, childMode: ClassMode): void {
      include(readClasses(child, childMode));
    }
    function inspectAlternatives(left: unknown, right: unknown): void {
      include(
        mergeClassFacts(
          readClasses(left, objectMode),
          readClasses(right, objectMode),
        ),
      );
    }

    if (!isRecord(target)) {
      for (const item of target) inspectExpr(item, objectMode);
      return;
    }
    if (target.type === "Literal" && typeof target.value === "string") {
      for (const token of splitClassTokens(target.value)) inspectToken(token);
      return;
    }
    if (target.type === "TemplateLiteral") {
      for (const token of extractSafeTemplateTokens(target))
        inspectToken(token);
      if (Array.isArray(target.expressions)) {
        for (const expr of target.expressions) {
          inspectExpr(expr, "values");
        }
      }
      return;
    }
    if (target.type === "BinaryExpression" && target.operator === "+") {
      inspectExpr(target.left, "values");
      inspectExpr(target.right, "values");
      return;
    }
    if (target.type === "SpreadElement") {
      inspectExpr(target.argument, objectMode);
      return;
    }
    if (target.type === "Identifier" && typeof target.name === "string") {
      const binding = scopeIndex.resolveNameAt(target, target.name);
      if (binding !== undefined) {
        for (const source of binding.sources) {
          if (source.kind === "expr") {
            inspectExpr(source.node, objectMode);
          } else {
            const matched = resolveObjectPropertyInScope(
              source.object,
              source.key,
              scopeIndex,
            );
            for (const valueNode of matched) {
              inspectExpr(valueNode, objectMode);
            }
          }
        }
      }
      return;
    }
    if (target.type === "MemberExpression") {
      const propKey = resolveMemberProperty(target);
      if (propKey !== undefined) {
        const matched = resolveObjectPropertyInScope(
          target.object,
          propKey,
          scopeIndex,
        );
        for (const valueNode of matched) {
          inspectExpr(valueNode, objectMode);
        }
      } else {
        inspectExpr(target.object, "values");
      }
      return;
    }
    if (target.type === "ConditionalExpression") {
      inspectAlternatives(target.consequent, target.alternate);
      return;
    }
    if (target.type === "LogicalExpression") {
      if (target.operator === "&&") {
        inspectExpr(target.right, objectMode);
      } else {
        inspectAlternatives(target.left, target.right);
      }
      return;
    }
    if (target.type === "ArrayExpression" && Array.isArray(target.elements)) {
      for (const el of target.elements) {
        inspectExpr(el, objectMode);
      }
      return;
    }
    if (
      target.type === "ObjectExpression" &&
      Array.isArray(target.properties)
    ) {
      for (const prop of target.properties) {
        if (isRecord(prop) && prop.type === "SpreadElement") {
          inspectExpr(prop.argument, objectMode);
          continue;
        }
        if (isRecord(prop) && prop.type === "Property") {
          if (objectMode === "clsx") {
            const key = readObjectPropKey(prop);
            if (key !== undefined) {
              for (const token of splitClassTokens(key)) inspectToken(token);
            }
          } else {
            inspectExpr(prop.value, "values");
          }
        }
      }
      return;
    }
    if (
      target.type === "ArrowFunctionExpression" ||
      target.type === "FunctionExpression" ||
      target.type === "FunctionDeclaration"
    ) {
      if (isRecord(target.body) && target.body.type === "BlockStatement") {
        const visitReturns = (current: unknown): void => {
          if (Array.isArray(current)) {
            for (const item of current) visitReturns(item);
            return;
          }
          if (!isRecord(current)) return;
          if (
            current.type === "ArrowFunctionExpression" ||
            current.type === "FunctionExpression" ||
            current.type === "FunctionDeclaration"
          ) {
            return;
          }
          if (current.type === "ReturnStatement") {
            inspectExpr(current.argument, "values");
            return;
          }
          for (const [key, value] of Object.entries(current)) {
            if (key === "start" || key === "end" || key === "loc") continue;
            if (typeof value === "object" && value !== null) {
              visitReturns(value);
            }
          }
        };
        visitReturns(target.body.body);
      } else {
        inspectExpr(target.body, "values");
      }
      return;
    }
    if (target.type === "CallExpression" && isRecord(target.callee)) {
      if (
        target.callee.type === "Identifier" &&
        typeof target.callee.name === "string" &&
        CLASS_HELPER_NAMES.has(target.callee.name) &&
        Array.isArray(target.arguments)
      ) {
        const nextMode = target.callee.name === "cva" ? "values" : "clsx";
        for (const arg of target.arguments) {
          inspectExpr(arg, nextMode);
        }
        return;
      }
      if (target.callee.type === "MemberExpression") {
        const methodName = resolveMemberProperty(target.callee);
        if (methodName === "join" || methodName === "trim") {
          inspectExpr(target.callee.object, "values");
        } else if (
          methodName === "filter" ||
          methodName === "flat" ||
          methodName === "slice"
        ) {
          inspectExpr(target.callee.object, objectMode);
        } else if (methodName === "concat") {
          inspectExpr(target.callee.object, objectMode);
          if (Array.isArray(target.arguments)) {
            for (const arg of target.arguments) {
              inspectExpr(arg, objectMode);
            }
          }
        }
      }
    }
  }

  walkAst(program, (node) => {
    if (node.type === "JSXAttribute" && readJsxAttrName(node) === "className") {
      readClasses(normalizeJsxAttrValue(node.value), "values");
      return;
    }
    if (node.type === "JSXSpreadAttribute") {
      for (const valueNode of resolveObjectPropertyInScope(
        node.argument,
        "className",
        scopeIndex,
      )) {
        readClasses(valueNode, "values");
      }
      return;
    }
    if (node.type === "Property" && readObjectPropKey(node) === "className") {
      readClasses(node.value, "values");
      return;
    }
    if (
      node.type === "AssignmentExpression" &&
      (node.operator === "=" || node.operator === "+=") &&
      isRecord(node.left) &&
      node.left.type === "MemberExpression" &&
      resolveMemberProperty(node.left) === "className"
    ) {
      readClasses(node.right, "values");
      return;
    }
    if (
      node.type === "CallExpression" &&
      isRecord(node.callee) &&
      node.callee.type === "Identifier" &&
      typeof node.callee.name === "string" &&
      CLASS_HELPER_NAMES.has(node.callee.name) &&
      Array.isArray(node.arguments)
    ) {
      const mode = node.callee.name === "cva" ? "values" : "clsx";
      readClasses(node.arguments, mode);
    }
  });

  return violations;
}

export function validateDesignTokenClasses(
  filePath: string,
  content: string,
  allowedColorTokens: OptionalTokenCatalog = ALLOWED_DESIGN_COLOR_TOKENS,
): TokenViolationList {
  const parsed = parseSync(filePath, content);
  if (parsed.errors.length > 0) {
    const first = parsed.errors[0];
    return [
      {
        filePath,
        tokenClass: "",
        message: `${filePath}: parse error (fail-closed): ${first?.message ?? "invalid syntax"}`,
      },
    ];
  }
  const scopeIndex = buildLexicalScopeIndex(parsed.program);
  return validateDesignTokenClassesFromProgram(
    filePath,
    parsed.program,
    allowedColorTokens ?? ALLOWED_DESIGN_COLOR_TOKENS,
    scopeIndex,
  );
}

function readJsxAttrName(attr: unknown): string | undefined {
  if (!isRecord(attr) || attr.type !== "JSXAttribute") return undefined;
  if (isRecord(attr.name) && attr.name.type === "JSXIdentifier") {
    return typeof attr.name.name === "string" ? attr.name.name : undefined;
  }
  return undefined;
}

function readObjectPropKey(prop: unknown): string | undefined {
  if (!isRecord(prop) || prop.type !== "Property") {
    return undefined;
  }
  if (prop.computed === true) {
    return readStaticString(prop.key);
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

const FORM_METHOD_RULE =
  'a form needs a static method="post"; without it the browser puts the fields in the address';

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

  const scopeIndex = buildLexicalScopeIndex(parsed.program);
  const importedReactFactories = new Set<string>();
  const importedReactNamespaces = new Set<string>();
  const importedUiInputs = new Set<string>();
  const importedUiNamespaces = new Set<string>();

  const hasFileTypeValue = (valueNode: unknown): boolean =>
    collectStaticStrings(valueNode, scopeIndex).some(
      (value) => value.toLowerCase() === "file",
    );

  const isRequireOf = (
    node: Readonly<Record<string, unknown>>,
    match: (spec: string) => boolean,
  ): boolean => {
    if (
      node.type !== "CallExpression" ||
      !isRecord(node.callee) ||
      node.callee.type !== "Identifier" ||
      node.callee.name !== "require" ||
      !Array.isArray(node.arguments) ||
      node.arguments.length === 0
    ) {
      return false;
    }
    const spec = readStaticString(node.arguments[0]);
    return spec !== undefined && match(spec);
  };

  const isUiNamespaceNode = (
    node: unknown,
    visitedNodes: ReadonlySet<unknown> = new Set(),
  ): boolean => {
    const target = unwrapExpression(node);
    if (!isRecord(target) || visitedNodes.has(target)) return false;
    const nextNodes = new Set(visitedNodes);
    nextNodes.add(target);
    if (isRequireOf(target, (spec) => spec === "@nech/ui")) return true;
    if (
      (target.type === "Identifier" || target.type === "JSXIdentifier") &&
      typeof target.name === "string"
    ) {
      const binding = scopeIndex.resolveNameAt(target, target.name);
      if (binding === undefined) return false;
      if (
        binding.scope === scopeIndex.programScope &&
        importedUiNamespaces.has(target.name)
      ) {
        return true;
      }
      return binding.sources.some(
        (source) =>
          source.kind === "expr" && isUiNamespaceNode(source.node, nextNodes),
      );
    }
    return false;
  };

  const resolveJsxMemberValues = (
    memberNode: Readonly<Record<string, unknown>>,
    visitedNodes: ReadonlySet<unknown> = new Set(),
  ): readonly unknown[] => {
    if (
      memberNode.type !== "JSXMemberExpression" ||
      visitedNodes.has(memberNode) ||
      !isRecord(memberNode.property) ||
      memberNode.property.type !== "JSXIdentifier" ||
      typeof memberNode.property.name !== "string"
    ) {
      return [];
    }
    const nextNodes = new Set(visitedNodes);
    nextNodes.add(memberNode);
    const propKey = memberNode.property.name;
    if (
      isRecord(memberNode.object) &&
      memberNode.object.type === "JSXIdentifier" &&
      typeof memberNode.object.name === "string"
    ) {
      const binding = scopeIndex.resolveNameAt(
        memberNode.object,
        memberNode.object.name,
      );
      if (binding === undefined) return [];
      const values: unknown[] = [];
      for (const source of binding.sources) {
        if (source.kind === "expr") {
          values.push(
            ...resolveObjectPropertyInScope(
              source.node,
              propKey,
              scopeIndex,
              nextNodes,
            ),
          );
        } else {
          const nested = resolveObjectPropertyInScope(
            source.object,
            source.key,
            scopeIndex,
            nextNodes,
          );
          for (const item of nested) {
            values.push(
              ...resolveObjectPropertyInScope(
                item,
                propKey,
                scopeIndex,
                nextNodes,
              ),
            );
          }
        }
      }
      const mutated = binding.propMutations.get(propKey);
      if (mutated !== undefined) values.push(...mutated);
      for (const assigned of binding.assignedObjects) {
        values.push(
          ...resolveObjectPropertyInScope(
            assigned,
            propKey,
            scopeIndex,
            nextNodes,
          ),
        );
      }
      return values;
    }
    if (
      isRecord(memberNode.object) &&
      memberNode.object.type === "JSXMemberExpression"
    ) {
      const parentValues = resolveJsxMemberValues(memberNode.object, nextNodes);
      const values: unknown[] = [];
      for (const item of parentValues) {
        values.push(
          ...resolveObjectPropertyInScope(item, propKey, scopeIndex, nextNodes),
        );
      }
      return values;
    }
    return [];
  };

  const isUiInputNode = (
    node: unknown,
    visitedNodes: ReadonlySet<unknown> = new Set(),
  ): string | undefined => {
    const target = unwrapExpression(node);
    if (!isRecord(target) || visitedNodes.has(target)) return undefined;
    const nextNodes = new Set(visitedNodes);
    nextNodes.add(target);
    if (
      (target.type === "JSXIdentifier" || target.type === "Identifier") &&
      typeof target.name === "string"
    ) {
      const binding = scopeIndex.resolveNameAt(target, target.name);
      if (binding === undefined) {
        return target.name === "Input" ? target.name : undefined;
      }
      if (
        binding.scope === scopeIndex.programScope &&
        importedUiInputs.has(target.name)
      ) {
        return target.name;
      }
      for (const source of binding.sources) {
        if (source.kind === "expr") {
          if (isUiInputNode(source.node, nextNodes) !== undefined) {
            return target.name;
          }
        } else {
          if (
            source.key === "Input" &&
            isUiNamespaceNode(source.object, nextNodes)
          ) {
            return target.name;
          }
          const propVals = resolveObjectPropertyInScope(
            source.object,
            source.key,
            scopeIndex,
            nextNodes,
          );
          for (const val of propVals) {
            if (isUiInputNode(val, nextNodes) !== undefined) {
              return target.name;
            }
          }
        }
      }
      return undefined;
    }
    if (target.type === "JSXMemberExpression") {
      if (
        isRecord(target.object) &&
        target.object.type === "JSXIdentifier" &&
        typeof target.object.name === "string" &&
        isRecord(target.property) &&
        target.property.type === "JSXIdentifier" &&
        target.property.name === "Input" &&
        isUiNamespaceNode(target.object, nextNodes)
      ) {
        return `${target.object.name}.Input`;
      }
      const memberValues = resolveJsxMemberValues(target, visitedNodes);
      for (const val of memberValues) {
        if (isUiInputNode(val, nextNodes) !== undefined) {
          const propName =
            isRecord(target.property) &&
            target.property.type === "JSXIdentifier" &&
            typeof target.property.name === "string"
              ? target.property.name
              : "Input";
          const objName =
            isRecord(target.object) &&
            target.object.type === "JSXIdentifier" &&
            typeof target.object.name === "string"
              ? target.object.name
              : "Ui";
          return `${objName}.${propName}`;
        }
      }
      return undefined;
    }
    if (target.type === "MemberExpression") {
      const propName = resolveMemberProperty(target);
      if (propName === "Input" && isUiNamespaceNode(target.object, nextNodes)) {
        const objName =
          isRecord(target.object) &&
          target.object.type === "Identifier" &&
          typeof target.object.name === "string"
            ? target.object.name
            : "Ui";
        return `${objName}.Input`;
      }
      if (propName !== undefined) {
        const propVals = resolveObjectPropertyInScope(
          target.object,
          propName,
          scopeIndex,
          nextNodes,
        );
        for (const val of propVals) {
          if (isUiInputNode(val, nextNodes) !== undefined) {
            const objName =
              isRecord(target.object) &&
              target.object.type === "Identifier" &&
              typeof target.object.name === "string"
                ? target.object.name
                : "Ui";
            return `${objName}.${propName}`;
          }
        }
      }
    }
    return undefined;
  };

  const isReactNamespaceNode = (
    node: unknown,
    visitedNodes: ReadonlySet<unknown> = new Set(),
  ): boolean => {
    const target = unwrapExpression(node);
    if (!isRecord(target) || visitedNodes.has(target)) return false;
    const nextNodes = new Set(visitedNodes);
    nextNodes.add(target);
    if (
      isRequireOf(
        target,
        (spec) =>
          spec === "react" ||
          spec === "react/jsx-runtime" ||
          spec === "react/jsx-dev-runtime",
      )
    ) {
      return true;
    }
    if (target.type === "Identifier" && typeof target.name === "string") {
      const binding = scopeIndex.resolveNameAt(target, target.name);
      if (binding === undefined) return target.name === "React";
      if (
        binding.scope === scopeIndex.programScope &&
        importedReactNamespaces.has(target.name)
      ) {
        return true;
      }
      return binding.sources.some(
        (source) =>
          source.kind === "expr" &&
          isReactNamespaceNode(source.node, nextNodes),
      );
    }
    return false;
  };

  const isReactFactoryNode = (
    node: unknown,
    visitedNodes: ReadonlySet<unknown> = new Set(),
  ): boolean => {
    const target = unwrapExpression(node);
    if (!isRecord(target) || visitedNodes.has(target)) return false;
    const nextNodes = new Set(visitedNodes);
    nextNodes.add(target);
    if (target.type === "Identifier" && typeof target.name === "string") {
      const binding = scopeIndex.resolveNameAt(target, target.name);
      if (binding === undefined) return REACT_FACTORY_NAMES.has(target.name);
      if (
        binding.scope === scopeIndex.programScope &&
        importedReactFactories.has(target.name)
      ) {
        return true;
      }
      for (const source of binding.sources) {
        if (source.kind === "expr") {
          if (isReactFactoryNode(source.node, nextNodes)) return true;
        } else {
          if (
            REACT_FACTORY_NAMES.has(source.key) &&
            isReactNamespaceNode(source.object, nextNodes)
          ) {
            return true;
          }
          const propVals = resolveObjectPropertyInScope(
            source.object,
            source.key,
            scopeIndex,
            nextNodes,
          );
          for (const val of propVals) {
            if (isReactFactoryNode(val, nextNodes)) return true;
          }
        }
      }
      return false;
    }
    if (target.type === "MemberExpression") {
      const propName = resolveMemberProperty(target);
      if (
        propName !== undefined &&
        REACT_FACTORY_NAMES.has(propName) &&
        isReactNamespaceNode(target.object, nextNodes)
      ) {
        return true;
      }
      if (propName !== undefined) {
        const propVals = resolveObjectPropertyInScope(
          target.object,
          propName,
          scopeIndex,
          nextNodes,
        );
        for (const val of propVals) {
          if (isReactFactoryNode(val, nextNodes)) return true;
        }
      }
    }
    return false;
  };

  const checkImportSpecifier = (specifier: string, context: string): void => {
    if (specifier === "@ui-sdk/core/web.css") {
      violations.push(
        `${filePath}: forbidden @ui-sdk/core/web.css import (${context})`,
      );
    }
    if (specifier === "next/form") {
      violations.push(
        `${filePath}: import "next/form" forbidden; ${FORM_METHOD_RULE}`,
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
      if (source === "@nech/ui" && Array.isArray(node.specifiers)) {
        for (const spec of node.specifiers) {
          if (!isRecord(spec) || !isRecord(spec.local)) continue;
          const localName =
            typeof spec.local.name === "string" ? spec.local.name : undefined;
          if (localName === undefined) continue;
          if (spec.type === "ImportNamespaceSpecifier") {
            importedUiNamespaces.add(localName);
          } else if (
            spec.type === "ImportSpecifier" &&
            isRecord(spec.imported) &&
            spec.imported.name === "Input"
          ) {
            importedUiInputs.add(localName);
          }
        }
      }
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
            importedReactNamespaces.add(localName);
          } else if (
            spec.type === "ImportSpecifier" &&
            isRecord(spec.imported) &&
            typeof spec.imported.name === "string"
          ) {
            if (spec.imported.name === "default") {
              importedReactNamespaces.add(localName);
            } else if (REACT_FACTORY_NAMES.has(spec.imported.name)) {
              importedReactFactories.add(localName);
            }
          }
        }
      }
    }
  });

  const isUnescapedBinding = (binding: LexicalBinding): boolean => {
    for (const callNode of binding.callArgNodes) {
      if (!isReactFactoryNode(callNode.callee)) return false;
    }
    return true;
  };

  const isDefinedPropValue = (
    valueNode: unknown,
    visitedNodes: ReadonlySet<unknown> = new Set(),
  ): boolean => {
    const target = unwrapExpression(valueNode);
    if (!isRecord(target) || visitedNodes.has(target)) return false;
    const nextNodes = new Set(visitedNodes);
    nextNodes.add(target);
    if (target.type === "Literal") {
      return typeof target.value === "string";
    }
    if (target.type === "TemplateLiteral") {
      return true;
    }
    if (target.type === "BinaryExpression" && target.operator === "+") {
      return true;
    }
    if (target.type === "ConditionalExpression") {
      return (
        isDefinedPropValue(target.consequent, nextNodes) &&
        isDefinedPropValue(target.alternate, nextNodes)
      );
    }
    if (target.type === "LogicalExpression") {
      if (target.operator === "??") {
        return (
          isDefinedPropValue(target.left, nextNodes) ||
          isDefinedPropValue(target.right, nextNodes)
        );
      }
      if (target.operator === "||") {
        return isDefinedPropValue(target.right, nextNodes);
      }
      return false;
    }
    if (target.type === "Identifier" && typeof target.name === "string") {
      const binding = scopeIndex.resolveNameAt(target, target.name);
      if (
        binding === undefined ||
        binding.mutated ||
        binding.sources.length === 0
      ) {
        return false;
      }
      return binding.sources.every((source) => {
        if (source.kind === "expr") {
          return isDefinedPropValue(source.node, nextNodes);
        }
        const lookup = resolveStrictObjectProperty(
          source.object,
          source.key,
          scopeIndex,
          nextNodes,
          isUnescapedBinding,
        );
        return (
          lookup.complete &&
          lookup.definite &&
          lookup.values.length > 0 &&
          lookup.values.every((val) => isDefinedPropValue(val, nextNodes))
        );
      });
    }
    if (target.type === "MemberExpression") {
      const propKey = resolveMemberProperty(target);
      if (propKey === undefined) return false;
      const lookup = resolveStrictObjectProperty(
        target.object,
        propKey,
        scopeIndex,
        nextNodes,
        isUnescapedBinding,
      );
      return (
        lookup.complete &&
        lookup.definite &&
        lookup.values.length > 0 &&
        lookup.values.every((val) => isDefinedPropValue(val, nextNodes))
      );
    }
    return false;
  };

  const resolveHrefSpreadEffect = (
    objNode: unknown,
  ): "defined" | "cleared" | "absent" => {
    const lookup = resolveStrictObjectProperty(
      objNode,
      "href",
      scopeIndex,
      new Set(),
      isUnescapedBinding,
    );
    if (!lookup.complete) return "cleared";
    if (lookup.definite) {
      return lookup.values.length > 0 &&
        lookup.values.every((val) => isDefinedPropValue(val))
        ? "defined"
        : "cleared";
    }
    if (lookup.values.length > 0) {
      return lookup.values.every((val) => isDefinedPropValue(val))
        ? "absent"
        : "cleared";
    }
    return "absent";
  };

  const checkPropEntry = (
    propName: string,
    propValue: unknown,
    contextTags: readonly string[],
    isFactory: boolean,
    hasHref: boolean,
  ): void => {
    const suffix = isFactory ? " in element factory call" : "";
    if (propName === "formMethod" || propName === "formAction") {
      violations.push(
        `${filePath}: ${propName} forbidden; ${FORM_METHOD_RULE}`,
      );
      return;
    }
    if (propName === "asChild") {
      violations.push(
        isFactory
          ? `${filePath}: forbidden asChild prop in element factory call`
          : `${filePath}: forbidden Radix-style asChild prop; use UI SDK render prop`,
      );
      return;
    }
    if (propName === "role") {
      for (const rawRole of collectStaticStrings(propValue, scopeIndex)) {
        for (const roleToken of rawRole.trim().split(/\s+/)) {
          const roleVal = roleToken.toLowerCase();
          if (roleVal === "") continue;
          if (FORBIDDEN_INTERACTIVE_ROLES.has(roleVal)) {
            violations.push(
              isFactory
                ? `${filePath}: hand-rolled interactive ARIA role="${roleVal}" in element factory call`
                : `${filePath}: hand-rolled interactive ARIA role="${roleVal}" forbidden; use @nech/ui primitive`,
            );
          } else if (
            !options.allowDirectUiSdkImports &&
            FORBIDDEN_APP_STATUS_ROLES.has(roleVal)
          ) {
            violations.push(
              `${filePath}: raw ARIA role="${roleVal}"${suffix} forbidden outside packages/ui; use @nech/ui Alert or Toast`,
            );
          }
        }
      }
      return;
    }
    if (!options.allowDirectUiSdkImports) {
      for (const tag of contextTags) {
        if (!isNonInteractiveHtmlTag(tag, hasHref)) continue;
        if (FORBIDDEN_STATIC_TAG_HANDLERS.has(propName)) {
          violations.push(
            `${filePath}: interactive handler ${propName} on non-interactive <${tag}>${suffix} forbidden outside packages/ui; use @nech/ui interactive primitive`,
          );
        } else if (propName === "tabIndex") {
          const tabIndexValues = collectStaticNumbers(propValue, scopeIndex);
          const allNegative =
            tabIndexValues.length > 0 &&
            tabIndexValues.every((value) => value !== undefined && value < 0);
          if (!allNegative) {
            violations.push(
              `${filePath}: non-negative tabIndex on non-interactive <${tag}>${suffix} forbidden outside packages/ui; use @nech/ui interactive primitive`,
            );
          }
        }
      }
    }
  };

  const isProvenProp = (
    objNode: unknown,
    name: string,
    expected: string,
  ): boolean => {
    const lookup = resolveStrictObjectProperty(
      objNode,
      name,
      scopeIndex,
      new Set(),
      isUnescapedBinding,
    );
    return (
      lookup.complete &&
      lookup.definite &&
      lookup.values.length > 0 &&
      lookup.values.every((val) => readStaticString(val) === expected)
    );
  };

  const inspectObjectProps = (
    objNode: unknown,
    contextTags: readonly string[],
    uiInputName: string | undefined,
    isFactory: boolean,
    hasHref: boolean,
    visitedNodes: ReadonlySet<unknown> = new Set(),
  ): void => {
    const target = unwrapExpression(objNode);
    if (!isRecord(target) || visitedNodes.has(target)) return;
    const nextNodes = new Set(visitedNodes);
    nextNodes.add(target);
    if (target.type === "Identifier" && typeof target.name === "string") {
      const binding = scopeIndex.resolveNameAt(target, target.name);
      if (binding === undefined) return;
      for (const source of binding.sources) {
        if (source.kind === "expr") {
          inspectObjectProps(
            source.node,
            contextTags,
            uiInputName,
            isFactory,
            hasHref,
            nextNodes,
          );
        } else {
          const matched = resolveObjectPropertyInScope(
            source.object,
            source.key,
            scopeIndex,
            nextNodes,
          );
          for (const val of matched) {
            inspectObjectProps(
              val,
              contextTags,
              uiInputName,
              isFactory,
              hasHref,
              nextNodes,
            );
          }
        }
      }
      if (binding.mutatedPropKeys.has("tabIndex")) {
        checkPropEntry("tabIndex", undefined, contextTags, isFactory, hasHref);
      }
      for (const [mutatedKey, mutatedValues] of binding.propMutations) {
        for (const mutatedVal of mutatedValues) {
          if (mutatedKey === "type") {
            if (uiInputName !== undefined && hasFileTypeValue(mutatedVal)) {
              const suffix = isFactory ? " in element factory call" : "";
              violations.push(
                `${filePath}: <${uiInputName} type="file">${suffix} forbidden outside packages/ui; use @nech/ui FileInput`,
              );
            }
          } else if (mutatedKey === "tabIndex") {
            if (!binding.mutatedPropKeys.has("tabIndex")) {
              checkPropEntry(
                mutatedKey,
                mutatedVal,
                contextTags,
                isFactory,
                hasHref,
              );
            }
          } else {
            checkPropEntry(
              mutatedKey,
              mutatedVal,
              contextTags,
              isFactory,
              hasHref,
            );
          }
        }
      }
      for (const assignedObj of binding.assignedObjects) {
        inspectObjectProps(
          assignedObj,
          contextTags,
          uiInputName,
          isFactory,
          hasHref,
          nextNodes,
        );
      }
      return;
    }
    if (target.type === "ConditionalExpression") {
      inspectObjectProps(
        target.consequent,
        contextTags,
        uiInputName,
        isFactory,
        hasHref,
        nextNodes,
      );
      inspectObjectProps(
        target.alternate,
        contextTags,
        uiInputName,
        isFactory,
        hasHref,
        nextNodes,
      );
      return;
    }
    if (target.type === "LogicalExpression") {
      if (target.operator === "&&") {
        inspectObjectProps(
          target.right,
          contextTags,
          uiInputName,
          isFactory,
          hasHref,
          nextNodes,
        );
      } else {
        inspectObjectProps(
          target.left,
          contextTags,
          uiInputName,
          isFactory,
          hasHref,
          nextNodes,
        );
        inspectObjectProps(
          target.right,
          contextTags,
          uiInputName,
          isFactory,
          hasHref,
          nextNodes,
        );
      }
      return;
    }
    if (target.type === "MemberExpression") {
      const propKey = resolveMemberProperty(target);
      if (propKey === undefined) return;
      const matched = resolveObjectPropertyInScope(
        target.object,
        propKey,
        scopeIndex,
        nextNodes,
      );
      for (const val of matched) {
        inspectObjectProps(
          val,
          contextTags,
          uiInputName,
          isFactory,
          hasHref,
          nextNodes,
        );
      }
      return;
    }
    if (
      target.type !== "ObjectExpression" ||
      !Array.isArray(target.properties)
    ) {
      return;
    }
    for (const prop of target.properties) {
      if (isRecord(prop) && prop.type === "SpreadElement") {
        inspectObjectProps(
          prop.argument,
          contextTags,
          uiInputName,
          isFactory,
          hasHref,
          nextNodes,
        );
        continue;
      }
      const key = readObjectPropKey(prop);
      if (key === undefined || !isRecord(prop)) continue;
      if (key === "type") {
        if (uiInputName !== undefined && hasFileTypeValue(prop.value)) {
          const suffix = isFactory ? " in element factory call" : "";
          violations.push(
            `${filePath}: <${uiInputName} type="file">${suffix} forbidden outside packages/ui; use @nech/ui FileInput`,
          );
        }
      } else {
        checkPropEntry(key, prop.value, contextTags, isFactory, hasHref);
      }
    }
  };

  walkAst(parsed.program, (node) => {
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
      const resolvedTags: string[] = [];
      if (
        node.name.type === "JSXIdentifier" &&
        typeof node.name.name === "string"
      ) {
        if (/^[a-z]/.test(node.name.name)) {
          resolvedTags.push(node.name.name);
        } else {
          const binding = scopeIndex.resolveNameAt(node.name, node.name.name);
          if (binding !== undefined) {
            for (const source of binding.sources) {
              if (source.kind === "expr") {
                resolvedTags.push(
                  ...collectStaticStrings(source.node, scopeIndex),
                );
              } else {
                const propValues = resolveObjectPropertyInScope(
                  source.object,
                  source.key,
                  scopeIndex,
                );
                for (const val of propValues) {
                  resolvedTags.push(...collectStaticStrings(val, scopeIndex));
                }
              }
            }
          }
        }
      } else if (node.name.type === "JSXMemberExpression") {
        for (const val of resolveJsxMemberValues(node.name)) {
          resolvedTags.push(...collectStaticStrings(val, scopeIndex));
        }
      }

      const uniqueTags = [...new Set(resolvedTags)];
      for (const tag of uniqueTags) {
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
              const typeVal = readStaticString(
                normalizeJsxAttrValue(attr.value),
              );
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

      if (uniqueTags.includes("form")) {
        let isPost = false;
        for (const attr of attrs) {
          if (!isRecord(attr)) continue;
          if (attr.type === "JSXSpreadAttribute") isPost = false;
          else if (readJsxAttrName(attr) === "method")
            isPost =
              readStaticString(normalizeJsxAttrValue(attr.value)) === "post";
        }
        if (!isPost) violations.push(`${filePath}: ${FORM_METHOD_RULE}`);
      }

      const uiInputName = !options.allowDirectUiSdkImports
        ? isUiInputNode(node.name)
        : undefined;
      const contextTags = uniqueTags;
      let hasHref = false;
      for (const attr of attrs) {
        if (isRecord(attr) && attr.type === "JSXSpreadAttribute") {
          const effect = resolveHrefSpreadEffect(attr.argument);
          if (effect === "defined") {
            hasHref = true;
          } else if (effect === "cleared") {
            hasHref = false;
          }
          continue;
        }
        if (readJsxAttrName(attr) === "href" && isRecord(attr)) {
          hasHref = isDefinedPropValue(attr.value);
        }
      }

      for (const attr of attrs) {
        if (isRecord(attr) && attr.type === "JSXSpreadAttribute") {
          inspectObjectProps(
            attr.argument,
            contextTags,
            uiInputName,
            false,
            hasHref,
          );
          continue;
        }
        const attrName = readJsxAttrName(attr);
        if (attrName === undefined || !isRecord(attr)) continue;
        const attrValue = normalizeJsxAttrValue(attr.value);
        if (attrName === "type") {
          if (uiInputName !== undefined && hasFileTypeValue(attrValue)) {
            violations.push(
              `${filePath}: <${uiInputName} type="file"> forbidden outside packages/ui; use @nech/ui FileInput`,
            );
          }
        } else {
          checkPropEntry(attrName, attrValue, contextTags, false, hasHref);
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

      if (!isReactFactoryNode(node.callee) || args.length === 0) return;

      const tagArgs = collectStaticStrings(args[0], scopeIndex);
      const uiInputFactoryName = !options.allowDirectUiSdkImports
        ? isUiInputNode(args[0])
        : undefined;
      const propsArg = args[1];
      const hasHiddenType = isProvenProp(propsArg, "type", "hidden");
      const hasHref = resolveHrefSpreadEffect(propsArg) === "defined";

      inspectObjectProps(propsArg, tagArgs, uiInputFactoryName, true, hasHref);
      if (
        tagArgs.includes("form") &&
        !isProvenProp(propsArg, "method", "post")
      ) {
        violations.push(`${filePath}: ${FORM_METHOD_RULE}`);
      }

      for (const tagArg of tagArgs) {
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

  if (options.isDesignTokensPackage !== true) {
    const tokenViolations = validateDesignTokenClassesFromProgram(
      filePath,
      parsed.program,
      ALLOWED_DESIGN_COLOR_TOKENS,
      scopeIndex,
    );
    for (const violation of tokenViolations) {
      violations.push(violation.message);
    }
  }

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

export function checkUiSdkGate(
  repoRoot: RepoRoot = REPO_ROOT,
): UiSdkGateReport {
  const root = repoRoot ?? REPO_ROOT;
  const violations: string[] = [...checkUiSdkManifests(root)];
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
      dir: join(root, "packages", "ui", "src"),
      allowDirectUiSdkImports: true,
      isUiComponents: true,
    },
    {
      dir: join(root, "packages", "design-tokens", "src"),
      allowDirectUiSdkImports: false,
      isDesignTokensPackage: true,
    },
  ];

  const appsDir = join(root, "apps");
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
      const rel = relative(root, file) || file;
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
      const rel = relative(root, cssFile) || cssFile;
      violations.push(...scanUiCssFile(rel, readFileSync(cssFile, "utf8")));
    }
  }

  if (uiSdkImportsInComponents === 0) {
    violations.push(
      "packages/ui/src must import primitives from @ui-sdk/react or @ui-sdk/core",
    );
  }

  const tokensCssPath = join(
    root,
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
