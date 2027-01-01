import { expect, type Locator } from "@playwright/test";
import { addAi, openDm, say } from "./support/ai";
import { openDirect } from "./support/chats";
import {
  assertZeroAxeViolations,
  type Board,
  choose,
  pauseChannel,
  test,
} from "./support/harness";
import {
  back,
  backToChats,
  expectSafeControls,
  PHONE,
  setSafeArea,
  tab,
} from "./support/phone";

test.use({ viewport: PHONE, hasTouch: true, isMobile: true });

const pages = {
  memory: "[data-testid=memory-row]",
  knowledge: 'button:has-text("Which room")',
  artefacts: "[data-testid=artefacts-list]",
  settings: "[data-slot=list-scroller]",
  adapters: 'h2:has-text("My bindings")',
  billing: '[role=status]:has-text("Free during beta")',
  activity: 'section[aria-label="Audit events"] > div > button',
  connections: '[role=tabpanel] h2:has-text("connections")',
  communications: "[data-testid=oversight-conversation-list]",
  "channels/general":
    "[data-slot=scroll-area-viewport]:has([data-testid=message-feed])",
  dm: "[data-slot=scroll-area-viewport]:has([data-testid=message-feed])",
  talk: "[data-slot=scroll-area-viewport]:has([data-testid=oversight-message-feed])",
  more: "[data-slot=list-scroller]",
};

async function prepare(board: Board, path: string) {
  const { alice, bob, general } = board;
  if (path === "memory")
    for (const title of [
      "The hall opens at nine",
      "Lunch is in the garden",
      "Bring the blue signs",
      "The van parks by the gate",
      "Keep two tables for guests",
      "Check the projector before lunch",
      "The workshop starts at ten",
      "Leave the keys at reception",
      "Tea and coffee are included",
      "Send the menu on Thursday",
    ])
      await alice.write("memories", {
        scope: "personal",
        kind: "fact",
        title,
        requestedStatus: "active",
      });
  if (path === "knowledge")
    for (const question of [
      "Who has the keys?",
      "Can we set up on Thursday?",
      "Where can guests park?",
      "How many tables do we need?",
      "Which room is free on Friday?",
    ])
      await bob.write("knowledge/requests", {
        conversationId: general,
        recipientParticipantId: alice.id,
        question,
        purpose: "Book the workshop",
      });
  if (path === "artefacts")
    for (const title of [
      "Lunch menu",
      "Guest list",
      "Workshop plan",
      "Room bookings",
    ])
      await alice.write("artefacts", {
        conversationId: general,
        title,
        filename: title.toLowerCase().replace(" ", "-") + ".txt",
        content: "Friday workshop",
        encoding: "utf8",
      });
  if (path === "activity") await pauseChannel(board, general);
  if (path === "channels/general") await alice.message("Please book the hall.");
  if (path === "dm") {
    const id = await openDirect(alice.api, bob.id);
    await alice.message("Please book the hall.", id);
    return "dm/" + id;
  }
  if (path === "talk" || path === "communications" || path === "connections") {
    const host = await addAi(board, "Atlas", alice.id);
    const guest = await addAi(board, "Scout", bob.id);
    const id = await openDm(host, guest);
    await say(host, id, "The room is ready for Friday.");
    if (path === "talk") return "communications/" + id;
    if (path === "communications")
      for (const [name, message] of [
        ["Maple", "The caterer can bring lunch at noon."],
        ["River", "The last train leaves at six."],
        ["Sky", "I booked twelve chairs for the workshop."],
      ] as const) {
        const helper = await addAi(board, name, bob.id);
        await say(host, await openDm(host, helper), message);
      }
  }
  return path;
}

async function measure(first: Locator) {
  return first.evaluate((item) => {
    const top = 47;
    const bottom = 810;
    const viewport =
      item.closest("[data-slot=list-scroller]") ??
      item.closest("[data-slot=scroll-area-viewport]");
    if (!viewport) throw new Error("Missing content viewport");
    const bounds = viewport.getBoundingClientRect();
    const rowTop = item.getBoundingClientRect().top;
    const siblingRows = Array.from(
      document.querySelectorAll(
        'nav[aria-label="Library pages"], nav[aria-label="Settings pages"], [role=tablist]',
      ),
    )
      .map((node) => node.getBoundingClientRect())
      .filter((rect) => rect.height > 0 && rect.top < rowTop);
    const header = document.querySelector("[data-slot=page-bar]");
    const dock = document.querySelector("[data-slot=shell-tabs]");
    const contentTop = Math.max(
      top,
      bounds.top,
      rowTop,
      header?.getBoundingClientRect().bottom ?? top,
      ...siblingRows.map((rect) => rect.bottom),
    );
    const contentBottom = Math.min(
      bottom,
      bounds.bottom,
      dock?.getBoundingClientRect().top || bottom,
    );
    const visibleContentHeight = Math.max(0, contentBottom - contentTop);
    const totalControlsHeight = bottom - top - visibleContentHeight;
    return {
      overflow: viewport.scrollWidth - viewport.clientWidth,
      withTabs: siblingRows.length > 0,
      offset: contentTop - top,
      visibleContentHeight,
      totalControlsHeight,
    };
  });
}

