import { expect, type Locator, type Page } from "@playwright/test";
import { READY_AFTER_MS } from "../src/lib/decision-guard";
import {
  addAi,
  answer,
  ask,
  guestAi,
  joinGeneral,
  openDm,
  say,
  type Ai,
} from "./support/ai";
import {
  assertZeroAxeViolations,
  press,
  test,
  webOrigin,
  type Board,
} from "./support/harness";
import { homeNotice, homeRowLink, paneTitle } from "./support/home";

const TABLES = "When do the tables arrive?";
const PRICE = "What does one chair cost?";
const MORE = "More actions";
const NO_MORE = "Send, and do not ask me again here";
const PHONES = [
  { width: 320, height: 640 },
  { width: 390, height: 844 },
  { width: 430, height: 932 },
] as const;

const pane = (page: Page) => page.locator("[data-slot=side-pane]");
const button = (page: Page, name: string) =>
  pane(page).getByRole("button", { name, exact: true });
const choice = (page: Page, name: string) =>
  page.getByRole("menuitem", { name, exact: true });
const ownText = (page: Page) =>
  page.getByLabel("Your text in place of the text of Claude");
const readiness = (page: Page) => page.getByTestId("answer-readiness");

async function holdMessages(
  board: Board,
  ...pairs: readonly (readonly [question: string, text: string])[]
): Promise<{ readonly claude: Ai }> {
  const claude = await addAi(board, "Claude", board.alice.id);
  await joinGeneral(board, claude);
  const dana = await guestAi(board, "Dana Reed");
  for (const [question, text] of pairs) {
    await say(dana, board.general, question);
    await say(claude, board.general, text);
  }
  return { claude };
}

async function openHeld(page: Page, board: Board, title: string) {
  if (page.url() === "about:blank") {
    await board.alice.login(page, "work");
    await page.getByRole("link", { name: /^Home/u }).click();
  } else await page.goto(`${webOrigin}/w/${board.slug}`);
  await homeRowLink(page, title).click();
  await expect(paneTitle(page)).toHaveText(title);
}

async function countDecisions(page: Page): Promise<() => number> {
  let count = 0;
  await page.route("**/knowledge/pending-answers", async (route) => {
    if (route.request().method() === "POST") count += 1;
    await route.fallback();
  });
  return () => count;
}

async function placeOf(target: Locator) {
  const box = await target.boundingBox();
  if (box === null) throw new Error("The button does not show");
  return box;
}

const linesOf = (target: Locator): Promise<number> =>
  target.evaluate((element) => {
    const range = document.createRange();
    range.selectNodeContents(element);
    return new Set(Array.from(range.getClientRects(), ({ top }) => top)).size;
  });

const countSideways = (page: Page): Promise<number> =>
  page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

test.describe("on a touch screen", () => {
  test.use({ hasTouch: true, isMobile: true });

  test("[control:held-foot-one-row] on a phone the buttons of a waiting text stand in one row, and a wide page keeps them all", async ({
    page,
    board,
  }) => {
    await holdMessages(board, [TABLES, "On 9 February."]);
    for (const colorScheme of ["light", "dark"] as const)
      for (const { width, height } of PHONES) {
        await page.emulateMedia({ colorScheme });
        await page.setViewportSize({ width, height });
        await openHeld(page, board, TABLES);
        await expect(button(page, "Do not send")).toBeEnabled();
        const row = await Promise.all(
          ["Send message", "Do not send", MORE].map((name) =>
            placeOf(button(page, name)),
          ),
        );
        const { y } = row[0] ?? { y: 0 };
        expect(row.map((box) => [box.y, box.height])).toEqual([
          [y, 44],
          [y, 44],
          [y, 44],
        ]);
        expect(await linesOf(button(page, "Send message"))).toBe(1);
        const mayShowRest = await button(page, "Show the rest").isVisible();
        const top = mayShowRest
          ? (await placeOf(button(page, "Show the rest"))).y
          : y;
        expect(height - top).toBeLessThanOrEqual(mayShowRest ? 104 : 56);
        await expect(button(page, "Change it")).toBeHidden();
        await expect(button(page, NO_MORE)).toBeHidden();
        expect(await countSideways(page)).toBe(0);
        await button(page, MORE).click();
        await expect(page.getByRole("menuitem")).toHaveText([
          "Change it",
          NO_MORE,
        ]);
        await assertZeroAxeViolations(page, `the menu ${colorScheme} ${width}`);
        await page.keyboard.press("Escape");
      }
    await page.setViewportSize({ width: 320, height: 640 });
    await page.evaluate(() => {
      document.documentElement.style.fontSize = "200%";
    });
    await expect(button(page, "Do not send")).toBeVisible();
    expect(await countSideways(page)).toBe(0);
    await page.setViewportSize({ width: 1440, height: 900 });
    await openHeld(page, board, TABLES);
    await expect(button(page, "Change it")).toBeVisible();
    await expect(button(page, NO_MORE)).toBeVisible();
    await expect(button(page, MORE)).toBeHidden();
  });
});

