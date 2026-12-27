import { expect, type Locator, type Page } from "@playwright/test";
import {
  assertZeroAxeViolations,
  PLACE_IS_STEADY_MS,
  test,
  type Board,
} from "./support/harness";

const TITLE = "Van for Tuesday";
const ANSWER = "The van stands in the yard.";
const REPLY = "Thank you for the van";
const UNKNOWN = "Nech does not know if the text is gone.";
const CALL = "**/compliance/messages/*/redact";

async function seedRequest(board: Board): Promise<string> {
  await board.bob.write("requests", {
    conversationId: board.general,
    assigneeParticipantId: board.alice.id,
    title: TITLE,
    body: "We need it before noon.",
  });
  const [origin] = await board.sql<{ id: string; request: string }[]>`
    select id, request_id as request from public.messages
    where conversation_id = ${board.general} and kind = 'request'`;
  if (origin === undefined) throw new Error("No request");
  await board.alice.write("requests/accept", { requestId: origin.request });
  await board.alice.write("requests/respond", {
    requestId: origin.request,
    text: ANSWER,
  });
  await board.bob.message(REPLY, board.general, origin.id);
  return origin.id;
}

const keptTexts = async (board: Board) => {
  const rows = await board.sql<{ words: string }[]>`
    select blocks::text as words from public.messages
    where conversation_id = ${board.general} order by sequence`;
  return [TITLE, ANSWER, REPLY].filter((text) =>
    rows.some(({ words }) => words.includes(text)),
  );
};

const cardOf = (page: Page, id: string): Locator =>
  page.locator(`[data-testid="message-item"][data-message-id="${id}"]`);
const question = (page: Page) => page.getByTestId("danger-question");
const removeButton = (page: Page) =>
  question(page).getByRole("button", { name: "Remove the text" });
const button = (place: Locator, name: string) =>
  place.getByRole("button", { name, exact: true });

async function expectGone(page: Page, board: Board, card: Locator) {
  await expect(question(page)).toHaveCount(0);
  await expect(card).toContainText("Content redacted");
  await expect(card.getByRole("alert")).toHaveCount(0);
  await expect(card.locator("[tabindex='-1']")).toBeFocused();
  expect(await keptTexts(board)).toEqual([REPLY]);
}

for (const [width, way] of [
  [390, "a finger"],
  [1280, "the keyboard"],
] as const)
  test(`[control:redact-double-press] at ${width} px with ${way}, a reason removes no text before the answer to the question`, async ({
    page,
    board,
  }) => {
    const id = await seedRequest(board);
    await page.setViewportSize({ width, height: 844 });
    await board.alice.login(page);
    const card = cardOf(page, id);
    const press = async (control: Locator) => {
      if (way === "a finger") return control.click();
      await control.focus();
      await page.keyboard.press("Enter");
    };
    await press(button(card, "Redact"));
    const reason = button(card, "Personal data");
    if (way === "a finger") await reason.dblclick();
    else {
      await reason.focus();
      for (let repeats = 0; repeats < 6; repeats += 1)
        await page.keyboard.down("Enter");
      await page.keyboard.up("Enter");
    }
    await expect(question(page)).toBeVisible();
    await page.waitForTimeout(PLACE_IS_STEADY_MS);
    expect(await keptTexts(board)).toEqual([TITLE, ANSWER, REPLY]);
    await expect(question(page)).toContainText(
      "Remove the text of this request for good?",
    );
    await expect(question(page)).toContainText(
      "each answer with its data and each note go away in all messages of this request. Nobody can bring them back.",
    );
    await expect(question(page)).toContainText(
      "Reason: Personal data. Nech records it with your name.",
    );
    await assertZeroAxeViolations(page, "the question before a text goes");
    const keep = button(question(page), "Keep the text");
    if (way === "a finger") {
      expect(
        await question(page).evaluate((place) =>
          place.contains(document.activeElement),
        ),
      ).toBe(true);
      await keep.click();
    } else {
      await expect(keep).toBeFocused();
      for (let repeats = 0; repeats < 6; repeats += 1)
        await page.keyboard.down("Enter");
      await page.keyboard.up("Enter");
    }
    await expect(question(page)).toHaveCount(0);
    await expect(reason).toBeFocused();

    await press(reason);
    await expect(removeButton(page)).toBeEnabled();
    await press(removeButton(page));
    await expectGone(page, board, card);
  });

