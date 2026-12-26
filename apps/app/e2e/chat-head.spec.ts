import { randomUUID } from "node:crypto";
import { expect, type Locator, type Page } from "@playwright/test";
import {
  assertZeroAxeViolations,
  field,
  test,
  webOrigin,
  type Board,
} from "./support/harness";

const LONG_SLUG = "offers-and-invoices-of-the-spring-fair-1";

const barOf = (page: Page) => page.locator('main [data-slot="page-bar"]');
const menuButtonOf = (page: Page) =>
  page.getByRole("button", { name: "Open navigation" });
const moreOf = (page: Page) =>
  page.locator("main").getByRole("button", { name: "More", exact: true });
const headLineOf = (page: Page) =>
  page
    .getByRole("tablist", { name: "Conversation views" })
    .evaluate((tabs) => tabs.getBoundingClientRect().bottom);

async function addGuest(board: Board, conversationId: string): Promise<void> {
  const guest = randomUUID();
  await board.sql`insert into public.participants(id,workspace_id,kind,role,display_name,handle)
    values (${guest}, ${board.id}, 'external_contact', 'contact', 'Printer Guest', 'printer-guest')`;
  await board.sql`insert into public.conversation_members(workspace_id,conversation_id,participant_id,role,history_mode,history_floor_sequence)
    values (${board.id}, ${conversationId}, ${guest}, 'guest', 'authorised', 0)`;
}

async function smallTargetsIn(area: Locator): Promise<readonly string[]> {
  return area.evaluate((root) =>
    [...root.querySelectorAll("button, a, [role=tab]")]
      .filter((control) => control.getClientRects().length > 0)
      .flatMap((control) => {
        const box = control.getBoundingClientRect();
        const middle = {
          x: box.left + box.width / 2,
          y: box.top + box.height / 2,
        };
        if (middle.x + 21 > window.innerWidth) return [];
        const misses = [
          [-21, 0],
          [21, 0],
          [0, -21],
          [0, 21],
        ].filter(([x = 0, y = 0]) => {
          const hit = document.elementFromPoint(middle.x + x, middle.y + y);
          return hit === null || !control.contains(hit);
        });
        return misses.length === 0
          ? []
          : [control.getAttribute("aria-label") ?? control.textContent ?? "?"];
      }),
  );
}

