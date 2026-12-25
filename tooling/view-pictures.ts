import { mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { chromium, type Browser } from "@playwright/test";
import tailwind from "@tailwindcss/postcss";
import { NuqsTestingAdapter } from "nuqs/adapters/testing";
import postcss from "postcss";
import { createElement, isValidElement, type ReactElement } from "react";
import { WorkspaceChromeProvider } from "../apps/app/src/components/workspace-chrome";
import { renderPage } from "../apps/app/tests/render-page";

const APP_CSS = resolve(import.meta.dir, "../apps/app/src/app/globals.css");
const THEMES = ["light", "dark"] as const;
const WIDTHS = [1440, 390] as const;
const WCAG = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];

async function readView(file: string): Promise<ReactElement> {
  const loaded: { readonly default?: unknown } = await import(resolve(file));
  if (!isValidElement(loaded.default))
    throw new Error(`${file} needs a React element as its default export`);
  return loaded.default;
}

function viewHtml(view: ReactElement): string {
  return renderPage(
    createElement(
      NuqsTestingAdapter,
      null,
      createElement(
        WorkspaceChromeProvider,
        {
          value: {
            workspaceSlug: "acme",
            status: "unavailable",
            outcome: { kind: "not_found" },
          },
        },
        view,
      ),
    ),
  );
}

async function appCss(): Promise<string> {
  const source = readFileSync(APP_CSS, "utf8");
  const built = await postcss([tailwind()]).process(source, { from: APP_CSS });
  return built.css;
}

async function takePicture(
  browser: Browser,
  html: string,
  width: number,
  picture: string,
): Promise<readonly string[]> {
  const context = await browser.newContext({
    viewport: { width, height: 900 },
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  await page.setContent(html);
  await page.screenshot({ path: picture, fullPage: true });
  const sideways = await page.evaluate(
    () => document.documentElement.scrollWidth - innerWidth,
  );
  const { violations } = await new AxeBuilder({ page })
    .withTags(WCAG)
    .analyze();
  await context.close();
  return [
    ...(sideways > 0 ? [`scrolls ${sideways} px sideways`] : []),
    ...violations.map(
      ({ id, nodes }) => `${id}: ${nodes[0]?.target.join(" ") ?? ""}`,
    ),
  ];
}

async function main(): Promise<number> {
  const [viewFile, folder] = process.argv.slice(2);
  if (viewFile === undefined || folder === undefined) {
    console.error(
      "Use: bun tooling/view-pictures.ts <file.tsx> <folder for the pictures>",
    );
    return 2;
  }
  const body = viewHtml(await readView(viewFile));
  const css = await appCss();
  mkdirSync(folder, { recursive: true });
  const browser = await chromium.launch();
  let problems = 0;
  for (const theme of THEMES) {
    for (const width of WIDTHS) {
      const html = `<!doctype html><html lang="en" data-color-scheme="${theme}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Nech</title><style>${css}</style></head><body class="min-h-screen bg-canvas text-ink antialiased"><main>${body}</main></body></html>`;
      const picture = join(resolve(folder), `${theme}-${width}.png`);
      const found = await takePicture(browser, html, width, picture);
      problems += found.length;
      console.log([picture, ...found].join("\n  "));
    }
  }
  await browser.close();
  return problems === 0 ? 0 : 1;
}

if (import.meta.main) process.exit(await main());
