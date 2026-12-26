import { expect, type Page, type Route } from "@playwright/test";
import { PLACE_IS_STEADY_MS, test } from "./support/harness";
import { PHONE } from "./support/phone";

const OLD = "The van comes on Tuesday.";
const NEW = "The van comes on Wednesday.";
const CHANGED = "This message changed after you started.";

const field = (page: Page) => page.getByLabel("Edit message");

async function holdWrite(page: Page, address: string, method: string) {
  const isHeld = Promise.withResolvers<Route>();
  await page.route(address, (route) =>
    route.request().method() === method
      ? isHeld.resolve(route)
      : route.fallback(),
  );
  const answer = async (give: (route: Route) => Promise<void>) => {
    await give(await isHeld.promise);
    await page.unroute(address);
  };
  return {
    isSent: isHeld.promise,
    letGo: () => answer((route) => route.continue()),
  };
}

const holdEdit = (page: Page) =>
  holdWrite(page, "**/api/workspaces/*/messages", "PATCH");

test.use({ viewport: PHONE });

test("[control:edit-save-thread] an edit in a thread that closes before the answer is not open again", async ({
  page,
  board,
}) => {
  const { alice } = board;
  const root = await alice.message("The offer for the fair");
  await alice.write("messages", {
    conversationId: board.general,
    threadRootMessageId: root,
    blocks: [{ type: "text", text: OLD }],
  });
  await alice.login(page, `channels/general?thread=${root}`);
  const thread = page.getByTestId("thread-drawer");
  const reply = thread.getByTestId("thread-message-item").last();
  await expect(reply).toContainText(OLD);
  await reply.getByRole("button", { name: "Edit", exact: true }).click();
  await field(page).fill(NEW);
  const saved = await holdEdit(page);
  await reply.getByRole("button", { name: "Save changes" }).click();
  await saved.isSent;
  await thread.getByRole("button", { name: "Close thread" }).click();
  await expect(thread).toBeHidden();
  const answer = page.waitForResponse(
    (response) => response.request().method() === "PATCH",
  );
  await saved.letGo();
  expect((await answer).status()).toBe(200);
  await page
    .getByTestId("message-item")
    .filter({ hasText: "The offer for the fair" })
    .getByRole("button", { name: /repl/iu })
    .first()
    .click();
  await expect(reply).toContainText(NEW);
  await page.waitForTimeout(PLACE_IS_STEADY_MS);
  await expect(field(page)).toHaveCount(0);
  await expect(thread).not.toContainText(CHANGED);
});
