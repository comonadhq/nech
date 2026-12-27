import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { describe, expect, test } from "bun:test";
import { renderDesignTokensCss } from "@nech/design-tokens";
import {
  ALLOWED_DESIGN_COLOR_TOKENS,
  checkUiSdkGate,
  checkUiSdkManifests,
  scanUiCssFile,
  scanUiSdkSourceFile,
  validateDesignTokenClasses,
} from "../tooling/ui-sdk";

const REPO_ROOT = resolve(import.meta.dir, "..");

describe("tooling/ui-sdk primitive, AST, manifest, CSS, and token drift gate", () => {
  test("[control:ui-sdk-gate] [control:ui-sdk-primitive-gate] real monorepo passes ui-sdk-test with 0 bare controls, 0 legacy UI deps, and fresh design tokens CSS", () => {
    const report = checkUiSdkGate();
    expect(report.ok).toBe(true);
    expect(report.violations).toEqual([]);
    expect(report.scannedSourceFiles).toBeGreaterThanOrEqual(15);
    expect(report.scannedCssFiles).toBeGreaterThanOrEqual(2);
    expect(report.uiSdkImportsInComponents).toBeGreaterThanOrEqual(34);
    expect(report.designTokensCssFresh).toBe(true);
  });

  test("[control:form-method-gate] finds each form that does not name the method post", () => {
    const countForms = (form: string) =>
      scanUiSdkSourceFile(
        "apps/app/src/form.tsx",
        `import { createElement as h } from "react";
         export const Page = (props: { method: string }) => ${form};`,
        { allowDirectUiSdkImports: false },
      ).violations.filter((violation) => violation.includes("a form needs"))
        .length;
    for (const refused of [
      "<form onSubmit={() => {}} />",
      '<form method="get" />',
      "<form method={props.method} />",
      '<form method="post" {...props} />',
      'h("form", {})',
      'h("form", { method: "get" })',
      '<Button type="submit" formMethod="get" />',
      '<Button type="submit" formAction="/login" />',
    ])
      expect(countForms(refused), refused).toBe(1);
    expect(
      scanUiSdkSourceFile(
        "apps/app/src/form.tsx",
        'import Form from "next/form"; export const Page = () => <Form action="/login" />;',
        { allowDirectUiSdkImports: false },
      ).violations.filter((violation) => violation.includes("a form needs")),
    ).toHaveLength(1);
    for (const accepted of [
      '<form method="post" />',
      '<form {...props} method="post" />',
      'h("form", { method: "post" })',
      '<div title="form" />',
    ])
      expect(countForms(accepted), accepted).toBe(0);
  });

  test("[control:b01-upgrade-pin] pins @ui-sdk/core and @ui-sdk/react to exact 0.1.0-beta.26 in catalog and NOTICE.md", () => {
    const rootPkg: unknown = JSON.parse(
      readFileSync(join(REPO_ROOT, "package.json"), "utf8"),
    );
    const catalog =
      typeof rootPkg === "object" &&
      rootPkg !== null &&
      "workspaces" in rootPkg &&
      typeof rootPkg.workspaces === "object" &&
      rootPkg.workspaces !== null &&
      "catalog" in rootPkg.workspaces &&
      typeof rootPkg.workspaces.catalog === "object" &&
      rootPkg.workspaces.catalog !== null
        ? rootPkg.workspaces.catalog
        : undefined;
    expect(catalog).toBeDefined();
    expect(
      catalog !== undefined &&
        "@ui-sdk/core" in catalog &&
        catalog["@ui-sdk/core"],
    ).toBe("0.1.0-beta.26");
    expect(
      catalog !== undefined &&
        "@ui-sdk/react" in catalog &&
        catalog["@ui-sdk/react"],
    ).toBe("0.1.0-beta.26");

    const notice = readFileSync(join(REPO_ROOT, "NOTICE.md"), "utf8");
    expect(notice).toContain("@ui-sdk/core@0.1.0-beta.26");
    expect(notice).toContain("@ui-sdk/react@0.1.0-beta.26");
  });

  test("[control:b01-migrate-app] apps/app mounts OverlayHost with Toast and keeps zero bare details, file inputs, or raw status roles", () => {
    const providers = readFileSync(
      join(REPO_ROOT, "apps", "app", "src", "components", "providers.tsx"),
      "utf8",
    );
    expect(providers).toContain("OverlayHost");
    expect(providers).toContain("Toast");
    expect(providers).toContain("toast.cancel");
    expect(providers).toContain("toast.cancel.onCancel");

    const overlaysFile = readFileSync(
      join(REPO_ROOT, "packages", "ui", "src", "components", "overlays.tsx"),
      "utf8",
    );
    expect(overlaysFile).not.toContain("UiOverlayHost(props)");

    const memoryClient = readFileSync(
      join(REPO_ROOT, "apps", "app", "src", "components", "memory-client.tsx"),
      "utf8",
    );
    expect(memoryClient).not.toContain("<details");

    const memoryDetail = readFileSync(
      join(
        REPO_ROOT,
        "apps",
        "app",
        "src",
        "components",
        "memory",
        "memory-detail.tsx",
      ),
      "utf8",
    );
    expect(memoryDetail).not.toContain("<details");
    expect(memoryDetail).toContain("Collapsible");

    const artefactsClient = readFileSync(
      join(
        REPO_ROOT,
        "apps",
        "app",
        "src",
        "components",
        "m4-artefacts-client.tsx",
      ),
      "utf8",
    );
    expect(artefactsClient).not.toContain('type="file"');

    const uploadArtefactCard = readFileSync(
      join(
        REPO_ROOT,
        "apps",
        "app",
        "src",
        "components",
        "artefacts",
        "upload-file-card.tsx",
      ),
      "utf8",
    );
    expect(uploadArtefactCard).not.toContain('type="file"');
    expect(uploadArtefactCard).toContain("<FileInput");
    expect(uploadArtefactCard).toMatch(
      /<FileInputTrigger\b[^>]*>\s*Choose file\s*<\/FileInputTrigger>/,
    );
    expect(uploadArtefactCard).toContain("<FieldDescription>");

    const agentsMd = readFileSync(join(REPO_ROOT, "AGENTS.md"), "utf8");
    expect(agentsMd).toContain("0.1.0-beta.26");
    expect(agentsMd).toContain("ADR 0027");
  });

  test("[control:ui-token-fp] validateDesignTokenClasses rejects undefined tokens and raw palettes while allowing non-color Tailwind utilities", () => {
    expect(ALLOWED_DESIGN_COLOR_TOKENS.has("focus-ring")).toBe(true);
    expect(ALLOWED_DESIGN_COLOR_TOKENS.has("focus")).toBe(false);

    const invalid = validateDesignTokenClasses(
      "packages/ui/src/components/bad-tokens.tsx",
      [
        'const hoisted = "focus-visible:outline-focus bg-brand-pink";',
        "export function Bad() {",
        '  return <div className={cn(hoisted, "text-slate-900 border-gray-200 border-t-red-500 bg-white")}>Bad</div>;',
        "}",
      ].join("\n"),
    );
    const badClasses = invalid.map((item) => item.tokenClass);
    expect(badClasses).toContain("focus-visible:outline-focus");
    expect(badClasses).toContain("bg-brand-pink");
    expect(badClasses).toContain("text-slate-900");
    expect(badClasses).toContain("border-gray-200");
    expect(badClasses).toContain("border-t-red-500");
    expect(badClasses).toContain("bg-white");

    const valid = validateDesignTokenClasses(
      "apps/app/src/components/ok-tokens.tsx",
      [
        'const validBase = "bg-surface text-ink border border-edge border-b-2 border-dashed bg-transparent border-transparent";',
        'const item = { id: "text-item-1", title: "border-review", className: "bg-surface text-ink" };',
        'function ScopeA() { const s = { x: "text-ink" }, t = { x: s.x }; return <div className={t.x} />; }',
        'function ScopeB() { const t = { x: "text-ink" }, s = { x: t.x }; return s.x; }',
        "export function Ok(size: string) {",
        "  return (",
        "    <div className={cn(validBase, item.className, `text-${size} hover:bg-accent/25 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring outline-none outline-3 border-3 border-t-3 border-bs border-be border-bs-2 border-be-edge text-xs text-sm text-sm/relaxed text-base/tight text-base text-lg text-xl text-2xl text-left text-center text-shadow-initial text-shadow-ink bg-blend-multiply bg-blend-luminosity bg-gradient-to-r bg-linear-to-r bg-linear-to-r/oklch bg-top-left border-t border-l-2 bg-[var(--custom)]`)}>",
        "      {ScopeA()}{ScopeB()}",
        "    </div>",
        "  );",
        "}",
      ].join("\n"),
    );
    expect(valid).toEqual([]);

    const bypassUtilities = validateDesignTokenClasses(
      "apps/app/src/components/bad-utility-syntax.tsx",
      'export function Bad() { return <div className="bg-t-surface text-r-ink outline-x-focus-ring border-t-t border-x-collapse border-bs-bad bg-blend-bad bg-blend-multiply/50 border-bs/50 text-shadow-initial/50 bg-/50 text-/20 border-/[0.5] bg-linear-bad bg-gradient-bad bg-size-bad text-shadow-bad border-spacing-bad outline-offset-bad" />; }',
    );
    const bypassClasses = bypassUtilities.map((item) => item.tokenClass);
    for (const expected of [
      "bg-t-surface",
      "text-r-ink",
      "outline-x-focus-ring",
      "border-t-t",
      "border-x-collapse",
      "border-bs-bad",
      "bg-blend-bad",
      "bg-blend-multiply/50",
      "border-bs/50",
      "text-shadow-initial/50",
      "bg-/50",
      "text-/20",
      "border-/[0.5]",
      "bg-linear-bad",
      "bg-gradient-bad",
      "bg-size-bad",
      "text-shadow-bad",
      "border-spacing-bad",
      "outline-offset-bad",
    ]) {
      expect(bypassClasses).toContain(expected);
    }

    const dynamicTokenCases = validateDesignTokenClasses(
      "apps/app/src/components/bad-dynamic-tokens.tsx",
      [
        'function A() { const cls = "bg-bad-shadow"; return <div className={cls} />; }',
        'function B() { const cls = "bg-surface"; return <div className={cls} />; }',
        "export function BadDynamic(cond: boolean, active: boolean, extra: string) {",
        '  const ternary = cond ? "bg-bad-ternary" : "bg-surface";',
        '  const logical = active && "bg-bad-logical";',
        '  const templated = `p-2 ${active ? "bg-bad-template" : "bg-surface"}`;',
        '  const arr = ["bg-bad-spread"];',
        '  const map = { a: "bg-bad-member", safe: "bg-surface", flags: { "bg-bad-clsx-member": true }, filterFlags: { "bg-bad-clsx-filter": true }, concatFlags: { "bg-bad-clsx-concat": true } };',
        "  const picked = map.a;",
        '  const spreadProps = { className: "bg-surface" };',
        '  spreadProps.className = "bg-bad-assigned-spread";',
        "  return (",
        '    <div {...spreadProps} className={cn({ "bg-bad-key text-slate-900": active }, ternary, logical, templated, ...arr, picked, map.flags, [map.filterFlags].filter(Boolean), [map.concatFlags].concat([]), ["bg-bad-join"].join(" "), ["bg-bad-filter"].filter(Boolean).join(" "), "bg-bad-concat " + extra)}>',
        "      {A()}{B()}",
        "    </div>",
        "  );",
        "}",
      ].join("\n"),
    );
    const dynamicBadClasses = dynamicTokenCases.map((item) => item.tokenClass);
    expect(dynamicBadClasses).toContain("bg-bad-shadow");
    expect(dynamicBadClasses).toContain("bg-bad-key");
    expect(dynamicBadClasses).toContain("text-slate-900");
    expect(dynamicBadClasses).toContain("bg-bad-ternary");
    expect(dynamicBadClasses).toContain("bg-bad-logical");
    expect(dynamicBadClasses).toContain("bg-bad-template");
    expect(dynamicBadClasses).toContain("bg-bad-spread");
    expect(dynamicBadClasses).toContain("bg-bad-member");
    expect(dynamicBadClasses).toContain("bg-bad-clsx-member");
    expect(dynamicBadClasses).toContain("bg-bad-clsx-filter");
    expect(dynamicBadClasses).toContain("bg-bad-clsx-concat");
    expect(dynamicBadClasses).toContain("bg-bad-assigned-spread");
    expect(dynamicBadClasses).toContain("bg-bad-join");
    expect(dynamicBadClasses).toContain("bg-bad-filter");
    expect(dynamicBadClasses).toContain("bg-bad-concat");

    const repeatedAssignLines = [
      "export function Chain(flags: boolean[]) {",
      '  let cls = "bg-surface";',
    ];
    for (let i = 0; i < 24; i += 1) {
      repeatedAssignLines.push(`  if (flags[${i}]) cls = cls + " p-1";`);
    }
    repeatedAssignLines.push(
      '  if (flags[24]) cls = cls + " bg-bad-chain-end";',
      "  return <div className={cls} />;",
      "}",
    );
    const chainResult = validateDesignTokenClasses(
      "apps/app/src/components/chain-tokens.tsx",
      repeatedAssignLines.join("\n"),
    );
    expect(chainResult.map((item) => item.tokenClass)).toEqual([
      "bg-bad-chain-end",
    ]);

    const callbackClassName = validateDesignTokenClasses(
      "apps/app/src/components/bad-callback-tokens.tsx",
      [
        'const fnVar = () => "bg-bad-cb-var";',
        "function fnDecl(open: boolean) {",
        '  if (open) return "bg-bad-cb-decl";',
        '  return "bg-surface";',
        "}",
        "export function BadCallback() {",
        "  return (",
        "    <>",
        '      <Listbox className={() => "bg-bad-cb-arrow"} />',
        '      <Listbox className={(s: { open: boolean }) => { return s.open ? "bg-bad-cb-block" : "bg-surface"; }} />',
        "      <Listbox className={fnVar} />",
        "      <Listbox className={fnDecl} />",
        "    </>",
        "  );",
        "}",
      ].join("\n"),
    );
    const cbBad = callbackClassName.map((item) => item.tokenClass);
    expect(cbBad).toContain("bg-bad-cb-arrow");
    expect(cbBad).toContain("bg-bad-cb-block");
    expect(cbBad).toContain("bg-bad-cb-var");
    expect(cbBad).toContain("bg-bad-cb-decl");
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

    const bareDisclosureAndMeters = scanUiSdkSourceFile(
      "apps/app/src/bad-disclosure.tsx",
      [
        'import { createElement as h } from "react";',
        "export function Bad() {",
        "  return (",
        "    <details>",
        "      <summary>More</summary>",
        "      <progress value={50} max={100} />",
        "      <meter value={50} min={0} max={100} />",
        '      {h("details", null, h("summary", null, "Alt"))}',
        "    </details>",
        "  );",
        "}",
      ].join("\n"),
      { allowDirectUiSdkImports: false },
    );
    expect(
      bareDisclosureAndMeters.violations.some((v) => v.includes("<details>")),
    ).toBe(true);
    expect(
      bareDisclosureAndMeters.violations.some((v) => v.includes("<summary>")),
    ).toBe(true);
    expect(
      bareDisclosureAndMeters.violations.some((v) => v.includes("<progress>")),
    ).toBe(true);
    expect(
      bareDisclosureAndMeters.violations.some((v) => v.includes("<meter>")),
    ).toBe(true);
    expect(
      bareDisclosureAndMeters.violations.some((v) =>
        v.includes("element factory bypass for <details>"),
      ),
    ).toBe(true);

    const fileInputAlias = scanUiSdkSourceFile(
      "apps/app/src/bad-file-input.tsx",
      [
        'import { Input as TextInput } from "@nech/ui";',
        'import * as Ui from "@nech/ui";',
        'import { createElement } from "react";',
        "const { Input: DestructuredInput } = Ui;",
        "export function Bad() {",
        '  return <><Input type="file" /><Input type="f&#105;le" /><TextInput type="FILE" /><Ui.Input type="file" /><DestructuredInput type="file" /><Input {...{ type: "file" }} />{createElement(Ui.Input, { type: "file" })}<div role="&#97;lert" /></>;',
        "}",
      ].join("\n"),
      { allowDirectUiSdkImports: false },
    );
    expect(
      fileInputAlias.violations.filter((v) => v.includes('type="file"')).length,
    ).toBe(7);
    expect(
      fileInputAlias.violations.some((v) => v.includes('role="alert"')),
    ).toBe(true);

    const rawAlertStatus = scanUiSdkSourceFile(
      "apps/app/src/bad-status.tsx",
      [
        'import { createElement as h } from "react";',
        "export function Bad(err: boolean) {",
        '  return <div role="alert"><span role={err ? "alert" : "status"} /><p role=" status " /><p role="alert status" />{h("div", { role: "status" })}</div>;',
        "}",
      ].join("\n"),
      { allowDirectUiSdkImports: false },
    );
    expect(
      rawAlertStatus.violations.filter((v) => v.includes('role="alert"'))
        .length,
    ).toBe(3);
    expect(
      rawAlertStatus.violations.filter((v) => v.includes('role="status"'))
        .length,
    ).toBe(4);

    const allowedAlertInUi = scanUiSdkSourceFile(
      "packages/ui/src/components/custom-alert.tsx",
      'export function CustomAlert() { return <div role="alert" className="bg-danger-subtle text-danger" />; }',
      { allowDirectUiSdkImports: true },
    );
    expect(allowedAlertInUi.violations).toEqual([]);

    const clickableStaticTags = scanUiSdkSourceFile(
      "apps/app/src/bad-clickable.tsx",
      [
        'import { createElement as h } from "react";',
        "export function Bad(fn: () => void) {",
        "  return (",
        "    <div onClick={fn}>",
        "      <span tabIndex={0}>Clickable</span>",
        "      <li onKeyDown={fn}>Row</li>",
        "      <section tabIndex={-1}>Programmatic focus ok</section>",
        "      <figure onClick={fn}><code onDoubleClick={fn}>x</code></figure>",
        "      <address onClick={fn}><mark tabIndex={0}>m</mark></address>",
        "      <form tabIndex={0} />",
        "      <a onClick={fn}>Fake button</a>",
        '      <a href="/docs" onClick={fn}>Docs</a>',
        "      <div onClickCapture={fn} onPointerDownCapture={fn} />",
        '      {h("p", { onPointerDown: fn, tabIndex: 1 }, "Factory")}',
        '      {h("form", { tabIndex: 0 })}',
        '      {h("a", { onClick: fn })}',
        '      {h("a", { href: "/docs", onClick: fn })}',
        "    </div>",
        "  );",
        "}",
      ].join("\n"),
      { allowDirectUiSdkImports: false },
    );
    expect(
      clickableStaticTags.violations.some(
        (v) => v.includes("onClick") && v.includes("<div>"),
      ),
    ).toBe(true);
    expect(
      clickableStaticTags.violations.some(
        (v) => v.includes("tabIndex") && v.includes("<span>"),
      ),
    ).toBe(true);
    expect(
      clickableStaticTags.violations.some(
        (v) => v.includes("onKeyDown") && v.includes("<li>"),
      ),
    ).toBe(true);
    expect(
      clickableStaticTags.violations.some(
        (v) => v.includes("onPointerDown") && v.includes("<p>"),
      ),
    ).toBe(true);
    expect(
      clickableStaticTags.violations.some(
        (v) => v.includes("onClick") && v.includes("<figure>"),
      ),
    ).toBe(true);
    expect(
      clickableStaticTags.violations.some(
        (v) => v.includes("onDoubleClick") && v.includes("<code>"),
      ),
    ).toBe(true);
    expect(
      clickableStaticTags.violations.some(
        (v) => v.includes("onClickCapture") && v.includes("<div>"),
      ),
    ).toBe(true);
    expect(
      clickableStaticTags.violations.some(
        (v) => v.includes("onPointerDownCapture") && v.includes("<div>"),
      ),
    ).toBe(true);
    expect(
      clickableStaticTags.violations.some(
        (v) => v.includes("onClick") && v.includes("<address>"),
      ),
    ).toBe(true);
    expect(
      clickableStaticTags.violations.some(
        (v) => v.includes("tabIndex") && v.includes("<mark>"),
      ),
    ).toBe(true);
    expect(
      clickableStaticTags.violations.filter((v) => v.includes("<form>")).length,
    ).toBe(2);
    expect(
      clickableStaticTags.violations.filter((v) => v.includes("<a>")).length,
    ).toBe(2);
    expect(
      clickableStaticTags.violations.some((v) => v.includes("<section>")),
    ).toBe(false);

    const undefinedTokenInSource = scanUiSdkSourceFile(
      "packages/ui/src/components/bad-focus.tsx",
      'export function BadFocus() { return <div className="focus-visible:outline-focus" />; }',
      { allowDirectUiSdkImports: true },
    );
    expect(
      undefinedTokenInSource.violations.some((v) =>
        v.includes("focus-visible:outline-focus"),
      ),
    ).toBe(true);

    const astWrappersAndSpreads = scanUiSdkSourceFile(
      "apps/app/src/bad-ast-bypasses.tsx",
      [
        'import { default as R } from "react";',
        'import { Input } from "@nech/ui";',
        "export function Bad(cond: boolean, fn: () => void, props: Record<string, unknown>) {",
        "  return (",
        '    <div role={"alert" as const}>',
        '      <div role={"dialog" as const} />',
        '      <Input type={"file" as const} />',
        '      <div {...{ role: "alert", onClick: fn }} />',
        "      <section tabIndex={-1 as const} />",
        '      {R.createElement("details" as const, null)}',
        '      {R.createElement(("button"), null)}',
        '      {R.createElement(cond ? "details" : "div", null)}',
        '      {R.createElement("input", { type: "hidden", ...props })}',
        '      {R.createElement("input", { type: "hidden", type: "file" })}',
        '      {R.createElement("div", { ["role"]: "alert", ["onClick"]: fn })}',
        '      {h("summary", null)}',
        "    </div>",
        "  );",
        "}",
        "const h = R.createElement;",
      ].join("\n"),
      { allowDirectUiSdkImports: false },
    );
    expect(
      astWrappersAndSpreads.violations.some((v) => v.includes('role="dialog"')),
    ).toBe(true);
    expect(
      astWrappersAndSpreads.violations.some((v) => v.includes('type="file"')),
    ).toBe(true);
    expect(
      astWrappersAndSpreads.violations.filter((v) => v.includes('role="alert"'))
        .length,
    ).toBe(3);
    expect(
      astWrappersAndSpreads.violations.filter((v) => v.includes("onClick"))
        .length,
    ).toBe(2);
    expect(
      astWrappersAndSpreads.violations.filter((v) => v.includes("<details>"))
        .length,
    ).toBe(2);
    expect(
      astWrappersAndSpreads.violations.some((v) => v.includes("<button>")),
    ).toBe(true);
    expect(
      astWrappersAndSpreads.violations.filter((v) => v.includes("<input>"))
        .length,
    ).toBe(2);
    expect(
      astWrappersAndSpreads.violations.some((v) => v.includes("<summary>")),
    ).toBe(true);
    expect(
      astWrappersAndSpreads.violations.some((v) => v.includes("<section>")),
    ).toBe(false);

    const boundPropsAndValues = scanUiSdkSourceFile(
      "apps/app/src/bad-bound-values.tsx",
      [
        'import * as React from "react";',
        'import { Input } from "@nech/ui";',
        "export function Bad(fn: () => void) {",
        '  const p = { onClick: fn, tabIndex: 0, role: "alert" };',
        '  const k = "file";',
        '  const r = "status";',
        '  const t = "progress";',
        "  const n = -1;",
        "  return (",
        "    <div {...p}>",
        "      <Input type={k} />",
        "      <div role={r} />",
        "      <section tabIndex={n} />",
        '      {React.createElement("div", p)}',
        "      {React.createElement(t, null)}",
        "    </div>",
        "  );",
        "}",
      ].join("\n"),
      { allowDirectUiSdkImports: false },
    );
    expect(
      boundPropsAndValues.violations.filter((v) => v.includes('role="alert"'))
        .length,
    ).toBe(2);
    expect(
      boundPropsAndValues.violations.filter((v) => v.includes("onClick"))
        .length,
    ).toBe(2);
    expect(
      boundPropsAndValues.violations.filter((v) => v.includes("tabIndex"))
        .length,
    ).toBe(2);
    expect(
      boundPropsAndValues.violations.some((v) => v.includes('type="file"')),
    ).toBe(true);
    expect(
      boundPropsAndValues.violations.some((v) => v.includes('role="status"')),
    ).toBe(true);
    expect(
      boundPropsAndValues.violations.some((v) => v.includes("<progress>")),
    ).toBe(true);
    expect(
      boundPropsAndValues.violations.some((v) => v.includes("<section>")),
    ).toBe(false);

    const directImportRealiases = scanUiSdkSourceFile(
      "apps/app/src/bad-realiases.tsx",
      [
        'import { createElement } from "react";',
        'import { Input } from "@nech/ui";',
        "const Field = Input;",
        "const h = createElement;",
        'export function Bad() { return <><Field type="file" />{h("details", null)}</>; }',
      ].join("\n"),
      { allowDirectUiSdkImports: false },
    );
    expect(
      directImportRealiases.violations.some((v) => v.includes('type="file"')),
    ).toBe(true);
    expect(
      directImportRealiases.violations.some((v) => v.includes("<details>")),
    ).toBe(true);

    const lexicalScopeIsolation = scanUiSdkSourceFile(
      "apps/app/src/ok-lexical-scope.tsx",
      [
        'import { Button, Input } from "@nech/ui";',
        'import { createElement } from "react";',
        "export function CompA() {",
        "  const tabIndex = 0;",
        '  const type = "file";',
        '  const role = "dialog";',
        '  const cls = "bg-not-a-token";',
        "  const Field = Input;",
        "  const h = createElement;",
        '  return <><Button tabIndex={tabIndex}>{role}{cls}</Button><Field type="text" />{h("span", null, type)}</>;',
        "}",
        "export function CompB(CustomUpload: (props: { type: string }) => null, log: (a: string, b: null) => null) {",
        "  const tabIndex = -1;",
        '  const type = "text";',
        '  const role = "region";',
        '  const cls = "bg-surface";',
        "  const Field = CustomUpload;",
        "  const h = log;",
        '  return <section tabIndex={tabIndex} role={role} className={cls}><Input type={type} /><Field type="file" />{h("details", null)}</section>;',
        "}",
      ].join("\n"),
      { allowDirectUiSdkImports: false },
    );
    expect(lexicalScopeIsolation.violations).toEqual([]);

    const lexicalInputMasking = scanUiSdkSourceFile(
      "apps/app/src/bad-lexical-masking.tsx",
      [
        'import * as React from "react";',
        "export function A() {",
        '  const p = { type: "file" };',
        '  return React.createElement("input", p);',
        "}",
        "export function B() {",
        '  const p = { type: "hidden" };',
        "  return p;",
        "}",
      ].join("\n"),
      { allowDirectUiSdkImports: false },
    );
    expect(
      lexicalInputMasking.violations.some((v) => v.includes("<input>")),
    ).toBe(true);

    const shadowedOuterCapture = scanUiSdkSourceFile(
      "apps/app/src/bad-outer-capture.tsx",
      [
        "export function Outer() {",
        '  const cls = "bg-bad-outer-captured";',
        "  const saved = cls;",
        "  function Inner() {",
        '    const cls = "bg-surface";',
        "    return <div className={saved}>{cls}</div>;",
        "  }",
        "  return Inner();",
        "}",
      ].join("\n"),
      { allowDirectUiSdkImports: false },
    );
    expect(
      shadowedOuterCapture.violations.some((v) =>
        v.includes("bg-bad-outer-captured"),
      ),
    ).toBe(true);

    const shadowedParamFailClosed = scanUiSdkSourceFile(
      "apps/app/src/bad-shadowed-param.tsx",
      [
        "const tabIndex = -1;",
        "export function Bad(tabIndex: number) {",
        "  return <section tabIndex={tabIndex} />;",
        "}",
        "export const keep = tabIndex;",
      ].join("\n"),
      { allowDirectUiSdkImports: false },
    );
    expect(
      shadowedParamFailClosed.violations.some((v) => v.includes("tabIndex")),
    ).toBe(true);

    const mutatedBindingsFailClosed = scanUiSdkSourceFile(
      "apps/app/src/bad-mutated-bindings.tsx",
      [
        'import * as React from "react";',
        'import { Input } from "@nech/ui";',
        "export function Bad(fn: () => void) {",
        "  let n = -1;",
        "  n = 0;",
        '  let r = "note";',
        '  r = "alert";',
        '  const p = { type: "hidden" };',
        '  p.type = "file";',
        '  const q: Record<string, unknown> = { type: "hidden" };',
        '  Object.assign(q, { type: "file", onClick: fn });',
        "  return (",
        "    <>",
        "      <div tabIndex={n} role={r} />",
        '      {React.createElement("input", p)}',
        '      {React.createElement("input", q)}',
        "      <Input {...p} />",
        "    </>",
        "  );",
        "}",
      ].join("\n"),
      { allowDirectUiSdkImports: false },
    );
    expect(
      mutatedBindingsFailClosed.violations.some((v) => v.includes("tabIndex")),
    ).toBe(true);
    expect(
      mutatedBindingsFailClosed.violations.some((v) =>
        v.includes('role="alert"'),
      ),
    ).toBe(true);
    expect(
      mutatedBindingsFailClosed.violations.filter((v) => v.includes("<input>"))
        .length,
    ).toBe(2);
    expect(
      mutatedBindingsFailClosed.violations.some((v) =>
        v.includes('type="file"'),
      ),
    ).toBe(true);

    const constantJsxTagBindings = scanUiSdkSourceFile(
      "apps/app/src/bad-jsx-tag-binding.tsx",
      [
        'const DetailsTag = "details";',
        'const InputTag = "input";',
        'const BoxTag = "div";',
        "export function Bad(fn: () => void) {",
        "  return (",
        "    <>",
        "      <DetailsTag />",
        "      <InputTag />",
        '      <InputTag type="hidden" />',
        "      <BoxTag onClick={fn} />",
        "    </>",
        "  );",
        "}",
      ].join("\n"),
      { allowDirectUiSdkImports: false },
    );
    expect(
      constantJsxTagBindings.violations.some((v) => v.includes("<details>")),
    ).toBe(true);
    expect(
      constantJsxTagBindings.violations.filter((v) => v.includes("<input>"))
        .length,
    ).toBe(1);
    expect(
      constantJsxTagBindings.violations.some(
        (v) => v.includes("onClick") && v.includes("<div>"),
      ),
    ).toBe(true);

    const memberPropsAndConditionalSpread = scanUiSdkSourceFile(
      "apps/app/src/bad-member-spread.tsx",
      [
        'import { Input } from "@nech/ui";',
        "export function Bad(enabled: boolean, fn: () => void) {",
        '  const p = { type: "file", role: "status", tabIndex: 0 };',
        "  const props = enabled ? { onClick: fn } : {};",
        "  const bag = { danger: { onKeyDown: fn } };",
        "  return (",
        "    <>",
        "      <Input type={p.type} />",
        "      <div role={p.role} tabIndex={p.tabIndex} />",
        "      <div {...props} />",
        "      <div {...bag.danger} />",
        "      <div {...(enabled && { onDoubleClick: fn })} />",
        "    </>",
        "  );",
        "}",
      ].join("\n"),
      { allowDirectUiSdkImports: false },
    );
    expect(
      memberPropsAndConditionalSpread.violations.some((v) =>
        v.includes('type="file"'),
      ),
    ).toBe(true);
    expect(
      memberPropsAndConditionalSpread.violations.some((v) =>
        v.includes('role="status"'),
      ),
    ).toBe(true);
    expect(
      memberPropsAndConditionalSpread.violations.some((v) =>
        v.includes("tabIndex"),
      ),
    ).toBe(true);
    expect(
      memberPropsAndConditionalSpread.violations.some((v) =>
        v.includes("onClick"),
      ),
    ).toBe(true);
    expect(
      memberPropsAndConditionalSpread.violations.some((v) =>
        v.includes("onKeyDown"),
      ),
    ).toBe(true);
    expect(
      memberPropsAndConditionalSpread.violations.some((v) =>
        v.includes("onDoubleClick"),
      ),
    ).toBe(true);

    const aliasedMutation = scanUiSdkSourceFile(
      "apps/app/src/bad-alias-mutation.tsx",
      [
        'import { Input } from "@nech/ui";',
        "export function Bad() {",
        '  const p = { type: "text" };',
        "  const q = p;",
        '  q.type = "file";',
        "  return <Input {...p} />;",
        "}",
      ].join("\n"),
      { allowDirectUiSdkImports: false },
    );
    expect(
      aliasedMutation.violations.some((v) => v.includes('type="file"')),
    ).toBe(true);

    const unknownPropertyOverride = scanUiSdkSourceFile(
      "apps/app/src/bad-prop-override.tsx",
      [
        "export function Bad(extra: { tabIndex?: number }, dynKey: string) {",
        "  const p = { tabIndex: -1, ...extra };",
        "  const q = { tabIndex: -1, [dynKey]: 0 };",
        "  const ok = { ...extra, tabIndex: -1 };",
        "  return (",
        "    <>",
        "      <div tabIndex={p.tabIndex} />",
        "      <span tabIndex={q.tabIndex} />",
        "      <section tabIndex={ok.tabIndex} />",
        "    </>",
        "  );",
        "}",
      ].join("\n"),
      { allowDirectUiSdkImports: false },
    );
    expect(
      unknownPropertyOverride.violations.some(
        (v) => v.includes("tabIndex") && v.includes("<div>"),
      ),
    ).toBe(true);
    expect(
      unknownPropertyOverride.violations.some(
        (v) => v.includes("tabIndex") && v.includes("<span>"),
      ),
    ).toBe(true);
    expect(
      unknownPropertyOverride.violations.some((v) => v.includes("<section>")),
    ).toBe(false);

    const safeHiddenFactory = scanUiSdkSourceFile(
      "apps/app/src/ok-hidden-factory.tsx",
      [
        'import * as React from "react";',
        "export function Ok() {",
        '  const safeProps = { type: "hidden" };',
        '  return React.createElement("input", safeProps);',
        "}",
      ].join("\n"),
      { allowDirectUiSdkImports: false },
    );
    expect(safeHiddenFactory.violations).toEqual([]);

    const leakedHiddenFactory = scanUiSdkSourceFile(
      "apps/app/src/bad-leaked-hidden-factory.tsx",
      [
        'import * as React from "react";',
        "export function Bad(mutate: (o: Record<string, unknown>) => void) {",
        '  const leakedProps = { type: "hidden" };',
        "  mutate(leakedProps);",
        '  return React.createElement("input", leakedProps);',
        "}",
      ].join("\n"),
      { allowDirectUiSdkImports: false },
    );
    expect(
      leakedHiddenFactory.violations.some((v) => v.includes("<input>")),
    ).toBe(true);

    const computedKeyHiddenFactory = scanUiSdkSourceFile(
      "apps/app/src/bad-computed-hidden-factory.tsx",
      [
        'import * as React from "react";',
        "export function Bad(k: string) {",
        '  return React.createElement("input", { type: "hidden", [k]: "file" });',
        "}",
      ].join("\n"),
      { allowDirectUiSdkImports: false },
    );
    expect(
      computedKeyHiddenFactory.violations.some((v) => v.includes("<input>")),
    ).toBe(true);

    const anchorHrefSpreadCleared = scanUiSdkSourceFile(
      "apps/app/src/bad-anchor-spread-clear.tsx",
      [
        "export function Bad(f: () => void) {",
        "  const p = { href: undefined };",
        '  return <a href="/docs" {...p} onClick={f}>Cleared</a>;',
        "}",
      ].join("\n"),
      { allowDirectUiSdkImports: false },
    );
    expect(
      anchorHrefSpreadCleared.violations.some((v) => v.includes("<a>")),
    ).toBe(true);

    const anchorNullableHref = scanUiSdkSourceFile(
      "apps/app/src/bad-anchor-nullable-href.tsx",
      [
        'import * as React from "react";',
        "export function Bad(enabled: boolean, maybeHref: string | undefined, f: () => void) {",
        '  const condHref = enabled ? "/docs" : undefined;',
        "  const props = { href: condHref, onClick: f };",
        "  return (",
        "    <>",
        '      <a href={enabled ? "/docs" : undefined} onClick={f}>Cond</a>',
        "      <a href={maybeHref} onClick={f}>Nullable</a>",
        '      <a href={enabled && "/docs"} onClick={f}>And</a>',
        '      {React.createElement("a", props)}',
        "    </>",
        "  );",
        "}",
      ].join("\n"),
      { allowDirectUiSdkImports: false },
    );
    expect(
      anchorNullableHref.violations.filter((v) => v.includes("<a>")).length,
    ).toBe(4);

    const anchorHrefNestedMember = scanUiSdkSourceFile(
      "apps/app/src/ok-anchor-nested.tsx",
      [
        "export function Ok(f: () => void) {",
        '  const nav = { link: { href: "/docs" } };',
        '  const cls = { className: "text-ink" };',
        '  return <><a {...nav.link} onClick={f}>Docs</a><a href="/docs" {...cls} onClick={f}>More</a></>;',
        "}",
      ].join("\n"),
      { allowDirectUiSdkImports: false },
    );
    expect(anchorHrefNestedMember.violations).toEqual([]);

    const spreadUpdatedProp = scanUiSdkSourceFile(
      "apps/app/src/bad-spread-update.tsx",
      [
        "export function Bad() {",
        "  const p = { tabIndex: -1 };",
        "  p.tabIndex++;",
        "  const q = { tabIndex: -1 };",
        "  q.tabIndex += 1;",
        "  const r = { tabIndex: -1 };",
        "  r.tabIndex = 0;",
        "  const ok = { tabIndex: -1 };",
        "  ok.tabIndex = -2;",
        "  return <><div {...p} /><span {...q} /><p {...r} /><section {...ok} /></>;",
        "}",
      ].join("\n"),
      { allowDirectUiSdkImports: false },
    );
    expect(
      spreadUpdatedProp.violations.some(
        (v) => v.includes("tabIndex") && v.includes("<div>"),
      ),
    ).toBe(true);
    expect(
      spreadUpdatedProp.violations.some(
        (v) => v.includes("tabIndex") && v.includes("<span>"),
      ),
    ).toBe(true);
    expect(
      spreadUpdatedProp.violations.some(
        (v) => v.includes("tabIndex") && v.includes("<p>"),
      ),
    ).toBe(true);
    expect(
      spreadUpdatedProp.violations.some((v) => v.includes("<section>")),
    ).toBe(false);

    const conditionalPartialSpread = scanUiSdkSourceFile(
      "apps/app/src/bad-conditional-partial-spread.tsx",
      [
        'import * as React from "react";',
        "export function Bad(enabled: boolean, f: () => void) {",
        '  const inputProps = { type: "file", ...(enabled ? { type: "hidden" } : {}) };',
        "  const tabProps = { tabIndex: 0, ...(enabled ? { tabIndex: -1 } : {}) };",
        "  return (",
        "    <>",
        '      {React.createElement("input", inputProps)}',
        "      <div tabIndex={tabProps.tabIndex} />",
        '      <a {...(enabled ? { href: "/docs" } : {})} onClick={f}>Maybe</a>',
        '      <a href="/docs" {...(enabled ? { href: undefined } : {})} onClick={f}>Cleared</a>',
        "    </>",
        "  );",
        "}",
      ].join("\n"),
      { allowDirectUiSdkImports: false },
    );
    expect(
      conditionalPartialSpread.violations.some((v) => v.includes("<input>")),
    ).toBe(true);
    expect(
      conditionalPartialSpread.violations.some(
        (v) => v.includes("tabIndex") && v.includes("<div>"),
      ),
    ).toBe(true);
    expect(
      conditionalPartialSpread.violations.filter((v) => v.includes("<a>"))
        .length,
    ).toBe(2);

    const localComponentMap = scanUiSdkSourceFile(
      "apps/app/src/bad-local-component-map.tsx",
      [
        'import { createElement } from "react";',
        'import { Input } from "@nech/ui";',
        "const Controls = { Input, Field: Input };",
        "const Factories = { h: createElement };",
        "export function Bad() {",
        "  return (",
        "    <>",
        '      <Controls.Input type="file" />',
        '      <Controls.Field type="file" />',
        '      {Factories.h(Controls.Input, { type: "file" })}',
        '      {Factories.h("details", null)}',
        "    </>",
        "  );",
        "}",
      ].join("\n"),
      { allowDirectUiSdkImports: false },
    );
    expect(
      localComponentMap.violations.filter((v) => v.includes('type="file"'))
        .length,
    ).toBe(3);
    expect(
      localComponentMap.violations.some((v) => v.includes("<details>")),
    ).toBe(true);

    const destructuringDefaults = scanUiSdkSourceFile(
      "apps/app/src/bad-destructuring-defaults.tsx",
      [
        "export function Banner({ cls = 'bg-bad-param-default', tabIndex = -1 }: { cls?: string; tabIndex?: number }) {",
        '  const { role = "alert" } = {};',
        "  return <div role={role} className={cls} tabIndex={tabIndex} />;",
        "}",
      ].join("\n"),
      { allowDirectUiSdkImports: false },
    );
    expect(
      destructuringDefaults.violations.some((v) => v.includes('role="alert"')),
    ).toBe(true);
    expect(
      destructuringDefaults.violations.some((v) =>
        v.includes("bg-bad-param-default"),
      ),
    ).toBe(true);
    expect(
      destructuringDefaults.violations.some((v) => v.includes("tabIndex")),
    ).toBe(true);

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
              "@ui-sdk/core": "^0.1.0-beta.26",
              "@ui-sdk/react": "0.1.0-beta.26",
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
            "@ui-sdk/core": "0.1.0-beta.26",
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
