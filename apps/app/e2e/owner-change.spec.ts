import { randomBytes } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import {
  assertZeroAxeViolations,
  choose,
  closeContext,
  field,
  test,
  type Board,
} from "./support/harness";
import { choosePaneAction, openPeople, peopleRowLink } from "./support/people";
import { notice, paneButton, paneState } from "./support/work";

const TO_BOB =
  "Nech sends this message for Alice Owner, who changed the owner of your AI Alpha Bot. The new owner is Alice Owner. The access of Alpha Bot that you made ended. The new owner can read the Conversations of Alpha Bot, also the Messages from before this change.";

async function giveBotToBob(board: Board) {
  await board.sql`
    update public.participants set owner_participant_id = ${board.bob.id} where id = ${board.bot}`;
  const [connection] = await board.sql`
    insert into public.connections (workspace_id, participant_id, transport, provider)
    values (${board.id}, ${board.bot}, 'mcp', 'codex')
    returning id`;
  await board.sql`
    insert into private.credentials (workspace_id, participant_id, connection_id, principal_kind, token_prefix, token_hint, token_hash, scopes, created_by_participant_id)
    values (${board.id}, ${board.bot}, ${field(connection)}, 'machine', 'nech_pat_', 'hint', ${randomBytes(32).toString("hex")}, ${["messages:read"]}, ${board.bob.id})`;
}

async function selectAliceAsOwner(board: Board, page: Page) {
  await board.alice.login(page);
  await openPeople(page, board);
  await peopleRowLink(page, "Alpha Bot").click();
  await choosePaneAction(page, "Edit details");
  await choose(page, "It belongs to", "Alice Owner, @alice");
  await paneButton(page, "Save").click();
  await expect(page.getByTestId("owner-change-dialog")).toBeVisible();
}

test("[control:owner-change-journey] an owner of the Workspace reads the message before the change, the earlier owner gets it, and the page says why the AI stopped", async ({
  board,
  page,
  browser,
}) => {
  await giveBotToBob(board);
  await selectAliceAsOwner(board, page);
  const dialog = page.getByTestId("owner-change-dialog");
  await expect(dialog).toContainText(
    "The change ends each access of Alpha Bot that you did not make",
  );
  await expect(dialog.getByRole("figure")).toHaveText([
    `To Bob Member${TO_BOB}`,
  ]);

  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();
  const owner = async () => {
    const [row] = await board.sql`
      select owner_participant_id from public.participants where id = ${board.bot}`;
    return row?.owner_participant_id;
  };
  expect(await owner()).toBe(board.bob.id);

  await expect(paneState(page)).toHaveText("AI");
  await paneButton(page, "Save").click();
  await dialog.getByRole("button", { name: "Change owner" }).click();
  await expect(paneState(page)).toHaveText("Your AI");
  expect(await owner()).toBe(board.alice.id);
  await expect(notice(page)).toContainText(
    "The profile of Alpha Bot is saved.",
  );

  const [message] = await board.sql`
    select m.conversation_id as id from public.messages m join public.conversations c on c.id = m.conversation_id
     where m.workspace_id = ${board.id} and c.kind = 'dm'`;
  const context = await browser.newContext();
  try {
    const bobPage = await context.newPage();
    await board.bob.login(bobPage, `dm/${field(message)}`);
    await expect(bobPage.getByText(TO_BOB)).toBeVisible();
  } finally {
    await closeContext(context);
  }

  await page.goto(`${board.url}connections`);
  await page.getByRole("button", { name: /^Alpha Bot/ }).click();
  const note = page.getByTestId("connection-ended-note");
  await expect(note).toHaveText(
    "The access of this AI ended when its owner changed. The owner must connect it again.",
  );
  await page.getByRole("button", { name: "Issue PAT credential" }).click();
  await page.getByRole("button", { name: "Done" }).click();
  await expect(note).toHaveCount(0);
});

test("[control:owner-change-unsent] the page says when a message did not go out, and the change is saved", async ({
  board,
  page,
}) => {
  await giveBotToBob(board);
  await board.sql`
    update public.usage_limits set max_monthly_messages = 1 where workspace_id = ${board.id}`;
  await board.sql`
    insert into public.usage_counters (workspace_id, period_start, messages_count)
    values (${board.id}, private.billing_period_of(now()), 5)
    on conflict (workspace_id, period_start) do update set messages_count = 5`;
  await selectAliceAsOwner(board, page);
  await page.getByRole("button", { name: "Change owner" }).click();
  await expect(notice(page)).toContainText(
    "The owner of Alpha Bot changed, but Nech did not send the message to Bob Member. Tell them yourself.",
  );
  await expect(paneState(page)).toHaveText("Your AI");
});

for (const colorScheme of ["light", "dark"] as const) {
  for (const width of [1440, 390]) {
    test(`[control:owner-change-axe] the dialog passes axe in the ${colorScheme} theme at ${width} px`, async ({
      board,
      page,
    }) => {
      await giveBotToBob(board);
      await page.emulateMedia({ colorScheme });
      await page.setViewportSize({ width, height: 900 });
      await selectAliceAsOwner(board, page);
      await assertZeroAxeViolations(
        page,
        `owner change ${colorScheme} ${width}`,
      );
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth - innerWidth,
        ),
      ).toBeLessThanOrEqual(0);
    });
  }
}