for (const [path, selector] of Object.entries(pages))
  test(`[control:phone-content-space] ${path} gives most of the phone to content`, async ({
    page,
    board,
  }) => {
    const destination = await prepare(board, path);
    await board.alice.login(page, destination);
    await setSafeArea(page);
    const first = page.locator(selector).first();
    const bar = page.locator("[data-slot=page-bar]:visible");
    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme });
      await expect(first).toBeInViewport();
      await page.evaluate(() => document.fonts.ready);
      const space = await measure(first);
      console.log(path, theme, JSON.stringify(space));
      expect.soft(space.overflow).toBe(0);
      expect
        .soft(space.visibleContentHeight)
        .toBeGreaterThan(space.totalControlsHeight);
      expect
        .soft(space.visibleContentHeight)
        .toBeGreaterThanOrEqual(Math.floor(763 * 0.65));
      expect.soft(space.offset).toBeLessThanOrEqual(space.withTabs ? 136 : 96);
      await expect(page.locator("h1:visible")).toHaveCount(1);
      expect(await bar.count()).toBe(1);
      expect(await bar.boundingBox()).toMatchObject({ y: 47, height: 48 });
      const title = bar.locator("h1");
      await expect(title).toBeVisible();
      if (path !== "talk" && path !== "dm" && path !== "channels/general")
        expect(
          await title.evaluate((node) => node.scrollWidth - node.clientWidth),
        ).toBe(0);
      await expect(page.getByTestId("mobile-shell-bar")).toBeHidden();
      await expectSafeControls(
        bar
          .locator("button:visible, a:visible")
          .or(
            page.locator(
              'nav[aria-label="Library pages"]:visible a, [data-slot=shell-tabs]:visible a',
            ),
          ),
      );
      if (["memory", "knowledge", "artefacts"].includes(path)) {
        const library = page.getByRole("navigation", { name: "Library pages" });
        expect(await library.boundingBox()).toMatchObject({ y: 95 });
      }
      await assertZeroAxeViolations(page, path + " " + theme);
      if (process.env.PHONE_SHOTS)
        await page.screenshot({
          path:
            process.env.PHONE_SHOTS +
            "/" +
            path.replace("/", "-") +
            "-" +
            theme +
            ".png",
        });
    }
    if (path === "talk") {
      const details = bar.getByRole("button", { name: "Conversation details" });
      const explanation = page.getByTestId("oversight-readonly-banner");
      await expect(explanation).toBeHidden();
      await details.click();
      await expect(explanation).toBeVisible();
      await details.click();
      await expect(explanation).toBeHidden();
    }
    if (path === "connections") {
      await bar.getByRole("button", { name: "More actions" }).click();
      await page.getByRole("menuitem", { name: "Invite somebody" }).click();
      await expect(page.getByTestId("share-dialog")).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("share-dialog")).toBeHidden();
    }
    if (path === "artefacts") {
      const title = page.getByLabel("Title (optional)");
      await expect(title).toBeHidden();
      await bar.getByRole("button", { name: "Upload file" }).click();
      await title.fill("Workshop notes");
      const library = page.getByRole("navigation", { name: "Library pages" });
      await library.getByRole("link", { name: "Memory" }).click();
      await expect(bar.getByRole("heading", { name: "Memory" })).toBeVisible();
      await library.getByRole("link", { name: "Artefacts" }).click();
      await expect(title).toBeVisible();
      await expect(title).toHaveValue("Workshop notes");
      await title.clear();
      await expect(title).toBeHidden();
    }
    if (["memory", "knowledge", "communications"].includes(path)) {
      const filter = bar.getByRole("button", { name: /^Filter/ });
      await filter.click();
      if (path === "memory")
        await page.getByLabel("Search memories").fill("garden");
      else if (path === "knowledge") await choose(page, "Role", "recipient");
      else
        await page
          .getByRole("switch", { name: "Also conversations that I am in" })
          .click();
      await page.getByRole("button", { name: "Show results" }).click();
      await expect(filter).toContainText("1");
      if (path === "memory")
        await expect(page.getByTestId("memory-row")).toHaveCount(1);
      await filter.click();
      await page.getByRole("button", { name: "Clear filters" }).click();
      await expect(filter).not.toContainText("1");
      if (path === "memory")
        await expect(page.getByTestId("memory-row")).toHaveCount(10);
    }
    if (path === "more") {
      await tab(page, "Chats").click();
      await expect(page).toHaveURL(board.url + "chats");
    } else if (path === "channels/general" || path === "dm") {
      await backToChats(page).click();
      await expect(page).toHaveURL(board.url + "chats");
    } else {
      await back(page).click();
      await expect(page).toHaveURL(board.url + "more");
    }
  });

test("[control:phone-content-breakpoint] the sidebar and expanded controls return together at 768 px", async ({
  page,
  board,
}) => {
  await addAi(board, "Atlas", board.alice.id);
  await board.alice.login(page, "memory");
  for (const [path, field] of [
    ["memory", "Search memories"],
    ["knowledge", "Role"],
    ["artefacts", "Title (optional)"],
    ["communications", "Search the messages of your AI"],
    ["activity", "eventType"],
  ] as const) {
    await page.goto(board.url + path);
    const bar = page.locator("[data-slot=page-bar]");
    const control = page.getByLabel(field, { exact: true }).first();
    await page.setViewportSize({ width: 767, height: 900 });
    await expect(bar.getByRole("button", { name: /^Filter/ })).toBeVisible();
    await expect(control).toBeHidden();
    for (const width of [768, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await expect(bar.getByRole("button", { name: /^Filter/ })).toBeHidden();
      await expect(control).toBeVisible();
      expect(
        await bar.evaluate((node) => node.scrollWidth - node.clientWidth),
        path,
      ).toBe(0);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth - innerWidth,
        ),
        path,
      ).toBe(0);
    }
  }
});
