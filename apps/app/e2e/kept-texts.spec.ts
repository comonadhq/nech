import { randomUUID } from "node:crypto";
import { expect, type Dialog, type Page } from "@playwright/test";
import { deleteFirstMessage } from "./support/chats";
import {
  assertZeroAxeViolations,
  signOut,
  test,
  waitUntilReady,
  webOrigin,
  type Board,
} from "./support/harness";
import {
  openerOf,
  putKept,
  readKept,
  waitForKept,
  watchStorage,
} from "./support/kept";
import { seedPerson } from "./support/people";

const composerOf = (page: Page) =>
  page.getByRole("textbox", { name: "Message #general" });
const replyOf = (page: Page) =>
  page.getByTestId("thread-drawer").getByRole("textbox");
const olderOf = (page: Page) => page.getByTestId("older-text");
const unsentOf = (page: Page) => page.getByTestId("unsent-message");
const send = (page: Page) =>
  page.getByRole("button", { name: "Send message" }).click();

async function chooseFile(page: Page, name: string): Promise<void> {
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Attach files" }).click();
  await page.getByRole("menuitem", { name: "From this device" }).click();
  await (
    await chooser
  ).setFiles({ name, mimeType: "text/csv", buffer: Buffer.from("Chair,120") });
}

async function holdScripts(page: Page): Promise<() => void> {
  const scripts = Promise.withResolvers<void>();
  await page.route("**/_next/static/**/*.js*", async (route) => {
    await scripts.promise;
    await route.continue();
  });
  return scripts.resolve;
}

const countInDatabase = async (board: Board, text: string): Promise<number> =>
  (
    await board.sql`
      select id from public.messages
      where workspace_id = ${board.id} and blocks::text like ${`%${text}%`}`
  ).length;

async function loadAgain(page: Page): Promise<void> {
  const accept = (dialog: Dialog) => void dialog.accept();
  page.on("dialog", accept);
  await page.reload();
  page.off("dialog", accept);
}

async function signInAs(page: Page, person: Board["alice"]): Promise<void> {
  const signIn = page.getByRole("button", { name: "Sign in" });
  await waitUntilReady(signIn);
  await page.getByLabel("Email").fill(person.email);
  await page.getByLabel("Password").fill(person.password);
  await signIn.click();
  await expect(page).toHaveURL((url) => url.pathname.startsWith("/w/"));
}

const WAYS_TO_END: Readonly<
  Record<string, (tab: Page, board: Board) => Promise<void>>
> = {
  "a sign-out": async (tab, board) => {
    await tab.goto(`${board.url}channels/general`);
    await signOut(tab);
    await tab.waitForURL((url) => url.pathname === "/login");
  },
  "an ended session": async (tab, board) => {
    await board.sql`delete from auth.sessions where user_id = ${board.alice.user}::uuid`;
    await tab.context().clearCookies({ name: /^sb-/u });
    await tab.goto(`${webOrigin}/login`);
  },
};

const FIRST_SIGNS: Readonly<
  Record<
    string,
    {
      readonly isHeld: (url: string) => boolean;
      readonly start: (board: Board) => Promise<unknown>;
    }
  >
> = {
  "a call that the server refuses": {
    isHeld: () => false,
    start: (board) => board.bob.message("Something new for all"),
  },
  "a new layout with the ID and the key of Bob": {
    isHeld: (url) => url.includes("/api/"),
    start: async (board) =>
      board.alice.api("channel-members", {
        conversationId: board.general,
        participantId: await seedPerson(board, "Dana Reed"),
        role: "member",
      }),
  },
};

