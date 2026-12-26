import { expect, type Page } from "@playwright/test";
import { PLACE_IS_STEADY_MS, test, webOrigin } from "./support/harness";

const composerOf = (page: Page) =>
  page.getByRole("textbox", { name: "Message #general" });
const replyOf = (page: Page) =>
  page.getByTestId("thread-drawer").getByRole("textbox");

test("[control:no-copy-back] after a sign-in in the same tab, the Back button shows a chat and a thread with empty fields", async ({
  page,
  board,
}) => {
  const offer = await board.bob.message("The offer for the fair");
  await board.alice.login(page);
  await page
    .getByTestId("message-item")
    .filter({ hasText: "The offer for the fair" })
    .getByRole("button", { name: "Reply in thread" })
    .click();
  await page.waitForURL((url) => url.searchParams.get("thread") === offer);
  await replyOf(page).pressSequentially("A reply");
  await composerOf(page).pressSequentially("A message");
  const chat = page.url();
  await board.sql`delete from auth.sessions where user_id = ${board.alice.user}::uuid`;
  await page.context().clearCookies();
  await page.goto(`${webOrigin}/login`);
  await page.getByLabel("Email").fill(board.bob.email);
  await page.getByLabel("Password").fill(board.bob.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL((url) => url.pathname.startsWith("/w/"));

  await page.goBack();
  await page.goBack();
  await expect(page).toHaveURL(chat);
  await expect(page.getByTestId("realtime-status")).toHaveText("Live");
  await page.waitForTimeout(PLACE_IS_STEADY_MS);
  await expect(composerOf(page)).toHaveValue("");
  await expect(replyOf(page)).toHaveValue("");
  expect(await page.content()).not.toContain("A reply");
});