test("[control:chat-head-e2e-space] the head takes 93 px of a phone and 81 px of a desktop, and a thumb hits each control", async ({
  board,
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await board.alice.login(page);
  await expect(
    page.getByRole("heading", { level: 1, name: "#general", exact: true }),
  ).toBeVisible();
  await expect(barOf(page)).toContainText("2 people");
  await expect(barOf(page)).toContainText("1 AI");
  await expect(page.getByTestId("mobile-shell-bar")).toBeHidden();
  expect(await headLineOf(page)).toBeLessThanOrEqual(93);
  const instructions = page.getByRole("tab", { name: "Instructions" });
  expect((await instructions.boundingBox())?.x).toBeLessThan(370);
  expect(await smallTargetsIn(page.locator("main"))).not.toContain("Threads");
  expect(await smallTargetsIn(barOf(page))).toEqual([]);
  expect(
    await smallTargetsIn(
      page.getByRole("tablist", { name: "Conversation views" }),
    ),
  ).toEqual([]);
  const field = page.getByRole("textbox", { name: "Message #general" });
  const box = await field.boundingBox();
  expect((box?.y ?? NaN) + (box?.height ?? NaN)).toBeLessThanOrEqual(844);
  await assertZeroAxeViolations(page, "the head on a phone");

  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(menuButtonOf(page)).toBeHidden();
  expect(await headLineOf(page)).toBeLessThanOrEqual(81);
  await assertZeroAxeViolations(page, "the head on a desktop");
});

test("[control:chat-head-e2e-one-bar] at each width below the sidebar there is one bar with one button for the navigation", async ({
  board,
  page,
}) => {
  await page.setViewportSize({ width: 700, height: 844 });
  await board.alice.login(page);
  for (const width of [700, 767, 640, 360]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(menuButtonOf(page)).toHaveCount(1);
    await expect(page.getByTestId("mobile-shell-bar")).toBeHidden();
  }
  await menuButtonOf(page).click();
  const drawer = page.getByTestId("mobile-nav-drawer");
  await expect(drawer).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  await expect(menuButtonOf(page)).toBeFocused();

  await page.goto(webOrigin + `/w/${board.slug}/requests`);
  await expect(page.getByTestId("mobile-shell-bar")).toBeVisible();
  await expect(menuButtonOf(page)).toHaveCount(1);

  await page.setViewportSize({ width: 768, height: 844 });
  await board.alice.message("The last line of the chat");
  await page.goto(webOrigin + `/w/${board.slug}/channels/general`);
  await expect(menuButtonOf(page)).toHaveCount(0);
  await expect(page.getByText("The last line of the chat")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+b");
  await expect(page.getByText("Show sidebar")).toBeVisible();
  const isFieldInside = await page
    .getByRole("textbox", { name: "Message #general" })
    .evaluate(
      (field) => field.getBoundingClientRect().bottom <= window.innerHeight,
    );
  expect(isFieldInside).toBe(true);
});

test("[control:chat-head-e2e-long-name] a long name gets the space before the counts, a guest stays in view, and the menu has the rest in words", async ({
  board,
  page,
}) => {
  await board.sql`update public.channels set slug = ${LONG_SLUG}, purpose = 'Prices for the stand and for the printer'
    where conversation_id = ${board.vault}`;
  await addGuest(board, board.vault);
  await page.setViewportSize({ width: 360, height: 780 });
  await board.alice.login(page, `channels/${LONG_SLUG}`);
  const title = page.getByRole("heading", { level: 1 });
  await expect(title).toHaveAccessibleName(`Private channel ${LONG_SLUG}`);
  expect((await title.boundingBox())?.width).toBeGreaterThan(110);
  const guest = barOf(page).getByText("1 guest");
  await expect(guest).toBeInViewport({ ratio: 1 });
  await expect(barOf(page).getByText("1 person")).not.toBeInViewport();
  const message = page.getByRole("textbox", { name: `Message #${LONG_SLUG}` });
  expect((await message.boundingBox())?.height).toBe(40);
  await message.fill("A text that needs more than one line on a small phone");
  expect((await message.boundingBox())?.height).toBeGreaterThan(50);
  await message.fill("");
  await assertZeroAxeViolations(page, "a long name of a private channel");

  await moreOf(page).click();
  const menu = page.getByRole("menu");
  await expect(menu).toContainText(`#${LONG_SLUG}`);
  await expect(menu).toContainText("Private channel");
  await expect(menu).toContainText("1 person, 1 guest");
  await expect(menu).toContainText("Prices for the stand and for the printer");
  await assertZeroAxeViolations(page, "the menu of a chat");
  await page.keyboard.press("Escape");

  await page.setViewportSize({ width: 1440, height: 900 });
  await expect(barOf(page).getByText("1 person")).toBeInViewport({ ratio: 1 });
});

test("[control:chat-head-e2e-menu] on a phone, Share and the settings open from the menu and give the focus back", async ({
  board,
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await board.alice.login(page);
  await expect(barOf(page).getByRole("link", { name: "Work" })).toBeHidden();
  await moreOf(page).click();
  await expect(page.getByRole("menuitem")).toHaveText([
    "Work",
    "Share #general",
    "Channel settings",
    "Policy",
    "Refresh",
  ]);
  await page.getByRole("menuitem", { name: "Share #general" }).click();
  const share = page.getByTestId("share-dialog");
  await expect(share).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(share).toBeHidden();
  await expect(moreOf(page)).toBeFocused();

  await moreOf(page).click();
  await page.getByRole("menuitem", { name: "Channel settings" }).click();
  const settings = page.getByRole("dialog", {
    name: "Channel settings for #general",
  });
  await expect(settings).toBeVisible();
  await settings.getByRole("button", { name: "Close" }).click();
  await expect(settings).toBeHidden();
  await expect(moreOf(page)).toBeFocused();

  await moreOf(page).click();
  await page.getByRole("menuitem", { name: "Policy" }).click();
  await page.waitForURL((url) => url.pathname.endsWith("/governance"));
});

test("[control:chat-head-e2e-roles] a member gets no Share and no settings, and the first tab brings the feed back", async ({
  board,
  page,
}) => {
  await board.bob.login(page);
  await expect(page.getByTestId("share-trigger")).toHaveCount(0);
  await expect(barOf(page).getByRole("link", { name: "Work" })).toHaveAttribute(
    "href",
    `/w/${board.slug}/work?in=${board.general}`,
  );
  await expect(page.getByRole("tab", { name: "Tasks" })).toHaveCount(0);
  await moreOf(page).click();
  await expect(page.getByRole("menuitem")).toHaveText(["Policy", "Refresh"]);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: /New thread/ })).toHaveCount(0);
  await page.getByRole("tab", { name: "Members" }).click();
  await expect(page.getByTestId("message-feed")).toBeHidden();
  await page.getByRole("tab", { name: "Threads" }).click();
  await expect(
    page.getByRole("textbox", { name: "Message #general" }),
  ).toBeVisible();
});

