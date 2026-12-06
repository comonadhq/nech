import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, test } from "bun:test";
import { designTokens, renderDesignTokensCss } from "../src";

const PACKAGE_ROOT = resolve(import.meta.dir, "..");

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
