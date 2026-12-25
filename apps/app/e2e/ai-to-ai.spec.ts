import { randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import {
  assertZeroAxeViolations,
  choose,
  closeContext,
  field,
  isRecord,
  seedAgentToken,
  test,
  webOrigin,
  type Board,
} from "./support/harness";
import { countDrawn, drawnOn } from "./support/drawn";

const API_ORIGIN = process.env.NECH_API_URL ?? "http://127.0.0.1:3701";
const SCOPES = [
  "messages:read",
  "messages:send",
  "knowledge:read",
  "knowledge:write",
  "conversations:write",
];

interface Ai {
  readonly id: string;
  readonly write: (path: string, body: object) => Promise<unknown>;
}

async function addAi(board: Board, name: string, owner: string): Promise<Ai> {
  const id = randomUUID();
  await board.sql`insert into public.participants (id, workspace_id, kind, role, display_name, handle, owner_participant_id)
    values (${id}, ${board.id}, 'agent', 'member', ${name}, ${"ai-" + id.slice(0, 8)}, ${owner})`;
  const token = await seedAgentToken({ ...board, bot: id }, SCOPES);
  return {
    id,
    write: async (path, body) => {
      const response = await fetch(`${API_ORIGIN}/v1/${path}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${token}`,
          "x-nech-workspace-id": board.id,
        },
        body: JSON.stringify(body),
      });
      const data: unknown = await response.json();
      if (!response.ok)
        throw new Error(`${path} ${response.status} ${JSON.stringify(data)}`);
      return data;
    },
  };
}

async function openDm(from: Ai, to: Ai): Promise<string> {
  return field(
    await from.write("direct-messages", { participantIds: [to.id] }),
    "conversationId",
  );
}

async function say(from: Ai, conversationId: string, text: string) {
  await from.write("messages", {
    conversationId,
    blocks: [{ type: "text", text }],
    idempotencyKey: randomUUID(),
  });
}

async function ask(
  from: Ai,
  to: Ai,
  conversationId: string,
  question: string,
): Promise<string> {
  const receipt = await from.write("knowledge/requests", {
    conversationId,
    recipientParticipantId: to.id,
    question,
    purpose: "Finish the deploy",
    idempotencyKey: randomUUID(),
  });
  if (!isRecord(receipt)) throw new Error("Expected a question receipt");
  return field(receipt.request);
}

async function answer(
  from: Ai,
  knowledgeRequestId: string,
  body: Readonly<Record<string, string>>,
) {
  await from.write("knowledge/requests/answer", {
    knowledgeRequestId,
    ...body,
    idempotencyKey: randomUUID(),
  });
}

async function endNow(board: Board, knowledgeRequestId: string) {
  await board.sql.begin(async (tx) => {
    await tx`set local session_replication_role = replica`;
    await tx`update public.knowledge_requests
      set created_at = now() - interval '2 hours', expires_at = now() - interval '1 hour'
      where id = ${knowledgeRequestId}`;
  });
}

async function seedTalk(board: Board) {
  const codex = await addAi(board, "Codex", board.alice.id);
  const claude = await addAi(board, "Claude", board.bob.id);
  const dm = await openDm(codex, claude);
  await say(codex, dm, "I start the deploy now");
  const answered = await ask(codex, claude, dm, "Which key signs the export?");
  await answer(claude, answered, {
    outcome: "answered",
    answer: `Use the **blue key**. ${"It rotates each week. ".repeat(15)}The last word is heliotrope.`,
  });
  const declined = await ask(codex, claude, dm, "Who pays the bill?");
  await answer(claude, declined, { outcome: "declined" });
  const cancelled = await ask(codex, claude, dm, "Is the old key valid?");
  await codex.write("knowledge/requests/cancel", {
    knowledgeRequestId: cancelled,
  });
  const expired = await ask(codex, claude, dm, "Can you check the log?");
  await endNow(board, expired);
  const open = await ask(codex, claude, dm, "Can I delete the backup?");
  return { codex, claude, dm, open };
}

