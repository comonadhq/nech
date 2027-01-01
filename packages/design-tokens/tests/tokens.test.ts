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
  ["inkMuted", "surfaceHover"],
  ["ink", "selected"],
  ["canvas", "ink"],
  ["outside", "outsideSubtle"],
  ["outside", "surfaceSubtle"],
  ["outside", "sidebar"],
  ["ink", "person"],
] as const;

const STATE_MARKS = [
  "stateNeed",
  "stateMoving",
  "stateDone",
  "stateFailed",
  "stateQuiet",
] as const;

const ROW_LAYERS = ["rowHover", "rowCurrent"] as const;

function blend(layer: string, ground: string): string {
  const alpha = Number.parseInt(layer.slice(7, 9), 16) / 255;
  const mixed = [1, 3, 5].map((start) => {
    const read = (hex: string) =>
      Number.parseInt(hex.slice(start, start + 2), 16);
    return Math.round(read(layer) * alpha + read(ground) * (1 - alpha))
      .toString(16)
      .padStart(2, "0");
  });
  return `#${mixed.join("")}`;
}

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

  test("[control:state-mark-contrast] on each ground of a row, a mark has 3:1 and quiet or purple text has 4.5:1 in both themes", () => {
    const tooLow = [designTokens.color, darkColorTokens].flatMap(
      (colors, theme) =>
        [colors.canvas, colors.surface].flatMap((ground) =>
          [ground, ...ROW_LAYERS.map((layer) => blend(colors[layer], ground))]
            .flatMap((row) => [
              ...STATE_MARKS.map((mark) => ({
                name: mark,
                isTooLow: contrast(colors[mark], row) < 3,
              })),
              ...(["inkMuted", "outside"] as const).map((text) => ({
                name: text,
                isTooLow: contrast(colors[text], row) < 4.5,
              })),
            ])
            .filter(({ isTooLow }) => isTooLow)
            .map(({ name }) => `${theme === 0 ? "light" : "dark"} ${name}`),
        ),
    );
    expect(tooLow).toEqual([]);
  });

  test("[control:selected-ground] the selected part of a switch is lighter than its ground in both themes", () => {
    const lightness = [designTokens.color, darkColorTokens].map((colors) => ({
      isLighter: luminance(colors.selected) > luminance(colors.surfaceHover),
      contrast: contrast(colors.selected, colors.surfaceHover).toFixed(2),
    }));
    expect(lightness).toEqual([
      { isLighter: true, contrast: "1.17" },
      { isLighter: true, contrast: "1.47" },
    ]);
  });

  test("[control:person-ground] the circle of a person stands out from each ground in both themes", () => {
    const tooLow = [designTokens.color, darkColorTokens].flatMap(
      (colors, theme) =>
        [
          colors.canvas,
          colors.surface,
          colors.sidebar,
          blend(colors.rowCurrent, colors.surface),
        ]
          .map((ground) => contrast(colors.person, ground))
          .filter((found) => found < 1.2)
          .map((found) => `${theme === 0 ? "light" : "dark"} ${found}`),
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
