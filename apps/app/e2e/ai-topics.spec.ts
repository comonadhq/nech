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
    const row = alice.getByTestId("ai-row").filter({ hasText: "Alpha Bot" });
    await expect(row).toContainText("I read the school mail of Bob.");
    await alice.getByLabel("Find a person or an AI").fill("term dates");
    await expect(row).toBeVisible();
    await expect(alice.getByText("salary")).toHaveCount(0);
  } finally {
    await closeContext(other);
  }
});