for (const [end, endSession] of Object.entries(WAYS_TO_END))
  for (const [sign, { isHeld, start }] of Object.entries(FIRST_SIGNS))
    test(`[control:kept-two-people] after ${end}, a text of Alice in an old tab never opens for Bob, when the first sign is ${sign}`, async ({
      page: oldTab,
      board,
    }) => {
      const text = `Only for Alice ${randomUUID()}`;
      const written = await watchStorage(oldTab);
      await board.alice.login(oldTab);
      await composerOf(oldTab).fill(text);
      const kept = await waitForKept(oldTab);
      const openAsAlice = await openerOf(oldTab, board.alice);
      expect(await openAsAlice(kept)).toContain(text);

      const bobIsIn = Promise.withResolvers<void>();
      const hasLoadedAgain = Promise.withResolvers<void>();
      await oldTab.route("**/*", async (route) => {
        const url = route.request().url();
        if (url.includes("/api/") || url.includes("_rsc=")) {
          await bobIsIn.promise;
          if (isHeld(url)) await hasLoadedAgain.promise;
        }
        await route.continue();
      });
      const newTab = await oldTab.context().newPage();
      await endSession(newTab, board);
      await signInAs(newTab, board.bob);
      const openAsBob = await openerOf(newTab, board.bob);

      const loadsAgain = oldTab.waitForEvent("load");
      await composerOf(oldTab).fill(`${text}, and longer`);
      bobIsIn.resolve();
      await start(board);
      await loadsAgain;
      hasLoadedAgain.resolve();

      await expect(
        oldTab.getByRole("button", { name: "Account menu" }),
      ).toContainText("Bob Member");
      await expect(composerOf(oldTab)).toHaveValue("");
      await expect(olderOf(oldTab)).toHaveCount(0);
      await expect.poll(() => readKept(oldTab)).toBeNull();
      const openedByAlice: (string | null)[] = [];
      for (const value of written) {
        expect(value).not.toContain(text);
        expect(await openAsBob(value)).toBeNull();
        openedByAlice.push(await openAsAlice(value));
      }
      expect(openedByAlice.join()).toContain(text);
      await newTab.goto(`${board.url}channels/general`);
      await expect(composerOf(newTab)).toHaveValue("");
    });

test("[control:kept-back] a text of a chat and of a thread come back after a load of the page, and leave one time", async ({
  page,
  board,
}) => {
  const [text, reply] = [`Offer ${randomUUID()}`, `Reply ${randomUUID()}`];
  const root = await board.alice.message("Who brings the van?");
  await board.bob.login(page);
  await page.goto(`${board.url}channels/general?thread=${root}`);
  await composerOf(page).fill(text);
  await replyOf(page).fill(reply);
  await waitForKept(page);
  await expect
    .poll(async () => {
      const open = await openerOf(page, board.bob);
      return (await open((await readKept(page)) ?? "")) ?? "";
    })
    .toContain(reply);
  await loadAgain(page);
  await expect(composerOf(page)).toHaveValue(text);
  await expect(replyOf(page)).toHaveValue(reply);
  await composerOf(page).press("End");
  await page.keyboard.type(" today");
  await expect(composerOf(page)).toHaveValue(`${text} today`);
  await send(page);
  await expect.poll(() => countInDatabase(board, `${text} today`)).toBe(1);
  await expect(unsentOf(page)).toHaveCount(0);
  await loadAgain(page);
  await expect(replyOf(page)).toHaveValue(reply);
  await expect(composerOf(page)).toHaveValue("");
  await expect(unsentOf(page)).toHaveCount(0);
});

test("[control:kept-one-message] an old copy that comes back after the message arrived makes no second message", async ({
  page,
  board,
}) => {
  const text = `The invoice is paid ${randomUUID()}`;
  await board.bob.login(page);
  await composerOf(page).fill(text);
  const olderCopy = await waitForKept(page);
  await send(page);
  await expect.poll(() => countInDatabase(board, text)).toBe(1);
  await expect.poll(() => readKept(page)).toBeNull();
  await putKept(page, olderCopy);
  await loadAgain(page);
  await expect(composerOf(page)).toHaveValue(text);
  const answer = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().endsWith("/messages"),
  );
  await send(page);
  expect((await answer).ok()).toBe(true);
  await expect(composerOf(page)).toHaveValue("");
  await expect(unsentOf(page)).toHaveCount(0);
  expect(await countInDatabase(board, text)).toBe(1);
});

