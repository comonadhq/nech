import { randomUUID } from "node:crypto";
import { expect, type Dialog, type Locator, type Page } from "@playwright/test";
import { READY_AFTER_MS } from "../src/lib/decision-guard";
import { readTexts } from "../src/lib/kept-texts";
import {
  assertZeroAxeViolations,
  holdLateClickGuard,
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

async function holdAliceAddressCheck(
  tab: Page,
  board: Board,
  release: Promise<void>,
) {
  const checked = Promise.withResolvers<number>();
  await tab.route(
    webOrigin + board.base + "shell",
    async (route) => {
      const response = await route.fetch();
      checked.resolve(response.status());
      await release;
      await route.fulfill({ response });
    },
    { times: 1 },
  );
  await board.alice.api("channel-members", {
    conversationId: board.general,
    participantId: await seedPerson(board, "Dana Reed"),
    role: "member",
  });
  expect(await checked.promise).toBe(200);
}

const FIRST_SIGNS = {
  api: "a call that the server refuses",
  layout: "a new layout with the ID and the key of Bob",
};

for (const [end, endSession] of Object.entries(WAYS_TO_END))
  for (const [first, sign] of Object.entries(FIRST_SIGNS))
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
          if (first === "layout" && url.includes("/api/"))
            await hasLoadedAgain.promise;
        }
        await route.continue();
      });
      if (first === "layout")
        await holdAliceAddressCheck(oldTab, board, bobIsIn.promise);
      const newTab = await oldTab.context().newPage();
      await endSession(newTab, board);
      await signInAs(newTab, board.bob);
      const openAsBob = await openerOf(newTab, board.bob);

      const loadsAgain = oldTab.waitForEvent("load");
      await composerOf(oldTab).fill(`${text}, and longer`);
      const firstSign = oldTab.waitForResponse((reply) =>
        first === "layout"
          ? reply.request().headers().rsc === "1" &&
            reply.request().headers()["next-router-prefetch"] === undefined &&
            reply.ok()
          : reply.url().includes("/api/") && reply.status() === 409,
      );
      bobIsIn.resolve();
      if (first === "api") await board.bob.message("Something new for all");
      await firstSign;
      await loadsAgain;
      hasLoadedAgain.resolve();

      await expect(
        oldTab.getByRole("button", { name: "Account menu" }),
      ).toContainText("Bob Member");
      await expect(
        oldTab.getByText("This tab was open for a different account", {
          exact: true,
        }),
      ).toBeVisible();
      await expect.poll(() => readKept(oldTab)).toBeNull();
      await expect(composerOf(oldTab)).toHaveValue("");
      await expect(olderOf(oldTab)).toHaveCount(0);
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
  const open = await openerOf(page, board.bob);
  await expect
    .poll(async () => (await open(await readKept(page))) ?? "")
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

test("[control:kept-used-key] a changed text whose first form arrived goes out only after the person decides", async ({
  page,
  board,
}) => {
  const text = `The room is ${randomUUID()}`;
  await board.bob.login(page);
  await composerOf(page).fill(text);
  const olderCopy = await waitForKept(page);
  await send(page);
  await expect.poll(() => countInDatabase(board, text)).toBe(1);
  await expect.poll(() => readKept(page)).toBeNull();
  await putKept(page, olderCopy);
  await loadAgain(page);
  await expect(composerOf(page)).toHaveValue(text);
  await composerOf(page).fill(`${text}, not free`);
  await send(page);
  await expect(unsentOf(page)).toContainText(
    "Nech already has an earlier form of this message. Look in the chat before you send it again.",
  );
  expect(await countInDatabase(board, text)).toBe(1);
  await unsentOf(page).getByRole("button", { name: "Retry" }).click();
  await expect.poll(() => countInDatabase(board, text)).toBe(2);
});

