import { randomUUID } from "node:crypto";
import { expect, type Locator, type Page } from "@playwright/test";
import {
  assertZeroAxeViolations,
  field,
  test,
  webOrigin,
  type Board,
} from "./support/harness";

type Sender = Board["alice"];

async function seedMessages(
  { sql, id, general }: Board,
  sender: Sender,
  reader: Sender,
  texts: readonly string[],
  root: string | null = null,
): Promise<readonly string[]> {
  const ids = texts.map(() => randomUUID());
  await sql.begin(async (tx) => {
    const [conversation] = await tx<{ last: string }[]>`
      update public.conversations set last_sequence = last_sequence + ${texts.length}
      where id = ${general} returning (last_sequence - ${texts.length})::text as last`;
    const last = Number(conversation?.last);
    for (const [index, text] of texts.entries()) {
      const message = ids[index] ?? "";
      await tx`insert into public.messages
        (id, workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, blocks, thread_root_message_id)
        values (${message}, ${id}, ${general}, ${sender.id}, ${last + index + 1}, ${message}, ${"0".repeat(64)}, ${tx.json([{ type: "text", text }])}, ${root})`;
      await tx`insert into public.inbox_items (workspace_id, conversation_id, message_id, recipient_participant_id)
        values (${id}, ${general}, ${message}, ${reader.id})`;
    }
  });
  return ids;
}

const notes = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => `Board note ${from + i}`);

async function readPosition({ sql, general }: Board, person: Sender) {
  const [row] = await sql<{ position: string }[]>`
    select last_read_sequence::text as position from public.conversation_members
    where conversation_id = ${general} and participant_id = ${person.id}`;
  return Number(row?.position);
}

const feedOf = (page: Page) => page.getByTestId("message-feed");
const inFeed = (page: Page, text: string) =>
  feedOf(page).getByText(text, { exact: true });
const composerOf = (page: Page, name = "Message #general") =>
  page.getByRole("textbox", { name });
const topOf = async (item: Locator) => (await item.boundingBox())?.y ?? NaN;

async function waitForPlace(page: Page) {
  await expect(feedOf(page)).toHaveAttribute("data-place", "ready");
}

async function scrollFeed(page: Page, by: number) {
  await feedOf(page).evaluate((feed, distance) => {
    const viewport = feed.closest('[data-slot="scroll-area-viewport"]');
    if (viewport !== null) viewport.scrollTop += distance;
  }, by);
}

async function failSends(page: Page, count: number) {
  const bodies: { readonly key: string; readonly text: string }[] = [];
  let left = count;
  await page.route("**/api/workspaces/*/messages", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    const body: unknown = route.request().postDataJSON();
    bodies.push({
      key: field(body, "idempotencyKey"),
      text: JSON.stringify(body),
    });
    if (left > 0) {
      left -= 1;
      return route.abort("failed");
    }
    return route.continue();
  });
  return bodies;
}

test("[control:b04-e2e-open-unread] a chat opens at the first unread Message, also outside the loaded page, and reading to the end clears the badge", async ({
  board,
  page,
}) => {
  const { alice, bob } = board;
  await seedMessages(board, alice, bob, notes(1, 40));
  await board.sql`update public.inbox_items set read_at = now() where recipient_participant_id = ${bob.id}`;
  await board.sql`update public.conversation_members set last_read_sequence = 40 where participant_id = ${bob.id}`;
  await seedMessages(board, alice, bob, notes(41, 130));
  await bob.login(page);
  await waitForPlace(page);
  await expect(inFeed(page, "Board note 41")).toBeInViewport();
  await expect(page.getByTestId("feed-new-line")).toBeInViewport();
  await expect(inFeed(page, "Board note 40")).toBeInViewport();
  await expect(inFeed(page, "Board note 130")).not.toBeInViewport();
  expect(await topOf(page.getByTestId("feed-new-line"))).toBeLessThan(
    await topOf(inFeed(page, "Board note 41")),
  );
  await expect.poll(() => readPosition(board, bob)).toBeGreaterThanOrEqual(41);
  expect(await readPosition(board, bob)).toBeLessThan(130);
  await expect(async () => {
    await scrollFeed(page, 300);
    await page.waitForTimeout(350);
    await expect(inFeed(page, "Board note 130")).toBeInViewport({
      timeout: 1,
    });
  }).toPass({ timeout: 40_000, intervals: [0] });
  await expect.poll(() => readPosition(board, bob)).toBe(130);
  await expect(page.getByTestId("unread-badge")).toHaveCount(0);
  await expect(page.getByTestId("feed-new-line")).toHaveCount(1);
});

test("[control:b04-e2e-open-newest] a chat with no unread Message opens at the newest one", async ({
  board,
  page,
}) => {
  const { alice, bob } = board;
  await seedMessages(board, bob, alice, notes(1, 45));
  await bob.login(page);
  await waitForPlace(page);
  await expect(inFeed(page, "Board note 45")).toBeInViewport();
  await expect(page.getByTestId("feed-new-line")).toHaveCount(0);
  await expect(page.getByTestId("jump-to-newest")).toHaveCount(0);
});

test("[control:b04-e2e-unseen-reply] the position stops before an unseen reply with a Mention, until the person opens the Thread", async ({
  board,
  page,
}) => {
  const { alice, bob } = board;
  const root = await alice.message("Release plan");
  await alice.message("Please decide, @bob", board.general, root);
  await alice.message("Lunch is at noon");
  await bob.login(page);
  await waitForPlace(page);
  await expect(inFeed(page, "Lunch is at noon")).toBeInViewport();
  await expect.poll(() => readPosition(board, bob)).toBe(1);
  const notice = page.getByTestId("unread-notice");
  await expect(notice).toContainText("1 new reply in Threads");
  await expect(
    feedOf(page)
      .locator(`[data-message-id="${root}"]`)
      .getByTestId("unread-replies"),
  ).toHaveText("1 new");
  await page.waitForTimeout(1_000);
  expect(await readPosition(board, bob)).toBe(1);
  await notice.getByRole("button", { name: "Open Thread" }).click();
  const drawer = page.getByTestId("thread-drawer");
  await expect(drawer.getByTestId("feed-new-line")).toBeVisible();
  await expect.poll(() => readPosition(board, bob)).toBe(3);
  await expect(notice).toHaveCount(0);
  await expect(page.getByTestId("unread-badge")).toHaveCount(0);
});

