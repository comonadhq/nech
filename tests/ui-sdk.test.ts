import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";
import { renderDesignTokensCss } from "@nech/design-tokens";
import {
  checkUiSdkGate,
  checkUiSdkManifests,
  scanUiCssFile,
  scanUiSdkSourceFile,
} from "../tooling/ui-sdk";

describe("tooling/ui-sdk primitive, AST, manifest, CSS, and token drift gate", () => {
  test("[control:ui-sdk-gate] [control:ui-sdk-primitive-gate] real monorepo passes ui-sdk-test with 0 bare controls, 0 legacy UI deps, and fresh design tokens CSS", () => {
    const report = checkUiSdkGate();
    expect(report.ok).toBe(true);
    expect(report.violations).toEqual([]);
    expect(report.scannedSourceFiles).toBeGreaterThanOrEqual(15);
    expect(report.scannedCssFiles).toBeGreaterThanOrEqual(2);
    expect(report.uiSdkImportsInComponents).toBeGreaterThanOrEqual(10);
    expect(report.designTokensCssFresh).toBe(true);
  });

  test("[control:ui-sdk-negative] rejects bare controls, createElement/jsx bypasses, asChild, interactive ARIA roles, parse errors, CSS cascade inversions, and token drift", () => {
    const bareButton = scanUiSdkSourceFile(
      "apps/app/src/bad-button.tsx",
      "export function Bad() { return <button type='button'>Click</button>; }",
      { allowDirectUiSdkImports: false },
    );
    expect(bareButton.violations.some((v) => v.includes("<button>"))).toBe(
      true,
    );

    const bareInput = scanUiSdkSourceFile(
      "apps/app/src/bad-input.tsx",
      "export function Bad() { return <input type='text' />; }",
      { allowDirectUiSdkImports: false },
    );
    expect(bareInput.violations.some((v) => v.includes("<input>"))).toBe(true);

    const dynamicInput = scanUiSdkSourceFile(
      "apps/app/src/bad-dyn-input.tsx",
      "export function Bad(t: string) { return <input type={t} />; }",
      { allowDirectUiSdkImports: false },
    );
    expect(dynamicInput.violations.some((v) => v.includes("<input>"))).toBe(
      true,
    );

    const hiddenInput = scanUiSdkSourceFile(
      "apps/app/src/ok-hidden.tsx",
      'export function Ok() { return <input type="hidden" name="csrf" value="1" />; }',
      { allowDirectUiSdkImports: false },
    );
    expect(hiddenInput.violations).toEqual([]);

    const createElementBypass = scanUiSdkSourceFile(
      "apps/app/src/bypass.ts",
      'import { createElement as h } from "react"; export const x = h("button", { role: "dialog", asChild: true }, "No");',
      { allowDirectUiSdkImports: false },
    );
    expect(
      createElementBypass.violations.some((v) =>
        v.includes("element factory bypass for <button>"),
      ),
    ).toBe(true);
    expect(
      createElementBypass.violations.some((v) => v.includes("asChild")),
    ).toBe(true);
    expect(
      createElementBypass.violations.some((v) => v.includes('role="dialog"')),
    ).toBe(true);

    const jsxBypass = scanUiSdkSourceFile(
      "apps/app/src/jsx-bypass.ts",
      'import { jsx } from "react/jsx-runtime"; export const y = jsx("select", {});',
      { allowDirectUiSdkImports: false },
    );
    expect(
      jsxBypass.violations.some((v) =>
        v.includes("element factory bypass for <select>"),
      ),
    ).toBe(true);

    const asChildAndRole = scanUiSdkSourceFile(
      "apps/app/src/aria.tsx",
      'export function Bad() { return <div role="tablist"><span asChild /></div>; }',
      { allowDirectUiSdkImports: false },
    );
    expect(
      asChildAndRole.violations.some((v) => v.includes('role="tablist"')),
    ).toBe(true);
    expect(asChildAndRole.violations.some((v) => v.includes("asChild"))).toBe(
      true,
    );

    const directOutsideUi = scanUiSdkSourceFile(
      "apps/app/src/direct.tsx",
      'import { Button } from "@ui-sdk/react/button"; export const X = Button;',
      { allowDirectUiSdkImports: false },
    );
    expect(
      directOutsideUi.violations.some((v) => v.includes("outside packages/ui")),
    ).toBe(true);

    const parseError = scanUiSdkSourceFile(
      "apps/app/src/broken.tsx",
      "export function Broken( { return <div />;",
      { allowDirectUiSdkImports: false },
    );
    expect(
      parseError.violations.some((v) =>
        v.includes("parse error (fail-closed)"),
      ),
    ).toBe(true);

    const badCssOrder = scanUiCssFile(
      "apps/app/src/app/globals.css",
      '/* @layer ui-sdk; */\n@import "tailwindcss";\n@layer ui-sdk;\n@import "@ui-sdk/core/web.css";',
    );
    expect(badCssOrder.some((v) => v.includes("@ui-sdk/core/web.css"))).toBe(
      true,
    );
    expect(
      badCssOrder.some((v) =>
        v.includes('@layer ui-sdk; must appear before @import "tailwindcss";'),
      ),
    ).toBe(true);

    const overriddenInput = scanUiSdkSourceFile(
      "apps/app/src/overridden-input.tsx",
      'export function Bad(props: Record<string, unknown>) { return <><input type="hidden" type="text" /><input type="hidden" {...props} /></>; }',
      { allowDirectUiSdkImports: false },
    );
    expect(overriddenInput.violations.length).toBe(2);

    const computedAndAliased = scanUiSdkSourceFile(
      "apps/app/src/aliased-factory.ts",
      [
        'import * as React from "react";',
        "const { createElement: ce } = React;",
        'type Legacy = import("@radix-ui/react-dialog").DialogProps;',
        'export const a = React["createElement"]("button", null, "x");',
        'export const b = ce("select", null);',
        "export const c = (p: string) => import(p);",
        "export type T = Legacy;",
      ].join("\n"),
      { allowDirectUiSdkImports: false },
    );
    expect(
      computedAndAliased.violations.some((v) => v.includes("<button>")),
    ).toBe(true);
    expect(
      computedAndAliased.violations.some((v) => v.includes("<select>")),
    ).toBe(true);
    expect(
      computedAndAliased.violations.some((v) =>
        v.includes("@radix-ui/react-dialog"),
      ),
    ).toBe(true);
    expect(
      computedAndAliased.violations.some((v) =>
        v.includes("non-literal dynamic import()"),
      ),
    ).toBe(true);

    const cssSourceDirective = scanUiCssFile(
      "apps/app/src/app/globals.css",
      '@import "tailwindcss" source("../");\n@import url("@ui-sdk/core/web.css");\n',
    );
    expect(cssSourceDirective.some((v) => v.includes("@layer ui-sdk;"))).toBe(
      true,
    );
    expect(
      cssSourceDirective.some((v) => v.includes("@ui-sdk/core/web.css")),
    ).toBe(true);

    const dir = mkdtempSync(join(tmpdir(), "nech-ui-sdk-fixture-"));
    try {
      mkdirSync(join(dir, "packages", "ui", "src"), { recursive: true });
      mkdirSync(join(dir, "packages", "design-tokens", "src"), {
        recursive: true,
      });
      mkdirSync(join(dir, "apps", "app", "src"), { recursive: true });
      mkdirSync(join(dir, "apps", "bad-manifest"), { recursive: true });
      writeFileSync(
        join(dir, "apps", "bad-manifest", "package.json"),
        "[]",
        "utf8",
      );

      writeFileSync(
        join(dir, "package.json"),
        JSON.stringify({
          name: "fixture",
          workspaces: {
            catalog: {
              "@ui-sdk/core": "^0.1.0-beta.23",
              "@ui-sdk/react": "0.1.0-beta.23",
              "@radix-ui/react-dialog": "1.1.0",
            },
          },
        }),
        "utf8",
      );
      writeFileSync(
        join(dir, "packages", "ui", "package.json"),
        JSON.stringify({
          name: "@nech/ui",
          dependencies: {
            "@ui-sdk/core": "0.1.0-beta.23",
            "@ui-sdk/react": "catalog:",
          },
        }),
        "utf8",
      );
      writeFileSync(
        join(dir, "apps", "app", "package.json"),
        JSON.stringify({
          name: "@nech/app",
          dependencies: {
            "@ui-sdk/react": "catalog:",
          },
        }),
        "utf8",
      );

      const manifestViolations = checkUiSdkManifests(dir);
      expect(
        manifestViolations.some((v) => v.includes("must pin @ui-sdk/core")),
      ).toBe(true);
      expect(
        manifestViolations.some((v) => v.includes("@radix-ui/react-dialog")),
      ).toBe(true);
      expect(
        manifestViolations.some((v) => v.includes('must use "catalog:"')),
      ).toBe(true);
      expect(
        manifestViolations.some((v) =>
          v.includes("may only be declared in packages/ui/package.json"),
        ),
      ).toBe(true);
      expect(
        manifestViolations.some((v) =>
          v.includes("package.json must be a JSON object"),
        ),
      ).toBe(true);

      writeFileSync(
        join(dir, "packages", "design-tokens", "src", "tokens.generated.css"),
        `${renderDesignTokensCss()}\n/* drifted */`,
        "utf8",
      );
      writeFileSync(
        join(dir, "packages", "ui", "src", "button.tsx"),
        'import { Button } from "@ui-sdk/react/button"; export { Button };',
        "utf8",
      );
      const driftedReport = checkUiSdkGate(dir);
      expect(driftedReport.ok).toBe(false);
      expect(driftedReport.designTokensCssFresh).toBe(false);
      expect(
        driftedReport.violations.some((v) =>
          v.includes("tokens.generated.css drifted"),
        ),
      ).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