test("[control:kept-unsent] an unsent message comes back with Retry and arrives one time, and a file that did not arrive is asked for again", async ({
  page,
  board,
}) => {
  const [first, second] = [`First ${randomUUID()}`, `Second ${randomUUID()}`];
  await board.bob.login(page);
  await page.route("**/api/workspaces/*/messages", (route) =>
    route.request().method() === "POST" ? route.abort() : route.continue(),
  );
  await composerOf(page).fill(first);
  await send(page);
  await expect(unsentOf(page)).toHaveAttribute("data-status", "failed");
  await waitForKept(page);
  await loadAgain(page);
  await expect(unsentOf(page)).toContainText(first);
  await expect(unsentOf(page)).toContainText("Not confirmed.");
  await page.unroute("**/api/workspaces/*/messages");
  await unsentOf(page).getByRole("button", { name: "Retry" }).click();
  await expect.poll(() => countInDatabase(board, first)).toBe(1);
  await expect(unsentOf(page)).toHaveCount(0);

  await page.route("**/api/workspaces/*/artefacts", (route) =>
    route.request().method() === "POST" ? undefined : route.continue(),
  );
  await chooseFile(page, "prices.csv");
  await composerOf(page).fill(second);
  await send(page);
  await expect(unsentOf(page)).toHaveAttribute("data-status", "sending");
  await expect
    .poll(async () => {
      const open = await openerOf(page, board.bob);
      return (await open((await readKept(page)) ?? "")) ?? "";
    })
    .toContain('"missingFiles":["prices.csv"]');
  await loadAgain(page);
  await expect(composerOf(page)).toHaveValue(second);
  await expect(
    page.getByText("Choose prices.csv again, because the page was closed."),
  ).toBeVisible();
  await expect(unsentOf(page)).toHaveCount(0);
  await assertZeroAxeViolations(page, "a missing file");
  expect(await countInDatabase(board, second)).toBe(0);
});

test("[control:kept-session-end] a text waits for the same person after an ended session, and a sign-out deletes it", async ({
  page,
  board,
}) => {
  const text = `Half a thought ${randomUUID()}`;
  await board.alice.login(page);
  await composerOf(page).fill(text);
  await waitForKept(page);
  await board.sql`delete from auth.sessions where user_id = ${board.alice.user}::uuid`;
  await page.context().clearCookies({ name: /^sb-/u });
  await loadAgain(page);
  await signInAs(page, board.alice);
  await page.goto(`${board.url}channels/general`);
  await expect(composerOf(page)).toHaveValue(text);

  await signOut(page);
  await page
    .getByTestId("sign-out-question")
    .getByRole("button", { name: "Sign out" })
    .click();
  await page.waitForURL((url) => url.pathname === "/login");
  expect(await readKept(page)).toBeNull();
  await signInAs(page, board.alice);
  await page.goto(`${board.url}channels/general`);
  await expect(composerOf(page)).toHaveValue("");
});

test("[control:kept-late-answer] a late answer of the server brings no text back after a sign-out in a second tab", async ({
  page,
  board,
}) => {
  const text = `Before the sign-out ${randomUUID()}`;
  await board.alice.login(page);
  await composerOf(page).fill(text);
  const kept = await waitForKept(page);
  const isOut = Promise.withResolvers<void>();
  const hasAnswer = Promise.withResolvers<void>();
  await page.route("**/api/typed-text", async (route) => {
    const response = await route.fetch();
    hasAnswer.resolve();
    await isOut.promise;
    await route.fulfill({ response });
  });
  const lateAnswer = page.waitForResponse("**/api/typed-text");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await hasAnswer.promise;
  const keyCookie = async () =>
    (await page.context().cookies()).find(({ name }) =>
      name.endsWith("nech_text_key"),
    )?.value;
  const secondTab = await page.context().newPage();
  await secondTab.goto(`${board.url}channels/general`);
  await signOut(secondTab);
  await secondTab.waitForURL((url) => url.pathname === "/login");
  expect(await keyCookie()).toBeUndefined();
  isOut.resolve();
  await (await lateAnswer).finished();
  await expect.poll(keyCookie).toBeDefined();

  await signInAs(secondTab, board.alice);
  await secondTab.goto(`${board.url}channels/general`);
  await putKept(secondTab, kept);
  await loadAgain(secondTab);
  await expect(composerOf(secondTab)).toBeVisible();
  await expect.poll(() => readKept(secondTab)).toBeNull();
  await expect(composerOf(secondTab)).toHaveValue("");
});

