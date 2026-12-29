import {
  expect,
  type Browser,
  type Page,
  type Request,
} from "@playwright/test";
import { EXPECTED_WORKSPACE_ID_HEADER } from "../src/lib/active-workspace";
import { EXPECTED_PERSON_ID_HEADER } from "../src/lib/tab-person";
import {
  assertZeroAxeViolations,
  closeContext,
  test,
  webOrigin,
  type Board,
} from "./support/harness";
import { waitForKept } from "./support/kept";
import { PHONE } from "./support/phone";
import { seedPerson } from "./support/people";

const composer = (page: Page) =>
  page.getByRole("textbox", { name: "Message #general" });
const openAddress = (page: Page) =>
  page.getByRole("button", { name: "Open the new address" });
const newSlug = (board: Board) => "new-" + board.slug;
const newChat = (board: Board) =>
  `${webOrigin}/w/${newSlug(board)}/channels/general`;

async function renameElsewhere(
  page: Page,
  board: Board,
  from = board.slug,
  to = newSlug(board),
) {
  const receipt = await page.request.patch(
    `${webOrigin}/api/workspaces/${from}`,
    {
      headers: {
        origin: webOrigin,
        [EXPECTED_PERSON_ID_HEADER]: board.alice.user,
        [EXPECTED_WORKSPACE_ID_HEADER]: board.id,
      },
      data: { slug: to },
    },
  );
  expect(receipt.status()).toBe(200);
}

async function renameAsOwner(browser: Browser, board: Board) {
  const owner = await browser.newContext();
  try {
    const other = await owner.newPage();
    await board.alice.login(other);
    await renameElsewhere(other, board);
  } finally {
    await closeContext(owner);
  }
}

test("[control:address-stale-page] a live chat at the old address waits for the person and keeps their text", async ({
  browser,
  page,
  board,
}) => {
  await board.bob.login(page);
  await page.setViewportSize(PHONE);
  const text = "The chairs arrive on Monday";
  await composer(page).fill(text);
  await waitForKept(page);
  await renameAsOwner(browser, board);
  await board.alice.message("When do the chairs arrive?");
  await expect(openAddress(page)).toBeVisible();
  await expect(page).toHaveURL(board.url + "channels/general");
  await expect(composer(page)).toHaveValue(text);
  await expect(openAddress(page)).toBeInViewport();
  await checkNotice(page, "phone");
  await openAddress(page).click();
  await expect(page).toHaveURL(newChat(board));
  await expect(composer(page)).toHaveValue(text);
  await expect(page.getByTestId("realtime-status")).toHaveText("Live");
});

test("[control:address-ticket] a moved Workspace and a lost membership give different answers", async ({
  page,
  browser,
  board,
}) => {
  await board.bob.login(page);
  const ticket = Promise.withResolvers<void>();
  await page.route("**/realtime/ticket", async (route) => {
    await ticket.promise;
    await route.continue();
  });
  const asked = page.waitForRequest("**/realtime/ticket");
  await page.reload();
  await asked;
  await renameAsOwner(browser, board);
  ticket.resolve();
  await expect(openAddress(page)).toBeVisible();
  const revoked = page.getByTestId("realtime-revoked-alert");
  await expect(revoked).toHaveCount(0);
  await board.sql`update public.participants set revoked_at = clock_timestamp() where id = ${board.bob.id}`;
  await openAddress(page).click();
  await expect(revoked).toBeVisible();
  await expect(openAddress(page)).toHaveCount(0);
  await expect(page).toHaveURL(board.url + "channels/general");
});

async function checkNotice(page: Page, screen: string) {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await assertZeroAxeViolations(page, `new-address-${screen}-${colorScheme}`);
  }
  await expect(page.getByText("Unable to refresh conversation")).toHaveCount(0);
  await expect(page.getByTestId("realtime-revoked-alert")).toHaveCount(0);
  await expect(composer(page)).toBeInViewport();
}

async function addMember(board: Board) {
  await board.alice.api("channel-members", {
    conversationId: board.general,
    participantId: await seedPerson(board, "Dana Reed"),
    role: "member",
  });
}

function watchReloads(page: Page) {
  const address = page.url().split("?")[0];
  const reloads: string[] = [];
  page.on("request", (request) => {
    if (request.url().split("?")[0] === address) reloads.push(request.method());
  });
  return reloads;
}

function isRefresh(request: Request) {
  const headers = request.headers();
  return headers.rsc === "1" && !headers["next-router-prefetch"];
}