test("[control:b04-e2e-mark-all] the button marks what the notice counts and leaves a later Message unread", async ({
  board,
  page,
}) => {
  const { alice, bob } = board;
  const root = await alice.message("Release plan");
  await alice.message("A reply in a closed Thread", board.general, root);
  await bob.login(page);
  await waitForPlace(page);
  await expect(page.getByTestId("unread-notice")).toContainText("1 new reply");
  await page.route("**/v1/realtime/events**", (route) => route.abort());
  await page.route("**/api/workspaces/*/shell?*", (route) => route.abort());
  await seedMessages(board, alice, bob, ["Another reply"], root);
  await page.getByTestId("mark-read-button").click();
  await expect.poll(() => readPosition(board, bob)).toBe(2);
});

test("[control:b04-e2e-hidden-tab] a hidden tab marks nothing as read, and the return marks what is in the view", async ({
  board,
  page,
}) => {
  const { alice, bob } = board;
  await page.addInitScript(() => {
    let state: DocumentVisibilityState = "visible";
    Object.defineProperty(document, "visibilityState", { get: () => state });
    window.addEventListener("test:visibility", (event) => {
      state = event instanceof CustomEvent ? event.detail : state;
      document.dispatchEvent(new Event("visibilitychange"));
    });
  });
  const show = (state: DocumentVisibilityState) =>
    page.evaluate(
      (detail) =>
        window.dispatchEvent(new CustomEvent("test:visibility", { detail })),
      state,
    );
  await seedMessages(board, bob, alice, ["Read before"]);
  await bob.login(page);
  await waitForPlace(page);
  await show("hidden");
  await alice.message("Arrived while away");
  await expect(inFeed(page, "Arrived while away")).toBeVisible();
  await expect(page.getByTestId("feed-new-line")).toHaveCount(1);
  await page.waitForTimeout(1_200);
  expect(await readPosition(board, bob)).toBeLessThan(2);
  await show("visible");
  await expect.poll(() => readPosition(board, bob)).toBe(2);
  await expect(page.getByTestId("feed-new-line")).toHaveCount(1);
});

test("[control:b04-e2e-covered] a Message behind an open dialog stays unread until the dialog closes", async ({
  board,
  page,
}) => {
  const { alice, bob } = board;
  await seedMessages(board, bob, alice, ["Read before"]);
  await bob.login(page);
  await waitForPlace(page);
  await page.keyboard.press("ControlOrMeta+k");
  await expect(page.getByRole("dialog")).toBeVisible();
  await alice.message("Behind the dialog");
  await expect(inFeed(page, "Behind the dialog")).toHaveCount(1);
  await page.waitForTimeout(1_500);
  expect(await readPosition(board, bob)).toBeLessThan(2);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect.poll(() => readPosition(board, bob)).toBe(2);
});

test("[control:b04-e2e-still] new Messages do not move the text that a person reads, and a button goes to the newest one", async ({
  board,
  page,
}) => {
  const { alice, bob } = board;
  await seedMessages(board, bob, alice, notes(1, 180));
  await bob.login(page);
  await waitForPlace(page);
  await scrollFeed(page, -900);
  const jump = page.getByTestId("jump-to-newest");
  await expect(jump).toHaveText("Newest Message");
  const anchor = inFeed(page, "Board note 160");
  await expect(anchor).toBeInViewport();
  const before = await topOf(anchor);
  await alice.message("First arrival");
  await alice.message("Second arrival");
  await expect(jump).toHaveText("Newest (2 new)");
  expect(Math.abs((await topOf(anchor)) - before)).toBeLessThan(2);
  await expect(page.getByTestId("message-item")).toHaveCount(52);
  await scrollFeed(page, -20_000);
  const oldest = page.getByTestId("message-item").first();
  const oldestId = (await oldest.getAttribute("data-message-id")) ?? "";
  const held = feedOf(page).locator(`[data-message-id="${oldestId}"]`);
  const heldAt = await topOf(held);
  await page.getByRole("button", { name: "Load older threads" }).click();
  await expect(oldest).not.toHaveAttribute("data-message-id", oldestId);
  expect(Math.abs((await topOf(held)) - heldAt)).toBeLessThan(2);
  await alice.message("Third arrival");
  await expect(jump).toHaveText("Newest (3 new)");
  expect(Math.abs((await topOf(held)) - heldAt)).toBeLessThan(2);
  await jump.click();
  await expect(inFeed(page, "Third arrival")).toBeInViewport();
  await expect(jump).toHaveCount(0);
  await expect.poll(() => readPosition(board, bob)).toBe(183);
  await alice.message("Follows at the end");
  await expect(inFeed(page, "Follows at the end")).toBeInViewport();
});

test("[control:b04-e2e-composer-size] the empty composer area is 100 px or less at both widths, and it grows with the text", async ({
  board,
  page,
}) => {
  await board.bob.login(page);
  const area = page.getByTestId("composer-area");
  const heightOf = async () => (await area.boundingBox())?.height ?? NaN;
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(composerOf(page)).toBeVisible();
    await expect.poll(heightOf).toBeGreaterThan(40);
    expect(await heightOf()).toBeLessThanOrEqual(100);
  }
  const empty = await heightOf();
  await composerOf(page).fill("one\ntwo\nthree\nfour");
  await expect.poll(heightOf).toBeGreaterThan(empty + 40);
  await composerOf(page).fill(notes(1, 80).join("\n"));
  await expect.poll(heightOf).toBeLessThan(400);
  await composerOf(page).fill("");
  await expect.poll(heightOf).toBe(empty);
});

