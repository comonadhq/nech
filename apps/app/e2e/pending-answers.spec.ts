import { randomUUID } from "node:crypto";
import type { Page } from "@playwright/test";
import { expect } from "@playwright/test";
import {
  addAi,
  answer,
  ask,
  guestAi,
  joinGeneral,
  pressOnCard,
  say,
  sendOnlyFiles,
  type Ai,
} from "./support/ai";
import {
  assertZeroAxeViolations,
  field,
  leaveBeforeSessionEnds,
  test,
  type Board,
} from "./support/harness";
import { openPeople, peopleRowLink } from "./support/people";

const THEMES = ["light", "dark"] as const;
const WIDTHS = [1440, 390] as const;

async function shop(board: Board) {
  const claude = await addAi(board, "Claude", board.alice.id);
  const gemini = await addAi(board, "Gemini", board.bob.id);
  await joinGeneral(board, claude, gemini);
  return { claude, gemini };
}

const askAndAnswer = async (
  board: Board,
  asker: Ai,
  asked: Ai,
  question: string,
  text: string,
  sources: readonly object[] = [],
) => {
  const id = await ask(asker, asked, board.general, question);
  await answer(asked, id, { outcome: "answered", answer: text, sources });
  return id;
};

const card = (page: Page, question: string) =>
  page.getByTestId("pending-answer").filter({ hasText: question });

const answerOf = async (reader: Ai, id: string) =>
  await reader.read(`knowledge/requests/detail?knowledgeRequestId=${id}`);

test("[control:pending-answer-journey] a guest reads an answer only after the person of the AI reads and sends it", async ({
  page,
  board,
}) => {
  const { claude } = await shop(board);
  await board.alice.login(page, "knowledge");
  const dana = await guestAi(board, "Dana Reed");
  const plan = await board.alice.message(
    "Acme, 40 chairs: at Acme on 6 February.",
  );
  const chairs = "When do the 40 chairs arrive?";
  const first = await askAndAnswer(
    board,
    dana,
    claude,
    chairs,
    "On 6\u200B February.",
    [{ kind: "message", messageId: plan }],
  );
  expect(await answerOf(dana, first)).toMatchObject({
    request: { status: "open", waitsForPerson: true },
    response: null,
  });

  const item = card(page, chairs);
  await expect(item).toContainText("Dana Reed (guest) asks Claude in #General");
  await expect(item).toContainText("On 6[U+200B] February.");
  await expect(item.locator("blockquote")).toHaveText(
    "Acme, 40 chairs: at Acme on 6 February.",
  );
  const readiness = item.getByTestId("answer-readiness");
  await readiness.focus();
  await expect(readiness).toBeFocused();
  await pressOnCard(item, item.getByRole("button", { name: "Change it" }));
  const field = item.getByLabel("Your text in place of the text of Claude");
  await expect(field).toHaveValue("On 6\u200B February.");
  await expect(item).toContainText("On 6[U+200B] February.");
  await field.fill("They arrive in the first week of February.");
  await expect(item).not.toContainText("[U+200B]");
  await guestAi(board, "Eli Hall", { historyMode: "authorised" });
  const send = item.getByRole("button", { name: "Send answer" });
  await expect(item).toContainText(
    "The people who can read this chat changed.",
  );
  await expect(item).toContainText("Eli Hall (guest)");
  await expect(send).toBeDisabled();
  const isRight = item.getByRole("button", { name: "These readers are right" });
  await expect(async () => {
    await isRight.click({ timeout: 2_000 });
    await expect(isRight).toHaveCount(0, { timeout: 500 });
  }).toPass();
  await pressOnCard(item, send);
  await expect(item.getByRole("status")).toHaveText(
    "You sent your own text to Dana Reed (guest).",
  );
  await expect(send).toHaveCount(0);
  expect(await answerOf(dana, first)).toMatchObject({
    request: { status: "responded" },
    response: {
      answer: "They arrive in the first week of February.",
      sources: [],
      personDecision: { decision: "changed" },
    },
  });

  const price = "What does one chair cost you?";
  const second = await askAndAnswer(board, dana, claude, price, "38 pounds.");
  const DECIDE = "**/knowledge/pending-answers";
  await page.route(DECIDE, async (route) =>
    route.request().method() === "POST"
      ? await route.fulfill({ status: 503, json: {} })
      : await route.fallback(),
  );
  const priceCard = card(page, price);
  await pressOnCard(
    priceCard,
    priceCard.getByRole("button", { name: "Do not send" }),
  );
  const again = priceCard.getByRole("button", {
    name: "Do not send, try again",
  });
  await expect(again).toBeVisible();
  await page.unroute(DECIDE);
  await pressOnCard(priceCard, again);
  await expect(card(page, price).getByRole("status")).toHaveText(
    "You did not send the answer. Dana Reed (guest) can read that.",
  );
  await expect(
    page.getByRole("heading", { name: "No text needs your yes now" }),
  ).toBeVisible();
  expect(await answerOf(dana, second)).toMatchObject({
    response: { outcome: "restricted", answer: null },
  });
});