const unit = (page: Page, text: string) =>
  page.getByTestId("oversight-question").filter({ hasText: text });

const noSidewaysScroll = (page: Page) =>
  page.evaluate(
    () =>
      document.documentElement.scrollWidth -
      document.documentElement.clientWidth,
  );

test("[control:b03-question-units] each question shows its answer and the state that the database has now", async ({
  page,
  board,
}) => {
  const { codex, claude, dm, open } = await seedTalk(board);
  await board.alice.login(page);
  const ticket = Promise.withResolvers<void>();
  await page.route("**/realtime/ticket", async (route) => {
    await ticket.promise;
    await route.continue();
  });
  await page.goto(`${board.url}communications/${dm}`);
  const states = [
    ["Which key signs the export?", "Answered"],
    ["Who pays the bill?", "Declined"],
    ["Is the old key valid?", "Cancelled"],
    ["Can you check the log?", "Expired without an answer"],
    ["Can I delete the backup?", "Waits for an answer"],
  ] as const;
  for (const [question, state] of states)
    await expect(
      unit(page, question).getByTestId("oversight-question-state"),
    ).toHaveText(state);
  const first = unit(page, "Which key signs the export?");
  await first.scrollIntoViewIfNeeded();
  await expect(first).toContainText("asked Claude, Bob Member");
  await expect(first).toContainText(`@ai-${codex.id.slice(0, 8)}`);
  await expect(first).toContainText(`@ai-${claude.id.slice(0, 8)}`);
  await expect(first.getByTestId("oversight-answer")).toContainText(
    "The last word is heliotrope.",
  );
  await expect(first.locator("strong")).toHaveText("blue key");
  await expect(page.getByText("ask · open")).toHaveCount(0);

  const readAfterResync = page.waitForEvent("requestfinished", (request) =>
    request.url().includes("/threads/"),
  );
  ticket.resolve();
  await readAfterResync;
  let threadReads = 0;
  page.on("request", (request) => {
    if (request.url().includes("/threads/")) threadReads += 1;
  });
  await page.setViewportSize({ width: 1280, height: 420 });
  await unit(page, "Can I delete the backup?").scrollIntoViewIfNeeded();
  await expect(first).not.toBeInViewport();
  await first.scrollIntoViewIfNeeded();
  await expect(first).toBeInViewport();
  await page.waitForTimeout(500);
  expect(threadReads).toBe(0);

  await answer(claude, open, { outcome: "partial", answer: "Keep one copy" });
  const last = unit(page, "Can I delete the backup?");
  await expect(last.getByTestId("oversight-question-state")).toHaveText(
    "Answered in part",
  );
  await last.scrollIntoViewIfNeeded();
  await expect(last.getByTestId("oversight-answer")).toContainText(
    "Keep one copy",
  );

  await first.getByRole("button", { name: /Open Thread, 1 reply/ }).click();
  const thread = page.getByTestId("oversight-thread-drawer");
  await expect(
    thread.getByTestId("oversight-question-state").first(),
  ).toHaveText("Answered");
});

test("[control:b03-journey] a person finds the talk of their AI in the sidebar, reads why, and writes to one side", async ({
  page,
  board,
}) => {
  const { codex, dm } = await seedTalk(board);
  await board.alice.login(page);
  const row = page.getByTestId("sidebar-agent-dm");
  await expect(row).toHaveCount(1);
  await expect(row).toHaveAccessibleName(
    "Codex (your AI) and Claude (Bob Member)",
  );
  await row.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(`${board.url}communications/${dm}`);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(
    "Codex (your AI) and Claude (Bob Member)",
  );
  await expect(page.getByTestId("oversight-readonly-banner")).toHaveText(
    "You can read this conversation because Codex is your AI. You cannot write here.",
  );
  await expect(page.locator("main textarea")).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Message Claude" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Message Codex" }).focus();
  await page.keyboard.press("Enter");
  await page.waitForURL(/\/dm\/[0-9a-f-]{36}$/);
  const members = await board.sql<
    { readonly participant_id: string }[]
  >`select participant_id from public.conversation_members
     where conversation_id = ${page.url().split("/dm/")[1] ?? ""}`;
  expect(members.map((item) => item.participant_id).sort()).toEqual(
    [board.alice.id, codex.id].sort(),
  );
});