test("[control:b04-e2e-send-key] Enter sends, Shift+Enter adds a line, a composition and an open Mention menu keep Enter, and the setting stays after a reload", async ({
  board,
  page,
}) => {
  await board.bob.login(page);
  const composer = composerOf(page);
  await composer.click();
  await page.keyboard.type("Line one");
  await page.keyboard.press("Shift+Enter");
  await page.keyboard.type("Line two");
  await expect(composer).toHaveValue("Line one\nLine two");
  const session = await page.context().newCDPSession(page);
  await session.send("Input.imeSetComposition", {
    text: "かな",
    selectionStart: 2,
    selectionEnd: 2,
  });
  await composer.dispatchEvent("keydown", {
    key: "Enter",
    keyCode: 229,
    isComposing: true,
    bubbles: true,
  });
  await expect(composer).toHaveValue("Line one\nLine twoかな");
  await session.send("Input.insertText", { text: "かな" });
  await page.keyboard.press("Enter");
  await expect(composer).toHaveValue("");
  await expect(composer).toBeFocused();
  await expect(feedOf(page).getByText("Line twoかな")).toBeVisible();

  await page.keyboard.type("Hello @ali");
  await expect(page.getByRole("option", { name: /@alice/ })).toBeVisible();
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(composer).toHaveValue("Hello @alice ");
  await page.keyboard.press("Enter");
  await expect(feedOf(page).getByTestId("mention-link")).toHaveText("@alice");

  await page.getByRole("button", { name: "Account menu" }).click();
  await page
    .getByRole("menuitemradio", { name: "Cmd or Ctrl + Enter" })
    .click();
  await page.keyboard.press("Escape");
  await page.reload();
  await composer.click();
  await page.keyboard.type("Second key");
  await expect(page.getByTestId("composer-area")).toContainText(
    "+Enter sends. Enter adds a line.",
  );
  await page.keyboard.press("Enter");
  await expect(composer).toHaveValue("Second key\n");
  await page.keyboard.press("Control+Enter");
  await expect(composer).toHaveValue("");
  await expect(inFeed(page, "Second key")).toBeVisible();
});

test("[control:b04-e2e-early-text] text that a person writes before the scripts are ready stays and can be sent", async ({
  board,
  page,
}) => {
  await board.bob.login(page);
  const scripts = Promise.withResolvers<void>();
  await page.route("**/_next/static/**/*.js*", async (route) => {
    await scripts.promise;
    await route.continue();
  });
  await page.reload({ waitUntil: "commit" });
  const composer = composerOf(page);
  await composer.fill("Written early");
  scripts.resolve();
  await expect(page.getByTestId("realtime-status")).toHaveText("Live");
  await expect(composer).toHaveValue("Written early");
  await composer.press("Enter");
  await expect(inFeed(page, "Written early")).toBeVisible();
});

test("[control:b04-e2e-failed-send] failed sends stay at their place, the composer works, and one retry sends them in order with the same keys", async ({
  board,
  page,
}) => {
  const { bob, sql, general } = board;
  await bob.login(page);
  const bodies = await failSends(page, 2);
  const composer = composerOf(page);
  for (const text of ["First text", "Second text"]) {
    await composer.fill(text);
    await composer.press("Enter");
    await expect(
      page.getByTestId("unsent-message").filter({ hasText: text }),
    ).toHaveAttribute("data-status", "failed");
    await expect(composer).toBeEnabled();
  }
  await composer.fill("Third text");
  await composer.press("Enter");
  await expect(
    page.getByTestId("message-item").filter({ hasText: "Third text" }),
  ).toBeVisible();
  const unsent = page.getByTestId("unsent-message");
  await expect(unsent).toHaveCount(2);
  expect(await topOf(unsent.nth(1))).toBeLessThan(
    await topOf(inFeed(page, "Third text")),
  );
  await unsent.nth(1).getByRole("button", { name: "Retry 2 in order" }).click();
  await expect(unsent).toHaveCount(0);
  await expect(page.getByTestId("message-item")).toHaveCount(3);
  const stored = await sql<{ text: string }[]>`
    select blocks -> 0 ->> 'text' as text from public.messages
    where conversation_id = ${general} order by sequence`;
  expect(stored.map((row) => row.text)).toEqual([
    "Third text",
    "First text",
    "Second text",
  ]);
  const keysOf = (text: string) =>
    new Set(
      bodies.filter((body) => body.text.includes(text)).map((body) => body.key),
    );
  expect(bodies).toHaveLength(5);
  expect(keysOf("First text").size).toBe(1);
  expect(keysOf("Second text").size).toBe(1);
});

test("[control:b04-e2e-lost-answer] a send that arrived without an answer gives one Message after Retry, and Delete removes a failed text", async ({
  board,
  page,
}) => {
  const { bob, sql, general } = board;
  await bob.login(page);
  let isLost = true;
  await page.route("**/api/workspaces/*/messages", async (route) => {
    if (route.request().method() !== "POST" || !isLost) return route.continue();
    isLost = false;
    await route.fetch();
    return route.abort("failed");
  });
  const composer = composerOf(page);
  await composer.fill("Arrived once");
  await composer.press("Enter");
  const unsent = page.getByTestId("unsent-message");
  await unsent.getByRole("button", { name: "Retry" }).click();
  await expect(unsent).toHaveCount(0);
  const [count] = await sql<{ count: string }[]>`
    select count(*)::text as count from public.messages where conversation_id = ${general}`;
  expect(count?.count).toBe("1");

  await page.route("**/api/workspaces/*/messages", (route) =>
    route.request().method() === "POST"
      ? route.abort("failed")
      : route.continue(),
  );
  await composer.fill("Never mind");
  await composer.press("Enter");
  await unsent.getByRole("button", { name: "Delete" }).click();
  await expect(unsent).toHaveCount(0);
  await expect(composer).toBeFocused();
});

