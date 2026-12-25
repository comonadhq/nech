import { expect, test, type Page } from "@playwright/test";
import { pagePrompt } from "../src/lib/public-page/page-prompt";

const PATH = "/docs/security";
const COPIED_MS = 2_400;
const ONE_PAGE_OF_EACH_TYPE = [
  "/about",
  "/support",
  "/updates",
  "/updates/remote-mcp-oauth-dcr-cimd",
  "/changelog",
  "/compare/slack",
  "/terms",
  "/docs/handoffs",
  "/docs/agents/grok",
  "/docs/mcp",
  "/docs/api/memories",
] as const;

const copyLink = (page: Page) =>
  page.getByRole("link", { name: "Copy as Markdown" });
const menuButton = (page: Page) =>
  page.getByRole("button", { name: "More ways to use this page" });
const items = (page: Page) => page.getByRole("menuitem");
const answer = (page: Page) => page.locator(".page-copy-answer");
const failure = (page: Page) => page.getByText("That did not work.");

async function seeCopied(page: Page): Promise<void> {
  await expect(page.getByRole("link", { name: "Copied" })).toBeVisible();
  await expect(answer(page)).toHaveText("Copied");
}

async function readMarkdown(page: Page, path = PATH): Promise<string> {
  const markdown = await (await page.request.get(`${path}.md`)).text();
  expect(markdown).toContain(`\nurl: https://nech.ai${path}\n`);
  return markdown;
}

async function openPage(page: Page): Promise<void> {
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
  await page.goto(PATH, { waitUntil: "networkidle" });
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

  test("[control:public-copy-press] one press writes exactly the Markdown, one time and inside the press", async ({
    page,
  }) => {
    await openPage(page);
    await copyLink(page).click();
    await seeCopied(page);
    expect(await clipboardText(page)).toBe(await readMarkdown(page));
    expect(await writeEvents(page)).toEqual(["click, by a person: true"]);
    await expect(copyLink(page)).toBeVisible();
  });

  for (const path of ONE_PAGE_OF_EACH_TYPE)
    test(`[control:public-copy-each-type] ${path} copies the text of its Markdown address, also as a prompt`, async ({
      page,
    }) => {
      const markdown = await readMarkdown(page, path);
      await page.goto(path, { waitUntil: "networkidle" });
      await copyLink(page).click();
      await seeCopied(page);
      expect(await clipboardText(page)).toBe(markdown);
      await menuButton(page).click();
      await page.getByRole("menuitem", { name: /^Copy as prompt/ }).click();
      await expect.poll(() => clipboardText(page)).toBe(pagePrompt(markdown));
    });

  test("[control:public-copy-keyboard-prompt] a person with a keyboard copies the prompt and keeps their place", async ({
    page,
  }) => {
    await openPage(page);
    await menuButton(page).focus();
    await page.keyboard.press("Enter");
    await expect(items(page).first()).toBeFocused();
    await page.keyboard.press("Enter");
    await seeCopied(page);
    expect(await clipboardText(page)).toBe(
      pagePrompt(await readMarkdown(page)),
    );
    expect(await writeEvents(page)).toHaveLength(1);
    await expect(menuButton(page)).toBeFocused();
  });

  for (const key of ["Enter", "Space"])
    test(`[control:public-copy-keys] the ${key} key copies the page one time`, async ({
      page,
    }) => {
      await openPage(page);
      await copyLink(page).focus();
      await page.keyboard.press(key);
      await seeCopied(page);
      expect(await clipboardText(page)).toBe(await readMarkdown(page));
      expect(await writeEvents(page)).toHaveLength(1);
      expect(await page.evaluate(() => scrollY)).toBe(0);
    });

  test("a press with the Command or Control key opens the Markdown in a new tab and copies nothing", async ({
    page,
    context,
  }) => {
    await openPage(page);
    const [opened] = await Promise.all([
      context.waitForEvent("page"),
      copyLink(page).click({ modifiers: ["ControlOrMeta"] }),
    ]);
    await expect.poll(() => opened.url()).toContain(`${PATH}.md`);
    expect(await writeEvents(page)).toEqual([]);
  });

  test("[control:public-copy-early-press] a press before the scripts of the page are ready opens the Markdown", async ({
    page,
  }) => {
    const markdown = await readMarkdown(page);
    await page.route("**/_next/static/**/*.js", (route) => route.abort());
    await page.goto(PATH, { waitUntil: "domcontentloaded" });
    const [opened] = await Promise.all([
      page.waitForResponse(`**${PATH}.md`),
      copyLink(page).click(),
    ]);
    expect(await opened.text()).toBe(markdown);
  });

  test("[control:public-copy-slow-read] a press on a slow network shows that the copy runs, and a second press waits for it", async ({
    page,
  }) => {
    const markdown = await readMarkdown(page);
    await openPage(page);
    let reads = 0;
    const slow = Promise.withResolvers<void>();
    await page.route("**/*.md", async (route) => {
      reads += 1;
      await slow.promise;
      await route.continue();
    });
    await copyLink(page).click();
    const copying = page.getByRole("link", { name: "Copying" });
    await expect(copying).toBeVisible();
    await expect(answer(page)).toHaveText("Copying");
    await expect(page.locator('.page-copy[aria-busy="true"]')).toBeVisible();
    await copying.click();
    slow.resolve();
    await seeCopied(page);
    expect(await clipboardText(page)).toBe(markdown);
    expect(reads).toBe(1);
  });

  test("the menu button shows that the menu loads on a slow network", async ({
    page,
  }) => {
    await openPage(page);
    const slow = Promise.withResolvers<void>();
    await page.route("**/_next/static/**", async (route) => {
      await slow.promise;
      await route.continue();
    });
    await menuButton(page).click();
    await expect(answer(page)).toHaveText("Opening the menu");
    slow.resolve();
    await expect(items(page).first()).toBeVisible();
    await expect(answer(page)).toBeEmpty();
  });

  test("[control:public-copy-failed-read] a failed read leaves the clipboard as it was and links to the Markdown", async ({
    page,
  }) => {
    const markdown = await readMarkdown(page);
    await openPage(page);
    await copyLink(page).click();
    await seeCopied(page);
    await page.route("**/*.md", (route) => route.fulfill({ status: 404 }));
    await copyLink(page).click();
    await expect(failure(page)).toBeVisible();
    await expect(failure(page).getByRole("link")).toHaveAttribute(
      "href",
      `${PATH}.md`,
    );
    expect(await clipboardText(page)).toBe(markdown);
  });

  test("[control:public-copy-after-deploy] after a deploy that removed the files of the menu, the copy works and the menu button answers", async ({
    page,
  }) => {
    await openPage(page);
    await page.route("**/_next/static/**", (route) =>
      route.fulfill({ status: 404 }),
    );
    await copyLink(page).click();
    await seeCopied(page);
    expect(await clipboardText(page)).toBe(await readMarkdown(page));
    await menuButton(page).click();
    await expect(failure(page)).toBeVisible();
    await page.waitForTimeout(COPIED_MS + 200);
    await expect(failure(page)).toBeVisible();
    await copyLink(page).click();
    await seeCopied(page);
  });

  test("a menu that opens while a copy runs leaves the answer of the copy as it was", async ({
    page,
  }) => {
    await openPage(page);
    const [slowMenu, slowRead] = [
      Promise.withResolvers<void>(),
      Promise.withResolvers<void>(),
    ];
    await page.route("**/_next/static/**", async (route) => {
      await slowMenu.promise;
      await route.continue();
    });
    await page.route("**/*.md", async (route) => {
      await slowRead.promise;
      await route.continue();
    });
    await copyLink(page).click();
    await expect(answer(page)).toHaveText("Copying");
    await menuButton(page).click();
    await expect(answer(page)).toHaveText("Opening the menu");
    slowMenu.resolve();
    await expect(items(page).first()).toBeVisible();
    await expect(answer(page)).toHaveText("Copying");
    slowRead.resolve();
    await expect(answer(page)).toHaveText("Copied");
  });

  test("the menu of a docs page names two assistants and their new tabs, and the menu of a legal page does not", async ({
    page,
  }) => {
    await openPage(page);
    await menuButton(page).click();
    await expect(items(page)).toHaveText([
      /^Copy as prompt/,
      "View as Markdown",
      "Open in ChatGPT (new tab)",
      "Open in Claude (new tab)",
    ]);
    await page.goto("/terms", { waitUntil: "networkidle" });
    await menuButton(page).click();
    await expect(items(page)).toHaveText([
      /^Copy as prompt/,
      "View as Markdown",
    ]);
  });
});

