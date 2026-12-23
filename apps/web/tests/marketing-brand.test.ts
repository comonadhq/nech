import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import DocsLayout from "../src/app/docs/layout";
import Home from "../src/app/page";
import StatusLayout from "../src/app/status/layout";
import { BrandMark } from "../src/components/brand-mark";

interface CssRule {
  readonly context: readonly string[];
  readonly selector: string;
  readonly declarations: ReadonlyMap<string, string>;
}

const TEXT_CONTRAST_MINIMUM = 4.5;
const FOCUS_RING_CONTRAST_MINIMUM = 3;

const DARK_GROUNDS = ["marketing-bakelite", "marketing-cobalt"] as const;
const GROUNDS = ["marketing", ...DARK_GROUNDS] as const;

const TEXT_PAIRS = [
  ["ink", "canvas"],
  ["ink", "surface"],
  ["ink", "surface-subtle"],
  ["ink", "surface-hover"],
  ["ink", "accent-subtle"],
  ["ink-secondary", "canvas"],
  ["ink-secondary", "surface"],
  ["ink-secondary", "surface-subtle"],
  ["ink-secondary", "surface-hover"],
  ["ink-muted", "canvas"],
  ["ink-muted", "surface"],
  ["ink-muted", "surface-subtle"],
  ["ink-muted", "surface-hover"],
  ["accent", "canvas"],
  ["accent", "surface"],
  ["accent", "accent-subtle"],
  ["accent-ink", "accent"],
  ["accent-ink", "accent-hover"],
  ["danger", "canvas"],
  ["danger", "surface"],
  ["danger", "danger-subtle"],
] as const;

const FOCUS_RING_PAIRS = [
  ["focus-ring", "canvas"],
  ["focus-ring", "surface"],
  ["focus-ring", "surface-subtle"],
] as const;

function readAppStylesheet(file: string): string {
  return readFileSync(
    resolve(import.meta.dir, "..", "src", "app", file),
    "utf8",
  ).replace(/@import "\.\/([^"]+)";/g, (_statement, imported: string) =>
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

function selectorList(rule: CssRule): readonly string[] {
  return rule.selector.split(",").map((selector) => selector.trim());
}

function cascadedDeclarations(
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

function colorTokens(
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

function contrastRatio(first: string, second: string): number {
  const lighter = Math.max(relativeLuminance(first), relativeLuminance(second));
  const darker = Math.min(relativeLuminance(first), relativeLuminance(second));
  return (lighter + 0.05) / (darker + 0.05);
}

function pairsBelow(
  tokens: ReadonlyMap<string, string>,
  pairs: ReadonlyArray<readonly [string, string]>,
  minimum: number,
): readonly string[] {
  return pairs.flatMap(([front, back]) => {
    const ratio = contrastRatio(
      tokens.get(front) ?? "",
      tokens.get(back) ?? "",
    );
    return ratio < minimum ? [`${front} on ${back} ${ratio.toFixed(2)}`] : [];
  });
}

const siteRules = parseCssRules(readAppStylesheet("globals.css"));

describe("marketing brand layer", () => {
  test("the contrast formula gives the published brand ratios", () => {
    expect(contrastRatio("#ffffff", "#2a4bf0").toFixed(2)).toBe("6.24");
    expect(contrastRatio("#1d1311", "#2a4bf0").toFixed(2)).toBe("2.92");
    expect(contrastRatio("#ffffff", "#e8432e").toFixed(2)).toBe("3.98");
  });

  test.each(GROUNDS)(
    "%s keeps text at 4.5:1 and the focus ring at 3:1",
    (ground) => {
      const tokens = colorTokens(siteRules, ground);
      expect(pairsBelow(tokens, TEXT_PAIRS, TEXT_CONTRAST_MINIMUM)).toEqual([]);
      expect(
        pairsBelow(tokens, FOCUS_RING_PAIRS, FOCUS_RING_CONTRAST_MINIMUM),
      ).toEqual([]);
    },
  );

  test.each(DARK_GROUNDS)(
    "%s wins over every light colour on the same element",
    (ground) => {
      expect(colorTokens(siteRules, `marketing ${ground}`)).toEqual(
        colorTokens(siteRules, ground),
      );
    },
  );

  test("a light card inside a dark ground inherits no dark colour", () => {
    const [light, bakelite, cobalt] = GROUNDS.map((ground) =>
      [...colorTokens(siteRules, ground).keys()].sort(),
    );
    expect(light).toContain("ink");
    expect(bakelite).toEqual(light);
    expect(cobalt).toEqual(light);
  });

  test("each ground paints its own text colour, background and font", () => {
    for (const ground of GROUNDS) {
      const painted = cascadedDeclarations(siteRules, ground);
      expect(painted.get("color")).toBe("var(--nech-color-ink)");
      expect(painted.get("background-color")).toBe("var(--nech-color-canvas)");
      expect(painted.get("font-family")).toBe("var(--nech-font-sans)");
    }
  });

  test("a bare code element in the marketing scope uses the handle font", () => {
    expect(
      cascadedDeclarations(siteRules, "marketing").get(
        "--default-mono-font-family",
      ),
    ).toBe("var(--nech-font-mono)");
  });
});

describe("site shell", () => {
  test("element styles apply only inside the shell and keep element specificity", () => {
    const baseRules = siteRules.filter((rule) =>
      rule.context.includes("@layer base"),
    );
    expect(baseRules.map((rule) => rule.selector).sort()).toEqual([
      "a",
      "code",
      "h1",
      "h2",
      "main",
      "p",
      "pre",
    ]);
    for (const rule of baseRules)
      expect(rule.context).toEqual(["@layer base", ":where(.site-shell)"]);
  });

  test.each([
    ["docs", createElement(DocsLayout, null, "Page body")],
    ["status", createElement(StatusLayout, null, "Page body")],
    ["home", createElement(Home)],
  ] as const)("%s keeps the site header above its main area", (_name, page) => {
    const html = renderToStaticMarkup(page);
    expect(html).toContain(
      '<div class="site-shell"><header class="site-header">',
    );
    expect(html.match(/<nav aria-label="Main navigation">/g)).toHaveLength(1);
    expect(html).toContain("</nav></header><main>");
    expect(html.match(/<main>/g)).toHaveLength(1);
  });
});

test("the wordmark reads as one word with a decorative mark", () => {
  const html = renderToStaticMarkup(createElement(BrandMark));
  expect(html.replace(/<[^>]+>/g, "")).toBe("nech");
  expect(html).toContain('aria-hidden="true"');
});