test("[control:redact-lost-answer] when only the answer gets lost, the question closes by itself and the card tells the truth", async ({
  page,
  board,
}) => {
  const id = await seedRequest(board);
  await board.alice.login(page);
  const card = cardOf(page, id);
  await page.route(CALL, async (route) => {
    await route.fetch();
    await route.abort();
  });
  await button(card, "Redact").click();
  await button(card, "Confidential").click();
  await removeButton(page).click();
  await expectGone(page, board, card);
});

test("[control:redact-no-answer] when no answer comes, the page does not say that the text stays, and a new try removes it", async ({
  page,
  board,
}) => {
  const id = await seedRequest(board);
  await board.alice.login(page);
  const card = cardOf(page, id);
  await page.route(CALL, (route) => route.abort());
  await button(card, "Redact").click();
  await button(card, "Legal request").click();
  await removeButton(page).click();
  await expect(question(page).getByRole("alert")).toContainText(UNKNOWN);
  await expect(removeButton(page)).toBeFocused();
  await assertZeroAxeViolations(page, "a removal with no answer");
  await button(question(page), "Close").click();
  await expect(card).toContainText(TITLE);
  await expect(card.getByRole("alert")).toContainText(UNKNOWN);
  await button(card, "Redact").click();
  await expect(card.getByRole("alert")).toHaveCount(0);
  await page.unroute(CALL);
  await button(card, "Redact").click();
  await button(card, "Legal request").click();
  await expect(question(page).getByRole("alert")).toContainText(UNKNOWN);
  await removeButton(page).click();
  await expectGone(page, board, card);
});

test("[control:redact-second-admin] the question closes when a different admin removed the text first", async ({
  page,
  board,
}) => {
  const id = await seedRequest(board);
  await board.sql`update public.participants set role = 'admin' where id = ${board.bob.id}`;
  await board.alice.login(page);
  const card = cardOf(page, id);
  await button(card, "Redact").click();
  await button(card, "Other reason").click();
  await expect(question(page)).toBeVisible();
  await board.bob.api(`messages/${id}/redact`, {
    messageId: id,
    reason: "confidential",
  });
  await expectGone(page, board, card);
  const events = await board.sql`
    select actor_participant_id as actor from public.audit_events
    where workspace_id = ${board.id} and event_type = 'message.correlated_redacted'`;
  expect(events.map(({ actor }) => actor)).toEqual([board.bob.id]);
});

test("[control:redact-signed-out] a session that ended deletes no typed text, and the question says what to do", async ({
  page,
  board,
}) => {
  const id = await seedRequest(board);
  await board.alice.login(page);
  const card = cardOf(page, id);
  const composer = page.getByRole("textbox", { name: "Message #general" });
  await composer.fill("The offer for the fair");
  const address = page.url();
  await page.route(CALL, (route) =>
    route.fulfill({
      status: 401,
      contentType: "application/json",
      body: JSON.stringify({ error: { code: "UNAUTHORIZED", message: "No" } }),
    }),
  );
  await button(card, "Redact").click();
  await button(card, "Personal data").click();
  await removeButton(page).click();
  await expect(question(page).getByRole("alert")).toHaveText(
    "Nech did not remove the text. You are not signed in any more. Copy each text that you did not send, and then sign in again.",
  );
  await button(question(page), "Close").click();
  await page.waitForTimeout(PLACE_IS_STEADY_MS);
  expect(page.url()).toBe(address);
  await expect(composer).toHaveValue("The offer for the fair");
});
