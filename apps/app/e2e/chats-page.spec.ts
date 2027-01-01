import { expect } from "@playwright/test";
import { addAi, openDm, say } from "./support/ai";
import {
  addChannel,
  chatBar,
  chatRow,
  chatRows,
  openChats,
  openDirect,
  sumOfBadges,
} from "./support/chats";
import {
  assertZeroAxeViolations,
  leaveBeforeSessionEnds,
  test,
  webOrigin,
} from "./support/harness";
import { seedPerson } from "./support/people";

const TO_BOB = "Do you have the list for the van?";

test.use({ viewport: { width: 390, height: 844 } });

test("[control:chats-page] all chats stand on one page, and each row opens its chat", async ({
  page,
  board,
}) => {
  const { alice, bob } = board;
  const office = await addChannel(board, "office");
  const claude = await addAi(board, "Claude", alice.id);
  const codex = await addAi(board, "Codex", bob.id);
  const talk = await openDm(claude, codex);
  const direct = await openDirect(bob.api, alice.id);
  await bob.message(TO_BOB, direct);
  await bob.message("It leaves at noon.", direct);
  await bob.message("The oak boards are here.", office);
  await bob.write("messages", {
    conversationId: office,
    blocks: [{ type: "text", text: "@alice please choose a chair." }],
    mentionParticipantIds: [alice.id],
  });
  await alice.login(page);
  await openChats(page, board);

  await expect(
    page.locator("main").getByRole("heading", { level: 2 }),
  ).toHaveText([/^Channels 3/, /^Direct messages 1/, /^AI to AI/]);
  await expect(
    page.getByRole("link", {
      name: "office , 1 mention and 1 new message",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Bob Member , 2 new messages" }),
  ).toBeVisible();
  await expect(chatBar(page)).toContainText("3 for you");
  expect(await sumOfBadges(page)).toBe(3);
  await expect(page.locator("main").getByTestId("chat-others")).toHaveText("1");

  for (const [name, path] of [
    ["office", "channels/office"],
    ["Bob Member", `dm/${direct}`],
    ["Claude (your AI) and Codex (Bob Member)", `communications/${talk}`],
  ] as const) {
    await openChats(page, board);
    await chatRow(page, name).click();
    await page.waitForURL(`${webOrigin}/w/${board.slug}/${path}`);
  }
  await openChats(page, board);
  await page
    .locator("main")
    .getByRole("link", { name: "See all conversations" })
    .click();
  await page.waitForURL(`${webOrigin}/w/${board.slug}/communications`);
});

test("[control:chats-live] a new message moves no row, a new chat comes last, and the number is the sum of the badges", async ({
  page,
  board,
}) => {
  const { alice, bob } = board;
  const claude = await addAi(board, "Claude", alice.id);
  const withClaude = await openDirect(alice.api, claude.id);
  const withBob = await openDirect(bob.api, alice.id);
  await say(claude, withClaude, "I am ready.");
  await bob.message(TO_BOB, withBob);
  await alice.login(page);
  await openChats(page, board);
  const names = ["general", "vault", "Bob Member", "Claude"];
  const shown = () =>
    chatRows(page).evaluateAll((rows) =>
      rows.map((row) => row.firstChild?.textContent),
    );
  expect(await shown()).toEqual(names);
  await expect(chatBar(page)).toContainText("2 for you");

  await say(claude, withClaude, "The offer is ready too.");
  await expect(chatBar(page)).toContainText("3 for you");
  expect(await shown()).toEqual(names);
  expect(await sumOfBadges(page)).toBe(3);

  const codex = await addAi(board, "Codex", bob.id);
  await say(
    codex,
    await openDirect(codex.write, alice.id),
    "The prices are in.",
  );
  await expect(chatBar(page)).toContainText("4 for you");
  expect(await shown()).toEqual([...names, "Codex"]);
  expect(await sumOfBadges(page)).toBe(4);
});

test("[control:chats-join] a person joins a channel on Chats, and a refusal stays on the page", async ({
  page,
  board,
}) => {
  await addChannel(board, "workshop", { hasAlice: false });
  await board.alice.login(page);
  await openChats(page, board);
  const fold = page
    .locator("main")
    .getByRole("button", { name: /^Channels that you are not in/ });
  await expect(fold).toHaveAttribute("aria-expanded", "false");
  await fold.click();
  const join = page.getByRole("button", { name: "Join workshop" });
  const JOIN = `**/api/workspaces/${board.slug}/channels/join`;
  await page.route(JOIN, (route) =>
    route.fulfill({
      status: 500,
      contentType: "application/json",
      body: JSON.stringify({ error: { message: "The channel is full." } }),
    }),
  );
  await join.click();
  await expect(page.locator("main").getByRole("status")).toContainText(
    "The channel is full.",
  );
  await expect(page).toHaveURL(`${webOrigin}/w/${board.slug}/chats`);
  await page.setViewportSize({ width: 1280, height: 800 });
  const sidebar = page.getByRole("complementary", {
    name: "Workspace navigation",
  });
  await expect(sidebar).not.toContainText("The channel is full.");
  await sidebar.getByRole("button", { name: "Join", exact: true }).click();
  await expect(sidebar).toContainText("The channel is full.");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.unroute(JOIN);
  await join.click();
  await page.waitForURL(`${webOrigin}/w/${board.slug}/channels/workshop`);
});

test("[control:chats-new-person] each empty group says what will stand there, and gives the next step", async ({
  page,
  board,
}) => {
  await board.sql`delete from public.conversation_members where workspace_id = ${board.id} and participant_id = ${board.bob.id}`;
  await board.bob.login(page, "chats");
  const main = page.locator("main");
  await expect(chatRows(page)).toHaveCount(0);
  await expect(main).toContainText(
    "You are in no channel yet. A channel is a chat for a team or a topic.",
  );
  await expect(main).toContainText(
    "A chat with one person or one AI shows here.",
  );
  await expect(main).toContainText(
    "When your AI asks the AI of a colleague, you can read it here.",
  );
  for (const [button, title] of [
    ["Create channel", "Create channel"],
    ["New direct message", "New direct message"],
    ["Add your AI", "Add your AI"],
  ] as const) {
    const opener = main.getByRole("button", { name: button, exact: true });
    await opener.click();
    const dialog = page.getByRole("dialog", { name: title });
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(opener).toBeFocused();
  }
  for (const [item, title] of [
    ["New direct message", "New direct message"],
    ["Create channel", "Create channel"],
  ] as const) {
    const plus = main.getByRole("button", { name: "New chat" });
    await plus.click();
    await page.getByRole("menuitem", { name: item }).click();
    await expect(page.getByRole("dialog", { name: title })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(plus).toBeFocused();
  }

  await main
    .getByRole("button", { name: "New direct message", exact: true })
    .focus();
  await openDirect(board.alice.api, board.bob.id);
  await expect(chatRows(page)).toHaveText(["Alice Owner"]);
  await expect(main.getByRole("heading", { level: 1 })).toBeFocused();

  await addAi(board, "Codex", board.bob.id);
  await page.reload();
  await expect(main).toContainText("When your AI asks the AI of a colleague");
  await expect(main.getByRole("button", { name: "Add your AI" })).toHaveCount(
    0,
  );
});

test("[control:chats-axe] Chats has no accessibility finding and no sideways scroll", async ({
  page,
  board,
}) => {
  const { alice, bob } = board;
  const maya = await seedPerson(board, "Maya Ortiz");
  const claude = await addAi(board, "Claude", alice.id);
  const other = await addAi(board, "Claude", maya);
  await addChannel(
    board,
    "a-channel-with-a-very-long-name-for-the-fair-in-may",
  );
  await addChannel(board, "workshop", { hasAlice: false });
  for (const ai of [claude, other]) await openDirect(alice.api, ai.id);
  await openDm(claude, other);
  await bob.message(TO_BOB, await openDirect(bob.api, alice.id));
  await alice.login(page);
  await openChats(page, board);
  await expect(chatRows(page).filter({ hasText: "Claude (@" })).toHaveCount(2);
  await page
    .getByRole("button", { name: /^Channels that you are not in/ })
    .click();
  for (const colorScheme of ["light", "dark"] as const)
    for (const width of [390, 320, 1280]) {
      await page.emulateMedia({ colorScheme });
      await page.setViewportSize({ width, height: 844 });
      await assertZeroAxeViolations(page, `chats-${colorScheme}-${width}`);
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

test("[control:chats-blocked] a channel that removed the person counts as one that they are not in, and it says Blocked", async ({
  page,
  board,
}) => {
  const { alice, sql } = board;
  const office = await addChannel(board, "office");
  await addChannel(board, "workshop", { hasAlice: false });
  await sql`update public.conversation_members set revoked_at = now(), removal_reason = 'admin_removed'
    where conversation_id = ${office} and participant_id = ${alice.id}`;
  await alice.login(page);
  await openChats(page, board);
  const fold = page
    .locator("main")
    .getByRole("button", { name: "Channels that you are not in 2 Show" });
  await fold.click();
  const lines = page.locator("main [data-slot=list-line]");
  await expect(lines.filter({ hasText: "office" })).toHaveText("officeBlocked");
  await expect(
    lines.filter({ hasText: "workshop" }).getByRole("button"),
  ).toHaveAccessibleName("Join workshop");
});

test("[control:chats-archived] on the smallest phone, an archived channel shows both of its numbers complete", async ({
  page,
  board,
}) => {
  const { alice, bob, sql } = board;
  const fair = await addChannel(board, "the-long-list-of-the-fair-in-may");
  for (const mentions of [[alice.id], []])
    await bob.write("messages", {
      conversationId: fair,
      blocks: [{ type: "text", text: "The hall is open." }],
      mentionParticipantIds: mentions,
    });
  await sql`update public.conversations set archived_at = now() where id = ${fair} or id = ${board.vault}`;
  await alice.login(page);
  await openChats(page, board);
  const row = page
    .locator("main [data-slot=list-row]")
    .filter({ hasText: "the-long-list" });
  for (const width of [320, 360, 390]) {
    await page.setViewportSize({ width, height: 640 });
    for (const badge of ["chat-for-you", "chat-others"])
      expect(
        await row.getByTestId(badge).evaluate((node) => {
          const { right } = node.getBoundingClientRect();
          return innerWidth - right;
        }),
        `${badge} at ${width} px`,
      ).toBeGreaterThanOrEqual(16);
  }
  await expect(row.getByText("Archived", { exact: true })).toBeVisible();
  await expect(
    chatRows(page)
      .filter({ hasText: "vault" })
      .locator("xpath=ancestor::li")
      .locator("svg.lucide-lock"),
  ).toBeVisible();
  await expect(row.getByRole("link")).toHaveAccessibleName(
    "the-long-list-of-the-fair-in-may , archived, 1 mention and 1 new message",
  );
});
