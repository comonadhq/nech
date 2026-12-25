import { describe, expect, mock, test } from "bun:test";
import { createElement, type ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import DocsLayout from "../src/app/docs/layout";
import Security from "../src/app/docs/security/page";
import NotFound from "../src/app/not-found";
import PrivacyNotice from "../src/app/privacy/page";
import StatusLayout from "../src/app/status/layout";
import { BrandMark } from "../src/components/brand-mark";
import { AGENT_CORDS } from "../src/components/docs/agent-tile";
import { BOARD_AGENTS } from "../src/components/marketing/agents";
import { MarketingHeader } from "../src/components/marketing/marketing-header";
import {
  cascadedDeclarations,
  colorTokens,
  contrastRatio,
  siteRules,
} from "./site-styles";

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

describe("[control:marketing-brand] marketing brand layer", () => {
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

const CORDS = ["signal", "marigold", "jade", "cobalt", "mist", "bone"] as const;

function docsColour(classList: string, name: string): string {
  const value = cascadedDeclarations(siteRules, classList).get(name) ?? "";
  const token = /^var\((--[a-z-]+)\)$/.exec(value)?.[1];
  return token === undefined ? value : docsColour("marketing", token);
}

describe("documentation colours", () => {
  test.each(["get", "post", "patch", "delete"])(
    "the %s label keeps its text at 4.5:1",
    (method) => {
      const label = `docs-method-${method}`;
      expect(
        contrastRatio(
          docsColour(label, "color"),
          docsColour(label, "background"),
        ),
      ).toBeGreaterThanOrEqual(TEXT_CONTRAST_MINIMUM);
    },
  );

  test.each(CORDS)("a logo on the %s tile stays visible at 3:1", (cord) => {
    const tile = `docs-cord-${cord}`;
    expect(
      contrastRatio(
        docsColour(tile, "--docs-tile-ink"),
        docsColour(tile, "--docs-tile"),
      ),
    ).toBeGreaterThanOrEqual(3);
  });
});

test("a warning on a docs page has Ink text on a Marigold tint", () => {
  const page = colorTokens(siteRules, "marketing site-page");
  expect(page.get("warning")).toBe("#1d1311");
  expect(page.get("warning-subtle")).toBe("#fadfa4");
  expect(
    pairsBelow(page, [["warning", "warning-subtle"]], TEXT_CONTRAST_MINIMUM),
  ).toEqual([]);
});

test("code on Bakelite keeps its text and controls at 4.5:1", () => {
  const ground = colorTokens(siteRules, "marketing-bakelite docs-code");
  expect(ground.get("surface-subtle")).toBe("#241613");
  expect(ground.get("ink")).toBe("#f3efe8");
  expect(pairsBelow(ground, TEXT_PAIRS, TEXT_CONTRAST_MINIMUM)).toEqual([]);
});

describe("agent cords", () => {
  test("a guide keeps the cord colour that its agent has on the landing board", () => {
    const boardCords = BOARD_AGENTS.flatMap(({ id, cord }) =>
      id === "northwind" ? [] : [[id, cord] as const],
    );
    expect(boardCords).toHaveLength(5);
    for (const [id, cord] of boardCords)
      expect(docsColour(`docs-cord-${AGENT_CORDS[id]}`, "--docs-cord")).toBe(
        cord,
      );
  });
});

function markupWithWaitlist(flag: "true" | "", page: ReactElement): string {
  const before = process.env.NEXT_PUBLIC_NECH_WAITLIST_OPEN;
  process.env.NEXT_PUBLIC_NECH_WAITLIST_OPEN = flag;
  try {
    return renderToStaticMarkup(page);
  } finally {
    if (before === undefined) delete process.env.NEXT_PUBLIC_NECH_WAITLIST_OPEN;
    else process.env.NEXT_PUBLIC_NECH_WAITLIST_OPEN = before;
  }
}

describe("site shell", () => {
  const baseRules = siteRules.filter((rule) =>
    rule.context.includes("@layer base"),
  );

  test("element styles apply only inside the shell and keep element specificity", () => {
    expect(baseRules.length).toBeGreaterThan(5);
    for (const rule of baseRules) {
      expect(rule.selector).toMatch(/^[a-z][a-z0-9]*$/);
      expect(rule.context).toEqual(["@layer base", ":where(.site-page)"]);
    }
  });

  test("the shell sets its headings in the display type of the landing page", () => {
    for (const heading of ["h1", "h2"]) {
      const rule = baseRules.find(({ selector }) => selector === heading);
      expect(rule?.declarations.get("font-family")).toBe(
        "var(--mk-font-display)",
      );
      expect(rule?.declarations.get("font-weight")).toBe("600");
    }
  });

  test("the root layout gives every page one brand scope, its fonts and one logo sheet", async () => {
    await mock.module("next/font/local", () => ({
      default: ({ variable }: { readonly variable: string }) => ({
        variable: `loads${variable}`,
      }),
    }));
    const { default: RootLayout } = await import("../src/app/layout");
    const html = renderToStaticMarkup(
      createElement(RootLayout, null, "Page body"),
    );
    const bodyClasses = /<body class="([^"]*)"/.exec(html)?.[1]?.split(" ");
    expect(bodyClasses).toEqual(
      expect.arrayContaining([
        "marketing",
        "loads--font-familjen-grotesk",
        "loads--font-geist-sans",
        "loads--font-geist-mono",
      ]),
    );
    expect(html.match(/<symbol id="logo-codex"/g)).toHaveLength(1);
  });

  test.each([
    ["docs", createElement(DocsLayout, null, "Page body")],
    ["status", createElement(StatusLayout, null, "Page body")],
    ["privacy", createElement(PrivacyNotice)],
    [
      "a docs page with a closing band",
      createElement(DocsLayout, null, createElement(Security)),
    ],
    ["a missing page", createElement(NotFound)],
  ] as const)(
    "%s has the landing header, and each home link names the website, because docs.nech.ai and status.nech.ai have another home page",
    (_name, page) => {
      const html = markupWithWaitlist("true", page);
      const landingHeader = markupWithWaitlist(
        "true",
        createElement(MarketingHeader),
      );
      expect(landingHeader).toContain('href="#join"');
      expect(html.match(/<header.*?<\/header>/g)).toEqual([
        landingHeader
          .replace('href="#join"', 'href="https://nech.ai/#join"')
          .replace('href="/"', 'href="https://nech.ai/"'),
      ]);
      expect(html).not.toMatch(/href="\/(?:#[^"]*)?"/);
      expect(html.match(/<main/g)).toHaveLength(1);
    },
  );
});