test("[control:b04-e2e-failed-elsewhere] a send that fails after the person left shows a message that opens its Conversation", async ({
  board,
  page,
}) => {
  await board.alice.login(page);
  const answer = Promise.withResolvers<void>();
  await page.route("**/api/workspaces/*/messages", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    await answer.promise;
    return route.abort("failed");
  });
  await composerOf(page).fill("Left behind");
  await composerOf(page).press("Enter");
  await page.getByRole("link", { name: /^vault/i }).click();
  await expect(composerOf(page, "Message #vault")).toBeVisible();
  answer.resolve();
  const notice = page.getByText(
    "Nech does not know if your message to #general arrived",
  );
  await expect(notice).toBeVisible();
  await assertZeroAxeViolations(page, "failed send in another Conversation");
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await expect(page.getByTestId("unsent-message")).toContainText("Left behind");
  await expect(notice).toHaveCount(0);
});

test("[control:b04-e2e-return] a quick return shows the New line above what arrived, and a visit to another tab returns to the newest Message", async ({
  board,
  page,
}) => {
  const { alice, bob, sql, general, id } = board;
  await sql`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
    values (${id}, ${board.vault}, ${bob.id}, 'member')`;
  await seedMessages(board, alice, bob, notes(1, 30));
  await bob.login(page);
  await waitForPlace(page);
  await page.getByTestId("jump-to-newest").click();
  await page.getByTestId("mark-read-button").click();
  await expect.poll(() => readPosition(board, bob)).toBe(30);
  await expect(page.getByTestId("unread-notice")).toHaveCount(0);
  await page.getByRole("tab", { name: "Knowledge" }).click();
  await expect(feedOf(page)).toHaveCount(0);
  await page.getByRole("tab", { name: "Threads" }).click();
  await waitForPlace(page);
  await expect(inFeed(page, "Board note 30")).toBeInViewport();
  await page.getByRole("link", { name: /^vault/i }).click();
  await expect(composerOf(page, "Message #vault")).toBeVisible();
  await alice.message("While away one", general);
  await alice.message("While away two", general);
  await page.getByRole("link", { name: /^general/i }).click();
  await expect(inFeed(page, "While away two")).toBeInViewport();
  const line = page.getByTestId("feed-new-line");
  await expect(line).toHaveCount(1);
  await expect
    .poll(
      async () =>
        (await topOf(line)) - (await topOf(inFeed(page, "While away one"))),
    )
    .toBeLessThan(0);
  expect(await topOf(line)).toBeGreaterThan(
    await topOf(inFeed(page, "Board note 30")),
  );
});

test("[control:b04-e2e-return-early] a person who leaves before the position is saved returns to the newest Message, with no old New line", async ({
  board,
  page,
}) => {
  const { alice, bob, sql, general, id } = board;
  await sql`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
    values (${id}, ${board.vault}, ${bob.id}, 'member')`;
  await seedMessages(board, alice, bob, notes(1, 30));
  await sql`update public.inbox_items set read_at = now() where recipient_participant_id = ${bob.id}`;
  await sql`update public.conversation_members set last_read_sequence = 30 where participant_id = ${bob.id} and conversation_id = ${general}`;
  await alice.message("Read at once", general);
  const gate = Promise.withResolvers<void>();
  const isSaving = Promise.withResolvers<void>();
  await page.route("**/conversations/read", async (route) => {
    isSaving.resolve();
    await gate.promise;
    await route.continue();
  });
  await bob.login(page);
  await expect(page.getByTestId("feed-new-line")).toHaveCount(1);
  await isSaving.promise;
  await page.getByRole("link", { name: /^vault/i }).click();
  await expect(composerOf(page, "Message #vault")).toBeVisible();
  gate.resolve();
  await expect.poll(() => readPosition(board, bob)).toBe(31);
  await page.getByRole("link", { name: /^general/i }).click();
  await waitForPlace(page);
  await expect(inFeed(page, "Read at once")).toBeInViewport();
  await expect(page.getByTestId("feed-new-line")).toHaveCount(0);

  await page.getByRole("tab", { name: "Knowledge" }).click();
  await expect(feedOf(page)).toHaveCount(0);
  await alice.message("Behind the tab", general);
  await expect(page.getByTestId("unread-badge")).toHaveText("1");
  await page.getByRole("tab", { name: "Threads" }).click();
  await expect(inFeed(page, "Behind the tab")).toBeInViewport();
  await expect(page.getByTestId("feed-new-line")).toHaveCount(1);
});

test("[control:b04-e2e-return-before-read] a Message that came behind another tab gets the New line, also when its read ends after the return", async ({
  board,
  page,
}) => {
  const { alice, bob } = board;
  await seedMessages(board, bob, alice, ["Read before"]);
  const gate = Promise.withResolvers<void>();
  let isHeld = false;
  await page.route("**/shell?*strict=1*", async (route) => {
    const response = await route.fetch();
    if (isHeld) await gate.promise;
    await route.fulfill({ response }).catch(() => undefined);
  });
  await bob.login(page);
  await waitForPlace(page);
  await expect(page.getByTestId("feed-new-line")).toHaveCount(0);
  await page.getByRole("tab", { name: "Knowledge" }).click();
  await expect(feedOf(page)).toHaveCount(0);
  isHeld = true;
  await alice.message("Behind the tab");
  await expect(page.getByTestId("unread-badge")).toHaveText("1");
  await page.getByRole("tab", { name: "Threads" }).click();
  await expect(inFeed(page, "Read before")).toBeInViewport();
  await expect(inFeed(page, "Behind the tab")).toHaveCount(0);
  gate.resolve();
  await expect(inFeed(page, "Behind the tab")).toBeInViewport();
  await expect(page.getByTestId("feed-new-line")).toHaveCount(1);
});