test("[control:chat-head-e2e-tab-in-view] an address with the last tab brings this tab into view on a phone", async ({
  board,
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 780 });
  await board.alice.login(page, "channels/general?view=audit");
  const audit = page.getByRole("tab", { name: "Channel Audit" });
  await expect(audit).toHaveAttribute("aria-selected", "true");
  await expect(audit).toBeInViewport({ ratio: 1 });
  await page.getByRole("tab", { name: "Threads" }).click();
  await expect(
    page.getByRole("tab", { name: "Instructions" }),
    "a part of the next tab shows that the row goes on",
  ).toBeInViewport({ ratio: 0.1 });
});

test("[control:chat-head-e2e-direct] a direct message with an AI names the AI, and its person as soon as Nech knows them", async ({
  board,
  page,
}) => {
  await board.sql`update public.participants set owner_participant_id = ${board.bob.id} where id = ${board.bot}`;
  const chat = field(
    await board.alice.api("direct-messages", { participantIds: [board.bot] }),
    "conversationId",
  );
  await board.sql`insert into public.messages(id,workspace_id,conversation_id,sender_participant_id,sequence,idempotency_key,payload_hash,blocks)
    values (${randomUUID()},${board.id},${chat},${board.bot},1,${randomUUID()},'head','[{"type":"text","text":"The offer is ready"}]'::jsonb)`;
  await board.alice.login(page, `dm/${chat}`);
  await expect(
    page.getByRole("heading", { level: 1, name: "Alpha Bot", exact: true }),
  ).toBeVisible();
  await expect(page.getByText("The offer is ready")).toBeVisible();
  await board.sql`update public.participants set display_name = 'Alpha Bot for offers and invoices' where id = ${board.bot}`;
  for (const width of [1440, 390, 360]) {
    await page.setViewportSize({ width, height: 780 });
    await page.reload();
    await expect(page.getByPlaceholder(/^Write to Alpha Bot/)).toBeVisible();
    await expect(barOf(page).getByText("AI of Bob Member")).toBeInViewport({
      ratio: 1,
    });
    await expect(page.getByRole("heading", { level: 1 })).toBeInViewport({
      ratio: 1,
    });
  }
  await moreOf(page).click();
  await expect(page.getByRole("menu")).toContainText(
    "Direct message with the AI of Bob Member",
  );
  await expect(page.getByRole("menuitem")).toHaveText(["Work", "Refresh"]);
});