async function holdPageRead(page: Page, path: string) {
  const asked = Promise.withResolvers<Request>();
  const renamed = Promise.withResolvers<void>();
  await page.route(path + "?**", async (route) => {
    if (isRefresh(route.request())) {
      asked.resolve(route.request());
      await renamed.promise;
    }
    await route.continue();
  });
  return { asked: asked.promise, release: renamed.resolve };
}

test("[control:address-in-flight] a rename during a page refresh keeps the open editor", async ({
  page,
  board,
}) => {
  const refresh = await holdPageRead(page, board.url + "governance");
  await board.alice.login(page, "governance");
  await page.getByTestId("rule-maxHopDepth").click();
  const rule = page.getByLabel("Automatic steps", { exact: true });
  await rule.fill("4");
  const request = await refresh.asked;
  await renameElsewhere(page, board);
  refresh.release();
  await expect(openAddress(page)).toBeVisible();
  expect(request.headers()[EXPECTED_WORKSPACE_ID_HEADER]).toBe(board.id);
  await expect(rule).toHaveValue("4");
});

async function takeAddress(page: Page, board: Board, slug: string) {
  const other = await page.request.post(webOrigin + "/api/workspaces", {
    headers: {
      origin: webOrigin,
      [EXPECTED_PERSON_ID_HEADER]: board.alice.user,
    },
    data: { slug, name: "Second Workspace" },
  });
  expect(other.ok()).toBe(true);
}

async function checkFreshBookmark(page: Page, chat: string) {
  const bookmark = await page.context().newPage();
  await bookmark.goto(chat);
  await expect(bookmark.getByTestId("workspace-menu-trigger")).toContainText(
    "Second Workspace",
  );
  await expect(composer(bookmark)).toHaveValue("");
  await bookmark.close();
}

test("[control:address-during-open] a second move while the chat opens keeps the draft with its Workspace", async ({
  page,
  board,
}) => {
  await board.alice.login(page);
  const draft = "The first van is nearly full";
  await composer(page).fill(draft);
  await waitForKept(page);
  await renameElsewhere(page, board);
  await board.bob.message("How many chairs are left?");
  await expect(openAddress(page)).toBeVisible();
  const next = await holdPageRead(page, newChat(board));
  await openAddress(page).click();
  const request = await next.asked;
  const latest = "last-" + board.slug;
  await renameElsewhere(page, board, newSlug(board), latest);
  await takeAddress(page, board, newSlug(board));
  next.release();
  await expect(page).toHaveURL(newChat(board));
  await expect(composer(page)).toHaveValue(draft);
  await expect(openAddress(page)).toBeVisible();
  expect(request.headers()[EXPECTED_WORKSPACE_ID_HEADER]).toBe(board.id);
  await checkFreshBookmark(page, newChat(board));
  await openAddress(page).click();
  await expect(page).toHaveURL(`${webOrigin}/w/${latest}/channels/general`);
  await expect(composer(page)).toHaveValue(draft);
});

test("[control:address-in-flight-reuse] an open chat stays with its Workspace when another takes the address during a refresh", async ({
  page,
  board,
}) => {
  const chat = board.url + "channels/general";
  await board.alice.login(page);
  const refresh = await holdPageRead(page, chat);
  const draft = "The chairs are at the old building";
  await composer(page).fill(draft);
  await addMember(board);
  const request = await refresh.asked;
  await renameElsewhere(page, board);
  await takeAddress(page, board, board.slug);
  refresh.release();
  await expect(openAddress(page)).toBeVisible();
  expect(request.headers()[EXPECTED_WORKSPACE_ID_HEADER]).toBe(board.id);
  await expect(page).toHaveURL(chat);
  await expect(composer(page)).toHaveValue(draft);
  await checkFreshBookmark(page, chat);
  await openAddress(page).click();
  await expect(page).toHaveURL(newChat(board));
  await expect(composer(page)).toHaveValue(draft);
});

for (const change of ["membership", "policy"])
  test(`[control:address-rules] a ${change} update keeps an unsaved rule at the old address`, async ({
    page,
    board,
  }) => {
    const initial = page.waitForResponse(
      (reply) =>
        reply.url().startsWith(board.url + "governance?") &&
        isRefresh(reply.request()),
    );
    await board.alice.login(page, "governance");
    await initial;
    await page.getByTestId("rule-maxHopDepth").click();
    const rule = page.getByLabel("Automatic steps", { exact: true });
    await rule.fill("4");
    await renameElsewhere(page, board);
    const reloads = watchReloads(page);
    if (change === "membership") await addMember(board);
    else
      await board.alice.api("policies", {
        target: { scope: "workspace" },
        expectedVersion: 0,
        rules: { maxHopDepth: 2 },
      });
    await expect(openAddress(page)).toBeVisible();
    expect(reloads).toEqual([]);
    await expect(rule).toHaveValue("4");
  });