for (const { name, width, height } of [
  { name: "a phone on its side", width: 844, height: 390 },
  { name: "a laptop at 200% zoom", width: 640, height: 360 },
])
  test(`in the low window of ${name} each item of the menu can come into view`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    for (const path of [
      "/updates/remote-mcp-oauth-dcr-cimd",
      "/docs/agents/claude",
    ]) {
      await page.goto(path, { waitUntil: "networkidle" });
      await menuButton(page).click();
      await expect(items(page)).toHaveCount(4);
      const menu = await page.getByRole("menu").boundingBox();
      if (menu === null) throw new Error("The menu has no box");
      expect(Math.round(menu.y)).toBeGreaterThanOrEqual(8);
      expect(Math.round(menu.y + menu.height)).toBeLessThanOrEqual(height - 8);
      const scrolled = await page.evaluate(() => window.scrollY);
      for (const item of await items(page).all()) {
        await page.keyboard.press("ArrowDown");
        await item.focus();
        await expect(item).toBeInViewport({ ratio: 1 });
      }
      expect(await page.evaluate(() => window.scrollY)).toBe(scrolled);
    }
  });

test("a menu that a mouse opens has no chosen item before a key or the pointer chooses one", async ({
  page,
}) => {
  await page.goto(PATH, { waitUntil: "networkidle" });
  await menuButton(page).click();
  const first = items(page).first();
  await expect(first).toBeVisible();
  await expect(first).toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await page.keyboard.press("ArrowDown");
  const chosen = page.getByRole("menu").locator(":focus");
  await expect(chosen).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await items(page).last().hover();
  await expect(items(page).last()).not.toHaveCSS(
    "background-color",
    "rgba(0, 0, 0, 0)",
  );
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
        await expect(copyLink(page)).toBeVisible();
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

  test("[control:public-copy-no-script] it is one plain link that opens the Markdown", async ({
    page,
  }) => {
    await page.goto(PATH);
    const control = page.locator(".page-control");
    await expect(control).toHaveText("View as Markdown");
    const [opened] = await Promise.all([
      page.waitForResponse(`**${PATH}.md`),
      control.getByRole("link").click(),
    ]);
    expect(await opened.text()).toBe(await readMarkdown(page));
  });
});