test("[control:chat-head-e2e-first-message] before the first message, a direct message with an AI says who else can read it", async ({
  board,
  page,
}) => {
  const chat = field(
    await board.alice.api("direct-messages", { participantIds: [board.bot] }),
    "conversationId",
  );
  await page.setViewportSize({ width: 390, height: 844 });
  await board.sql`update public.participants set owner_participant_id = ${board.bob.id} where id = ${board.bot}`;
  await board.alice.login(page, `dm/${chat}`);
  await expect(barOf(page).getByText("AI of Bob Member")).toBeInViewport({
    ratio: 1,
  });
  await moreOf(page).click();
  await expect(page.getByRole("menu")).toContainText(
    "Direct message with the AI of Bob Member",
  );

  await board.sql`update public.participants set owner_participant_id = ${board.alice.id} where id = ${board.bot}`;
  const directory = Promise.withResolvers<void>();
  await page.route("**/shell?directory=1", async (route) => {
    await directory.promise;
    await route.continue();
  });
  await page.reload();
  await expect(barOf(page).getByText("AI with its person")).toBeVisible();
  directory.resolve();
  await expect(barOf(page).getByText("AI of Alice Owner")).toBeVisible();
});

test("[control:chat-head-e2e-turn] a thread that a person opened on the wide side closes with back after the turn", async ({
  board,
  page,
}) => {
  await board.alice.message("The first line of the offer");
  await page.setViewportSize({ width: 844, height: 390 });
  await board.alice.login(page);
  await page.getByRole("button", { name: "Reply in thread" }).click();
  const thread = page.getByTestId("thread-drawer");
  await expect(thread).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(thread).toBeVisible();
  await page.goBack();
  await expect(thread).toBeHidden();
  await expect(
    page.getByRole("textbox", { name: "Message #general" }),
  ).toBeVisible();
});

