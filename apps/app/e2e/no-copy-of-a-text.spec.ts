import { createServer } from "node:http";
import { TYPED_TEXT_SCRIPT } from "@nech/ui";
import { expect, type Locator, type Page } from "@playwright/test";
import { joinChat, makeBrowserLink, openBrowserOfGuest } from "./support/guest";
import {
  closeContext,
  PLACE_IS_STEADY_MS,
  signOut,
  test,
  waitUntilReady,
  webOrigin,
  type Board,
} from "./support/harness";

const TEXT = "The offer for the fair";

const composerOf = (page: Page) =>
  page.getByRole("textbox", { name: "Message #general" });

interface Place {
  readonly open: (page: Page, board: Board) => Promise<void>;
  readonly fields: (page: Page) => readonly Locator[];
}

const PLACES: Readonly<Record<string, Place>> = {
  "a chat with a thread": {
    open: async (page, board) => {
      const question = await board.bob.message("Who brings the van?");
      await page.goto(`${board.url}channels/general?thread=${question}`);
    },
    fields: (page) => [
      composerOf(page),
      page.getByTestId("thread-drawer").getByRole("textbox"),
    ],
  },
  "a new request": {
    open: async (page, board) => {
      await page.goto(`${board.url}work?new=request`);
    },
    fields: (page) => [
      page.getByLabel("Task", { exact: true }),
      page.getByLabel("Details", { exact: true }),
    ],
  },
};

async function ignoreAutocomplete(page: Page): Promise<void> {
  await page.addInitScript(() => {
    new MutationObserver(() => {
      for (const field of document.querySelectorAll('[autocomplete="off"]'))
        field.removeAttribute("autocomplete");
    }).observe(document, { childList: true, subtree: true });
  });
}

async function signOutAnyway(page: Page): Promise<void> {
  await signOut(page);
  const question = page.getByTestId("sign-out-question");
  const password = page.getByLabel("Password");
  await expect(question.or(password)).toBeVisible();
  if (await question.isVisible())
    await question.getByRole("button", { name: "Sign out" }).click();
  await expect(password).toBeVisible();
}

async function endSession(page: Page, board: Board): Promise<void> {
  await board.sql`delete from auth.sessions where user_id = ${board.alice.user}::uuid`;
  await page.context().clearCookies();
  await Promise.allSettled([page.goto(`${webOrigin}/login`)]);
  await expect(page.getByLabel("Password")).toBeVisible();
}

async function signInAgain(page: Page, board: Board): Promise<void> {
  const signIn = page.getByRole("button", { name: "Sign in" });
  await waitUntilReady(signIn);
  await page.getByLabel("Email").fill(board.bob.email);
  await page.getByLabel("Password").fill(board.bob.password);
  await signIn.click();
  await expect(page).toHaveURL((url) => url.pathname.startsWith("/w/"));
}

async function goBackTo(page: Page, address: string): Promise<void> {
  for (let steps = 0; steps < 6 && page.url() !== address; steps += 1) {
    const isLoaded = page.waitForEvent("load");
    await page.evaluate(() => {
      setTimeout(() => window.history.back(), 0);
    });
    await isLoaded;
    await page.waitForTimeout(PLACE_IS_STEADY_MS);
  }
  await expect(page).toHaveURL(address);
}

async function expectEmpty(
  page: Page,
  fields: readonly Locator[],
): Promise<void> {
  for (const field of fields) await expect(field).toBeVisible();
  await page.waitForTimeout(PLACE_IS_STEADY_MS);
  for (const field of fields) await expect(field).toHaveValue("");
  expect(await page.content()).not.toContain(TEXT);
}

for (const [name, { open, fields }] of Object.entries(PLACES))
  for (const end of ["an ended session", "a sign-out"])
    for (const browser of ["keeps no copy", "keeps a copy"])
      test(`[control:no-copy-back] after ${end} and a sign-in in the same tab, ${name} has only empty fields, also when the browser ${browser}`, async ({
        page,
        board,
      }) => {
        page.on("dialog", (dialog) => void dialog.accept());
        if (browser === "keeps a copy") await ignoreAutocomplete(page);
        await board.alice.login(page);
        await open(page, board);
        for (const field of fields(page)) await field.pressSequentially(TEXT);
        const address = page.url();
        if (end === "a sign-out") await signOutAnyway(page);
        else await endSession(page, board);
        await signInAgain(page, board);
        await goBackTo(page, address);
        await expectEmpty(page, fields(page));
      });