test("[control:pending-answer-permit] one check lets the AI answer by itself, and the page of the AI ends it", async ({
  page,
  board,
}) => {
  const { claude, gemini } = await shop(board);
  await board.alice.login(page, "knowledge");
  const discount = "Do we give a discount for 30 chairs?";
  await askAndAnswer(board, gemini, claude, discount, "Yes, 8 percent.");
  const item = card(page, discount);
  const always = item.getByRole("checkbox", {
    name: "Always answer everybody in Board, in each chat with no guest",
    exact: true,
  });
  await expect(always).not.toBeChecked();
  await pressOnCard(item, always);
  await expect(always).toBeChecked();
  await pressOnCard(item, item.getByRole("button", { name: "Send answer" }));
  await expect(item.getByRole("status")).toHaveText(/^You sent the answer to /);

  const free = await askAndAnswer(
    board,
    gemini,
    claude,
    "And for 50 chairs?",
    "Yes, 10 percent.",
  );
  expect(await answerOf(gemini, free)).toMatchObject({
    response: { answer: "Yes, 10 percent." },
  });

  await openPeople(page, board);
  await peopleRowLink(page, "Claude").click();
  await page
    .getByRole("button", {
      name: "End: Everybody in Board, in each chat with no guest",
    })
    .click();
  await expect(
    page.getByRole("region", { name: "Claude answers by itself" }),
  ).toContainText("Claude asks you again before it answers there");
  await expect(
    page.getByRole("button", { name: "Ask what it can help with" }),
  ).toHaveCount(1);
  const held = await askAndAnswer(
    board,
    gemini,
    claude,
    "And for 100 chairs?",
    "Yes, 12 percent.",
  );
  expect(await answerOf(gemini, held)).toMatchObject({
    request: { waitsForPerson: true },
  });
  await expect(
    say(claude, board.general, "Yes, 12 percent.", [gemini.id]),
  ).rejects.toThrow("These words already wait for your person.");
});