for (const read of ["slow", "failed"] as const) {
  test(`[control:b04-e2e-line-stays] after a return with a ${read} read, the New line stays above the first unread Message while the person reads`, async ({
    board,
    page,
  }) => {
    const { alice, bob } = board;
    await seedMessages(board, bob, alice, ["Read before"]);
    await bob.login(page);
    await waitForPlace(page);
    await page.getByRole("tab", { name: "Knowledge" }).click();
    await expect(feedOf(page)).toHaveCount(0);
    await seedMessages(board, alice, bob, notes(1, 39));
    const known = page.waitForResponse(
      async (response) =>
        response.url().includes("strict=1") &&
        (await response.text()).includes("Board note 40"),
    );
    await alice.message("Board note 40");
    await known;
    const gate = Promise.withResolvers<void>();
    let reads = 0;
    await page.route("**/shell?*strict=1*", async (route) => {
      reads += 1;
      if (read === "failed") return route.abort("failed");
      await gate.promise;
      await route.continue().catch(() => undefined);
    });
    await page.getByRole("tab", { name: "Threads" }).click();
    await expect.poll(() => reads).toBeGreaterThan(0);
    const line = page.getByTestId("feed-new-line");
    const expectLineAboveFirst = async () => {
      const top = await topOf(line);
      expect(top).toBeGreaterThan(await topOf(inFeed(page, "Read before")));
      expect(top).toBeLessThan(await topOf(inFeed(page, "Board note 1")));
    };
    await expectLineAboveFirst();
    await expect.poll(() => readPosition(board, bob)).toBeGreaterThan(2);
    await scrollFeed(page, 300);
    await page.waitForTimeout(1_500);
    await expectLineAboveFirst();
    gate.resolve();
    await page.waitForTimeout(1_000);
    await expectLineAboveFirst();
  });
}

test("[control:b04-e2e-second-return] each return starts a read, also when the read of the last return failed", async ({
  board,
  page,
}) => {
  const { alice, bob } = board;
  await seedMessages(board, bob, alice, ["Read before"]);
  await bob.login(page);
  await waitForPlace(page);
  await page.waitForTimeout(1_000);
  let reads = 0;
  await page.route("**/shell?*strict=1*", (route) => {
    reads += 1;
    return route.abort("failed");
  });
  for (const expected of [1, 2]) {
    await page.getByRole("tab", { name: "Knowledge" }).click();
    await expect(feedOf(page)).toHaveCount(0);
    await page.getByRole("tab", { name: "Threads" }).click();
    await expect.poll(() => reads).toBe(expected);
  }
});

test("[control:b04-e2e-failed-refresh] a return with a failed refresh keeps the newer page of the server", async ({
  board,
  page,
}) => {
  const { alice, bob, sql, general, id } = board;
  await sql`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
    values (${id}, ${board.vault}, ${bob.id}, 'member')`;
  await alice.message("Before", general);
  await bob.login(page);
  await expect.poll(() => readPosition(board, bob)).toBe(1);
  await page.getByRole("link", { name: /^vault/i }).click();
  await expect(composerOf(page, "Message #vault")).toBeVisible();
  await alice.message("While away", general);
  await expect(page.getByTestId("unread-badge")).toHaveText("1");
  let failed = 0;
  await page.route("**/api/workspaces/*/shell?*", (route) => {
    failed += 1;
    return route.abort("failed");
  });
  await page.getByRole("link", { name: /^general/i }).click();
  await expect(inFeed(page, "While away")).toBeVisible();
  await expect.poll(() => failed).toBeGreaterThan(0);
  await expect(page.getByText("Unable to refresh conversation")).toBeVisible();
  await expect(inFeed(page, "While away")).toBeVisible();
});

test("[control:b04-e2e-release] at the end of a long unread chat, the loaded pages go away and an edit loads no page again", async ({
  board,
  page,
}) => {
  const { alice, bob } = board;
  const [first = ""] = await seedMessages(board, alice, bob, notes(1, 140));
  await bob.login(page);
  await waitForPlace(page);
  await expect(inFeed(page, "Board note 1")).toBeInViewport();
  await page.getByTestId("jump-to-newest").click();
  await expect(page.getByTestId("message-item")).toHaveCount(50);
  await expect(inFeed(page, "Board note 140")).toBeInViewport();
  const pages: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("beforeSequence=")) pages.push(request.url());
  });
  await alice.message("A reply", board.general, first);
  await expect(page.getByTestId("unread-notice")).toBeVisible();
  await page.waitForTimeout(1_500);
  expect(pages).toEqual([]);
  await page
    .getByTestId("unread-notice")
    .getByRole("button", { name: "Go to the first" })
    .click();
  await expect(inFeed(page, "Board note 140")).not.toBeInViewport();
});

test("[control:b04-e2e-seek-again] after a page that did not load, the bar still goes to the first unread Message", async ({
  board,
  page,
}) => {
  const { alice, bob } = board;
  await seedMessages(board, alice, bob, notes(1, 140));
  let isBroken = true;
  await page.route("**/api/workspaces/*/messages?*", (route) =>
    isBroken ? route.abort("failed") : route.continue(),
  );
  await bob.login(page);
  await waitForPlace(page);
  const notice = page.getByTestId("unread-notice");
  await expect(notice).toContainText("90 unread Messages are above");
  isBroken = false;
  await notice.getByRole("button", { name: "Go to the first" }).click();
  await expect(inFeed(page, "Board note 1")).toBeInViewport();
});

