import { readFileSync } from "node:fs";
import { resolve } from "node:path";

interface CssRule {
  readonly context: readonly string[];
  readonly selector: string;
  readonly declarations: ReadonlyMap<string, string>;
}

function readAppStylesheet(file: string): string {
  return readFileSync(
    resolve(import.meta.dir, "..", "src", "app", file),
    "utf8",
  ).replace(/@import "(\.{1,2}\/[^"]+)";/g, (_statement, imported: string) =>
    readAppStylesheet(imported),
  );
}

function parseDeclarations(body: string): ReadonlyMap<string, string> {
  return new Map(
    body
      .split(";")
      .map((line) => line.trim())
      .filter((line) => line.includes(":"))
      .map((line) => {
        const colon = line.indexOf(":");
        return [
          line.slice(0, colon).trim(),
          line.slice(colon + 1).trim(),
        ] as const;
      }),
  );
}

function parseCssRules(css: string): readonly CssRule[] {
  const rules: CssRule[] = [];
  const context: string[] = [];
  let pending = "";
  for (const char of css) {
    if (char === "{") {
      context.push(pending.slice(pending.lastIndexOf(";") + 1).trim());
      pending = "";
    } else if (char === "}") {
      const declarations = parseDeclarations(pending);
      const selector = context.pop() ?? "";
      if (declarations.size > 0)
        rules.push({ context: [...context], selector, declarations });
      pending = "";
    } else {
      pending += char;
    }
  }
  return rules;
}

export function selectorList(rule: CssRule): readonly string[] {
  return rule.selector.split(",").map((selector) => selector.trim());
}

export function cascadedDeclarations(
  rules: readonly CssRule[],
  classList: string,
): ReadonlyMap<string, string> {
  const selectors = classList.split(" ").map((name) => `.${name}`);
  return new Map(
    rules
      .filter((rule) =>
        selectorList(rule).some((selector) => selectors.includes(selector)),
      )
      .flatMap((rule) => [...rule.declarations]),
  );
}

export function colorTokens(
  rules: readonly CssRule[],
  classList: string,
): ReadonlyMap<string, string> {
  const prefix = "--nech-color-";
  return new Map(
    [...cascadedDeclarations(rules, classList)]
      .filter(([name]) => name.startsWith(prefix))
      .map(([name, value]) => [name.slice(prefix.length), value] as const),
  );
}

function linearChannel(value: number): number {
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(hex: string): number {
  if (!/^#[0-9a-f]{6}$/i.test(hex))
    throw new Error(`expected a six digit hex colour, received "${hex}"`);
  const channel = (start: number) =>
    linearChannel(Number.parseInt(hex.slice(start, start + 2), 16) / 255);
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

export function contrastRatio(first: string, second: string): number {
  const lighter = Math.max(relativeLuminance(first), relativeLuminance(second));
  const darker = Math.min(relativeLuminance(first), relativeLuminance(second));
  return (lighter + 0.05) / (darker + 0.05);
}

export const siteRules = parseCssRules(readAppStylesheet("globals.css"));

export function styleOf(
  selector: string,
  property: string,
  from?: string,
): string {
  const value = siteRules
    .findLast(
      ({ context, selector: known, declarations }) =>
        known === selector &&
        declarations.has(property) &&
        context.find((part) => part.startsWith("@media")) ===
          (from === undefined ? undefined : `@media (min-width: ${from})`),
    )
    ?.declarations.get(property);
  if (value === undefined)
    throw new Error(`No rule gives ${selector} the property ${property}`);
  return value;
}
