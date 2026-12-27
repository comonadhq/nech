import { expect, type Page } from "@playwright/test";
import { assertZeroAxeViolations, test, type Board } from "./support/harness";

const TEXT = "The offer for the fair";
const SCRIPTS = "**/_next/static/**/*.js*";

const lineOf = (page: Page) => page.getByTestId("lost-page");
const composerOf = (page: Page) =>
  page.getByRole("textbox", { name: "Message #general" });
const openChat = (page: Page, board: Board) =>
  page.goto(`${board.url}channels/general`, { waitUntil: "commit" });
const waitUntilLive = (page: Page) =>
  expect(page.getByTestId("realtime-status")).toHaveText("Live");

test("[control:lost-page-script] a page that lost one script says so, and a new load repairs it", async ({
  page,
  board,
}) => {
  await board.alice.login(page);
  let isLost = false;
  await page.route(SCRIPTS, async (route) => {
    if (isLost) return route.continue();
    isLost = true;
    return route.abort("internetdisconnected");
  });
  await openChat(page, board);
  await composerOf(page).pressSequentially(TEXT);
  await expect(lineOf(page)).toContainText(
    "This page did not load completely. If you typed a text, copy it first, because it goes away with a new load.",
  );
  await expect(composerOf(page)).toHaveValue(TEXT);
  await assertZeroAxeViolations(page, "the line of a lost page");
  const again = lineOf(page).getByRole("button", { name: "Load it again" });
  await again.focus();
  await page.keyboard.press("Enter");
  await waitUntilLive(page);
  await expect(lineOf(page)).toHaveCount(0);
});

test("[control:lost-page-hangs] a held press on a page that hangs shows the line after 10 seconds, and a late start removes it", async ({
  page,
  board,
}) => {
  await board.alice.login(page);
  const isReleased = Promise.withResolvers<void>();
  await page.route(SCRIPTS, async (route) => {
    await isReleased.promise;
    await route.continue();
  });
  await openChat(page, board);
  await composerOf(page).pressSequentially(TEXT);
  await page.waitForTimeout(3_000);
  await expect(lineOf(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Send message", exact: true }).click();
  await page.waitForTimeout(5_000);
  await expect(lineOf(page)).toHaveCount(0);
  await expect(lineOf(page)).toBeVisible();
  isReleased.resolve();
  await waitUntilLive(page);
  await expect(lineOf(page)).toHaveCount(0);
  await expect(composerOf(page)).toHaveValue(TEXT);
});

test("[control:lost-page-later] a script that gets lost after the start of the page shows no line", async ({
  page,
  board,
}) => {
  await board.alice.login(page);
  await page.evaluate(async () => {
    const script = document.createElement("script");
    script.src = "/_next/static/chunks/not-there.js";
    const isLost = new Promise((resolve) => {
      script.onerror = resolve;
    });
    document.head.append(script);
    await isLost;
  });
  await page.waitForTimeout(3_000);
  await expect(lineOf(page)).toHaveCount(0);
});
