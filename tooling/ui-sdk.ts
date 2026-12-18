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
  "a",
  "area",
  "audio",
  "button",
  "details",
  "dialog",
  "form",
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

function isNonInteractiveHtmlTag(tag: string): boolean {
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
]);

const GRADIENT_INTERPOLATION_MOD =
  "(?:\\/(?:srgb|hsl|oklab|oklch|longer|shorter|increasing|decreasing))?";

const NON_COLOR_BG_PATTERNS: readonly RegExp[] = [
  new RegExp(
    `^linear-(?:to-(?:t|tr|r|br|b|bl|l|tl)|-?[0-9]+|\\[[^\\]]+\\])${GRADIENT_INTERPOLATION_MOD}$`,
  ),
  new RegExp(`^radial(?:-\\[[^\\]]+\\])?${GRADIENT_INTERPOLATION_MOD}$`),
  new RegExp(
    `^conic(?:--?[0-9]+|-\\[[^\\]]+\\])?${GRADIENT_INTERPOLATION_MOD}$`,
  ),
  /^(?:position|size)-(?:\[[^\]]+\]|\(--[^)]+\))$/,
];

const NON_COLOR_TEXT_SIZE_RE =
  /^(?:xs|sm|base|lg|xl|[2-9]xl)(?:\/(?:none|tight|snug|normal|relaxed|loose|[0-9]+(?:\.[0-9]+)?|\[[^\]]+\]))?$/;

const NON_COLOR_TEXT_SHADOW_RE = /^shadow-(?:2xs|xs|sm|md|lg|none|\[[^\]]+\])$/;

const NON_NEGATIVE_INT_RE = /^[0-9]+$/;

const NON_COLOR_BORDER_SPACING_RE =
  /^spacing-(?:[xy]-)?(?:[0-9]+(?:\.[0-9]+)?|px|\[[^\]]+\])$/;

const NON_COLOR_OUTLINE_OFFSET_RE = /^offset-(?:[0-9]+|\[[^\]]+\])$/;

type ColorUtilityPrefix = "bg" | "text" | "border" | "outline";

interface ParsedColorUtility {
  readonly prefix: ColorUtilityPrefix;
  readonly directional: boolean;
  readonly rawValue: string;
}

const DIRECTIONAL_BORDER_RE = /^border-(?:t|r|b|l|x|y|s|e)-(.+)$/;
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

function collectStaticStrings(
  node: unknown,
  varInits?: ReadonlyMap<string, readonly unknown[]>,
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
      ...collectStaticStrings(target.consequent, varInits, nextNodes),
      ...collectStaticStrings(target.alternate, varInits, nextNodes),
    ];
  }
  if (target.type === "LogicalExpression") {
    return [
      ...collectStaticStrings(target.left, varInits, nextNodes),
      ...collectStaticStrings(target.right, varInits, nextNodes),
    ];
  }
  if (
    varInits !== undefined &&
    target.type === "Identifier" &&
    typeof target.name === "string"
  ) {
    const inits = varInits.get(target.name);
    if (inits === undefined) return [];
    const results: string[] = [];
    for (const init of inits) {
      results.push(...collectStaticStrings(init, varInits, nextNodes));
    }
    return results;
  }
  return [];
}

