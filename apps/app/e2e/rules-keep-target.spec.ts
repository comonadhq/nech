import { randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import {
  assertZeroAxeViolations,
  choose,
  field,
  test,
  type Board,
} from "./support/harness";
import { addAi } from "./support/ai";
import { seedPerson } from "./support/people";

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const chain = (page: Page) => page.getByLabel("maxHopDepth");
const messages = (page: Page) => page.getByLabel("maxWorkflowMessages");
const tab = (page: Page, name: string) =>
  page.getByRole("tab", { name, exact: true });

async function save(page: Page, status: number): Promise<unknown> {
  const receipt = page.waitForResponse(
    (response) =>
      response.url().endsWith("/policies") &&
      response.request().method() === "POST",
  );
  await button(page, "Save").click();
  const response = await receipt;
  expect(response.status()).toBe(status);
  return response.request().postDataJSON();
}

const writeRules = (
  board: Board,
  target: Readonly<Record<string, string>>,
  expectedVersion: number,
  rules: Readonly<Record<string, unknown>>,
) => board.alice.api("policies", { target, expectedVersion, rules });

const WORKSPACE = { scope: "workspace" } as const;
const result = (page: Page) =>
  page.locator("dl div").filter({ hasText: "maxHopDepth" }).locator("dd");

test("[control:rules-target] with no target the page asks for one, and a draft stays with its AI when a new name comes first", async ({
  page,
  board,
}) => {
  await addAi(board, "Alpha Bot", board.alice.id);
  await board.alice.login(page, "governance");
  await tab(page, "participant").click();
  await expect(page.getByText("Choose a person or an AI first.")).toBeVisible();
  await expect(button(page, "Edit policy")).toHaveCount(0);
  await tab(page, "channel").click();
  await expect(page.getByText("Choose a channel first.")).toBeVisible();
  await expect(button(page, "Edit policy")).toHaveCount(0);
  await assertZeroAxeViolations(page, "rules with no target");
  await tab(page, "participant").click();
  await choose(page, "Participant", "@alpha-bot · Alpha Bot");
  await expect(
    page.getByRole("heading", {
      name: "Policy for @alpha-bot · Alpha Bot · Version 0",
    }),
  ).toBeVisible();
  await button(page, "Edit policy").click();
  await chain(page).fill("2");
  await seedPerson(board, "Aaron First");
  await board.alice.message("A new name comes first");
  await writeRules(board, WORKSPACE, 0, { maxHopDepth: 4 });
  await expect(result(page)).toHaveText("4");
  await expect(chain(page)).toHaveValue("2");
  expect(await save(page, 200)).toMatchObject({
    target: { scope: "participant", participantId: board.bot },
    rules: { maxHopDepth: 2 },
  });
});

test("[control:rules-reload] a reload takes the newest rules, keeps the own change, and asks when both changed the same rule", async ({
  page,
  board,
}) => {
  await writeRules(board, WORKSPACE, 0, {
    maxHopDepth: 5,
    maxWorkflowMessages: 40,
    burstPerMinute: 9,
  });
  await board.alice.login(page, "governance");
  await button(page, "Edit policy").click();
  await chain(page).fill("4");
  await writeRules(board, WORKSPACE, 1, {
    maxHopDepth: 5,
    maxWorkflowMessages: 10,
  });
  expect(await save(page, 409)).toMatchObject({ expectedVersion: 1 });
  await button(page, "Reload").click();
  await expect(chain(page)).toHaveValue("4");
  await expect(messages(page)).toHaveValue("10");
  await expect(page.getByLabel("burstPerMinute")).toHaveValue("");

  await writeRules(board, WORKSPACE, 2, {
    maxHopDepth: 1,
    maxWorkflowMessages: 10,
  });
  expect(await save(page, 409)).toMatchObject({
    expectedVersion: 2,
    rules: { maxHopDepth: 4, maxWorkflowMessages: 10 },
  });
  await button(page, "Reload").click();
  await expect(chain(page)).toHaveValue("1");
  await expect(
    page.getByText("maxHopDepth: you wrote 4, and now it is 1."),
  ).toBeVisible();
  await assertZeroAxeViolations(page, "two values for one rule");
  await button(page, "Use 4").click();
  await expect(chain(page)).toHaveValue("4");
  await expect(page.getByText("you wrote 4")).toHaveCount(0);
  expect(await save(page, 200)).toMatchObject({
    expectedVersion: 3,
    rules: { maxHopDepth: 4, maxWorkflowMessages: 10 },
  });
});

test("[control:rules-after-save] an edit directly after a save starts with the saved rules, before the page read them again", async ({
  page,
  board,
}) => {
  await board.alice.login(page, "governance");
  await button(page, "Edit policy").click();
  await chain(page).fill("2");
  const isReleased = Promise.withResolvers<void>();
  await page.route(/_rsc=/u, async (route) => {
    await isReleased.promise;
    await route.continue();
  });
  await save(page, 200);
  await button(page, "Edit policy").click();
  await expect(chain(page)).toHaveValue("2");
  await messages(page).fill("9");
  expect(await save(page, 200)).toMatchObject({
    expectedVersion: 1,
    rules: { maxHopDepth: 2, maxWorkflowMessages: 9 },
  });
  isReleased.resolve();
  await expect(
    page.getByRole("heading", { name: "Policy for the workspace · Version 2" }),
  ).toBeVisible();
});

test("[control:rules-old-link] an old link says what it cannot read, and the page and its tabs stay", async ({
  page,
  board,
}) => {
  await board.sql`
    update public.participants set role = 'admin' where id = ${board.bob.id}`;
  await board.bob.login(
    page,
    `governance?scope=request&requestId=${randomUUID()}`,
  );
  await expect(
    page.getByText("Nech cannot find this request, or you cannot read it."),
  ).toBeVisible();
  await expect(button(page, "Edit policy")).toHaveCount(0);
  await assertZeroAxeViolations(page, "an old link");
  await tab(page, "workspace").click();
  await expect(button(page, "Edit policy")).toBeVisible();
  await page.goto(
    `${board.url}governance?scope=workspace&conversationId=${board.vault}`,
  );
  await expect(
    page.getByText("You cannot read the result for this chat."),
  ).toBeVisible();
  await expect(button(page, "Edit policy")).toBeVisible();
});

test("[control:rules-right-ends] when the right ends during an edit, the text stays, the page says why, and Discard leads out", async ({
  page,
  board,
}) => {
  await board.sql`
    update public.conversation_members set role = 'owner'
    where conversation_id = ${board.general} and participant_id = ${board.bob.id}`;
  const target = { scope: "channel", conversationId: board.general } as const;
  await board.bob.login(
    page,
    `governance?scope=channel&conversationId=${board.general}`,
  );
  await button(page, "Edit policy").click();
  await chain(page).fill("2");
  await board.sql`
    update public.conversation_members set role = 'member'
    where conversation_id = ${board.general} and participant_id = ${board.bob.id}`;
  expect(await save(page, 403)).toMatchObject({ target });
  const why = page.getByText(
    "Only a person who manages this Channel can change this Policy.",
  );
  await expect(why).toBeVisible();
  await expect(chain(page)).toHaveValue("2");
  await writeRules(board, target, 0, { maxHopDepth: 7 });
  await expect(chain(page)).toBeDisabled();
  await expect(why).toBeVisible();
  await assertZeroAxeViolations(page, "a right that ended");
  await button(page, "Discard").click();
  await expect(tab(page, "workspace")).toBeEnabled();
  await tab(page, "workspace").click();
  await expect(tab(page, "workspace")).toHaveAttribute("aria-selected", "true");
});

test("[control:rules-chat-ends] when the person loses the chat of a request during an edit, the text stays, and Discard leads out", async ({
  page,
  board,
}) => {
  await board.sql`
    update public.conversation_members set role = 'owner'
    where conversation_id = ${board.general} and participant_id = ${board.bob.id}`;
  const sent = await board.alice.write("requests", {
    conversationId: board.general,
    assigneeParticipantId: board.bot,
    title: "Review",
    body: "Check draft",
  });
  const requestId = field(sent.request);
  await board.bob.login(
    page,
    `governance?scope=request&requestId=${requestId}`,
  );
  await button(page, "Edit policy").click();
  await chain(page).fill("2");
  await board.sql`
    update public.conversation_members set revoked_at = clock_timestamp()
    where conversation_id = ${board.general} and participant_id = ${board.bob.id}`;
  await writeRules(board, WORKSPACE, 0, { maxHopDepth: 4 });
  await expect(chain(page)).toBeDisabled();
  await expect(chain(page)).toHaveValue("2");
  const why = page.getByText(
    "Nech cannot find this request, or you cannot read it.",
  );
  await expect(why).toBeVisible();
  await button(page, "Discard").click();
  await expect(button(page, "Edit policy")).toHaveCount(0);
  await expect(why).toBeVisible();
  await tab(page, "workspace").click();
  await expect(tab(page, "workspace")).toHaveAttribute("aria-selected", "true");
});

for (const other of ["valid", "missing"]) {
  test(`[control:rules-mixed-link] an unrelated ${other} request cannot change the channel or its rules`, async ({
    page,
    board,
  }) => {
    const target = { scope: "channel", conversationId: board.vault };
    const request = await board.alice.write("requests", {
      conversationId: board.general,
      assigneeParticipantId: board.bot,
      title: "Invoice",
      body: "Check the amount",
    });
    await writeRules(board, target, 0, { maxHopDepth: 2 });
    const requestId = other === "valid" ? field(request.request) : randomUUID();
    await board.alice.login(
      page,
      `governance?scope=channel&conversationId=${board.vault}&requestId=${requestId}`,
    );
    await expect(
      page.getByRole("heading", { name: /^Policy for Vault/u }),
    ).toBeVisible();
    await expect(
      page.getByRole("combobox", { name: "Conversation" }),
    ).toHaveText("Vault");
    await expect(result(page)).toHaveText("2");
    await button(page, "Edit policy").click();
    await chain(page).fill("1");
    expect(await save(page, 200)).toMatchObject({
      target,
      expectedVersion: 1,
      rules: { maxHopDepth: 1 },
    });
    await expect(result(page)).toHaveText("1");
  });
}
