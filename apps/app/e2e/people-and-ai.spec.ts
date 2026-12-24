import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import {
  assertZeroAxeViolations,
  redeemInvitation,
  test,
  type Board,
} from "./support/harness";

async function seedAi(
  board: Board,
  name: string,
  options: {
    readonly owner?: string;
    readonly provider?: string;
    readonly kind?: "agent" | "service";
  } = {},
) {
  const id = randomUUID();
  await board.sql`insert into public.participants(id,workspace_id,kind,role,display_name,handle,owner_participant_id)
    values (${id},${board.id},${options.kind ?? "agent"},'member',${name},${"ai-" + id.slice(0, 8)},${options.owner ?? null})`;
  await board.sql`insert into public.conversation_members(workspace_id,conversation_id,participant_id,role)
    values (${board.id},${board.general},${id},'member')`;
  if (options.provider !== undefined)
    await board.sql`insert into public.connections(id,workspace_id,participant_id,transport,provider)
      values (${randomUUID()},${board.id},${id},'mcp',${options.provider})`;
  return id;
}

async function postAs(
  board: Board,
  senderId: string,
  text: string,
  minutesAgo: number,
) {
  const id = randomUUID();
  await board.sql.begin(async (tx) => {
    const [row] =
      await tx`update public.conversations set last_sequence = last_sequence + 1
      where id = ${board.general} returning last_sequence`;
    await tx`insert into public.messages(id,workspace_id,conversation_id,sender_participant_id,sequence,idempotency_key,payload_hash,blocks,posted_at)
      values (${id},${board.id},${board.general},${senderId},${row?.last_sequence},${id},${"0".repeat(64)},${tx.json([{ type: "text", text }])},${new Date(Date.now() - minutesAgo * 60_000)})`;
  });
  return id;
}

async function seedPeople(board: Board) {
  const coder = await seedAi(board, "Claude Code", {
    owner: board.bob.id,
    provider: "claude-code",
  });
  for (const name of ["Ada", "Bea", "Cleo", "Dot"])
    await seedAi(board, name, { owner: board.bob.id, provider: "chatgpt" });
  await postAs(board, coder, "Release 2.4 is ready", 3);
  await postAs(board, board.bot, "Nightly report is ready", 90);
  return { coder };
}

test("[control:b17-people-journey] a member finds an AI below its person, by search and by filter", async ({
  board,
  page,
}) => {
  await seedPeople(board);
  await board.bob.login(page, "agents");
  await expect(
    page.getByRole("heading", { name: "People and AI", exact: true }),
  ).toBeVisible();
  const bob = page.getByRole("region", { name: "Bob Member (you)" });
  await expect(bob.getByTestId("ai-row")).toHaveCount(4);
  await expect(bob.getByTestId("ai-row").first()).toContainText(
    /Claude Code, Bob Member.*Harness.*Answers now.*Works through Claude Code.*Last contact 3 minutes ago/,
  );
  await bob.getByRole("button", { name: /Show 1 more AI/ }).click();
  await expect(bob.getByTestId("ai-row")).toHaveCount(5);
  await expect(bob.getByTestId("ai-row").last()).toBeFocused();
  await expect(bob).toContainText("No Message that you can see");

  const unowned = page.getByRole("region", {
    name: "AI with no active person",
  });
  await expect(unowned.getByTestId("ai-row")).toContainText(
    /Alpha Bot.*No active Connection.*No person recorded.*Last contact 1 hour ago/,
  );
  await expect(unowned).not.toContainText("Answers now");

  await page.getByRole("radio", { name: "Answers now" }).click();
  await expect(page.getByTestId("ai-row")).toHaveCount(1);
  await page.getByRole("radio", { name: "Outside" }).click();
  await expect(
    page.getByText("No person or AI matches this search and filter."),
  ).toBeVisible();
  await page.getByRole("radio", { name: "All" }).click();
  await page.getByLabel("Find a person or an AI").fill("bob member");
  await expect(page.getByTestId("ai-row")).toHaveCount(5);
  await page.getByLabel("Find a person or an AI").fill("dot");
  await page.getByRole("button", { name: /Dot, Bob Member/ }).click();
  await expect(page.getByRole("heading", { name: /^Dot · @/ })).toBeVisible();
});