test("[control:held-foot-menu-waits] both ways to send wait for the end of the text, and the menu says why", async ({
  page,
  board,
}) => {
  await page.setViewportSize({ width: 390, height: 700 });
  await holdMessages(board, [
    TABLES,
    Array.from({ length: 40 }, (_, n) => `Table ${n + 1} comes later.`).join(
      "\n\n",
    ),
  ]);
  const countSent = await countDecisions(page);
  await openHeld(page, board, TABLES);
  await expect(readiness(page)).toHaveText("There is more below.");
  await expect(button(page, "Send message")).toBeDisabled();
  await expect(button(page, "Do not send")).toBeEnabled();
  await button(page, MORE).click();
  await expect(choice(page, NO_MORE)).toBeDisabled();
  await expect(choice(page, NO_MORE)).toHaveAccessibleDescription(
    "There is more below.",
  );
  await expect(choice(page, "Change it")).toBeEnabled();
  await assertZeroAxeViolations(page, "a menu with a choice that is off");
  await choice(page, NO_MORE).click({ force: true });
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await button(page, "Show the rest").click();
  await expect(button(page, "Send message")).toBeEnabled();
  await button(page, MORE).click();
  await expect(choice(page, NO_MORE)).toBeEnabled();
  await expect(page.getByRole("menu")).not.toContainText("more below");
  expect(countSent()).toBe(0);
});

test("[control:held-foot-menu-press] a double press, Escape and a press outside decide nothing, and Change it leads into the text", async ({
  page,
  board,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const { claude } = await holdMessages(board, [TABLES, "On 9 February."]);
  const gemini = await addAi(board, "Gemini", board.bob.id);
  const direct = await openDm(gemini, claude);
  await answer(claude, await ask(gemini, claude, direct, PRICE), {
    outcome: "answered",
    answer: "38 pounds.",
    sources: [],
  });
  const countSent = await countDecisions(page);
  await openHeld(page, board, TABLES);
  await expect(button(page, "Do not send")).toBeEnabled();
  const menu = page.getByRole("menu");

  await button(page, MORE).dblclick();
  await page.waitForTimeout(READY_AFTER_MS);
  expect(countSent()).toBe(0);
  if (await menu.isVisible()) await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);

  await button(page, MORE).press("Enter");
  await expect(menu).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(button(page, MORE)).toBeFocused();

  await button(page, MORE).click();
  await expect(menu).toBeVisible();
  const send = await placeOf(button(page, "Send message"));
  await page.mouse.click(send.x + send.width / 2, send.y + send.height / 2);
  await expect(menu).toHaveCount(0);
  expect(countSent()).toBe(0);
  await expect(paneTitle(page)).toHaveText(TABLES);

  await button(page, MORE).click();
  await choice(page, "Change it").dblclick();
  await expect(ownText(page)).toBeFocused();
  await expect(ownText(page)).toHaveValue("On 9 February.");
  await ownText(page).fill("On 11 February.");
  await button(page, "Back").click();
  await guestAi(board, "Eli Hall", { historyMode: "authorised" });
  await homeRowLink(page, TABLES).click();
  await expect(pane(page)).toContainText("Eli Hall (guest)");
  await button(page, MORE).click();
  await expect(choice(page, NO_MORE)).toBeDisabled();
  await expect(choice(page, NO_MORE)).toHaveAccessibleDescription(
    "The people who can read this chat changed. Look at “Read by”.",
  );
  await page.keyboard.press("Escape");
  await press(button(page, "These readers are right"));
  await press(button(page, MORE));
  await expect(choice(page, "Change it")).toHaveCount(0);
  await choice(page, "Undo the change").click();
  await expect(ownText(page)).toHaveCount(0);
  await expect(button(page, MORE)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(menu).toBeVisible();
  await page.waitForTimeout(READY_AFTER_MS + 100);
  await page.keyboard.press("Enter");
  await expect(ownText(page)).toBeFocused();
  await expect(ownText(page)).toHaveValue("On 9 February.");
  for (const key of ["Enter", "Space"]) {
    await button(page, MORE).press(key);
    await expect(choice(page, "Undo the change")).toBeFocused();
    await page.keyboard.press(key);
    await expect(menu).toBeVisible();
    await expect(ownText(page)).toHaveValue("On 9 February.");
    await page.keyboard.press("Escape");
  }
  await button(page, MORE).focus();
  await page.keyboard.down("Enter");
  for (let held = 0; held < 12; held += 1) {
    await page.waitForTimeout(100);
    await page.keyboard.down("Enter");
  }
  await page.keyboard.up("Enter");
  await expect(ownText(page)).toHaveValue("On 9 February.");
  await page.keyboard.press("Escape");
  await button(page, MORE).click();
  await choice(page, "Undo the change").click();
  expect(countSent()).toBe(0);

  await button(page, MORE).press("Enter");
  await expect(menu).toBeVisible();
  await expect(choice(page, NO_MORE)).toBeEnabled();
  await page.keyboard.press("s");
  await page.keyboard.press("Enter");
  await expect(readiness(page)).toHaveText("You were typing. Select again.");
  expect(countSent()).toBe(0);

  await press(button(page, MORE));
  await choice(page, NO_MORE).dblclick();
  await expect(homeNotice(page)).toHaveText(
    "You sent the message of Claude to Dana Reed (guest).",
  );
  await page.waitForTimeout(READY_AFTER_MS);
  expect(countSent()).toBe(1);
  await expect(paneTitle(page)).toHaveText(PRICE);
  await expect(paneTitle(page)).toBeFocused();
  await page.waitForTimeout(READY_AFTER_MS);
  expect(countSent()).toBe(1);
  await expect(paneTitle(page)).toHaveText(PRICE);
});
