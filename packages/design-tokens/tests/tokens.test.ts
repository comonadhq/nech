import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, test } from "bun:test";
import { darkColorTokens, designTokens, renderDesignTokensCss } from "../src";

const PACKAGE_ROOT = resolve(import.meta.dir, "..");

const TEXT_PAIRS = [
  ["ink", "canvas"],
  ["ink", "surface"],
  ["inkSecondary", "surfaceHover"],
  ["inkMuted", "canvas"],
  ["inkMuted", "surface"],
  ["inkMuted", "surfaceSubtle"],
  ["inkMuted", "accentSubtle"],
  ["sidebarInk", "sidebar"],
  ["sidebarMuted", "sidebar"],
  ["sidebarMuted", "sidebarHover"],
  ["sidebarInk", "sidebarSurface"],
  ["sidebarMuted", "sidebarSurface"],
  ["accent", "surface"],
  ["accent", "canvas"],
  ["accent", "surfaceSubtle"],
  ["accent", "accentSubtle"],
  ["accentInk", "accent"],
  ["accentInk", "accentHover"],
  ["success", "successSubtle"],
  ["warning", "warningSubtle"],
  ["danger", "dangerSubtle"],
  ["danger", "surface"],
  ["danger", "sidebar"],
  ["dangerInk", "danger"],
  ["avatarTerracottaInk", "avatarTerracottaBg"],
  ["avatarAmberInk", "avatarAmberBg"],
  ["avatarRoseInk", "avatarRoseBg"],
  ["avatarOchreInk", "avatarOchreBg"],
  ["avatarCoralInk", "avatarCoralBg"],
  ["avatarPlumInk", "avatarPlumBg"],
] as const;

function luminance(hex: string): number {
  const [red = 0, green = 0, blue = 0] = [1, 3, 5].map((start) => {
    const channel = Number.parseInt(hex.slice(start, start + 2), 16) / 255;
    return channel <= 0.04045
      ? channel / 12.92
      : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(foreground: string, background: string): number {
  const a = luminance(foreground);
  const b = luminance(background);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

describe("@nech/design-tokens platform-neutral tokens and CSS sheet", () => {
  test("tokens.generated.css matches renderDesignTokensCss() with zero drift", () => {
    const generated = readFileSync(
      join(PACKAGE_ROOT, "src", "tokens.generated.css"),
      "utf8",
    );
    expect(generated).toBe(renderDesignTokensCss());
    expect(generated).toContain("--nech-color-accent:");
    expect(generated).toContain("@theme inline");
  });

  test("[control:b01-theme-contrast] both themes hold 4.5:1 for every text pair", () => {
    const tooLow = [designTokens.color, darkColorTokens].flatMap(
      (colors, theme) =>
        TEXT_PAIRS.filter(
          ([foreground, background]) =>
            contrast(colors[foreground], colors[background]) < 4.5,
        ).map((pair) => `${theme === 0 ? "light" : "dark"} ${pair.join("/")}`),
    );
    expect(tooLow).toEqual([]);
  });

  test("[control:b01-theme-scope] dark values apply only under data-color-scheme", () => {
    const [root = "", scoped = ""] = renderDesignTokensCss().split(
      '[data-color-scheme="light"]',
    );
    const darkCanvas = `--nech-color-canvas: ${darkColorTokens.canvas};`;
    expect(root).not.toContain(darkCanvas);
    expect(scoped.split(darkCanvas)).toHaveLength(3);
    expect(scoped).not.toContain(":root");
  });

  test("[control:b01-web-pinned] the website pins each sidebar colour and shadow of its app preview", () => {
    const marketing = readFileSync(
      resolve(PACKAGE_ROOT, "../../apps/web/src/app/marketing.css"),
      "utf8",
    );
    const pinnedIn = (selector: string) => {
      const [, rest = ""] = marketing.split(`  ${selector} {`);
      const [body = ""] = rest.split("\n  }");
      return [...body.matchAll(/--nech-((?:color-sidebar|shadow)[a-z-]*):/g)]
        .map(([, name]) => name)
        .toSorted();
    };
    expect(pinnedIn(".mk-app-window")).toEqual([
      "color-sidebar",
      "color-sidebar-border",
      "color-sidebar-hover",
      "color-sidebar-ink",
      "color-sidebar-muted",
      "color-sidebar-surface",
    ]);
    expect(pinnedIn(".marketing")).toEqual(["shadow-card", "shadow-dialog"]);
    const preview = readFileSync(
      resolve(
        PACKAGE_ROOT,
        "../../apps/web/src/components/marketing/app-preview.tsx",
      ),
      "utf8",
    );
    expect(preview).toContain('className="mk-app-window ');
  });

  test("designTokens stays decoupled from React, DOM, and Effect", () => {
    expect(designTokens.color.canvas).toMatch(/^#[0-9a-f]{6}$/i);
    const files = ["tokens.ts", "css.ts", "index.ts"];
    for (const file of files) {
      const source = readFileSync(join(PACKAGE_ROOT, "src", file), "utf8");
      expect(source).not.toMatch(/from\s+["'](?:react|react-dom|effect)/);
      expect(source).not.toMatch(/\b(?:window|document)\./);
    }
  });
});