test("[control:address-refresh] a membership update cannot reload the old address over a draft", async ({
  page,
  board,
}) => {
  await board.alice.login(page);
  await composer(page).fill("Bring the folding chairs too");
  await renameElsewhere(page, board);
  const reloads = watchReloads(page);
  await addMember(board);
  await expect(openAddress(page)).toBeVisible();
  expect(reloads).toEqual([]);
  const latest = "last-" + board.slug;
  await renameElsewhere(page, board, newSlug(board), latest);
  await openAddress(page).click();
  await expect(page).toHaveURL(`${webOrigin}/w/${latest}/channels/general`);
  await expect(composer(page)).toHaveValue("Bring the folding chairs too");
});

test("[control:address-restored] a chat at its original address resumes live updates without losing a draft", async ({
  page,
  board,
}) => {
  await board.alice.login(page);
  const text = "Can we use the side entrance?";
  await composer(page).fill(text);
  await waitForKept(page);
  await renameElsewhere(page, board);
  const missed = "The front door is locked.";
  await board.bob.message(missed);
  await expect(openAddress(page)).toBeVisible();
  await renameElsewhere(page, board, newSlug(board), board.slug);
  const check = page.waitForResponse("**/shell");
  await openAddress(page).click();
  const reply = await check;
  expect(reply.status()).toBe(200);
  const headers = reply.request().headers();
  expect(headers[EXPECTED_WORKSPACE_ID_HEADER]).toBe(board.id);
  expect(headers[EXPECTED_PERSON_ID_HEADER]).toBe(board.alice.user);
  await expect(openAddress(page)).toHaveCount(0);
  await expect(page.getByTestId("realtime-status")).toHaveText("Live");
  await expect(page.getByText(missed, { exact: true })).toBeVisible();
  const answer = "Yes, the side entrance is open.";
  await board.bob.message(answer);
  await expect(page.getByText(answer, { exact: true })).toBeVisible();
  await expect(page).toHaveURL(board.url + "channels/general");
  await expect(composer(page)).toHaveValue(text);
});

test("[control:address-owner] a rename waits for a press and opens the same chat with the saved text", async ({
  page,
  board,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await board.alice.login(page);
  const text = "Please keep two seats for us";
  await composer(page).fill(text);
  await waitForKept(page);
  await page.getByTestId("workspace-menu-trigger").click();
  await page.getByTestId("workspace-menu-rename").click();
  const dialog = page.getByTestId("rename-workspace-dialog");
  await dialog.getByLabel("Workspace URL slug").fill(newSlug(board));
  await dialog.getByRole("button", { name: "Save changes" }).click();
  await expect(openAddress(page)).toBeVisible();
  await expect(page).toHaveURL(board.url + "channels/general");
  await checkNotice(page, "desktop");
  await openAddress(page).press("Enter");
  await expect(page).toHaveURL(newChat(board));
  await expect(composer(page)).toHaveValue(text);
});

test("[control:address-old-send] a refused message stays unsent after opening the new address", async ({
  page,
  board,
}) => {
  await board.alice.login(page);
  const text = "Is the side door open?";
  await composer(page).fill(text);
  await renameElsewhere(page, board);
  const attempts: string[] = [];
  const keys: string[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().endsWith("/messages")) {
      attempts.push(new URL(request.url()).pathname);
      keys.push(request.postDataJSON().idempotencyKey);
    }
  });
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(openAddress(page)).toBeVisible();
  await openAddress(page).click();
  await expect(page).toHaveURL(newChat(board));
  await expect(page.getByTestId("unsent-message")).toContainText(text);
  await expect(page.getByText(/Nech did not send your message/)).toHaveCount(0);
  expect(attempts).toEqual([board.base + "messages"]);
  await page
    .getByTestId("unsent-message")
    .getByRole("button", { name: "Retry" })
    .click();
  await expect(page.getByTestId("unsent-message")).toHaveCount(0);
  await expect(page.getByText(text, { exact: true })).toBeVisible();
  expect(attempts).toEqual([
    board.base + "messages",
    `/api/workspaces/${newSlug(board)}/messages`,
  ]);
  expect(keys[0]).toBeTruthy();
  expect(keys[1]).toBe(keys[0]);
});
