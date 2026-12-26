import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import { addAi, answer, ask, joinGeneral, type Ai } from "./support/ai";
import {
  assertZeroAxeViolations,
  field,
  leaveBeforeSessionEnds,
  test,
} from "./support/harness";

const THEMES = ["light", "dark"] as const;
const WIDTHS = [1440, 390] as const;

test("[control:kept-answer-journey] an answer stays as a fact, a person confirms it, and the next answer names it", async ({
  page,
  board,
}) => {
  const claude = await addAi(board, "Claude", board.alice.id);
  const codex = await addAi(board, "Codex", board.alice.id);
  await joinGeneral(board, claude, codex);
  const mail = await board.alice.message("Mail of Acme: 6 February");
  const first = await ask(
    codex,
    claude,
    board.general,
    "When do the 40 chairs arrive?",
  );
  await answer(claude, first, {
    outcome: "answered",
    answer: "The chairs arrive on 6 February.",
    sources: [{ kind: "message", messageId: mail }],
  });
  const [fact] = await board.sql`
    select id, answer_message_id from public.memory_records where workspace_id = ${board.id}`;

  await board.bob.login(page, "memory");
  await page.goto(`${board.url}memory?scope=conversation&memoryId=${fact?.id}`);
  const state = page.getByTestId("fact-state");
  await expect(state).toContainText("Nobody confirmed this yet. It ends on");
  for (const theme of THEMES)
    for (const width of WIDTHS) {
      await page.emulateMedia({ colorScheme: theme });
      await page.setViewportSize({ width, height: 900 });
      await assertZeroAxeViolations(page, `fact ${theme} ${width}`);
    }
  await page.setViewportSize({ width: 1440, height: 900 });
  await state.getByRole("button", { name: "Still correct" }).click();
  await expect(state).toContainText(/ confirmed this on /);
  await expect(state).not.toContainText("It ends on");

  const second = await ask(
    codex,
    claude,
    board.general,
    "Which day do the chairs come?",
  );
  await answer(claude, second, {
    outcome: "answered",
    answer: "On 6 February, as before.",
    sources: [{ kind: "message", messageId: fact?.answer_message_id }],
  });
  await page.goto(`${board.url}knowledge?knowledgeRequestId=${second}`);
  const link = page.getByRole("link", { name: /^From a fact of / });
  await expect(link).toContainText("said by Claude, confirmed by");
  await link.click();
  await expect(state).toContainText(/ confirmed this on /);
  await leaveBeforeSessionEnds(page);
});

test("[control:kept-answer-wrong] a person says that a fact is wrong, and the next AI gets both texts and the reason", async ({
  page,
  board,
}) => {
  const claude = await addAi(board, "Claude", board.alice.id);
  const codex = await addAi(board, "Codex", board.alice.id);
  await joinGeneral(board, claude, codex);
  const mail = await board.alice.message("Mail of Acme: 6 February");
  const say = async (from: Ai, to: Ai, question: string, text: string) =>
    answer(from, await ask(to, from, board.general, question), {
      outcome: "answered",
      answer: text,
      sources: [{ kind: "message", messageId: mail }],
    });
  await say(
    claude,
    codex,
    "When do the 40 chairs arrive?",
    "The chairs arrive on 6 February.",
  );
  await say(
    codex,
    claude,
    "Which day do the chairs arrive?",
    "The chairs arrive on 9 February.",
  );
  const factOf = async (ai: Ai) => {
    const [fact] = await board.sql`
      select r.id from public.memory_records r
        join public.memory_versions v on v.memory_id = r.id and v.version = 1
       where r.workspace_id = ${board.id} and v.author_participant_id = ${ai.id}`;
    return field(fact);
  };
  const correct = await factOf(claude);
  const wrong = await factOf(codex);

  await board.bob.login(page, "memory");
  await page.goto(`${board.url}memory?scope=conversation&memoryId=${wrong}`);
  const state = page.getByTestId("fact-state");
  await state.getByRole("button", { name: "This is wrong" }).click();
  const form = page.getByTestId("memory-editor");
  await form.getByLabel("Reason").fill("The mail says 6 February.");
  await form.getByLabel("Conflicting memory ID").fill(correct);
  await form.getByRole("button", { name: "Save dispute" }).click();
  await expect(state).toContainText(
    "This does not agree with a different fact: The chairs arrive on 6 February.",
  );
  await expect(state).toContainText("Reason: The mail says 6 February.");

  const asked = await claude.write("knowledge/requests", {
    conversationId: board.general,
    recipientParticipantId: codex.id,
    question: "Do the chairs arrive on that day?",
    purpose: "Plan the lorry",
    idempotencyKey: randomUUID(),
  });
  expect(asked).toMatchObject({
    request: {
      similarFacts: expect.arrayContaining([
        expect.objectContaining({
          answer: "The chairs arrive on 9 February.",
          doesNotAgreeWith: {
            memoryId: correct,
            text: "The chairs arrive on 6 February.",
            reason: "The mail says 6 February.",
          },
        }),
      ]),
    },
  });
  await leaveBeforeSessionEnds(page);
});
