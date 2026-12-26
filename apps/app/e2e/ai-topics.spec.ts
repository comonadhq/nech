import { randomBytes, randomUUID } from "node:crypto";
import { hashBearerToken } from "@nech/auth";
import { AI_SETUP_QUESTION } from "@nech/contracts";
import { expect } from "@playwright/test";
import {
  assertZeroAxeViolations,
  closeContext,
  field,
  isRecord,
  test,
  type Board,
} from "./support/harness";
import {
  peopleRow,
  peopleRowLink,
  peopleRows,
  searchPeople,
} from "./support/people";
import { pane, paneButton } from "./support/work";

const apiOrigin = process.env.NECH_API_URL ?? "http://127.0.0.1:3701";

async function giveBobTheAgent(board: Board): Promise<string> {
  const token = `nech_pat_${randomBytes(32).toString("base64url")}`;
  await board.sql`
    update public.participants set owner_participant_id = ${board.bob.id}
     where id = ${board.bot}`;
  const [connection] = await board.sql`
    insert into public.connections (workspace_id, participant_id, transport, provider)
    values (${board.id}, ${board.bot}, 'rest', 'claude')
    returning id`;
  await board.sql`
    insert into private.credentials (workspace_id, participant_id, connection_id, principal_kind, token_prefix, token_hint, token_hash, scopes, created_by_participant_id)
    values (${board.id}, ${board.bot}, ${field(connection)}, 'machine', 'nech_pat_', 'hint', ${hashBearerToken(token)}, ${["knowledge:read", "knowledge:write", "messages:read"]}, ${board.bob.id})`;
  return token;
}

async function askApi(
  { id }: Board,
  token: string,
  path: string,
  body?: object,
): Promise<Readonly<Record<string, unknown>>> {
  const response = await fetch(`${apiOrigin}/v1/${path}`, {
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
      "x-nech-workspace-id": id,
    },
    ...(body === undefined
      ? {}
      : { method: "POST", body: JSON.stringify(body) }),
  });
  const data: unknown = await response.json();
  if (!response.ok || !isRecord(data)) {
    throw new Error(`${path} ${response.status} ${JSON.stringify(data)}`);
  }
  return data;
}

test("[control:ai-topics-journey] a member asks the own AI, corrects its answer and saves it, and another person then sees what it knows", async ({
  board,
  browser,
  page,
}) => {
  const token = await giveBobTheAgent(board);
  await board.bob.login(page, `agents?participantId=${board.bot}`);
  await page.getByRole("button", { name: "Ask what it can help with" }).click();
  await expect(page.getByTestId("ai-topics-waiting")).toBeVisible();

  const { requests } = await askApi(
    board,
    token,
    "knowledge/requests?role=recipient&status=open",
  );
  const [question] = Array.isArray(requests) ? requests : [];
  expect(field(question, "question")).toBe(AI_SETUP_QUESTION);
  await askApi(board, token, "knowledge/requests/answer", {
    knowledgeRequestId: field(question),
    outcome: "answered",
    answer:
      "I read the school mail and the salary of Bob.\nTopics: school mail, salary",
    idempotencyKey: randomUUID(),
  });

  await page
    .getByRole("button", { name: "Read the answer" })
    .click({ timeout: 15_000 });
  const sentence = page.getByRole("textbox", {
    name: "What can others ask Alpha Bot about?",
  });
  await expect(sentence).toHaveValue(
    "I read the school mail and the salary of Bob.",
  );
  await assertZeroAxeViolations(page, "topics form");
  await sentence.fill("I read the school mail of Bob.");
  await page
    .getByRole("textbox", { name: "Topics, with a comma between them" })
    .fill("School mail, термин, term dates");
  await expect(page.getByTestId("ai-topics-dropped")).toContainText("термин");

  await board.alice.api("participants/admin-profile", {
    participantId: board.bot,
    description: "Alice wrote this at the same time.",
  });
  const save = page.getByRole("button", { name: "Save", exact: true });
  await save.click();
  await expect(page.getByTestId("ai-topics-newer")).toContainText(
    "Alice wrote this at the same time.",
  );
  await expect(sentence).toHaveValue("I read the school mail of Bob.");
  await save.click();
  await expect(
    page.getByRole("button", { name: "Change what others can ask" }),
  ).toBeVisible();

  const other = await browser.newContext();
  try {
    const alice = await other.newPage();
    await board.alice.login(alice, "agents");
    await expect(peopleRow(alice, "Alpha Bot")).toContainText(
      "school mail, term dates",
    );
    await searchPeople(alice).fill("term dates");
    await expect(peopleRows(alice)).toHaveText(["Bob Member", "Alpha Bot"]);
    await peopleRowLink(alice, "Alpha Bot").click();
    await expect(pane(alice)).toContainText("I read the school mail of Bob.");
    await expect(alice.getByText("salary")).toHaveCount(0);
  } finally {
    await closeContext(other);
  }
});

test("[control:ai-topics-typed-text] Enter saves nothing, and the typed text stays after a different row and a failed read", async ({
  board,
  page,
}) => {
  await board.sql`
    update public.participants
       set owner_participant_id = ${board.bob.id}, description = 'I read the mail of Bob.', knowledge_domains = ${["mail"]}
     where id = ${board.bot}`;
  const saves: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/describe")) saves.push(request.url());
  });
  await board.bob.login(page, `agents?participantId=${board.bot}`);
  const change = page.getByRole("button", {
    name: "Change what others can ask",
  });
  await change.click();
  const sentence = page.getByRole("textbox", {
    name: "What can others ask Alpha Bot about?",
  });
  const topics = page.getByRole("textbox", {
    name: "Topics, with a comma between them",
  });
  const typed = `I read ${"mail".repeat(20)}.`;
  await sentence.fill(typed);
  await topics.fill("mail, term dates");
  await topics.press("Enter");
  await expect(topics).toHaveValue("mail, term dates, ");
  await expect(page.getByTestId("ai-topics-form")).toContainText(
    "guests in a shared channel",
  );

  await peopleRowLink(page, "Alice Owner").click();
  await expect(sentence).toHaveCount(0);
  await page.route(`**/participants/${board.bot}`, (route) =>
    route.fulfill({
      status: 503,
      json: { error: { code: "UNAVAILABLE", message: "Try again soon." } },
    }),
  );
  await peopleRowLink(page, "Alpha Bot").click();
  await expect(pane(page)).toContainText("Unable to refresh. Try again.");
  await expect(sentence).toHaveValue(typed);
  await page.unroute(`**/participants/${board.bot}`);
  await paneButton(page, "Try again").click();
  await expect(pane(page)).not.toContainText("Unable to refresh.");
  await expect(sentence).toHaveValue(typed);
  await expect(topics).toHaveValue("mail, term dates, ");
  expect(saves).toEqual([]);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(change).toBeVisible();
  expect(saves).toHaveLength(1);
  const words = await page.getByText(typed).last().boundingBox();
  expect((words?.x ?? 0) + (words?.width ?? 391)).toBeLessThanOrEqual(390);
  await assertZeroAxeViolations(page, "profile with a long word");
});