test("[control:pending-message-journey] a guest reads the reply of an AI only after its person sends it, and one press ends the question for this chat", async ({
  page,
  board,
}) => {
  const { claude } = await shop(board);
  await board.alice.login(page, "knowledge");
  const dana = await guestAi(board, "Dana Reed");
  const readsText = async (text: string) =>
    JSON.stringify(
      await dana.read(`messages?conversationId=${board.general}`),
    ).includes(text);
  const waiting = page.getByTestId("pending-answer");

  await say(dana, board.general, "When do the 40 chairs arrive?");
  await say(claude, board.general, "On 6 February.", [dana.id]);
  await expect(waiting).toHaveCount(1);
  await expect(waiting).toContainText(
    "Claude wants to send this to Dana Reed (guest)",
  );
  await expect(waiting).toContainText("It names Dana Reed (guest)");
  await expect(waiting.locator("blockquote")).toHaveText(
    "When do the 40 chairs arrive?",
  );
  await say(claude, board.general, "On 7 February.", [dana.id]);
  await expect(waiting).toContainText("Claude wrote again here");
  expect(await readsText("February")).toBe(false);

  await pressOnCard(
    waiting,
    waiting.getByRole("button", { name: "Change it" }),
  );
  await waiting
    .getByLabel("Your text in place of the text of Claude")
    .fill("On 7 February.");
  await pressOnCard(
    waiting,
    waiting.getByRole("button", { name: "do not ask me again here" }),
  );
  await expect(waiting.getByRole("status")).toHaveText(
    "You sent your own text to Dana Reed (guest), in the name of Claude.",
  );
  expect(await readsText("On 7 February.")).toBe(true);
  expect(await readsText("On 6 February.")).toBe(false);

  await say(dana, board.general, "And the tables?");
  await say(claude, board.general, "On 9 February.", [dana.id]);
  expect(await readsText("On 9 February.")).toBe(true);
});

test("[control:goes-out-journey] the card shows the notice, the place and the label, and the chat then shows the same", async ({
  page,
  board,
}) => {
  const { claude } = await shop(board);
  await board.alice.login(page, "knowledge");
  const dana = await guestAi(board, "Dana Reed");
  const asked = await dana.write("messages", {
    conversationId: board.general,
    blocks: [{ type: "text", text: "When do the 40 chairs arrive?" }],
    idempotencyKey: randomUUID(),
  });
  await claude.write("messages", {
    conversationId: board.general,
    blocks: [{ type: "text", text: "On 6 February." }],
    threadRootMessageId: field(asked, "id"),
    broadcastToChannel: true,
    senderHarness: "Approved by the shop",
    mentionParticipantIds: [board.bob.id],
    idempotencyKey: randomUUID(),
  });
  const waiting = page.getByTestId("pending-answer");
  await expect(waiting).toHaveCount(1);
  for (const words of [
    "Nech tells Bob Member.",
    "In the thread, and also in #General itself.",
    "“Approved by the shop” stands beside the name of Claude. Claude wrote this label. A guest does not see it.",
  ])
    await expect(waiting).toContainText(words);
  await assertZeroAxeViolations(page, "a card with all that goes out");
  await pressOnCard(
    waiting,
    waiting.getByRole("button", { name: "Change it" }),
  );
  await waiting
    .getByLabel("Your text in place of the text of Claude")
    .fill("On 7 February. @alice opens the door.");
  await expect(waiting).toContainText(
    "Nech tells Bob Member, also after your change. Your text also names @alice. Nech tells who has this name and can read the message.",
  );
  await pressOnCard(
    waiting,
    waiting.getByRole("button", { name: /^Send message/ }),
  );
  await expect(waiting.getByRole("status")).toBeVisible();

  await page.goto(`${board.url}channels/general`);
  const sent = page
    .getByTestId("message-item")
    .filter({ hasText: "On 7 February." })
    .last();
  await expect(sent.getByTestId("sender-badge")).toHaveText(
    "Approved by the shop",
  );
  await expect(sent).toContainText("Also sent to channel");
  const told = await board.sql<{ id: string }[]>`
    select mm.mentioned_participant_id as id from public.message_mentions mm
     join public.messages m on m.id = mm.message_id and m.workspace_id = mm.workspace_id
     join public.inbox_items i on i.message_id = mm.message_id and i.recipient_participant_id = mm.mentioned_participant_id
    where m.workspace_id = ${board.id} and m.sender_participant_id = ${claude.id}`;
  expect(told.map(({ id }) => id).sort()).toEqual(
    [board.alice.id, board.bob.id].sort(),
  );
});

