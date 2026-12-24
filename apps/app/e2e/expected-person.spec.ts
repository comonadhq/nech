import { createHash, randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import {
  assertZeroAxeViolations,
  field,
  signOut,
  test,
  webOrigin,
  type Board,
} from "./support/harness";

type Person = Board["alice"];

const API_ORIGIN = process.env.NECH_API_URL ?? "http://127.0.0.1:3701";

const composerOf = (tab: Page) =>
  tab.getByRole("textbox", { name: "Message #general" });

const noticeOf = (tab: Page) =>
  tab.getByText("This tab was open for a different account", { exact: true });

const isSend = (request: { method: () => string; url: () => string }) =>
  request.method() === "POST" && request.url().endsWith("/messages");

async function holdAllBut(
  tab: Page,
  write: "/messages" | "/conversations/read",
): Promise<{ writesArrive: boolean }> {
  const network = { writesArrive: true };
  await tab.route("**/api/**", async (route) => {
    const url = route.request().url();
    if (url.endsWith("/api/auth/logout")) return route.continue();
    if (route.request().method() !== "POST" || !url.endsWith(write)) return;
    await (network.writesArrive ? route.continue() : route.abort());
  });
  return network;
}

async function changePerson(
  oldTab: Page,
  board: Board,
  next: Person,
): Promise<Page> {
  const newTab = await oldTab.context().newPage();
  await newTab.goto(`${board.url}channels/general`);
  await signOut(newTab);
  await newTab.waitForURL((url) => url.pathname === "/login");
  await next.login(newTab);
  return newTab;
}

const storedTexts = (board: Board, text: string) => board.sql`
  select sender_participant_id from public.messages
  where workspace_id = ${board.id} and blocks::text like ${`%${text}%`}`;

async function expectRefusal(
  oldTab: Page,
  board: Board,
  text: string,
  send: () => Promise<void>,
): Promise<void> {
  const answer = oldTab.waitForResponse((response) =>
    isSend(response.request()),
  );
  const loadsAgain = oldTab.waitForEvent("load");
  await send();
  expect((await answer).status()).toBe(409);
  await loadsAgain;
  await oldTab.unroute("**/api/**");
  expect(await storedTexts(board, text)).toEqual([]);
  await expect(
    oldTab.getByRole("button", { name: "Account menu" }),
  ).toContainText("Bob Member");
  await expect(composerOf(oldTab)).toHaveValue("");
  await expect(oldTab.getByText(text)).toHaveCount(0);
  await expect(noticeOf(oldTab)).toBeVisible();
}

test("[control:person-retry] Retry in an old tab stores no waiting text for the person who signed in later", async ({
  page: oldTab,
  board,
}) => {
  const text = `Text of Alice ${randomUUID()}`;
  await board.alice.login(oldTab);
  const network = await holdAllBut(oldTab, "/messages");
  network.writesArrive = false;
  for (const part of ["first", "second"]) {
    await composerOf(oldTab).fill(`${text} ${part}`);
    await oldTab.getByRole("button", { name: "Send message" }).click();
  }
  const unsent = oldTab.getByTestId("unsent-message");
  await expect(unsent).toHaveCount(2);
  await changePerson(oldTab, board, board.bob);
  network.writesArrive = true;

  await expectRefusal(oldTab, board, text, () =>
    unsent
      .first()
      .getByRole("button", { name: /^Retry/ })
      .click(),
  );
  await assertZeroAxeViolations(oldTab, "tab of a new person");
});

test("[control:person-new-message] a new Message from an old tab stores nothing for the person who signed in later", async ({
  page: oldTab,
  board,
}) => {
  const text = `Text of Alice ${randomUUID()}`;
  await board.alice.login(oldTab);
  await holdAllBut(oldTab, "/messages");
  await changePerson(oldTab, board, board.bob);

  await expectRefusal(oldTab, board, text, async () => {
    await composerOf(oldTab).fill(text);
    await oldTab.getByRole("button", { name: "Send message" }).click();
  });
});

test("[control:person-thread-reply] a Thread reply from an old tab stores nothing, and a draft of the first person does not stay", async ({
  page: oldTab,
  board,
}) => {
  const text = `Text of Alice ${randomUUID()}`;
  await board.alice.message("A question for all");
  await board.alice.login(oldTab);
  await oldTab
    .getByTestId("message-item")
    .getByRole("button", { name: "Reply in thread" })
    .click();
  const thread = oldTab.getByTestId("thread-drawer");
  await expect(thread.getByTestId("thread-message-body")).toHaveCount(1);
  await composerOf(oldTab).fill(`${text} as a draft`);
  await thread.getByLabel("Reply in thread").fill(text);
  await holdAllBut(oldTab, "/messages");
  await changePerson(oldTab, board, board.bob);

  await expectRefusal(oldTab, board, text, () =>
    thread.getByRole("button", { name: "Send reply" }).click(),
  );
  await oldTab
    .getByTestId("message-item")
    .getByRole("button", { name: "Reply in thread" })
    .click();
  await expect(thread.getByLabel("Reply in thread")).toHaveValue("");
});

test("[control:person-live] an old tab with no action loads again at the next live event", async ({
  page: oldTab,
  board,
}) => {
  await board.alice.login(oldTab);
  await composerOf(oldTab).fill("A draft of Alice");
  await changePerson(oldTab, board, board.bob);
  const loadsAgain = oldTab.waitForEvent("load");
  await board.alice.message("Something new for all");

  await loadsAgain;
  await expect(
    oldTab.getByRole("button", { name: "Account menu" }),
  ).toContainText("Bob Member");
  await expect(composerOf(oldTab)).toHaveValue("");
});

test("[control:person-own-tabs] two tabs of one member both send, also after the member signs in again", async ({
  page: firstTab,
  board,
}) => {
  const run = randomUUID();
  await board.alice.login(firstTab);
  const secondTab = await changePerson(firstTab, board, board.alice);
  for (const [name, tab] of [
    ["first", firstTab],
    ["second", secondTab],
  ] as const) {
    await composerOf(tab).fill(`${run} ${name}`);
    await tab.getByRole("button", { name: "Send message" }).click();
    await expect
      .poll(() => storedTexts(board, `${run} ${name}`))
      .toEqual([{ sender_participant_id: board.alice.id }]);
  }
  await expect(noticeOf(firstTab)).toHaveCount(0);
});

test("[control:person-read-position] an old tab does not save the read position of the person who signed in later", async ({
  page: oldTab,
  board,
}) => {
  await board.bob.message("Alice reads this while her network is off");
  await oldTab.route("**/conversations/read", (route) => route.abort());
  const failedSave = oldTab.waitForEvent("requestfailed", (request) =>
    request.url().endsWith("/conversations/read"),
  );
  await board.alice.login(oldTab);
  await failedSave;
  const network = await holdAllBut(oldTab, "/conversations/read");
  network.writesArrive = false;
  await changePerson(oldTab, board, board.bob);
  const nextSave = oldTab.waitForResponse((response) =>
    response.url().endsWith("/conversations/read"),
  );
  network.writesArrive = true;

  const answer = await nextSave;
  expect(answer.request().headers()["x-nech-expected-person-id"]).toBe(
    board.alice.user,
  );
  expect(answer.status()).toBe(409);
});

test("[control:person-sign-out] a person can sign out from an old tab", async ({
  page: oldTab,
  board,
}) => {
  await board.alice.login(oldTab);
  await holdAllBut(oldTab, "/messages");
  await changePerson(oldTab, board, board.bob);
  const answer = oldTab.waitForResponse((response) =>
    response.url().endsWith("/api/auth/logout"),
  );
  await signOut(oldTab);
  expect((await answer).status()).toBe(200);
  await oldTab.waitForURL((url) => url.pathname === "/login");
  await oldTab.goto(board.url);
  await expect(oldTab).toHaveURL(/\/login\?next=/);
});

test("[control:person-old-client] a tab from before this change keeps its text and says what to do", async ({
  page: oldClient,
  board,
}) => {
  const text = `Text of Alice ${randomUUID()}`;
  await board.alice.login(oldClient);
  await oldClient.route("**/api/**", async (route) => {
    const { "x-nech-expected-person-id": _person, ...headers } = route
      .request()
      .headers();
    await route.continue({ headers });
  });
  await composerOf(oldClient).fill(text);
  await oldClient.getByRole("button", { name: "Send message" }).click();

  const unsent = oldClient.getByTestId("unsent-message");
  await expect(unsent).toContainText(
    "Nech changed after you opened this page, so it saved nothing. Copy each text that you did not send, load the page again, and then repeat the step.",
  );
  await expect(unsent).toContainText(text);
  expect(await storedTexts(board, text)).toEqual([]);
});

test("[control:person-not-a-member] a new person who cannot open the old page gets the notice there", async ({
  page: oldTab,
  board,
}) => {
  const text = `Text of Alice ${randomUUID()}`;
  await board.alice.login(oldTab);
  await holdAllBut(oldTab, "/messages");
  await changePerson(oldTab, board, board.bob);
  await board.sql`update public.participants set revoked_at = now() where id = ${board.bob.id}`;
  await composerOf(oldTab).fill(text);
  await oldTab.getByRole("button", { name: "Send message" }).click();

  await expect(noticeOf(oldTab)).toBeVisible();
  await expect(
    oldTab.getByRole("button", { name: "Account menu" }),
  ).toHaveCount(0);
  await expect(oldTab.getByText(text)).toHaveCount(0);
  expect(await storedTexts(board, text)).toEqual([]);
});

test("[control:person-forbidden] a new person who gets the 403 page sees the notice there", async ({
  page: oldTab,
  board,
}) => {
  await board.alice.login(oldTab, "activity");
  await changePerson(oldTab, board, board.bob);
  await board.alice.message("Something new for all");

  await expect(
    oldTab.getByText("Workspace admin access required"),
  ).toBeVisible();
  await expect(noticeOf(oldTab)).toBeVisible();
});

test("[control:person-allow-page] an Allow page that a different person opened connects no AI", async ({
  page: oldTab,
  board,
}) => {
  const redirectUri = "http://127.0.0.1:41098/callback";
  const client = await fetch(`${API_ORIGIN}/oauth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      client_name: "Claude Code",
      redirect_uris: ["http://127.0.0.1/callback"],
      token_endpoint_auth_method: "none",
    }),
  });
  const query = new URLSearchParams({
    client_id: field(await client.json(), "client_id"),
    redirect_uri: redirectUri,
    response_type: "code",
    code_challenge: createHash("sha256")
      .update(randomUUID())
      .digest("base64url"),
    code_challenge_method: "S256",
    scope: "messages:read messages:send",
    state: "old-tab",
  });
  await board.alice.login(oldTab);
  await oldTab.goto(`${webOrigin}/oauth/authorize?${query}`);
  const allow = oldTab.getByRole("button", { name: "Allow", exact: true });
  await expect(allow).toBeVisible();
  await changePerson(oldTab, board, board.bob);
  const decision = oldTab.waitForResponse((response) =>
    response.url().endsWith("/api/oauth/decision"),
  );
  await allow.click();

  expect((await decision).status()).toBe(409);
  await expect(noticeOf(oldTab)).toBeVisible();
  await expect(allow).toBeVisible();
  expect(
    await board.sql`
      select id from public.participants
      where workspace_id = ${board.id} and owner_participant_id is not null`,
  ).toEqual([]);
});
