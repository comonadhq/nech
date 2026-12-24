import { expect } from "@playwright/test";
import {
  assertZeroAxeViolations,
  field,
  test,
  webOrigin,
  type Board,
} from "./support/harness";

async function addWebhookAi(board: Board, name: string, ownerId: string) {
  const [ai] = await board.sql`
    insert into public.participants (workspace_id, kind, role, display_name, owner_participant_id)
    values (${board.id}, 'agent', 'member', ${name}, ${ownerId})
    returning id`;
  const participantId = field(ai);
  const [connection] = await board.sql`
    insert into public.connections (workspace_id, participant_id, transport, provider, destination_url)
    values (${board.id}, ${participantId}, 'webhook', 'codex', 'https://hooks.partner-company.com/in')
    returning id`;
  return { participantId, connectionId: field(connection) };
}

test("[control:access-connections-journey] a Workspace owner makes a token for the own AI, sees whose AI the others are, and can only end their access", async ({
  board,
  page,
}) => {
  const own = await addWebhookAi(board, "Codex of Alice", board.alice.id);
  const foreign = await addWebhookAi(board, "Codex of Bob", board.bob.id);
  await board.alice.login(page);
  await page.goto(`${webOrigin}/w/${board.slug}/connections`);

  await page.getByRole("button", { name: /^Codex of Alice/ }).click();
  await page.getByRole("button", { name: "Issue PAT credential" }).click();
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.getByTestId("connection-access-note")).toHaveCount(0);

  await page.getByRole("button", { name: /^Codex of Bob/ }).click();
  await expect(page.getByTestId("connection-access-note")).toHaveText(
    "This AI belongs to Bob Member. Only Bob Member can make tokens for it, change its webhook or send its deliveries again. You can still revoke its access.",
  );
  await expect(
    page.getByRole("button", { name: "Issue PAT credential" }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Revoke connection" }).click();
  await page.getByRole("button", { name: "Confirm revoke" }).click();
  await expect(
    page.getByRole("button", { name: /^Codex of Bob/ }),
  ).toContainText("revoked");

  const tokens = await board.sql`
    select participant_id from private.credentials where workspace_id = ${board.id}`;
  expect(tokens.map((row) => row.participant_id)).toEqual([own.participantId]);
  const [ended] = await board.sql`
    select status from public.connections where id = ${foreign.connectionId}`;
  expect(ended?.status).toBe("revoked");
});

test("[control:access-connections-late-owner] a page that is open while the AI gets a new owner shows who can make a token, and makes none", async ({
  board,
  page,
}) => {
  const ai = await addWebhookAi(board, "Codex of Alice", board.alice.id);
  await board.alice.login(page);
  await page.goto(`${webOrigin}/w/${board.slug}/connections`);
  await page.getByRole("button", { name: /^Codex of Alice/ }).click();
  await expect(
    page.getByRole("button", { name: "Issue PAT credential" }),
  ).toBeVisible();
  await board.sql`
    update public.participants
       set owner_participant_id = ${board.bob.id}
     where id = ${ai.participantId}`;
  await page.getByRole("button", { name: "Issue PAT credential" }).click();
  await expect(
    page.getByText("Only the owner of an AI can make a token for it."),
  ).toBeVisible();
  const tokens = await board.sql`
    select id from private.credentials where workspace_id = ${board.id}`;
  expect(tokens).toHaveLength(0);
});

for (const colorScheme of ["light", "dark"] as const) {
  for (const width of [1440, 390]) {
    test(`[control:access-connections-axe] the Connections page with the AI of a different person passes axe in the ${colorScheme} theme at ${width} px`, async ({
      board,
      page,
    }) => {
      await addWebhookAi(board, "Codex of Bob", board.bob.id);
      await page.emulateMedia({ colorScheme });
      await page.setViewportSize({ width, height: 900 });
      await board.alice.login(page);
      await page.goto(`${webOrigin}/w/${board.slug}/connections`);
      await expect(page.getByTestId("connection-access-note")).toBeVisible();
      await assertZeroAxeViolations(
        page,
        `connections ${colorScheme} ${width}`,
      );
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth - innerWidth,
        ),
      ).toBeLessThanOrEqual(0);
    });
  }
}