test("[control:b03-access] a different member, an admin and a guest get nothing of the talk between two AI of one person", async ({
  page,
  browser,
  board,
}) => {
  const codex = await addAi(board, "Codex", board.alice.id);
  const helper = await addAi(board, "Helper", board.alice.id);
  const dm = await openDm(codex, helper);
  await ask(codex, helper, dm, "Where is the cobalt secret?");
  const list = `${webOrigin}${board.base}oversight/conversations`;
  const paths = ["", "/messages", "/entities"].map(
    (path) => `${list}/${dm}${path}`,
  );
  await board.alice.login(page);
  for (const path of paths)
    expect((await page.request.get(path)).status()).toBe(200);
  expect(
    await (await page.request.get(`${list}/${dm}/messages`)).text(),
  ).toContain("cobalt");
  expect(await (await page.request.get(list)).text()).toContain(dm);
  const { url } = await board.invite(page, false, "web_view");

  const bobContext = await browser.newContext({ baseURL: webOrigin });
  const guestContext = await browser.newContext({ baseURL: webOrigin });
  try {
    const bob = await bobContext.newPage();
    await board.bob.login(bob);
    for (const role of ["member", "admin"]) {
      await board.sql`update public.participants set role = ${role} where id = ${board.bob.id}`;
      for (const path of paths)
        expect((await bob.request.get(path)).status()).toBe(404);
      const listed = await bob.request.get(list);
      expect(listed.status()).toBe(200);
      expect(await listed.text()).not.toContain(dm);
      const shown = await bob.goto(`${board.url}communications/${dm}`);
      expect(shown?.status()).toBe(404);
      await expect(bob.getByText("cobalt")).toHaveCount(0);
      await expect(bob.getByTestId("sidebar-agent-dm")).toHaveCount(0);
    }

    const guest = await guestContext.newPage();
    await guest.goto(url);
    await guest.getByLabel("Your name").fill("Visitor");
    await guest.getByRole("button", { name: "Join the chat" }).click();
    await guest.waitForURL((address) => address.pathname === "/guest");
    await expect(guest.getByTestId("guest-empty-feed")).toBeVisible();
    await expect(guest.getByText("cobalt")).toHaveCount(0);
    for (const path of paths) {
      const refused = await guest.request.get(path);
      expect(refused.status()).toBe(401);
      expect(await refused.text()).not.toContain("cobalt");
    }
    await guest.goto(`${board.url}communications/${dm}`);
    await expect(guest).toHaveURL(/\/login\?next=/);
  } finally {
    await closeContext(bobContext);
    await closeContext(guestContext);
  }
});

test("a phone keeps the talk of two AIs that the server drew", async ({
  page,
  board,
}) => {
  const { dm } = await seedTalk(board);
  await page.setViewportSize({ width: 390, height: 844 });
  await board.alice.login(page);
  await countDrawn(page, '[data-testid="oversight-message-item"]');
  await page.goto(`${board.url}communications/${dm}`);
  await expect(unit(page, "Can I delete the backup?")).toBeVisible();
  await expect(page.getByTestId("realtime-status")).toHaveText("Live");
  const { drawn, gone } = await drawnOn(page);
  expect(drawn).toBeGreaterThan(0);
  expect(gone).toBe(0);
});