test("[control:kept-new-key] a text of an old tab stays after the same person signs in again in a second tab", async ({
  page,
  board,
}) => {
  const text = `Typed in the first tab ${randomUUID()}`;
  await board.alice.login(page);
  const secondTab = await page.context().newPage();
  await secondTab.goto(`${board.url}channels/general`);
  await signOut(secondTab);
  await secondTab.waitForURL((url) => url.pathname === "/login");
  await signInAs(secondTab, board.alice);
  await composerOf(page).fill(text);
  const newKey = page.waitForResponse("**/api/typed-text");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await newKey;
  const open = await openerOf(page, board.alice);
  await expect
    .poll(async () => (await open((await readKept(page)) ?? "")) ?? "")
    .toContain(text);
  await loadAgain(page);
  await expect(composerOf(page)).toHaveValue(text);
});

test("[control:kept-early] a text that a person types before the page is ready keeps its field, and the older one waits above it", async ({
  page,
  board,
}) => {
  await board.alice.login(page);
  await composerOf(page).fill("The older text");
  await waitForKept(page);
  const release = await holdScripts(page);
  await page.reload({ waitUntil: "commit" });
  await composerOf(page).fill("Typed early");
  release();
  await expect(olderOf(page)).toContainText("The older text");
  await expect(composerOf(page)).toHaveValue("Typed early");
  await assertZeroAxeViolations(page, "an older text");
  await olderOf(page).getByRole("button", { name: "Bring back" }).click();
  await expect(composerOf(page)).toHaveValue("The older text");
  await expect(composerOf(page)).toBeFocused();
  await expect(olderOf(page)).toContainText("Typed early");
  await olderOf(page).getByRole("button", { name: "Delete" }).click();
  await expect(olderOf(page)).toHaveCount(0);
  await expect(composerOf(page)).toHaveValue("The older text");
});

test("[control:kept-lost-answer] a sign-out whose answer gets lost deletes the text too", async ({
  page,
  board,
}) => {
  await board.alice.login(page);
  await composerOf(page).fill("Before the sign-out");
  await waitForKept(page);
  let calls = 0;
  await page.route("**/api/auth/logout", async (route) => {
    calls += 1;
    if (calls > 1) return route.continue();
    await route.fetch();
    await route.abort();
  });
  await signOut(page);
  await page
    .getByTestId("sign-out-question")
    .getByRole("button", { name: "Sign out" })
    .click();
  await expect(page).toHaveURL(/\/login$/u);
  expect(await readKept(page)).toBeNull();
  await expect.poll(() => calls).toBe(2);
  await expect
    .poll(async () =>
      (await page.context().cookies()).some(({ name }) =>
        name.endsWith("nech_text_key"),
      ),
    )
    .toBe(false);
});