test("[control:b04-e2e-drafts] a draft and a failed text stay in their Conversation, also after a change of Workspace", async ({
  board,
  page,
}) => {
  const { alice, sql } = board;
  const second = randomUUID();
  const secondSlug = `second-${second.slice(0, 8)}`;
  const secondChannel = randomUUID();
  const twin = randomUUID();
  await sql`insert into public.workspaces (id, slug, name) values (${second}, ${secondSlug}, 'Second')`;
  await sql`insert into public.participants (id, workspace_id, kind, role, user_id, display_name, handle)
    values (${twin}, ${second}, 'human', 'owner', ${alice.user}, 'Alice Owner', 'alice')`;
  await sql`insert into public.conversations (id, workspace_id, kind) values (${secondChannel}, ${second}, 'public_channel')`;
  await sql`insert into public.channels (conversation_id, workspace_id, slug, name) values (${secondChannel}, ${second}, 'general', 'General')`;
  await sql`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values (${second}, ${secondChannel}, ${twin}, 'owner')`;

  await alice.login(page);
  await failSends(page, 1);
  await composerOf(page).fill("Failed here");
  await composerOf(page).press("Enter");
  await expect(page.getByTestId("unsent-message")).toHaveCount(1);
  await composerOf(page).fill("Half a thought");
  await page.getByRole("link", { name: /^vault/i }).click();
  await expect(composerOf(page, "Message #vault")).toHaveValue("");
  await expect(page.getByTestId("unsent-message")).toHaveCount(0);

  await page.getByTestId("workspace-menu-trigger").first().click();
  await page.getByRole("menuitem", { name: /Second/ }).click();
  await page.waitForURL((url) => url.pathname.startsWith(`/w/${secondSlug}`));
  await page
    .getByRole("link", { name: /^general/i })
    .first()
    .click();
  await expect(composerOf(page)).toHaveValue("");
  await expect(page.getByTestId("unsent-message")).toHaveCount(0);
  await page.getByTestId("workspace-menu-trigger").first().click();
  await page.getByRole("menuitem", { name: /Board/ }).click();
  await page.waitForURL((url) => url.pathname.startsWith(`/w/${board.slug}`));
  await page
    .getByRole("link", { name: /^general/i })
    .first()
    .click();
  await expect(composerOf(page)).toHaveValue("Half a thought");
  await expect(page.getByTestId("unsent-message")).toContainText("Failed here");
});

test.describe("on a phone", () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });

  test("[control:b04-e2e-menu-line] Enter adds a line while the Mention menu has no match", async ({
    board,
    page,
  }) => {
    await board.bob.login(page);
    const composer = composerOf(page);
    await composer.tap();
    await page.keyboard.type("Mail @nobody");
    await expect(page.getByText("No matching members")).toBeVisible();
    await page.keyboard.press("Enter");
    await page.keyboard.type("Next");
    await expect(composer).toHaveValue("Mail @nobody\nNext");
  });

  test("[control:b04-e2e-phone] the chat keeps its place, Enter adds a line, and the field stays in view with the screen keyboard open", async ({
    board,
    page,
  }) => {
    const { alice, bob } = board;
    await seedMessages(board, alice, bob, notes(1, 60));
    await page.goto(
      `${webOrigin}/login?next=${encodeURIComponent(`/w/${board.slug}/channels/general`)}`,
    );
    await page.getByLabel("Email").fill(bob.email);
    await page.getByLabel("Password").fill(bob.password);
    await page.getByRole("button", { name: "Sign in" }).click();
    await waitForPlace(page);
    await expect(inFeed(page, "Board note 1")).toBeInViewport();
    const composer = composerOf(page);
    await expect(composer).toBeInViewport();
    await composer.tap();
    await page.setViewportSize({ width: 390, height: 430 });
    await expect(composer).toBeInViewport({ ratio: 1 });
    await expect(
      page.getByRole("button", { name: "Send message" }),
    ).toBeInViewport({ ratio: 1 });
    await expect(inFeed(page, "Board note 1")).toBeInViewport();
    const answer = Promise.withResolvers<void>();
    await page.route("**/api/workspaces/*/messages", async (route) => {
      if (route.request().method() === "POST") await answer.promise;
      await route.continue();
    });
    await page.keyboard.type("One");
    await page.keyboard.press("Enter");
    await page.keyboard.type("Two");
    await expect(composer).toHaveValue("One\nTwo");
    await page.getByRole("button", { name: "Send message" }).tap();
    await expect(composer).toHaveValue("");
    await expect(composer).toBeFocused();
    await expect(feedOf(page).getByText("Two")).toBeInViewport();
    await expect(page.getByTestId("unread-notice")).toBeVisible();
    answer.resolve();
    await expect(
      feedOf(page).locator("[data-message-id]", { hasText: "Two" }),
    ).toBeInViewport();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
  });
});

async function readAll({ sql, general }: Board, person: Sender) {
  await sql`update public.inbox_items set read_at = now() where recipient_participant_id = ${person.id}`;
  await sql`update public.conversation_members set last_read_sequence =
    (select last_sequence from public.conversations where id = ${general})
    where conversation_id = ${general} and participant_id = ${person.id}`;
}

test("[control:b04-e2e-audit-scroll] on a phone, Load more of the Channel Audit comes into the view", async ({
  board,
  page,
}) => {
  const { alice, sql, id, general } = board;
  await sql`insert into public.audit_events (workspace_id, actor_participant_id, event_type, entity_type, entity_id, metadata)
    select ${id}, ${alice.id}, 'channel.updated', 'conversation', ${general}, ${sql.json({ conversation_id: general })}
    from generate_series(1, 25)`;
  await alice.login(page, "channels/general?view=audit");
  await page.setViewportSize({ width: 390, height: 844 });
  const more = page.getByRole("button", { name: "Load more" });
  await expect(more).toBeVisible();
  const panel = page.getByRole("tabpanel", { name: "Channel Audit" });
  await panel.hover();
  await page.mouse.wheel(0, 5_000);
  await expect(more).toBeInViewport({ ratio: 1 });
});

