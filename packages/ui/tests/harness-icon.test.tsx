import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { AGENT_HARNESS_CATALOG, HARNESS_ICON_IDS } from "@nech/contracts";
import { renderToStaticMarkup } from "react-dom/server";
import { HARNESS_ICONS, HarnessIcon } from "../src";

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

  test("[control:sh-icon-static-safety] bundled icon data files contain zero forbidden tags, event handlers, or external URLs", () => {
    for (const filename of ["acp-registry.ts", "market-icons.ts"]) {
      const source = readFileSync(resolve(ICON_DATA_DIR, filename), "utf8");
      for (const [label, pattern] of FORBIDDEN_MARKUP_PATTERNS) {
        expect(pattern.test(source), `${filename} forbidden ${label}`).toBe(
          false,
        );
      }
    }
  });
});