test("[control:kept-file] a file of an unsent message comes back with it, Delete takes it back, and a copied tab does not", async ({
  page,
  board,
}) => {
  await board.bob.login(page);
  await page.route("**/api/workspaces/*/messages", (route) =>
    route.request().method() === "POST"
      ? route.fulfill({
          status: 429,
          json: { error: { code: "RATE_LIMITED", message: "Too many calls" } },
        })
      : route.continue(),
  );
  await chooseFile(page, "salaries.csv");
  await send(page);
  await expect(unsentOf(page)).toHaveAttribute("data-status", "failed", {
    timeout: 30_000,
  });
  const revokedAt = async () =>
    (
      await board.sql`select revoked_at from public.artefacts where workspace_id = ${board.id}`
    ).map((row) => row.revoked_at !== null);
  expect(await revokedAt()).toEqual([false]);
  const copy = await waitForKept(page);
  const copiedTab = await page.context().newPage();
  await copiedTab.goto(`${board.url}channels/general`);
  await putKept(copiedTab, copy);
  await loadAgain(copiedTab);
  await expect(unsentOf(copiedTab)).toContainText(
    "Not confirmed. This message also stands in a different tab.",
  );
  await unsentOf(copiedTab).getByRole("button", { name: "Delete" }).click();
  await expect(unsentOf(copiedTab)).toHaveCount(0);
  await expect(
    copiedTab.getByText("salaries.csv can still be in #general").first(),
  ).toBeVisible();
  expect(await revokedAt()).toEqual([false]);

  await loadAgain(page);
  await expect(unsentOf(page)).toContainText("Not sent. Too many calls");
  await expect(unsentOf(page).getByTestId("file-tile")).toHaveText(
    "salaries.csvReady",
  );
  await unsentOf(page).getByRole("button", { name: "Delete" }).click();
  await expect.poll(revokedAt).toEqual([true]);
});

test("[control:kept-closed-thread] a thread that takes no reply any more shows each kept text to copy", async ({
  page,
  board,
  browser,
}) => {
  const root = await board.alice.message("Who brings the van?");
  await board.bob.login(page);
  await page.goto(`${board.url}channels/general?thread=${root}`);
  await replyOf(page).fill("The older reply");
  await waitForKept(page);
  const release = await holdScripts(page);
  await page.reload({ waitUntil: "commit" });
  await replyOf(page).fill("The early reply");
  release();
  const drawer = page.getByTestId("thread-drawer");
  await expect(olderOf(page)).toContainText("The older reply");
  await deleteFirstMessage(board, browser);
  await expect(drawer).toContainText("The root message was deleted.");
  for (const text of ["The early reply", "The older reply"]) {
    await expect(drawer.getByText(text)).toBeVisible();
    await drawer.getByRole("button", { name: "Delete your reply" }).click();
    await expect(drawer.getByText(text)).toHaveCount(0);
  }
  await expect(
    drawer.getByRole("button", { name: "Delete your reply" }),
  ).toHaveCount(0);
});

test("[control:kept-only-texts] the storage has a locked text, and no password and no secret of a connection", async ({
  page,
  board,
}) => {
  const [text, secret] = [`Offer ${randomUUID()}`, `whsec_${randomUUID()}`];
  const written = await watchStorage(page);
  await board.sql`update public.participants set owner_participant_id = ${board.alice.id} where id = ${board.bot}`;
  await board.sql`insert into public.connections(id,workspace_id,participant_id,transport,provider,destination_url) values (${randomUUID()},${board.id},${board.bot},'webhook','custom','https://example.org/hooks')`;
  await board.alice.login(page);
  const html = await (await page.request.get(page.url())).text();
  for (const { name, value } of await page.context().cookies())
    if (/text_key|^sb-/u.test(name)) expect(html).not.toContain(value);
  await composerOf(page).fill(text);
  await waitForKept(page);
  await page.goto(`${board.url}connections`);
  await page
    .getByRole("button", { name: /Alpha Bot/u })
    .first()
    .click();
  const field = page.getByLabel("Inbound verification secret");
  await field.fill(secret);
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  const open = await openerOf(page, board.alice);
  await expect
    .poll(async () => (await open((await readKept(page)) ?? "")) ?? "")
    .toContain(text);
  const opened = await Promise.all(written.map(open));
  const everything = [...written, ...opened].join("\n");
  expect(everything).toContain(text);
  expect(everything).not.toContain(secret);
  expect(everything).not.toContain(board.alice.password);
  expect(written.join("\n")).not.toContain(text);
});