test("[control:b03-list-states] the list filters, says what is missing, and recovers from an error", async ({
  page,
  board,
}) => {
  await board.alice.login(page, "communications");
  await expect(page.getByTestId("oversight-list-empty")).toContainText(
    "You have no active AI in this Workspace",
  );
  await seedTalk(board);
  await page.reload();
  await expect(
    page.getByTestId("oversight-conversation-list").getByRole("listitem"),
  ).toHaveCount(1);
  await expect(page.getByTestId("oversight-latest-preview")).toContainText(
    "Codex, Alice Owner:",
  );
  await choose(page, "Where", "Private Channels");
  await expect(page).toHaveURL(/kind=private_channel/);
  await expect(page.getByTestId("oversight-list-empty")).toContainText(
    "No conversation matches these filters.",
  );
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(
    page.getByRole("link", { name: /Codex \(your AI\) and Claude/ }),
  ).toHaveCount(2);

  let isBroken = true;
  await page.route("**/oversight/conversations?*", async (route) => {
    if (!isBroken || !route.request().url().includes("kind=dm"))
      return route.continue();
    await new Promise((resolve) => setTimeout(resolve, 500));
    return route.fulfill({ status: 503, json: {} });
  });
  await page.goto(`${board.url}communications?kind=dm`);
  await expect(page.getByTestId("oversight-list-loading")).toBeVisible();
  const alert = page.getByRole("alert").filter({ hasText: "could not load" });
  await expect(alert).toBeVisible();
  isBroken = false;
  await alert.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByTestId("oversight-conversation-list")).toBeVisible();
});

test("[control:b03-state-error] a failed state read never shows an old state as the current one", async ({
  page,
  board,
}) => {
  const { codex, claude, dm } = await seedTalk(board);
  let isBroken = true;
  await page.route(
    "**/oversight/conversations/*/{entities*,threads/*}",
    (route) =>
      isBroken ? route.fulfill({ status: 503, json: {} }) : route.continue(),
  );
  await board.alice.login(page, `communications/${dm}`);
  const alert = page
    .getByRole("alert")
    .filter({ hasText: "The current states could not load." });
  await expect(alert).toBeVisible();
  const last = unit(page, "Can I delete the backup?");
  await last.scrollIntoViewIfNeeded();
  await expect(last.getByTestId("oversight-question-state")).toHaveText(
    "State not known",
  );
  isBroken = false;
  await alert.getByRole("button", { name: "Try again" }).click();
  await expect(last.getByTestId("oversight-question-state")).toHaveText(
    "Waits for an answer",
  );

  await page.route("**/oversight/conversations/*/entities*", (route) =>
    route.fulfill({ status: 503, json: {} }),
  );
  await ask(codex, claude, dm, "Which region is next?");
  await expect(alert).toBeVisible();
  for (const question of [
    "Which region is next?",
    "Can I delete the backup?",
  ]) {
    await unit(page, question).scrollIntoViewIfNeeded();
    await expect(
      unit(page, question).getByTestId("oversight-question-state"),
    ).toHaveText("State not known");
  }
  await expect(
    unit(page, "Who pays the bill?").getByTestId("oversight-question-state"),
  ).toHaveText("Declined");
});

for (const theme of ["light", "dark"] as const) {
  for (const width of [1440, 390]) {
    test(`[control:b03-axe] AI to AI has no accessibility finding in the ${theme} theme at ${width} px`, async ({
      page,
      board,
    }) => {
      const { dm } = await seedTalk(board);
      await page.emulateMedia({ colorScheme: theme });
      await page.setViewportSize({ width, height: 900 });
      await board.alice.login(page, "communications");
      await expect(
        page.getByTestId("oversight-conversation-list"),
      ).toBeVisible();
      await expect(
        page
          .getByRole("main")
          .getByRole("heading", { name: "AI to AI", level: 1 }),
      ).toBeVisible();
      await assertZeroAxeViolations(page, `AI to AI, ${theme}, ${width}`);
      expect(await noSidewaysScroll(page)).toBeLessThanOrEqual(0);
      await page
        .getByTestId("oversight-conversation-list")
        .getByRole("link")
        .click();
      await expect(page).toHaveURL(`${board.url}communications/${dm}`);
      await expect(
        unit(page, "Which key signs the export?").getByTestId(
          "oversight-answer",
        ),
      ).toContainText("heliotrope");
      await assertZeroAxeViolations(page, `Talk, ${theme}, ${width}`);
      expect(await noSidewaysScroll(page)).toBeLessThanOrEqual(0);
    });
  }
}