test.each([
  ["open", "true", "Join the waiting list", "https://nech.ai/#join"],
  ["closed", "", "Sign in", "https://app.nech.ai/login"],
] as const)(
  "with the waiting list %s the docs header keeps Docs as a text link, and its pill leads to another place",
  (_state, flag, label, href) => {
    const html = markupWithWaitlist(
      flag,
      createElement(DocsLayout, null, "Page body"),
    );
    const header = /<header.*?<\/header>/s.exec(html)?.[0] ?? "";
    const links = [
      ...header.matchAll(/<a href="([^"]+)" class="([^"]*)"[^>]*>(.*?)<\/a>/gs),
    ].map(([, target, classes, content]) => ({
      target,
      isPill: classes?.includes("rounded-full"),
      text: content?.replace(/<[^>]+>/g, ""),
    }));
    expect(links.filter(({ isPill }) => isPill)).toEqual([
      { target: href, isPill: true, text: label },
    ]);
    expect(links.filter(({ target }) => target === "/docs")).toEqual([
      { target: "/docs", isPill: false, text: "Docs" },
    ]);
    expect(links.filter(({ target }) => target === href)).toHaveLength(1);
  },
);

test("the wordmark reads as one word with a decorative mark", () => {
  const html = renderToStaticMarkup(createElement(BrandMark));
  expect(html.replace(/<[^>]+>/g, "")).toBe("nech");
  expect(html).toContain('aria-hidden="true"');
});
