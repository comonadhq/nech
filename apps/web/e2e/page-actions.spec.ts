import { expect, test, type Page } from "@playwright/test";

const PATH = "/docs/security";
const MARKDOWN = `---
title: "Security"
url: https://nech.ai/docs/security
last_updated: 2026-12-24
---

# Security, "quotes" & <marks>
`;

const copyButton = (page: Page) =>
  page.getByRole("button", { name: "Copy as Markdown" });
const menuButton = (page: Page) =>
  page.getByRole("button", { name: "More ways to use this page" });
const items = (page: Page) => page.getByRole("menuitem");
const answer = (page: Page) => page.locator('[aria-live="polite"]');
const failure = (page: Page) => page.getByText("That did not work.");

async function seeCopied(page: Page): Promise<void> {
  await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
  await expect(answer(page)).toHaveText("Copied");
}

async function openPage(page: Page, path = PATH): Promise<void> {
  await page.route("**/*.md", (route) =>
    route.fulfill({ contentType: "text/markdown", body: MARKDOWN }),
  );
  await page.addInitScript(() => {
    const { clipboard } = navigator;
    const events: string[] = [];
    Object.assign(window, { writeEvents: events });
    const write = clipboard.write.bind(clipboard);
    clipboard.write = (data) => {
      events.push(
        `${window.event?.type}, by a person: ${window.event?.isTrusted}`,
      );
      return write(data);
    };
  });
  await page.goto(path, { waitUntil: "networkidle" });
}

const writeEvents = (page: Page) =>
  page.evaluate(() => Reflect.get(window, "writeEvents"));
const clipboardText = (page: Page) =>
  page.evaluate(() => navigator.clipboard.readText());

test.describe("the control of a page", () => {
  test.beforeEach(async ({ context, browserName }) => {
    await context.grantPermissions(
      browserName === "chromium"
        ? ["clipboard-read", "clipboard-write"]
        : ["clipboard-read"],
    );
  });

  test("[control:public-copy-text] one press writes exactly the Markdown, one time and inside the press", async ({
    page,
  }) => {
    await openPage(page);
    await copyButton(page).click();
    await seeCopied(page);
    expect(await clipboardText(page)).toBe(MARKDOWN);
    expect(await writeEvents(page)).toEqual(["click, by a person: true"]);
    await expect(copyButton(page)).toBeVisible();
  });

  test("[control:public-copy-text] a person with a keyboard copies the prompt and keeps their place", async ({
    page,
  }) => {
    await openPage(page);
    await menuButton(page).focus();
    await page.keyboard.press("Enter");
    await expect(items(page).first()).toBeFocused();
    await page.keyboard.press("Enter");
    await seeCopied(page);
    expect(await clipboardText(page)).toContain(
      `===== page text starts =====\n${MARKDOWN}===== page text ends =====`,
    );
    expect(await writeEvents(page)).toHaveLength(1);
    await expect(menuButton(page)).toBeFocused();
  });

  test("a failed read leaves the clipboard as it was and links to the Markdown", async ({
    page,
  }) => {
    await openPage(page);
    await copyButton(page).click();
    await seeCopied(page);
    await page.route("**/*.md", (route) => route.fulfill({ status: 404 }));
    await copyButton(page).click();
    await expect(failure(page)).toBeVisible();
    await expect(failure(page).getByRole("link")).toHaveAttribute(
      "href",
      `${PATH}.md`,
    );
    expect(await clipboardText(page)).toBe(MARKDOWN);
  });

  test("after a deploy that removed the files of the menu, the copy works and the menu button answers", async ({
    page,
  }) => {
    await openPage(page);
    await page.route("**/_next/static/**", (route) =>
      route.fulfill({ status: 404 }),
    );
    await copyButton(page).click();
    await seeCopied(page);
    expect(await clipboardText(page)).toBe(MARKDOWN);
    await menuButton(page).click();
    await expect(failure(page)).toBeVisible();
  });

  test("the menu of a docs page names two assistants, and the menu of a legal page does not", async ({
    page,
  }) => {
    await openPage(page);
    await menuButton(page).click();
    await expect(items(page)).toHaveText([
      /^Copy as prompt/,
      "View as Markdown",
      "Open in ChatGPT",
      "Open in Claude",
    ]);
    await page.goto("/terms", { waitUntil: "networkidle" });
    await menuButton(page).click();
    await expect(items(page)).toHaveText([
      /^Copy as prompt/,
      "View as Markdown",
    ]);
  });
});

test("the chosen item of the menu has a line around it when the browser removes backgrounds", async ({
  page,
}) => {
  await page.emulateMedia({ forcedColors: "active" });
  await page.goto(PATH, { waitUntil: "networkidle" });
  await menuButton(page).focus();
  await page.keyboard.press("Enter");
  await expect(items(page).first()).toBeFocused();
  await expect(items(page).first()).toHaveCSS("outline-style", "solid");
  await expect(items(page).nth(1)).toHaveCSS("outline-style", "none");
});

test.describe("the place of the control", () => {
  const PLACES = [
    { name: "a phone", width: 390, height: 44, isBesideDate: false },
    { name: "a tablet", width: 768, height: 40, isBesideDate: true },
    { name: "a desktop", width: 1440, height: 40, isBesideDate: true },
  ] as const;

  for (const { name, width, height, isBesideDate } of PLACES)
    test(`on ${name} it is ${height}px high and stands ${isBesideDate ? "beside the date, above the other facts" : "on its own row below the facts"}`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 });
      for (const path of [
        "/updates/remote-mcp-oauth-dcr-cimd",
        "/docs/agents/grok",
        "/terms",
      ]) {
        await page.goto(path);
        await expect(copyButton(page)).toBeVisible();
        const place = await page.evaluate(() => {
          const boxOf = (selector: string) =>
            document.querySelector(selector)?.getBoundingClientRect();
          const date = boxOf(".page-facts time");
          const copy = boxOf("[data-copy]");
          const menu = boxOf('[aria-label="More ways to use this page"]');
          const lastFact = boxOf(
            ".page-facts > li:last-child:not(:first-child)",
          );
          if (!date || !copy || !menu) return null;
          return {
            heights: [copy.height, menu.height],
            isBesideDate:
              Math.abs(copy.top + copy.bottom - date.top - date.bottom) < 4 &&
              copy.left > date.right,
            isAboveFacts: lastFact === undefined || copy.bottom <= lastFact.top,
            isBelowFacts: copy.top >= (lastFact ?? date).bottom,
          };
        });
        expect([path, place]).toEqual([
          path,
          {
            heights: [height, height],
            isBesideDate,
            isAboveFacts: isBesideDate || path === "/terms",
            isBelowFacts: !isBesideDate,
          },
        ]);
      }
    });
});

test.describe("the control of a page with no script", () => {
  test.use({ javaScriptEnabled: false });

  test("it is one plain link to the Markdown", async ({ page }) => {
    await page.goto(PATH);
    const control = page.locator(".page-control");
    await expect(control.getByRole("link")).toHaveAttribute(
      "href",
      `${PATH}.md`,
    );
    await expect(control).toHaveText("View as Markdown");
  });
});