for (const state of ["visible", "hidden"] as const) {
  test(`[control:b04-e2e-gap] in a ${state} tab, more than one page of new Messages at once leaves no gap and keeps the old text`, async ({
    board,
    page,
  }) => {
    const { alice, bob } = board;
    await page.addInitScript(() => {
      let tab: DocumentVisibilityState = "visible";
      Object.defineProperty(document, "visibilityState", { get: () => tab });
      window.addEventListener("test:visibility", (event) => {
        tab = event instanceof CustomEvent ? event.detail : tab;
        document.dispatchEvent(new Event("visibilitychange"));
      });
    });
    await seedMessages(board, alice, bob, notes(1, 60));
    await readAll(board, bob);
    await bob.login(page);
    await waitForPlace(page);
    await expect(inFeed(page, "Board note 60")).toBeInViewport();
    await page.evaluate(
      (detail) =>
        window.dispatchEvent(new CustomEvent("test:visibility", { detail })),
      state,
    );
    await seedMessages(board, alice, bob, notes(61, 180));
    await alice.message("Board note 181");
    await expect(inFeed(page, "Board note 181")).toHaveCount(1);
    for (const text of ["Board note 60", "Board note 61", "Board note 120"])
      await expect(inFeed(page, text)).toHaveCount(1);
    await expect(
      inFeed(page, state === "visible" ? "Board note 61" : "Board note 60"),
    ).toBeInViewport();
  });
}