test("[control:kept-unsent] an unsent message comes back as a text, and Send brings it one time", async ({
  page,
  board,
}) => {
  const [first, second] = [`First ${randomUUID()}`, `Second ${randomUUID()}`];
  await board.bob.login(page);
  const atSend: (string | null)[] = [];
  const messages = "**/api/workspaces/*/messages";
  await page.route(messages, async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    atSend.push(await readKept(page));
    await route.fetch();
    return route.abort();
  });
  const open = await openerOf(page, board.bob);
  await composerOf(page).fill(first);
  await send(page);
  await expect(unsentOf(page)).toHaveAttribute("data-status", "failed");
  expect(await open(atSend[0] ?? null)).toContain('"mayHaveArrived":true');
  await loadAgain(page);
  await expect(composerOf(page)).toHaveValue(first);
  await expect(unsentOf(page)).toHaveCount(0);
  await expect(
    page.getByText("This text perhaps arrived already."),
  ).toBeVisible();
  await expect(composerOf(page)).toHaveAccessibleDescription(
    /^This text perhaps arrived already\./u,
  );
  await assertZeroAxeViolations(page, "a text that perhaps arrived");
  await page.unroute(messages);
  await send(page);
  await expect(composerOf(page)).toHaveValue("");
  await expect(unsentOf(page)).toHaveCount(0);
  expect(await countInDatabase(board, first)).toBe(1);

  await page.route("**/api/workspaces/*/artefacts", (route) =>
    route.request().method() === "POST" ? undefined : route.continue(),
  );
  await chooseFile(page, "prices.csv");
  await composerOf(page).fill(second);
  await send(page);
  await expect(unsentOf(page)).toHaveAttribute("data-status", "sending");
  await expect
    .poll(async () => (await open(await readKept(page))) ?? "")
    .toContain("Choose it again");
  await loadAgain(page);
  await expect(composerOf(page)).toHaveValue(second);
  const tile = page.getByTestId("file-tile");
  await expect(tile).toHaveText(
    "prices.csvChoose it again, because the page was closed",
  );
  await assertZeroAxeViolations(page, "a missing file");
  await chooseFile(page, "prices.csv");
  await expect(tile).toHaveText("prices.csv9 bytes");
  expect(await countInDatabase(board, second)).toBe(0);
});

for (const losesChat of [true, false])
  test(`[control:kept-after-loss] a failed message returns to the field before ${losesChat ? "the channel goes away" : "the connection breaks"}`, async ({
    page,
    board,
  }) => {
    await board.bob.login(page);
    const open = await openerOf(page, board.bob);
    await page.route("**/api/workspaces/*/messages", (route) =>
      route.request().method() === "POST"
        ? route.fulfill({
            status: 400,
            json: {
              error: { code: "INVALID_INPUT", message: "Change the offer" },
            },
          })
        : route.continue(),
    );
    const text = "The chairs arrive on Monday";
    await composerOf(page).fill(text);
    await send(page);
    await expect(unsentOf(page)).toHaveAttribute("data-status", "failed");
    const saved = async () => {
      const copy = await open(await readKept(page));
      return copy === null ? [] : readTexts(copy);
    };
    await expect.poll(saved).toMatchObject([
      {
        draft: { text, mayHaveArrived: false },
        sentFrom: { conversationId: board.general },
      },
    ]);
    if (!losesChat) {
      const failures = [503, 404];
      await page.route("**/realtime/ticket", (route) =>
        route.fulfill({ status: failures.shift() ?? 404 }),
      );
    }
    await loadAgain(page);
    await expect(composerOf(page)).toHaveValue(text);
    await expect(page.getByTestId("realtime-status")).toHaveText(
      losesChat ? "Live" : "Revoked",
    );
    const note = page.getByRole("listitem", {
      name: "Nech did not send your message to #general",
    });
    await expect(note).toHaveCount(0);
    if (!losesChat) {
      await page.getByTestId("workspace-menu-trigger").click();
      await page.getByTestId("workspace-menu-directory").click();
      await expect(
        page.getByRole("heading", { name: "Your Workspaces" }),
      ).toBeVisible();
      await expect(note).toHaveCount(0);
      await expect
        .poll(saved)
        .toMatchObject([
          { draft: { text }, sentFrom: { workspaceId: board.id } },
        ]);
      return;
    }
    await board.sql`update public.conversation_members set revoked_at = clock_timestamp()
    where conversation_id = ${board.general} and participant_id = ${board.bob.id}`;
    await expect(note).toContainText(text, { timeout: 30_000 });
    await expect(
      note.getByRole("button", { name: "Copy the text" }),
    ).toBeVisible();
    await expect
      .poll(saved)
      .toMatchObject([{ draft: { text }, sentFrom: null }]);
    await loadAgain(page);
    await expect(page.getByTestId("realtime-status")).toHaveText("Live");
    await expect(note).toHaveCount(0);
  });