function collectStaticNumbers(
  node: unknown,
  varInits?: ReadonlyMap<string, readonly unknown[]>,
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
    const inner = collectStaticNumbers(target.argument, varInits, nextNodes);
    if (target.operator === "-") {
      return inner.map((val) => (val === undefined ? undefined : -val));
    }
    if (target.operator === "+") {
      return inner;
    }
    return [undefined];
  }
  if (
    varInits !== undefined &&
    target.type === "Identifier" &&
    typeof target.name === "string"
  ) {
    const inits = varInits.get(target.name);
    if (inits === undefined || inits.length === 0) return [undefined];
    const results: (number | undefined)[] = [];
    for (const init of inits) {
      results.push(...collectStaticNumbers(init, varInits, nextNodes));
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
        NON_COLOR_BG_VALUES.has(value) ||
        NON_COLOR_BG_PATTERNS.some((pattern) => pattern.test(rawValue))
      );
    case "text":
      return (
        NON_COLOR_TEXT_VALUES.has(value) || NON_COLOR_TEXT_SHADOW_RE.test(value)
      );
    case "border":
      if (directional) {
        return NON_NEGATIVE_INT_RE.test(value);
      }
      return (
        NON_NEGATIVE_INT_RE.test(value) ||
        NON_COLOR_BORDER_VALUES.has(value) ||
        NON_COLOR_BORDER_SPACING_RE.test(value)
      );
    case "outline":
      return (
        NON_NEGATIVE_INT_RE.test(value) ||
        NON_COLOR_OUTLINE_VALUES.has(value) ||
        NON_COLOR_OUTLINE_OFFSET_RE.test(value)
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

function collectVariableInits(
  program: unknown,
): ReadonlyMap<string, readonly unknown[]> {
  const inits = new Map<string, unknown[]>();
  walkAst(program, (node) => {
    if (
      node.type === "VariableDeclarator" &&
      isRecord(node.id) &&
      node.id.type === "Identifier" &&
      typeof node.id.name === "string" &&
      node.init !== undefined &&
      node.init !== null
    ) {
      const existing = inits.get(node.id.name);
      if (existing !== undefined) {
        existing.push(node.init);
      } else {
        inits.set(node.id.name, [node.init]);
      }
    }
  });
  return inits;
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

function validateDesignTokenClassesFromProgram(
  filePath: string,
  program: unknown,
  allowedColorTokens: TokenCatalog,
): readonly TokenViolation[] {
  const varInits = collectVariableInits(program);
  const violations: TokenViolation[] = [];
  const seen = new Set<string>();

  const inspectToken = (rawToken: string): void => {
    const stripped = stripVariantPrefixes(rawToken);
    const cleaned = stripped.replace(/^!/, "").replace(/!$/, "");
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

  const resolveObjectProperty = (
    objNode: unknown,
    propKey: string,
    visitedBindings: ReadonlySet<string>,
    visitedNodes: ReadonlySet<unknown>,
  ): readonly unknown[] => {
    const target = unwrapExpression(objNode);
    if (!isRecord(target) || visitedNodes.has(target)) return [];
    const nextNodes = new Set(visitedNodes);
    nextNodes.add(target);
    if (
      target.type === "ObjectExpression" &&
      Array.isArray(target.properties)
    ) {
      const matches: unknown[] = [];
      for (const prop of target.properties) {
        if (isRecord(prop) && prop.type === "SpreadElement") {
          matches.push(
            ...resolveObjectProperty(
              prop.argument,
              propKey,
              visitedBindings,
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
      if (visitedBindings.has(target.name)) return [];
      const boundInits = varInits.get(target.name);
      if (boundInits === undefined) return [];
      const nextVisited = new Set(visitedBindings);
      nextVisited.add(target.name);
      const matches: unknown[] = [];
      for (const init of boundInits) {
        matches.push(
          ...resolveObjectProperty(init, propKey, nextVisited, nextNodes),
        );
      }
      return matches;
    }
    if (target.type === "MemberExpression") {
      const parentKey = resolveMemberProperty(target);
      if (parentKey === undefined) return [];
      const parentValues = resolveObjectProperty(
        target.object,
        parentKey,
        visitedBindings,
        nextNodes,
      );
      const matches: unknown[] = [];
      for (const val of parentValues) {
        matches.push(
          ...resolveObjectProperty(val, propKey, visitedBindings, nextNodes),
        );
      }
      return matches;
    }
    return [];
  };

  const inspectExpr = (
    node: unknown,
    visitedBindings: ReadonlySet<string>,
    objectMode: "clsx" | "values",
    visitedNodes: ReadonlySet<unknown> = new Set(),
  ): void => {
    if (Array.isArray(node)) {
      for (const item of node)
        inspectExpr(item, visitedBindings, objectMode, visitedNodes);
      return;
    }
    const target = unwrapExpression(node);
    if (!isRecord(target) || visitedNodes.has(target)) return;
    const nextNodes = new Set(visitedNodes);
    nextNodes.add(target);
    if (target.type === "Literal" && typeof target.value === "string") {
      for (const token of splitClassTokens(target.value)) inspectToken(token);
      return;
    }
    if (target.type === "TemplateLiteral") {
      for (const token of extractSafeTemplateTokens(target))
        inspectToken(token);
      if (Array.isArray(target.expressions)) {
        for (const expr of target.expressions) {
          inspectExpr(expr, visitedBindings, "values", nextNodes);
        }
      }
      return;
    }
    if (target.type === "BinaryExpression" && target.operator === "+") {
      inspectExpr(target.left, visitedBindings, "values", nextNodes);
      inspectExpr(target.right, visitedBindings, "values", nextNodes);
      return;
    }
    if (target.type === "SpreadElement") {
      inspectExpr(target.argument, visitedBindings, objectMode, nextNodes);
      return;
    }
    if (target.type === "Identifier" && typeof target.name === "string") {
      if (visitedBindings.has(target.name)) return;
      const boundInits = varInits.get(target.name);
      if (boundInits !== undefined) {
        const nextVisited = new Set(visitedBindings);
        nextVisited.add(target.name);
        for (const init of boundInits) {
          inspectExpr(init, nextVisited, objectMode, nextNodes);
        }
      }
      return;
    }
    if (target.type === "MemberExpression") {
      const propKey = resolveMemberProperty(target);
      if (propKey !== undefined) {
        const matched = resolveObjectProperty(
          target.object,
          propKey,
          visitedBindings,
          nextNodes,
        );
        for (const valueNode of matched) {
          inspectExpr(valueNode, visitedBindings, objectMode, nextNodes);
        }
      } else {
        inspectExpr(target.object, visitedBindings, "values", nextNodes);
      }
      return;
    }
    if (target.type === "ConditionalExpression") {
      inspectExpr(target.consequent, visitedBindings, objectMode, nextNodes);
      inspectExpr(target.alternate, visitedBindings, objectMode, nextNodes);
      return;
    }
    if (target.type === "LogicalExpression") {
      if (target.operator === "&&") {
        inspectExpr(target.right, visitedBindings, objectMode, nextNodes);
      } else {
        inspectExpr(target.left, visitedBindings, objectMode, nextNodes);
        inspectExpr(target.right, visitedBindings, objectMode, nextNodes);
      }
      return;
    }
    if (target.type === "ArrayExpression" && Array.isArray(target.elements)) {
      for (const el of target.elements) {
        inspectExpr(el, visitedBindings, objectMode, nextNodes);
      }
      return;
    }
    if (
      target.type === "ObjectExpression" &&
      Array.isArray(target.properties)
    ) {
      for (const prop of target.properties) {
        if (isRecord(prop) && prop.type === "SpreadElement") {
          inspectExpr(prop.argument, visitedBindings, objectMode, nextNodes);
          continue;
        }
        if (isRecord(prop) && prop.type === "Property") {
          if (objectMode === "clsx") {
            const key = readObjectPropKey(prop);
            if (key !== undefined) {
              for (const token of splitClassTokens(key)) inspectToken(token);
            }
          } else {
            inspectExpr(prop.value, visitedBindings, "values", nextNodes);
          }
        }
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
          inspectExpr(arg, visitedBindings, nextMode, nextNodes);
        }
        return;
      }
      if (target.callee.type === "MemberExpression") {
        const methodName = resolveMemberProperty(target.callee);
        if (
          methodName === "join" ||
          methodName === "filter" ||
          methodName === "trim" ||
          methodName === "flat"
        ) {
          inspectExpr(
            target.callee.object,
            visitedBindings,
            "values",
            nextNodes,
          );
        } else if (methodName === "concat") {
          inspectExpr(
            target.callee.object,
            visitedBindings,
            "values",
            nextNodes,
          );
          if (Array.isArray(target.arguments)) {
            for (const arg of target.arguments) {
              inspectExpr(arg, visitedBindings, "values", nextNodes);
            }
          }
        }
      }
    }
  };

  walkAst(program, (node) => {
    if (node.type === "JSXAttribute" && readJsxAttrName(node) === "className") {
      inspectExpr(normalizeJsxAttrValue(node.value), new Set(), "values");
      return;
    }
    if (node.type === "Property" && readObjectPropKey(node) === "className") {
      inspectExpr(node.value, new Set(), "values");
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
      for (const arg of node.arguments) {
        inspectExpr(arg, new Set(), mode);
      }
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
  return validateDesignTokenClassesFromProgram(
    filePath,
    parsed.program,
    allowedColorTokens ?? ALLOWED_DESIGN_COLOR_TOKENS,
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

  const varInits = collectVariableInits(parsed.program);
  const reactFactoryIdentifiers = new Set<string>(REACT_FACTORY_NAMES);
  const reactNamespaces = new Set<string>(["React"]);
  const uiInputIdentifiers = new Set<string>(["Input"]);
  const uiNamespaces = new Set<string>();

  const hasFileTypeValue = (valueNode: unknown): boolean =>
    collectStaticStrings(valueNode, varInits).some(
      (value) => value.toLowerCase() === "file",
    );

  const isUiInputJsxName = (
    nameNode: Readonly<Record<string, unknown>>,
  ): string | undefined => {
    if (
      nameNode.type === "JSXIdentifier" &&
      typeof nameNode.name === "string"
    ) {
      return uiInputIdentifiers.has(nameNode.name) ? nameNode.name : undefined;
    }
    if (
      nameNode.type === "JSXMemberExpression" &&
      isRecord(nameNode.object) &&
      nameNode.object.type === "JSXIdentifier" &&
      typeof nameNode.object.name === "string" &&
      uiNamespaces.has(nameNode.object.name) &&
      isRecord(nameNode.property) &&
      nameNode.property.type === "JSXIdentifier" &&
      nameNode.property.name === "Input"
    ) {
      return `${nameNode.object.name}.Input`;
    }
    return undefined;
  };

  const isUiInputRuntimeNode = (argNode: unknown): string | undefined => {
    const unwrapped = unwrapExpression(argNode);
    if (!isRecord(unwrapped)) return undefined;
    if (unwrapped.type === "Identifier" && typeof unwrapped.name === "string") {
      return uiInputIdentifiers.has(unwrapped.name)
        ? unwrapped.name
        : undefined;
    }
    if (
      unwrapped.type === "MemberExpression" &&
      isRecord(unwrapped.object) &&
      unwrapped.object.type === "Identifier" &&
      typeof unwrapped.object.name === "string" &&
      uiNamespaces.has(unwrapped.object.name)
    ) {
      const propName =
        unwrapped.computed === true
          ? readStaticString(unwrapped.property)
          : isRecord(unwrapped.property) &&
              unwrapped.property.type === "Identifier" &&
              typeof unwrapped.property.name === "string"
            ? unwrapped.property.name
            : undefined;
      if (propName === "Input") {
        return `${unwrapped.object.name}.Input`;
      }
    }
    return undefined;
  };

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
      if (source === "@nech/ui" && Array.isArray(node.specifiers)) {
        for (const spec of node.specifiers) {
          if (!isRecord(spec) || !isRecord(spec.local)) continue;
          const localName =
            typeof spec.local.name === "string" ? spec.local.name : undefined;
          if (localName === undefined) continue;
          if (spec.type === "ImportNamespaceSpecifier") {
            uiNamespaces.add(localName);
          } else if (
            spec.type === "ImportSpecifier" &&
            isRecord(spec.imported) &&
            spec.imported.name === "Input"
          ) {
            uiInputIdentifiers.add(localName);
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
            reactNamespaces.add(localName);
          } else if (
            spec.type === "ImportSpecifier" &&
            isRecord(spec.imported) &&
            typeof spec.imported.name === "string"
          ) {
            if (spec.imported.name === "default") {
              reactNamespaces.add(localName);
            } else if (REACT_FACTORY_NAMES.has(spec.imported.name)) {
              reactFactoryIdentifiers.add(localName);
            }
          }
        }
      }
    }
  });

  const collectVariableAliases = (): boolean => {
    const before =
      reactFactoryIdentifiers.size +
      reactNamespaces.size +
      uiInputIdentifiers.size +
      uiNamespaces.size;
    walkAst(parsed.program, (node) => {
      if (node.type !== "VariableDeclarator") return;
      const init = unwrapExpression(node.init);
      if (!isRecord(init)) return;
      if (
        init.type === "Identifier" &&
        typeof init.name === "string" &&
        isRecord(node.id) &&
        node.id.type === "Identifier" &&
        typeof node.id.name === "string"
      ) {
        if (uiInputIdentifiers.has(init.name)) {
          uiInputIdentifiers.add(node.id.name);
        }
        if (reactFactoryIdentifiers.has(init.name)) {
          reactFactoryIdentifiers.add(node.id.name);
        }
      }
      const isUiNamespaceInit =
        (init.type === "Identifier" &&
          typeof init.name === "string" &&
          uiNamespaces.has(init.name)) ||
        (init.type === "CallExpression" &&
          isRecord(init.callee) &&
          init.callee.type === "Identifier" &&
          init.callee.name === "require" &&
          Array.isArray(init.arguments) &&
          init.arguments.length > 0 &&
          readStaticString(init.arguments[0]) === "@nech/ui");

      if (isUiNamespaceInit && isRecord(node.id)) {
        if (node.id.type === "Identifier" && typeof node.id.name === "string") {
          uiNamespaces.add(node.id.name);
        } else if (
          node.id.type === "ObjectPattern" &&
          Array.isArray(node.id.properties)
        ) {
          for (const prop of node.id.properties) {
            if (!isRecord(prop) || prop.type !== "Property") continue;
            if (
              readObjectPropKey(prop) === "Input" &&
              isRecord(prop.value) &&
              prop.value.type === "Identifier" &&
              typeof prop.value.name === "string"
            ) {
              uiInputIdentifiers.add(prop.value.name);
            }
          }
        }
      } else if (
        init.type === "MemberExpression" &&
        isRecord(init.object) &&
        init.object.type === "Identifier" &&
        typeof init.object.name === "string" &&
        uiNamespaces.has(init.object.name) &&
        isRecord(node.id) &&
        node.id.type === "Identifier" &&
        typeof node.id.name === "string"
      ) {
        const propName =
          init.computed === true
            ? readStaticString(init.property)
            : isRecord(init.property) &&
                init.property.type === "Identifier" &&
                typeof init.property.name === "string"
              ? init.property.name
              : undefined;
        if (propName === "Input") {
          uiInputIdentifiers.add(node.id.name);
        }
      }

      const isReactNamespaceInit =
        (init.type === "Identifier" &&
          typeof init.name === "string" &&
          reactNamespaces.has(init.name)) ||
        (init.type === "CallExpression" &&
          isRecord(init.callee) &&
          init.callee.type === "Identifier" &&
          init.callee.name === "require" &&
          Array.isArray(init.arguments) &&
          init.arguments.length > 0 &&
          (readStaticString(init.arguments[0]) === "react" ||
            readStaticString(init.arguments[0]) === "react/jsx-runtime" ||
            readStaticString(init.arguments[0]) === "react/jsx-dev-runtime"));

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
        init.type === "MemberExpression" &&
        isRecord(init.object) &&
        init.object.type === "Identifier" &&
        typeof init.object.name === "string" &&
        reactNamespaces.has(init.object.name) &&
        isRecord(node.id) &&
        node.id.type === "Identifier" &&
        typeof node.id.name === "string"
      ) {
        const propName =
          init.computed === true
            ? readStaticString(init.property)
            : isRecord(init.property) &&
                init.property.type === "Identifier" &&
                typeof init.property.name === "string"
              ? init.property.name
              : undefined;
        if (propName !== undefined && REACT_FACTORY_NAMES.has(propName)) {
          reactFactoryIdentifiers.add(node.id.name);
        }
      }
    });
    const after =
      reactFactoryIdentifiers.size +
      reactNamespaces.size +
      uiInputIdentifiers.size +
      uiNamespaces.size;
    return after > before;
  };
  while (collectVariableAliases()) {
    continue;
  }

  const checkPropEntry = (
    propName: string,
    propValue: unknown,
    contextTags: readonly string[],
    isFactory: boolean,
  ): void => {
    const suffix = isFactory ? " in element factory call" : "";
    if (propName === "asChild") {
      violations.push(
        isFactory
          ? `${filePath}: forbidden asChild prop in element factory call`
          : `${filePath}: forbidden Radix-style asChild prop; use UI SDK render prop`,
      );
      return;
    }
    if (propName === "role") {
      for (const rawRole of collectStaticStrings(propValue, varInits)) {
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
        if (!isNonInteractiveHtmlTag(tag)) continue;
        if (FORBIDDEN_STATIC_TAG_HANDLERS.has(propName)) {
          violations.push(
            `${filePath}: interactive handler ${propName} on non-interactive <${tag}>${suffix} forbidden outside packages/ui; use @nech/ui interactive primitive`,
          );
        } else if (propName === "tabIndex") {
          const tabIndexValues = collectStaticNumbers(propValue, varInits);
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

  const inspectObjectProps = (
    objNode: unknown,
    contextTags: readonly string[],
    uiInputName: string | undefined,
    isFactory: boolean,
    onHiddenState?: (next: boolean) => void,
    visitedNodes: ReadonlySet<unknown> = new Set(),
  ): void => {
    const target = unwrapExpression(objNode);
    if (!isRecord(target) || visitedNodes.has(target)) return;
    const nextNodes = new Set(visitedNodes);
    nextNodes.add(target);
    if (target.type === "Identifier" && typeof target.name === "string") {
      const inits = varInits.get(target.name);
      if (inits === undefined) return;
      for (const init of inits) {
        inspectObjectProps(
          init,
          contextTags,
          uiInputName,
          isFactory,
          onHiddenState,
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
        onHiddenState?.(false);
        inspectObjectProps(
          prop.argument,
          contextTags,
          uiInputName,
          isFactory,
          onHiddenState,
          nextNodes,
        );
        continue;
      }
      const key = readObjectPropKey(prop);
      if (key === undefined || !isRecord(prop)) continue;
      if (key === "type") {
        onHiddenState?.(readStaticString(prop.value) === "hidden");
        if (uiInputName !== undefined && hasFileTypeValue(prop.value)) {
          const suffix = isFactory ? " in element factory call" : "";
          violations.push(
            `${filePath}: <${uiInputName} type="file">${suffix} forbidden outside packages/ui; use @nech/ui FileInput`,
          );
        }
      } else {
        checkPropEntry(key, prop.value, contextTags, isFactory);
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
      let tag: string | undefined;
      if (
        node.name.type === "JSXIdentifier" &&
        typeof node.name.name === "string"
      ) {
        tag = node.name.name;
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

      const uiInputName = !options.allowDirectUiSdkImports
        ? isUiInputJsxName(node.name)
        : undefined;
      const contextTags = tag !== undefined ? [tag] : [];

      for (const attr of attrs) {
        if (isRecord(attr) && attr.type === "JSXSpreadAttribute") {
          inspectObjectProps(attr.argument, contextTags, uiInputName, false);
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
          checkPropEntry(attrName, attrValue, contextTags, false);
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

      const tagArgs = collectStaticStrings(args[0], varInits);
      const uiInputFactoryName = !options.allowDirectUiSdkImports
        ? isUiInputRuntimeNode(args[0])
        : undefined;
      const propsArg = args[1];
      let hasHiddenType = false;

      inspectObjectProps(
        propsArg,
        tagArgs,
        uiInputFactoryName,
        true,
        (next) => {
          hasHiddenType = next;
        },
      );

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
