import { expect, type Page } from "@playwright/test";
import {
  assertZeroAxeViolations,
  PLACE_IS_STEADY_MS,
  signOut,
  test,
  webOrigin,
} from "./support/harness";

const composerOf = (page: Page) =>
  page.getByRole("textbox", { name: "Message #general" });

const UNKNOWN = "Nech does not know if you are signed out";
const LOGOUT = "**/api/auth/logout";

const state = (page: Page) => page.getByTestId("sign-out-state");

async function signOutAndLoseTexts(page: Page): Promise<void> {
  await signOut(page);
  const question = page.getByTestId("sign-out-question");
  await expect(question).toContainText(
    "You did not send or save a message. When you sign out, Nech deletes what you wrote.",
  );
  await question.getByRole("button", { name: "Sign out" }).click();
}

test("[control:sign-out-lost] when the sign-out does not arrive, the page says so and keeps the text, and a new try ends the session", async ({
  page,
  board,
}) => {
  await board.alice.login(page);
  const text = "The offer for the fair";
  await composerOf(page).fill(text);
  const address = page.url();
  await page.route(LOGOUT, (route) => route.abort());
  await signOutAndLoseTexts(page);
  await expect(state(page)).toContainText(UNKNOWN);
  await expect(state(page)).toContainText(
    "Your texts stay here until you are signed out.",
  );
  await expect(
    state(page).getByRole("button", { name: "Try again" }),
  ).toBeFocused();
  await assertZeroAxeViolations(page, "a sign-out with no answer");
  expect(page.url()).toBe(address);
  await state(page).getByRole("button", { name: "Stay here" }).click();
  await expect(state(page)).toHaveCount(0);
  await expect(composerOf(page)).toHaveValue(text);
  await board.bob.message("The hall is open.");
  await expect(
    page.getByTestId("message-item").getByText("The hall is open."),
  ).toBeVisible();

  await page.unroute(LOGOUT);
  await page.route(LOGOUT, (route) =>
    route.fulfill({
      status: 403,
      contentType: "application/json",
      body: JSON.stringify({ error: { code: "FORBIDDEN", message: "No." } }),
    }),
  );
  await signOutAndLoseTexts(page);
  await expect(state(page)).toContainText("You are still signed in");
  await page.unroute(LOGOUT);
  await state(page).getByRole("button", { name: "Try again" }).click();
  await page.waitForURL((url) => url.pathname === "/login");
  await page.goto(board.url);
  await expect(page).toHaveURL(/\/login\?next=/u);
});

for (const way of ["a new try", "the live connection"] as const)
  test(`[control:sign-out-answer-lost] when only the answer gets lost, ${way} leads to the sign-in form`, async ({
    page,
    board,
  }) => {
    await board.alice.login(page);
    await page.route(LOGOUT, async (route) => {
      await route.fetch();
      await route.abort();
    });
    if (way === "a new try") {
      await page.route("**/api/workspaces/**", (route) => route.abort());
      await signOut(page);
      await expect(state(page)).toContainText(UNKNOWN);
      await page.unroute(LOGOUT);
      await state(page).getByRole("button", { name: "Try again" }).click();
    } else await signOut(page);
    await expect(page).toHaveURL(/\/login$/u);
    await expect(page.getByLabel("Password")).toBeVisible();
    await page.goto(board.url);
    await expect(page).toHaveURL(/\/login\?next=/u);
  });

test("[control:sign-out-lost-onboarding] the list of workspaces says the same", async ({
  page,
  board,
}) => {
  await board.alice.login(page);
  await page.goto(`${webOrigin}/onboarding`);
  await page.route(LOGOUT, (route) => route.abort());
  await page.getByRole("button", { name: "Sign out" }).click();
  await expect(state(page)).toContainText(UNKNOWN);
  await expect(page).toHaveURL(`${webOrigin}/onboarding`);
  await page.unroute(LOGOUT);
  await state(page).getByRole("button", { name: "Try again" }).click();
  await page.waitForURL((url) => url.pathname === "/login");
});