test("[control:no-copy-guest] a guest who opens a second link in the same tab finds an empty field after Back", async ({
  board,
  browser,
}) => {
  const links = [await makeBrowserLink(board), await makeBrowserLink(board)];
  const { context, tab } = await openBrowserOfGuest(browser);
  try {
    tab.on("dialog", (dialog) => void dialog.accept());
    await ignoreAutocomplete(tab);
    const field = tab.getByRole("textbox", { name: /^Post to #/u });
    await joinChat(tab, links[0] ?? "");
    await field.pressSequentially(TEXT);
    await joinChat(tab, links[1] ?? "");
    await expect(field).toHaveValue("");
    await goBackTo(tab, `${webOrigin}/guest`);
    await expectEmpty(tab, [field]);
  } finally {
    await closeContext(context);
  }
});

test("[control:no-copy-early] a text that the person types before the page is live stays", async ({
  page,
  board,
}) => {
  await board.alice.login(page);
  const isTyped = Promise.withResolvers<void>();
  await page.route("**/_next/static/**/*.js", async (route) => {
    await isTyped.promise;
    await route.continue();
  });
  await page.goto(`${board.url}channels/general`, { waitUntil: "commit" });
  await composerOf(page).pressSequentially(TEXT);
  isTyped.resolve();
  await expect(page.getByTestId("realtime-status")).toHaveText("Live");
  await page.waitForTimeout(PLACE_IS_STEADY_MS);
  await expect(composerOf(page)).toHaveValue(TEXT);
});

const ENOUGH_FOR_A_FIRST_LOOK = " ".repeat(8_192);

async function onAPageThatStillLoads(
  page: Page,
  field: string,
  act: (field: Locator) => Promise<void>,
): Promise<void> {
  const isDone = Promise.withResolvers<void>();
  const site = createServer(async (_request, answer) => {
    answer.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    answer.write(
      `<!doctype html><head><script>${TYPED_TEXT_SCRIPT}</script></head><body>${field}${ENOUGH_FOR_A_FIRST_LOOK}`,
    );
    await isDone.promise;
    answer.end("</body>");
  });
  await new Promise<void>((ready) => site.listen(0, "127.0.0.1", ready));
  try {
    const place = site.address();
    if (place === null || typeof place === "string")
      throw new Error("The slow site has no port");
    await page.goto(`http://127.0.0.1:${place.port}/`, { waitUntil: "commit" });
    await act(page.getByRole("textbox"));
    isDone.resolve();
    await page.waitForLoadState("load");
    await page.waitForTimeout(PLACE_IS_STEADY_MS);
  } finally {
    isDone.resolve();
    site.closeAllConnections();
    site.close();
  }
}

test.describe("[control:no-copy-while-loading] while the page still loads", () => {
  test("a typed letter stands alone in a field that got an old text back", async ({
    page,
  }) => {
    await page.addInitScript((text) => {
      new MutationObserver((_changes, observer) => {
        const field = document.querySelector("textarea");
        if (field === null) return;
        field.value = text;
        observer.disconnect();
      }).observe(document, { childList: true, subtree: true });
    }, TEXT);
    await onAPageThatStillLoads(
      page,
      '<textarea autocomplete="off"></textarea>',
      async (field) => {
        await field.press("b");
        await expect(field).toHaveValue("b");
      },
    );
    await expect(page.getByRole("textbox")).toHaveValue("b");
  });

  test("an email from a password manager stays in a browser that does not know the wish of the field", async ({
    page,
  }) => {
    await page.addInitScript(() => {
      Object.defineProperty(HTMLInputElement.prototype, "autocomplete", {
        get: () => "",
      });
    });
    await onAPageThatStillLoads(
      page,
      '<input type="email" autocomplete="email">',
      (field) =>
        field.evaluate((element) => {
          if (element instanceof HTMLInputElement)
            element.value = "alice@example.com";
        }),
    );
    await expect(page.getByRole("textbox")).toHaveValue("alice@example.com");
  });

  test("a text that a program writes with an input event stays", async ({
    page,
  }) => {
    await onAPageThatStillLoads(page, '<input autocomplete="off">', (field) =>
      field.evaluate((element) => {
        if (element instanceof HTMLInputElement)
          element.value = "Report service";
        element.dispatchEvent(new Event("input", { bubbles: true }));
      }),
    );
    await expect(page.getByRole("textbox")).toHaveValue("Report service");
  });
});
