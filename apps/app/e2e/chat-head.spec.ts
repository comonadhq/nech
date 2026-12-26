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
  await moreOf(page).click();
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
  await expect(barOf(page)).toContainText("AI of Bob Member");
  await moreOf(page).click();
  await expect(page.getByRole("menu")).toContainText("Direct message");
  await expect(page.getByRole("menuitem")).toHaveText(["Refresh"]);
});