test("[control:sign-out-onboarding-texts] the list of workspaces asks before a sign-out deletes a text and a file, and the browser does not ask once more", async ({
  page,
  board,
}) => {
  await board.alice.login(page);
  const address = page.url();
  await composerOf(page).fill("The offer for the fair");
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Attach files" }).click();
  await page.getByRole("menuitem", { name: "From this device" }).click();
  await (
    await chooser
  ).setFiles({
    name: "prices.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("Chair,120"),
  });
  await page.getByTestId("workspace-menu-trigger").click();
  await page.getByTestId("workspace-menu-directory").click();
  await page.waitForURL(`${webOrigin}/onboarding`);
  const questions: string[] = [];
  page.on("dialog", (dialog) => {
    questions.push(dialog.type());
    void dialog.accept();
  });
  const signOutHere = page.getByRole("button", { name: "Sign out" });
  await signOutHere.click();
  const question = page.getByTestId("sign-out-question");
  await expect(question).toContainText(
    "Files that you chose for a message did not go out yet. Nech forgets them when you sign out. You did not send or save a message. When you sign out, Nech deletes what you wrote.",
  );
  await assertZeroAxeViolations(page, "the question on the list of workspaces");
  await question.getByRole("button", { name: "Stay here" }).click();
  await expect(question).toHaveCount(0);
  await page.goBack();
  await expect(page).toHaveURL(address);
  await expect(composerOf(page)).toHaveValue("The offer for the fair");
  await page.goForward();
  await signOutHere.click();
  await question.getByRole("button", { name: "Sign out" }).click();
  await page.waitForURL((url) => url.pathname === "/login");
  await expect(page.getByLabel("Password")).toBeVisible();
  expect(questions).toEqual([]);
});

test("[control:sign-out-one-load] after a sign-out the chat sends no read position, so the sign-in form opens one time", async ({
  page,
  board,
}) => {
  await board.alice.login(page);
  await page.route("**/conversations/read", (route) => route.abort());
  await board.bob.message("The hall is open.");
  await expect(
    page.getByTestId("message-item").getByText("The hall is open."),
  ).toBeVisible();
  await page.waitForTimeout(PLACE_IS_STEADY_MS);
  const calls: string[] = [];
  page.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (/\/(login|logout|read)$/u.test(pathname))
      calls.push(pathname.split("/").at(-1) ?? "");
  });
  await signOut(page);
  await expect(page.getByLabel("Password")).toBeVisible();
  await page.waitForTimeout(PLACE_IS_STEADY_MS);
  expect(calls.slice(calls.indexOf("logout"))).toEqual(["logout", "login"]);
});

for (const moment of ["before", "after"] as const)
  test(`[control:sign-out-late-answer] a refused read position ${moment} the answer to the sign-out opens no second sign-in form`, async ({
    page,
    board,
  }) => {
    await board.alice.login(page);
    const isRead = Promise.withResolvers<void>();
    const isRefused = Promise.withResolvers<void>();
    await page.route("**/conversations/read", async (route) => {
      isRead.resolve();
      await isRefused.promise;
      await route.fulfill({
        status: 401,
        json: { error: { code: "UNAUTHENTICATED", message: "No session" } },
      });
    });
    await page.route("**/api/auth/logout", async (route) => {
      if (moment === "before") {
        isRefused.resolve();
        await page.waitForTimeout(PLACE_IS_STEADY_MS);
      }
      await route.continue();
    });
    const forms: string[] = [];
    await page.route("**/login", async (route) => {
      forms.push(route.request().method());
      isRefused.resolve();
      await page.waitForTimeout(PLACE_IS_STEADY_MS);
      await route.continue();
    });
    await board.bob.message("The hall is open.");
    await isRead.promise;
    await signOut(page);
    await expect(page.getByLabel("Password")).toBeVisible();
    await page.waitForTimeout(PLACE_IS_STEADY_MS);
    expect(forms).toEqual(["GET"]);
  });