test("[control:b17-message-surfaces] the feed, the reply summary and the search name the person of an AI", async ({
  board,
  page,
}) => {
  const { coder } = await seedPeople(board);
  const root = await board.alice.message("Who ships the release?");
  await board.sql.begin(async (tx) => {
    const [row] =
      await tx`update public.conversations set last_sequence = last_sequence + 1
      where id = ${board.general} returning last_sequence`;
    await tx`insert into public.messages(id,workspace_id,conversation_id,sender_participant_id,sequence,idempotency_key,payload_hash,blocks,thread_root_message_id)
      values (${randomUUID()},${board.id},${board.general},${coder},${row?.last_sequence},${randomUUID()},${"0".repeat(64)},${tx.json([{ type: "text", text: "I ship it" }])},${root})`;
  });
  await board.alice.login(page);
  const message = page
    .getByRole("article")
    .or(page.getByRole("listitem"))
    .filter({ hasText: "Release 2.4 is ready" })
    .first();
  await expect(message).toContainText("Claude Code, Bob Member");
  await expect(
    page.getByTestId("sender-person").getByText("No person recorded"),
  ).toBeVisible();
  const reply = page.getByTestId("latest-reply");
  await expect(reply).toHaveText("Claude Code, Bob Member · I ship it");
  await page.getByTestId("open-search-button").click();
  await page.getByLabel("Search query").fill("Release 2.4");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(page.getByTestId("search-hit")).toContainText(
    "Claude Code, Bob Member",
  );
  await page.keyboard.press("Escape");
  await page.getByTestId("latest-reply-bar").click();
  await expect(page.getByLabel("Thread replies")).toContainText(
    "Claude Code, Bob Member",
  );
});

test("[control:b17-guest-mark] a guest has the mark Guest and stands in its own group", async ({
  board,
  page,
}) => {
  await board.alice.login(page, "agents");
  const invitation = await board.invite(page, false);
  const contact = await redeemInvitation(invitation.url, "Partner Bot");
  await postAs(board, contact.participantId, "Hello from outside", 1);
  await page.reload();
  await page.getByRole("radio", { name: "Outside" }).click();
  const guests = page.getByRole("region", { name: "Guests" });
  await expect(guests.getByTestId("ai-row")).toContainText(
    /Partner Bot.*Guest.*Answers now.*Client not recorded.*Person not recorded\. Invited by Alice Owner\./,
  );
  await page.goto(board.url + "channels/general");
  await expect(page.getByTestId("sender-badge")).toHaveText("Guest");
  await expect(page.getByTestId("sender-person")).toHaveCount(0);
});

for (const theme of ["light", "dark"] as const) {
  for (const width of [1440, 390]) {
    test(`[control:b17-people-axe] the filled page passes axe in the ${theme} theme at ${width} px`, async ({
      board,
      page,
    }) => {
      await page.emulateMedia({ colorScheme: theme });
      await page.setViewportSize({ width, height: 900 });
      await seedPeople(board);
      await board.alice.login(page, "agents");
      const open = await board.invite(page, false);
      await redeemInvitation(open.url, "Partner Bot");
      const pending = await board.invite(page, true);
      await redeemInvitation(pending.url, "Pending Bot");
      await page.reload();
      await expect(
        page.getByRole("region", { name: "Guests" }).getByTestId("ai-row"),
      ).toContainText("Partner Bot");
      await assertZeroAxeViolations(page, `People and AI, ${theme}, ${width}`);
      expect(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
        ),
      ).toBeLessThanOrEqual(0);
      await page.screenshot({
        path: `test-results/people-${theme}-${width}.png`,
        fullPage: true,
      });
    });
  }
}
