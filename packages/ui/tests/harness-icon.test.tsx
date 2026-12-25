import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  AGENT_HARNESS_CATALOG,
  HARNESS_ICON_IDS,
  SITE_ICON_IDS,
  type LinkIconId,
} from "@nech/contracts";
import { renderToStaticMarkup } from "react-dom/server";
import {
  BRAND_ICON_THEMES,
  HARNESS_ICONS,
  HarnessIcon,
  LinkSiteIcon,
  SITE_ICONS,
} from "../src";

const ICON_DATA_DIR = resolve(
  import.meta.dir,
  "..",
  "src",
  "components",
  "harness-icons",
);

const VIEWBOX_PATTERN =
  /^-?\d+(?:\.\d+)?\s+-?\d+(?:\.\d+)?\s+\d+(?:\.\d+)?\s+\d+(?:\.\d+)?$/;

const FORBIDDEN_MARKUP_PATTERNS: ReadonlyArray<readonly [string, RegExp]> = [
  ["<title>", /<title\b/i],
  ["<style>", /<style\b/i],
  ["<foreignObject>", /<foreignobject\b/i],
  ["<image>", /<image\b/i],
  ["<script>", /<script\b/i],
  ["<text>", /<text\b/i],
  ["<use>", /<use\b/i],
  ["inline event handler", /\bon[a-z]+\s*=/i],
  ["http URL", /http:\/\/(?!www\.w3\.org\/2000\/svg)/i],
  ["https URL", /https:\/\//i],
  ["data URI", /\bdata:/i],
  ["javascript URI", /\bjavascript:/i],
];

describe("Step 5 bundled monochrome HarnessIcon vectors", () => {
  test("[control:sh-icon-coverage] covers all 93 AGENT_HARNESS_CATALOG entries and 91 icon IDs with valid viewBox, aria-hidden, and pure monochrome primitives", () => {
    expect(Object.keys(HARNESS_ICONS)).toHaveLength(HARNESS_ICON_IDS.length);

    for (const iconId of HARNESS_ICON_IDS) {
      const def = HARNESS_ICONS[iconId];
      expect(def, iconId).toBeDefined();
      expect(VIEWBOX_PATTERN.test(def.viewBox), `${iconId} viewBox`).toBe(true);
      expect(def.elements.length, `${iconId} elements`).toBeGreaterThan(0);

      const html = renderToStaticMarkup(
        <HarnessIcon iconId={iconId} className="size-4" />,
      );
      expect(html, iconId).toContain('aria-hidden="true"');
      expect(html, iconId).toContain('focusable="false"');
      expect(html, iconId).toContain(`data-harness-icon="${iconId}"`);
      expect(html, iconId).toContain(`viewBox="${def.viewBox}"`);

      for (const [label, pattern] of FORBIDDEN_MARKUP_PATTERNS) {
        expect(pattern.test(html), `${iconId} forbidden ${label}`).toBe(false);
      }
    }

    for (const entry of AGENT_HARNESS_CATALOG) {
      const bySlug = renderToStaticMarkup(
        <HarnessIcon harness={entry.slug} className="size-3.5" />,
      );
      expect(bySlug, entry.slug).toContain(
        `data-harness-icon="${entry.iconId}"`,
      );

      const byLabel = renderToStaticMarkup(
        <HarnessIcon harness={entry.displayName} className="size-3.5" />,
      );
      expect(byLabel, entry.displayName).toContain(
        `data-harness-icon="${entry.iconId}"`,
      );
    }
  });

  test("[control:sh-icon-fallback] resolves catalog aliases including t3code and falls back cleanly to custom for unknown harnesses", () => {
    expect(
      renderToStaticMarkup(<HarnessIcon harness="antigravity-acp" />),
    ).toContain('data-harness-icon="antigravity"');
    expect(renderToStaticMarkup(<HarnessIcon harness="t3code" />)).toContain(
      'data-harness-icon="t3-code"',
    );
    expect(
      renderToStaticMarkup(<HarnessIcon harness="claude-code" />),
    ).toContain('data-harness-icon="claude-code"');
    expect(
      renderToStaticMarkup(<HarnessIcon harness="My Internal Runner" />),
    ).toContain('data-harness-icon="custom"');
    expect(renderToStaticMarkup(<HarnessIcon harness={null} />)).toContain(
      'data-harness-icon="custom"',
    );
  });

  test("no two programs share one sign, so Codex does not look like ChatGPT", () => {
    const drawings = Object.values(HARNESS_ICONS).map(({ elements }) =>
      JSON.stringify(elements),
    );
    expect(new Set(drawings).size).toBe(HARNESS_ICON_IDS.length);
  });

  test("[control:sh-icon-static-safety] bundled icon data files contain zero forbidden tags, event handlers, or external URLs", () => {
    for (const filename of [
      "acp-registry.ts",
      "market-icons.ts",
      "site-icons.ts",
    ]) {
      const source = readFileSync(resolve(ICON_DATA_DIR, filename), "utf8");
      for (const [label, pattern] of FORBIDDEN_MARKUP_PATTERNS) {
        expect(pattern.test(source), `${filename} forbidden ${label}`).toBe(
          false,
        );
      }
    }

    const notice = readFileSync(
      resolve(import.meta.dir, "..", "..", "..", "NOTICE.md"),
      "utf8",
    );
    const mitMatch = notice.match(
      /### `lobehub\/lobe-icons` MIT License\n\n```text\n([\s\S]*?)```\n/,
    );
    const apacheMatch = notice.match(
      /### Apache License, Version 2\.0\n\n```text\n([\s\S]*?)```\n/,
    );
    expect(mitMatch?.[1]).toBeDefined();
    expect(apacheMatch?.[1]).toBeDefined();
    const mitText = mitMatch?.[1] ?? "";
    const apacheText = apacheMatch?.[1] ?? "";
    expect(Buffer.byteLength(mitText, "utf8")).toBe(1064);
    expect(createHash("sha256").update(mitText, "utf8").digest("hex")).toBe(
      "add9d7531d1b21646317a8958e38fc727506fa39d24bdecb44154d943c82753a",
    );
    expect(Buffer.byteLength(apacheText, "utf8")).toBe(11358);
    expect(createHash("sha256").update(apacheText, "utf8").digest("hex")).toBe(
      "cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30",
    );
    expect(notice).not.toContain("vscode-codicons");
  });

  test("[control:sh-link-site-icons] renders bundled icons for catalog and dev links while masking guests to generic globe or mail", () => {
    expect(Object.keys(SITE_ICONS)).toHaveLength(SITE_ICON_IDS.length);
    for (const id of SITE_ICON_IDS) {
      const def = SITE_ICONS[id];
      expect(VIEWBOX_PATTERN.test(def.viewBox), `${id} viewBox`).toBe(true);
      expect(def.elements.length, `${id} elements`).toBeGreaterThan(0);
    }

    expect(
      renderToStaticMarkup(<LinkSiteIcon href="https://t3.codes/" />),
    ).toContain('data-link-icon="t3-code"');
    expect(
      renderToStaticMarkup(<LinkSiteIcon href="https://cohere.com/" />),
    ).toContain('data-link-icon="cohere"');
    expect(
      renderToStaticMarkup(<LinkSiteIcon href="https://resend.com/docs" />),
    ).toContain('data-link-icon="resend"');
    expect(
      renderToStaticMarkup(
        <LinkSiteIcon href="https://github.com/comonadhq/nech" />,
      ),
    ).toContain('data-link-icon="github"');
    expect(
      renderToStaticMarkup(<LinkSiteIcon href="https://example.org/notes" />),
    ).toContain('data-link-icon="globe"');
    expect(
      renderToStaticMarkup(<LinkSiteIcon href="https://constructor/test" />),
    ).toContain('data-link-icon="globe"');
    expect(
      renderToStaticMarkup(<LinkSiteIcon href="https://__proto__/test" />),
    ).toContain('data-link-icon="globe"');
    expect(
      renderToStaticMarkup(<LinkSiteIcon href="mailto:hello@example.org" />),
    ).toContain('data-link-icon="mail"');
    expect(
      renderToStaticMarkup(
        <LinkSiteIcon href="https://t3.codes/" surface="guest" />,
      ),
    ).toContain('data-link-icon="globe"');
    expect(
      renderToStaticMarkup(
        <LinkSiteIcon href="mailto:hello@example.org" surface="guest" />,
      ),
    ).toContain('data-link-icon="mail"');
  });

  test("[control:ce-icon-brand-contrast] all 117 BRAND_ICON_THEMES pass WCAG >= 3.0:1 across light surfaces and tiles, while guest surface forces generic monochrome icons", () => {
    const hexToLuminance = (hex: string): number => {
      const clean = hex.replace(/^#/, "");
      const r = Number.parseInt(clean.slice(0, 2), 16) / 255;
      const g = Number.parseInt(clean.slice(2, 4), 16) / 255;
      const b = Number.parseInt(clean.slice(4, 6), 16) / 255;
      const linear = (channel: number) =>
        channel <= 0.03928
          ? channel / 12.92
          : Math.pow((channel + 0.055) / 1.055, 2.4);
      return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
    };
    const contrastRatio = (fg: string, bg: string): number => {
      const l1 = hexToLuminance(fg);
      const l2 = hexToLuminance(bg);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    };

    const allIds: readonly LinkIconId[] = [
      ...HARNESS_ICON_IDS,
      ...SITE_ICON_IDS,
    ];
    expect(Object.keys(BRAND_ICON_THEMES)).toHaveLength(117);
    expect(allIds).toHaveLength(117);

    const lightSurfaces = ["#ffffff", "#f1f4f8", "#e8f0fe"] as const;
    const hexPattern = /^#[0-9a-fA-F]{6}$/;

    for (const id of allIds) {
      const theme = BRAND_ICON_THEMES[id];
      expect(theme, id).toBeDefined();
      expect(hexPattern.test(theme.inlineFg), `${id}.inlineFg`).toBe(true);
      expect(hexPattern.test(theme.tileFg), `${id}.tileFg`).toBe(true);
      expect(hexPattern.test(theme.tileBg), `${id}.tileBg`).toBe(true);
      expect(hexPattern.test(theme.tileBorder), `${id}.tileBorder`).toBe(true);

      for (const bg of lightSurfaces) {
        expect(
          contrastRatio(theme.inlineFg, bg),
          `${id} inlineFg ${theme.inlineFg} on ${bg}`,
        ).toBeGreaterThanOrEqual(3.0);
      }
      expect(
        contrastRatio(theme.tileFg, theme.tileBg),
        `${id} tileFg ${theme.tileFg} on tileBg ${theme.tileBg}`,
      ).toBeGreaterThanOrEqual(3.0);
    }

    const memberBrandHarness = renderToStaticMarkup(
      <HarnessIcon harness="claude-code" colorMode="brand" surface="member" />,
    );
    expect(memberBrandHarness).toContain('data-harness-icon="claude-code"');
    expect(memberBrandHarness).toContain('data-color-mode="brand"');
    expect(memberBrandHarness).toContain("color:light-dark(#B85332, ");

    const guestMaskedHarness = renderToStaticMarkup(
      <HarnessIcon harness="claude-code" colorMode="brand" surface="guest" />,
    );
    expect(guestMaskedHarness).toContain('data-harness-icon="custom"');
    expect(guestMaskedHarness).toContain('data-color-mode="monochrome"');
    expect(guestMaskedHarness).not.toContain("#B85332");
    expect(guestMaskedHarness).not.toContain("style=");

    const memberBrandLink = renderToStaticMarkup(
      <LinkSiteIcon
        href="https://github.com/comonadhq/nech/pull/73"
        colorMode="brand"
        surface="member"
      />,
    );
    expect(memberBrandLink).toContain('data-link-icon="github"');
    expect(memberBrandLink).toContain('data-color-mode="brand"');
    expect(memberBrandLink).toContain("color:light-dark(#24292F, ");

    const guestMaskedLink = renderToStaticMarkup(
      <LinkSiteIcon
        href="https://github.com/comonadhq/nech/pull/73"
        colorMode="brand"
        surface="guest"
      />,
    );
    expect(guestMaskedLink).toContain('data-link-icon="globe"');
    expect(guestMaskedLink).toContain('data-color-mode="monochrome"');
    expect(guestMaskedLink).not.toContain("style=");
  });
});