test("[control:kept-elsewhere] after a load on a different page, a note leads to a message that did not go out", async ({
  page,
  board,
}) => {
  await board.alice.login(page);
  await page.route("**/api/workspaces/*/messages", (route) =>
    route.request().method() === "POST" ? undefined : route.continue(),
  );
  await composerOf(page).fill("Sent in a tunnel");
  await send(page);
  await expect(unsentOf(page)).toHaveAttribute("data-status", "sending");
  await page.getByRole("link", { name: /^vault/iu }).click();
  await expect(
    page.getByRole("textbox", { name: "Message #vault" }),
  ).toBeVisible();
  await waitForKept(page);
  await loadAgain(page);
  await expect(
    page.getByText("A message to #general waits for you", { exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await expect(composerOf(page)).toHaveValue("Sent in a tunnel");
});

test("[control:kept-in-background] a text is safe when the tab goes into the background, before each pause", async ({
  page,
  board,
}) => {
  await board.alice.login(page);
  const open = await openerOf(page, board.alice);
  await page.clock.install();
  await page.clock.pauseAt(new Date(Date.now() + 60_000));
  await composerOf(page).fill("The last letters");
  expect(await readKept(page)).toBeNull();
  await page.evaluate(() =>
    document.dispatchEvent(new Event("visibilitychange")),
  );
  await expect
    .poll(async () => (await open(await readKept(page))) ?? "")
    .toContain("The last letters");
});

const LOGOUT = "**/api/auth/logout";
const EACH_CALL = "**/api/**";
const LOST_ANSWERS: Readonly<
  Record<
    string,
    {
      readonly reachesServer: boolean;
      readonly pageLearnsIt: boolean;
      readonly next: (page: Page) => Promise<unknown>;
    }
  >
> = {
  "arrives, and the page gets no other answer before a load": {
    reachesServer: true,
    pageLearnsIt: false,
    next: (page) => page.reload(),
  },
  "arrives, and a different call is refused first": {
    reachesServer: true,
    pageLearnsIt: true,
    next: (page) =>
      page.evaluate(() => window.dispatchEvent(new Event("online"))),
  },
  "never arrives, and the person loads the page": {
    reachesServer: false,
    pageLearnsIt: false,
    next: (page) => page.reload(),
  },
};

for (const [name, { reachesServer, pageLearnsIt, next }] of Object.entries(
  LOST_ANSWERS,
))
  test(`[control:kept-lost-answer] when a sign-out has no answer but ${name}, the text ${reachesServer ? "is gone in the next session" : "stays, because the session goes on"}`, async ({
    page,
    board,
  }) => {
    page.on("dialog", (dialog) => void dialog.accept());
    await board.alice.login(page);
    await composerOf(page).fill("Before the sign-out");
    await waitForKept(page);
    const isLost = Promise.withResolvers<void>();
    await page.route(LOGOUT, async (route) => {
      if (reachesServer && !pageLearnsIt)
        await page.route(EACH_CALL, (call) => call.abort());
      if (reachesServer) await route.fetch();
      await route.abort();
      isLost.resolve();
    });
    await signOut(page);
    await page
      .getByTestId("sign-out-question")
      .getByRole("button", { name: "Sign out" })
      .click();
    await isLost.promise;
    await Promise.allSettled([next(page)]);
    if (reachesServer) {
      await page.waitForURL((url) => url.pathname === "/login");
      if (!pageLearnsIt) expect(await readKept(page)).not.toBeNull();
      await page.unrouteAll({ behavior: "ignoreErrors" });
      await signInAs(page, board.alice);
      await page.goto(`${board.url}channels/general`);
    }
    if (reachesServer) await expect.poll(() => readKept(page)).toBeNull();
    await expect(composerOf(page)).toHaveValue(
      reachesServer ? "" : "Before the sign-out",
    );
  });

test("[control:kept-two-tabs] a sign-out in one tab ends the text of a second tab too", async ({
  page: secondTab,
  board,
}) => {
  await board.alice.login(secondTab);
  await composerOf(secondTab).fill("Typed in the second tab");
  await waitForKept(secondTab);
  const firstTab = await secondTab.context().newPage();
  await firstTab.goto(`${board.url}channels/general`);
  await signOut(firstTab);
  await firstTab.waitForURL((url) => url.pathname === "/login");
  await signInAs(firstTab, board.alice);
  await secondTab.goto(`${board.url}channels/general`);
  await expect.poll(() => readKept(secondTab)).toBeNull();
  await expect(composerOf(secondTab)).toHaveValue("");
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

test("[control:kept-double-press] a double press moves or deletes one waiting text only", async ({
  page,
  board,
}) => {
  await board.alice.login(page);
  await page.route("**/api/workspaces/*/messages", (route) =>
    route.request().method() === "POST"
      ? route.fulfill({ status: 400, json: {} })
      : route.continue(),
  );
  for (const text of ["The first", "The second"]) {
    await composerOf(page).fill(text);
    await send(page);
    await expect(unsentOf(page).filter({ hasText: text })).toHaveAttribute(
      "data-status",
      "failed",
    );
  }
  await composerOf(page).fill("In the field");
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  await loadAgain(page);
  await expect(olderOf(page)).toContainText("2 other texts wait here");
  const press = (name: string) => olderOf(page).getByRole("button", { name });
  await press("Delete").dblclick();
  await expect(olderOf(page)).toContainText("Another text waits here");
  await expect(olderOf(page)).toContainText("The second");
  await page.waitForTimeout(READY_AFTER_MS + 100);
  await press("Bring back").dblclick();
  await expect(composerOf(page)).toHaveValue("The second");
  await expect(olderOf(page)).toContainText("In the field");
});

test("[control:kept-double-enter] a quick second Enter after a button of a waiting text or of a failed message sends nothing", async ({
  page,
  board,
}) => {
  const tried: string[] = [];
  await board.alice.login(page);
  await page.route("**/api/workspaces/*/messages", (route) => {
    if (route.request().method() !== "POST") return route.continue();
    tried.push(route.request().postData() ?? "");
    return route.fulfill({ status: 400, json: {} });
  });
  const pressEnterTwice = async (button: Locator) => {
    await page.keyboard.press("Tab");
    await button.press("Enter");
    await expect(composerOf(page)).toBeFocused();
    await page.keyboard.press("Enter");
  };
  await composerOf(page).fill("First");
  await send(page);
  await expect(unsentOf(page)).toHaveAttribute("data-status", "failed");
  await composerOf(page).fill("Second");
  await unsentOf(page).getByRole("button", { name: "Delete" }).press("Enter");
  await expect(composerOf(page)).toBeFocused();
  await page.waitForTimeout(READY_AFTER_MS + 100);
  await page.keyboard.press("Enter");
  await expect(unsentOf(page)).toContainText("Second");
  await expect(unsentOf(page)).toHaveAttribute("data-status", "failed");

  await holdLateClickGuard(page);
  await composerOf(page).fill("Third");
  await page.evaluate(() => window.dispatchEvent(new Event("pagehide")));
  await loadAgain(page);
  await expect(olderOf(page)).toContainText("Second");
  await pressEnterTwice(olderOf(page).getByRole("button", { name: "Bring" }));
  await expect(composerOf(page)).toHaveValue("Second");
  await pressEnterTwice(olderOf(page).getByRole("button", { name: "Delete" }));
  await expect(olderOf(page)).toHaveCount(0);
  await expect(composerOf(page)).toHaveValue("Second");
  expect(tried).toHaveLength(2);
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await expect(unsentOf(page)).toHaveAttribute("data-status", "failed");
  await composerOf(page).fill("Fourth");
  await pressEnterTwice(unsentOf(page).getByRole("button", { name: "Retry" }));
  await expect(composerOf(page)).toHaveValue("Fourth");
  await expect(unsentOf(page)).toHaveAttribute("data-status", "failed");
  await pressEnterTwice(unsentOf(page).getByRole("button", { name: "Delete" }));
  await expect(composerOf(page)).toHaveValue("Fourth");
  expect(tried).toHaveLength(4);
});

test("[control:field-file-double-press] a double press on the button of a chosen file removes one file and sends nothing", async ({
  page,
  board,
}) => {
  await holdLateClickGuard(page);
  await board.alice.login(page);
  for (const name of ["one.csv", "two.csv", "three.csv"])
    await chooseFile(page, name);
  await composerOf(page).fill("Not ready yet");
  const tiles = page.getByTestId("file-tile");
  const remove = (name: string) =>
    page.getByRole("button", { name: `Remove ${name}` });
  await remove("one.csv").dblclick();
  await expect(tiles).toHaveCount(2);
  await remove("two.csv").press("Space");
  await expect(remove("three.csv")).toBeFocused();
  await page.keyboard.press("Space");
  await expect(tiles).toHaveCount(1);
  await page.keyboard.press("Shift");
  await page.keyboard.press("Enter");
  await expect(composerOf(page)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(composerOf(page)).toHaveValue("Not ready yet");
  await expect(unsentOf(page)).toHaveCount(0);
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
    .poll(async () => (await open(await readKept(page))) ?? "")
    .toContain(text);
  const opened = await Promise.all(written.map(open));
  const everything = [...written, ...opened].join("\n");
  expect(everything).toContain(text);
  expect(everything).not.toContain(secret);
  expect(everything).not.toContain(board.alice.password);
  expect(written.join("\n")).not.toContain(text);
});