test("[control:chat-head-e2e-search] a search hit opens its thread from each tab, and back shows the tab again", async ({
  board,
  page,
}) => {
  await board.alice.message("The first line of the offer");
  await page.setViewportSize({ width: 390, height: 844 });
  await board.alice.login(page, "channels/general?view=members");
  await page.getByRole("button", { name: "Search messages" }).click();
  const search = page.getByRole("dialog");
  await search.getByLabel("Search query").fill("offer");
  await search.getByRole("button", { name: "Search", exact: true }).click();
  await search.getByRole("button", { name: "Open", exact: true }).click();
  const thread = page.getByTestId("thread-drawer");
  await expect(thread).toContainText("The first line of the offer");
  await page.goBack();
  await expect(thread).toBeHidden();
  await expect(page.getByRole("tab", { name: "Members" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
});

for (const browser of ["today", "without a list of its steps"] as const)
  test(`[control:chat-head-e2e-link] in a browser ${browser}, a thread that a link opened above a thread closes, and the next one opens`, async ({
    board,
    page,
  }) => {
    if (browser !== "today")
      await page.addInitScript(() => {
        Object.defineProperty(window, "navigation", { value: undefined });
      });
    const offer = await board.alice.message("The offer for the fair");
    await board.alice.message("The invoice of the printer");
    const chat = `${webOrigin}/w/${board.slug}/channels/general`;
    await board.alice.message(`Look at ${chat}?thread=${offer}`);
    await board.alice.login(page, "requests");
    await page.goto(chat);
    const inFeed = page.getByTestId("message-feed").getByTestId("message-item");
    const reply = inFeed
      .filter({ hasText: "The invoice of the printer" })
      .getByRole("button", { name: "Reply in thread" });
    const thread = page.getByTestId("thread-drawer");
    const close = thread.getByRole("button", { name: "Close thread" });

    await reply.click();
    await expect(thread).toContainText("The invoice of the printer");
    await inFeed
      .filter({ hasText: "Look at" })
      .getByTestId("workspace-link")
      .click();
    await expect(thread).toContainText("The offer for the fair");
    await close.click();
    await expect(thread).toBeHidden();
    await expect(page).toHaveURL(chat);

    await reply.click();
    await expect(thread).toContainText("The invoice of the printer");
    await close.click();
    await expect(thread).toBeHidden();
    await expect(page).toHaveURL(chat);
    if (browser !== "today") return;
    await page.goBack();
    await expect(page).toHaveURL(/\/requests$/);
  });

test("[control:chat-head-e2e-same-load] Close of a thread from the address bar keeps the text that is not sent", async ({
  board,
  page,
}) => {
  const offer = await board.alice.message("The offer for the fair");
  await board.alice.login(page);
  await page.goto(page.url() + `?thread=${offer}`);
  const message = page.getByRole("textbox", { name: "Message #general" });
  await message.fill("A text that is not sent");
  const thread = page.getByTestId("thread-drawer");
  await thread.getByRole("button", { name: "Close thread" }).click();
  await expect(thread).toBeHidden();
  await expect(page).toHaveURL(/\/channels\/general$/);
  await expect(message).toHaveValue("A text that is not sent");
  await page.getByRole("button", { name: "Reply in thread" }).click();
  await expect(thread).toBeVisible();
  await expect(message).toHaveValue("A text that is not sent");
});

for (const text of ["", "A text that is not sent"])
  test(`[control:chat-head-e2e-rename] a new name of the chat keeps the open thread, ${text === "" ? "with an empty field" : "with a text in the field"}`, async ({
    board,
    page,
  }) => {
    await board.sql`insert into public.conversation_members(workspace_id,conversation_id,participant_id,role)
      values (${board.id}, ${board.vault}, ${board.bob.id}, 'member')`;
    const offer = await board.alice.message(
      "The offer for the fair",
      board.vault,
    );
    await board.alice.login(page, "channels/vault");
    await page.getByRole("textbox", { name: "Message #vault" }).fill(text);
    await page.getByRole("button", { name: "Reply in thread" }).click();
    const thread = page.getByTestId("thread-drawer");
    await expect(thread).toContainText("The offer for the fair");

    await board.sql`update public.channels set slug = 'plans' where conversation_id = ${board.vault}`;
    await board.bob.message("The chat has a new name", board.vault);
    await expect(page).toHaveURL(
      `${webOrigin}/w/${board.slug}/channels/plans?thread=${offer}`,
    );
    await expect(thread).toContainText("The offer for the fair");
    await page.goBack();
    await expect(thread).toBeHidden();
    await expect(
      page.getByRole("textbox", { name: "Message #plans" }),
    ).toHaveValue(text);
  });

test("[control:chat-head-e2e-live] a live change keeps the text in Channel settings, and high contrast shows the selected menu item", async ({
  board,
  page,
}) => {
  await board.alice.login(page);
  await page.emulateMedia({ forcedColors: "active" });
  await moreOf(page).click();
  await page.keyboard.press("ArrowDown");
  const selected = page.locator('[role="menuitem"][data-highlighted]');
  await expect(selected).toHaveCount(1);
  expect(
    await selected.evaluate((item) => {
      const { outlineStyle, outlineWidth } = getComputedStyle(item);
      return `${outlineStyle} ${outlineWidth}`;
    }),
  ).toBe("solid 2px");
  await page.getByRole("menuitem", { name: "Channel settings" }).click();
  const name = page.getByLabel("Channel name");
  await name.fill("The name that I type");
  await board.sql`update public.channels set purpose = 'A new purpose' where conversation_id = ${board.general}`;
  await board.bob.message("I changed the purpose");
  await expect(
    page.getByTestId("message-feed").getByText("I changed the purpose"),
  ).toBeAttached();
  await expect(name).toHaveValue("The name that I type");
});