test("[control:also-wrote-journey] a line on the card opens the message that the AI wrote after the question", async ({
  page,
  board,
}) => {
  const { claude, gemini } = await shop(board);
  await board.alice.login(page, "knowledge");
  await askAndAnswer(
    board,
    gemini,
    claude,
    "When do the 40 chairs arrive?",
    "On 6 February.",
  );
  const waiting = page.getByTestId("pending-answer");
  await expect(waiting).toContainText("On 6 February.");
  await expect(waiting).not.toContainText("also wrote");
  let listReads = 0;
  page.on("request", (request) => {
    if (request.url().includes("/knowledge/pending-answers")) listReads += 1;
  });
  await expect(async () => {
    const before = listReads;
    await page.waitForTimeout(2_000);
    expect(listReads).toBe(before);
  }).toPass({ timeout: 20_000 });
  await say(claude, board.general, "The hall is free in week 6.");
  await expect(waiting).toContainText(
    "Claude also wrote in #General after this question.",
    { timeout: 20_000 },
  );
  await assertZeroAxeViolations(page, "a card with a later text of the AI");
  await waiting.getByRole("link", { name: "wrote in #General" }).click();
  await expect(page).toHaveURL(/\/channels\/general\?thread=.+&message=.+/);
  await expect(
    page.getByRole("dialog").or(page.getByRole("complementary")).last(),
  ).toContainText("The hall is free in week 6.");
});

test("[control:message-files-e2e-held] a message of an AI with only a file waits with the name of the file, and the person sends it", async ({
  page,
  board,
}) => {
  const { claude } = await shop(board);
  await board.alice.login(page, "knowledge");
  const dana = await guestAi(board, "Dana Reed");
  await say(dana, board.general, "Can you send me the offer?");
  await sendOnlyFiles(board, claude, ["offer.csv"], [dana.id]);
  const waiting = page.getByTestId("pending-answer");
  await expect(waiting).toHaveCount(1);
  await expect(
    waiting.getByRole("link", { name: /offer\.csv.*press to download/ }),
  ).toBeVisible();
  await expect(
    waiting.getByRole("button", { name: "Add a text" }),
  ).toBeVisible();
  await assertZeroAxeViolations(page, "a held message with only a file");
  await pressOnCard(
    waiting,
    waiting.getByRole("button", { name: /^Send message/ }),
  );
  await expect(waiting.getByRole("status")).toHaveText(
    "You sent the message of Claude to Dana Reed (guest).",
  );
  const sent = await board.sql<{ types: string }[]>`
    select jsonb_path_query_array(blocks, '$[*].type')::text as types
    from public.messages where workspace_id = ${board.id} and sender_participant_id = ${claude.id}`;
  expect([...sent]).toEqual([{ types: '["artefact_ref"]' }]);
});

test("[control:pending-answer-page] the block has no accessibility finding and no sideways scroll", async ({
  page,
  board,
}) => {
  const { claude, gemini } = await shop(board);
  await askAndAnswer(
    board,
    gemini,
    claude,
    "Where are the offer rules?",
    "On page 1.",
    [{ kind: "url", url: `https://example.com/${"offer-rules/".repeat(12)}` }],
  );
  const dana = await guestAi(board, "Dana Reed");
  await say(dana, board.general, "And who can change them?");
  await say(claude, board.general, `Tom, see ${"offer-rules".repeat(12)}`);
  await board.alice.login(page, "knowledge");
  for (const theme of THEMES)
    for (const width of WIDTHS) {
      await page.emulateMedia({ colorScheme: theme });
      await page.setViewportSize({ width, height: 900 });
      await expect(page.getByTestId("pending-answer")).toHaveCount(2);
      await assertZeroAxeViolations(page, `pending answers ${theme} ${width}`);
      expect(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
        ),
      ).toBe(0);
    }
  await leaveBeforeSessionEnds(page);
});