test("[control:b04-e2e-focus-view] at the end of the feed, a long Message that opens under the focus keeps the focused button in the view", async ({
  board,
  page,
}) => {
  const { alice, bob } = board;
  const long = [
    ...notes(1, 5),
    "```ts",
    "const answer = 42;",
    "```",
    ...notes(6, 40),
  ].join("\n\n");
  await seedMessages(board, bob, alice, [
    ...notes(100, 112),
    long,
    "Short end",
  ]);
  await bob.login(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await waitForPlace(page);
  await expect(inFeed(page, "Short end")).toBeInViewport();
  const copy = page.getByTestId("copy-code-button");
  const more = page.getByRole("button", { name: "Show more" });
  await more.focus();
  await page.keyboard.press("Shift+Tab");
  await expect(copy).toBeFocused();
  await expect(page.getByRole("button", { name: "Show less" })).toHaveCount(1);
  await page.waitForTimeout(500);
  await expect(copy).toBeInViewport({ ratio: 1 });
  await page.getByRole("button", { name: "Show less" }).press("Enter");
  await expect(more).toHaveCount(1);
  await page.waitForTimeout(300);
  await page.getByTestId("message-feed").evaluate((feed) => {
    const viewport = feed.closest('[data-slot="scroll-area-viewport"]');
    if (viewport !== null) viewport.scrollTop = viewport.scrollHeight;
  });
  await alice.message("New at the end");
  await expect(inFeed(page, "New at the end")).toBeInViewport();
});

for (const change of ["thread-panel", "reply-bar"] as const) {
  test(`[control:b04-e2e-follow-focus] with the focus on a button at the end, the feed follows a new Message after a ${change} changes the height`, async ({
    board,
    page,
  }) => {
    const { alice, bob } = board;
    const wide = "This sentence wraps when the Thread panel opens. ".repeat(3);
    const ids = await seedMessages(board, bob, alice, [
      ...notes(1, 30),
      `${wide}One`,
      `${wide}Two`,
      "Last note",
    ]);
    await bob.login(page);
    await waitForPlace(page);
    await expect(inFeed(page, "Last note")).toBeInViewport();
    const reply = feedOf(page)
      .locator(`[data-message-id="${ids.at(-1)}"]`)
      .getByRole("button", { name: "Reply in thread" });
    const heightOf = () =>
      feedOf(page).evaluate((feed) => feed.getBoundingClientRect().height);
    const before = await heightOf();
    if (change === "thread-panel") {
      await reply.click();
      await expect(page.getByTestId("thread-drawer")).toBeVisible();
    } else {
      await reply.focus();
      await alice.message("First reply", board.general, ids.at(-2));
      await expect(feedOf(page).getByTestId("latest-reply")).toHaveCount(1);
    }
    await expect.poll(heightOf).toBeGreaterThan(before + 24);
    await page.waitForTimeout(300);
    await alice.message("Arrives at the end");
    await expect(inFeed(page, "Arrives at the end")).toBeInViewport();
  });
}

test("[control:b04-e2e-next-thread] a long Thread opens at its root after a short one, and the bar opens the same reply again", async ({
  board,
  page,
}) => {
  const { alice, bob } = board;
  const short = await alice.message("Short root");
  await seedMessages(board, alice, bob, ["Short reply"], short);
  const long = await alice.message("Long root");
  await seedMessages(board, alice, bob, notes(1, 40), long);
  await readAll(board, bob);
  await bob.login(page);
  await waitForPlace(page);
  const drawer = page.getByTestId("thread-drawer");
  const open = (root: string) =>
    feedOf(page)
      .locator(`[data-message-id="${root}"]`)
      .getByRole("button", { name: /\d+ repl(y|ies)/ })
      .click();
  await open(short);
  await expect(drawer.getByText("Short reply")).toBeInViewport();
  await page.waitForTimeout(500);
  await open(long);
  await expect(drawer.getByText("Board note 40", { exact: true })).toHaveCount(
    1,
  );
  await expect(drawer.getByText("Long root")).toBeInViewport();
});

test("[control:b04-e2e-same-reply] Open Thread shows the unread reply again after the person scrolled away", async ({
  board,
  page,
}) => {
  const { alice, bob } = board;
  const root = await alice.message("Release plan");
  await seedMessages(board, alice, bob, notes(1, 20), root);
  await readAll(board, bob);
  const tall = notes(100, 160).join("\n");
  await seedMessages(board, alice, bob, [tall], root);
  await bob.login(page);
  await page.setViewportSize({ width: 1280, height: 520 });
  await waitForPlace(page);
  const openThread = page.getByRole("button", { name: "Open Thread" });
  await openThread.click();
  const drawer = page.getByTestId("thread-drawer");
  const reply = drawer.getByText("Board note 100");
  await expect(reply).toBeInViewport();
  await page.waitForTimeout(500);
  await drawer
    .locator('[data-slot="scroll-area-viewport"]')
    .evaluate((viewport) => {
      viewport.scrollTop = 0;
    });
  await expect(reply).not.toBeInViewport();
  await openThread.click();
  await expect(reply).toBeInViewport();
});

test("[control:b04-e2e-bar-focus] the focus moves to the text when the bar goes away", async ({
  board,
  page,
}) => {
  const { alice, bob } = board;
  await seedMessages(board, alice, bob, notes(1, 45));
  await bob.login(page);
  await waitForPlace(page);
  await page.getByTestId("jump-to-newest").click();
  const notice = page.getByTestId("unread-notice");
  await notice.getByRole("button", { name: "Go to the first" }).press("Enter");
  await expect(notice).toHaveCount(0);
  const isFocusAround = (testId: string) =>
    page.getByTestId(testId).evaluate((content) => {
      const active = document.activeElement;
      return (
        active !== document.body &&
        (active?.contains(content) === true || content.contains(active))
      );
    });
  await expect.poll(() => isFocusAround("message-feed")).toBe(true);
  await readAll(board, bob);
  const root = await alice.message("Release plan");
  await alice.message("New reply", board.general, root);
  await notice.getByRole("button", { name: "Open Thread" }).press("Enter");
  await expect(page.getByTestId("thread-drawer")).toBeVisible();
  await expect(notice).toHaveCount(0);
  await expect.poll(() => isFocusAround("thread-drawer")).toBe(true);
});

test("[control:b04-e2e-save-retry] when a save and a later Mark all both fail, the app saves the read position again", async ({
  board,
  page,
}) => {
  const { alice, bob } = board;
  const root = await alice.message("Release plan");
  await alice.message("Unseen reply", board.general, root);
  const gate = Promise.withResolvers<void>();
  let held = 0;
  await page.route("**/conversations/read", async (route) => {
    if (held >= 2) return route.continue();
    held += 1;
    await gate.promise;
    return route.abort("failed");
  });
  await bob.login(page);
  await expect.poll(() => held).toBe(1);
  await page.getByTestId("mark-read-button").click();
  await expect.poll(() => held).toBe(2);
  gate.resolve();
  await expect(page.getByTestId("unread-notice")).toContainText(
    "Network error",
  );
  expect(await readPosition(board, bob)).toBe(0);
  await expect
    .poll(() => readPosition(board, bob), { timeout: 20_000 })
    .toBe(1);
});

test("[control:b04-e2e-many-files] with 50 files on a small phone, the list scrolls and the field and Send stay in view", async ({
  board,
  page,
}) => {
  const artefacts = Array.from({ length: 50 }, (_, index) => {
    const facts = {
      revokedAt: null,
      revokedByParticipantId: null,
      revokeReason: null,
      createdAt: "2026-12-24T10:00:00.000Z",
      updatedAt: "2026-12-24T10:00:00.000Z",
    };
    const artefactId = randomUUID();
    return {
      ...facts,
      id: artefactId,
      conversationId: board.general,
      requestId: null,
      sourceMessageId: null,
      title: `Report ${index}`,
      description: null,
      latestVersionNumber: 1,
      createdByParticipantId: board.alice.id,
      isRestricted: false,
      latestVersion: {
        ...facts,
        id: randomUUID(),
        artefactId,
        versionNumber: 1,
        filename: `quarterly-report-${index}.txt`,
        declaredMimeType: "text/plain",
        detectedMimeType: "text/plain",
        sizeBytes: 10,
        sha256: "0".repeat(64),
        scanStatus: "clean",
        scanEngine: null,
        scanVerdict: null,
        scannedAt: null,
        uploadedByParticipantId: board.alice.id,
      },
    };
  });
  await page.route("**/api/workspaces/*/artefacts?*", (route) =>
    route.fulfill({ json: { hasMore: false, nextCursor: null, artefacts } }),
  );
  await board.bob.login(page);
  await page.setViewportSize({ width: 390, height: 430 });
  await page.getByRole("button", { name: "Attach files" }).click();
  await page.getByRole("menuitem", { name: "From this chat" }).click();
  await expect(page.getByTestId("attach-artefact-chip")).toHaveCount(50);
  await expect(composerOf(page)).toBeInViewport({ ratio: 1 });
  await expect(
    page.getByRole("button", { name: "Send message" }),
  ).toBeInViewport({ ratio: 1 });
  await page.getByTestId("attach-artefact-chip").last().click();
  await expect(page.getByTestId("attach-artefact-chip").last()).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await assertZeroAxeViolations(page, "50 files on a small phone");
});

for (const theme of ["light", "dark"] as const) {
  for (const width of [1440, 390]) {
    test(`[control:b04-e2e-axe] the chat has no accessibility finding in the ${theme} theme at ${width} px`, async ({
      board,
      page,
    }) => {
      const { alice, bob } = board;
      await page.emulateMedia({ colorScheme: theme });
      const [root = ""] = await seedMessages(board, alice, bob, notes(1, 30));
      await seedMessages(board, alice, bob, ["Unread reply"], root);
      await bob.login(page);
      await page.setViewportSize({ width, height: 844 });
      await waitForPlace(page);
      await failSends(page, 1);
      await expect(page.getByTestId("feed-new-line")).toBeVisible();
      await expect(page.getByTestId("jump-to-newest")).toBeVisible();
      await assertZeroAxeViolations(page, `unread chat ${theme} ${width}`);
      await composerOf(page).fill("Fails");
      await page.getByRole("button", { name: "Send message" }).click();
      await expect(page.getByTestId("unsent-message")).toHaveAttribute(
        "data-status",
        "failed",
      );
      await expect(page.getByTestId("unread-notice")).toBeVisible();
      await assertZeroAxeViolations(page, `failed send ${theme} ${width}`);
    });
  }
}
