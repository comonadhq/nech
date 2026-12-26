import { expect, type Page, type Route } from "@playwright/test";
import { chatRow } from "./support/chats";
import {
  PLACE_IS_STEADY_MS,
  test,
  webOrigin,
  type Board,
} from "./support/harness";
import { backToChats, PHONE, tab } from "./support/phone";

const OLD = "The van comes on Tuesday.";
const NEW = "The van comes on Wednesday.";
const CHANGED = "This message changed after you started.";

const addressOf = (board: Board, path: string) =>
  `${webOrigin}/w/${board.slug}/${path}`;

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
    fail: (message: string) =>
      answer((route) =>
        route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({ error: { message } }),
        }),
      ),
  };
}

const holdEdit = (page: Page) =>
  holdWrite(page, "**/api/workspaces/*/messages", "PATCH");

async function leaveAndComeBack(page: Page, board: Board): Promise<void> {
  await backToChats(page).click();
  await page.waitForURL(addressOf(board, "chats"));
  await chatRow(page, "general").click();
  await page.waitForURL(addressOf(board, "channels/general"));
}

const useOldBrowser = (page: Page) =>
  page.addInitScript(() => {
    Object.defineProperty(window, "navigation", { value: undefined });
  });

test.use({ viewport: PHONE });

test("[control:edit-save-return] an edit that still saves is closed after a return, so no later word gets lost", async ({
  page,
  board,
}) => {
  const messageId = await board.alice.message(OLD);
  await board.alice.login(page, "channels/general");
  const message = page.locator(`[data-message-id="${messageId}"]`);
  await message.getByRole("button", { name: "Edit", exact: true }).click();
  await field(page).fill(NEW);

  const lost = await holdEdit(page);
  await message.getByRole("button", { name: "Save changes" }).click();
  await lost.isSent;
  await leaveAndComeBack(page, board);
  await expect(field(page)).toHaveValue(NEW);
  await expect(field(page)).toBeDisabled();
  await expect(
    message.getByRole("button", { name: "Saving..." }),
  ).toBeDisabled();
  await lost.fail("Nech has a problem.");
  await expect(message).toContainText("Nech has a problem.");
  await expect(field(page)).toHaveValue(NEW);

  await field(page).fill(`${NEW} At nine.`);
  const saved = await holdEdit(page);
  await message.getByRole("button", { name: "Save changes" }).click();
  await saved.isSent;
  await leaveAndComeBack(page, board);
  await expect(field(page)).toBeDisabled();
  await saved.letGo();
  await expect(field(page)).toHaveCount(0);
  await expect(message).toContainText(`${NEW} At nine.`);
});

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

test("[control:publish-return] instructions that a person published before they left are no open text after it", async ({
  page,
  board,
}) => {
  await board.alice.login(page, "channels/general");
  const openInstructions = () =>
    page.getByRole("tab", { name: "Instructions" }).click();
  const body = page.getByLabel("Instruction body");
  await openInstructions();
  await body.fill("Ask Bob before you order.");
  const publish = await holdWrite(
    page,
    "**/api/workspaces/*/channels/instructions",
    "POST",
  );
  await page.getByRole("button", { name: "Publish v1" }).click();
  await publish.isSent;
  await leaveAndComeBack(page, board);
  await openInstructions();
  await expect(body).toHaveValue("Ask Bob before you order.");
  await expect(body).toBeDisabled();
  await backToChats(page).click();
  await page.waitForURL(addressOf(board, "chats"));
  const answer = page.waitForResponse(/\/channels\/instructions$/u);
  await publish.letGo();
  expect((await answer).ok()).toBe(true);
  await board.alice.api("channel-instructions", {
    conversationId: board.general,
    body: "Never order on Sunday.",
  });
  await chatRow(page, "general").click();
  await page.waitForURL(addressOf(board, "channels/general"));
  await openInstructions();
  await expect(body).toHaveValue("Never order on Sunday.");
  await expect(page.getByRole("button", { name: "Keep my text" })).toHaveCount(
    0,
  );
});

test("[control:publish-late-answer] while the answer of a publish is on its way, the field stays closed, also when the new version shows already", async ({
  page,
  board,
}) => {
  await board.alice.login(page, "channels/general");
  const openInstructions = () =>
    page.getByRole("tab", { name: "Instructions" }).click();
  const body = page.getByLabel("Instruction body");
  await openInstructions();
  await body.fill("Ask Bob before you order.");
  const isStored = Promise.withResolvers<void>();
  const isAwaited = Promise.withResolvers<void>();
  await page.route(
    "**/api/workspaces/*/channels/instructions",
    async (route) => {
      if (route.request().method() !== "POST") return route.fallback();
      await route.fetch();
      isStored.resolve();
      await isAwaited.promise;
      await route.abort();
    },
  );
  await page.getByRole("button", { name: "Publish v1" }).click();
  await isStored.promise;
  await leaveAndComeBack(page, board);
  await openInstructions();
  await expect(page.getByTestId("instruction-version-1")).toBeVisible();
  await expect(body).toBeDisabled();
  await page.waitForTimeout(PLACE_IS_STEADY_MS);
  await expect(body).toBeDisabled();
  isAwaited.resolve();
  await expect(body).toBeEnabled();
  await body.fill("Ask Bob before you order. Never on Sunday.");
  await page.waitForTimeout(PLACE_IS_STEADY_MS);
  await expect(body).toHaveValue("Ask Bob before you order. Never on Sunday.");
  await expect(page.getByRole("button", { name: "Publish v2" })).toBeEnabled();
});

for (const link of ["the chat", "a thread", "nothing"] as const)
  test(`[control:chats-back-old-link] in a browser with no list of its steps, Back shows Chats also after a thread and a link to ${link} inside the chat`, async ({
    page,
    board,
  }) => {
    await useOldBrowser(page);
    const chat = addressOf(board, "channels/general");
    const offer = await board.alice.message("The offer for the fair");
    await board.alice.message(
      `Look at ${link === "a thread" ? `${chat}?thread=${offer}` : chat}`,
    );
    await board.alice.login(page, "work");
    await tab(page, "Chats").click();
    await chatRow(page, "general").click();
    await page.waitForURL(chat);
    const thread = page.getByTestId("thread-drawer");
    const message = page
      .getByTestId("message-item")
      .filter({ hasText: "Look at" });
    if (link === "a thread") {
      await message.getByTestId("workspace-link").click();
      await expect(thread).toContainText("The offer for the fair");
    } else {
      await message.getByRole("button", { name: "Reply in thread" }).click();
      await expect(thread).toBeVisible();
    }
    if (link === "the chat") await thread.getByRole("link").first().click();
    else await thread.getByRole("button", { name: "Close thread" }).click();
    await expect(thread).toBeHidden();
    await expect(page).toHaveURL(chat);
    if (link === "nothing") {
      await page.getByRole("tab", { name: "Members" }).click();
      await expect(page).toHaveURL(`${chat}?view=members`);
    }
    await backToChats(page).evaluate((control) => {
      if (!(control instanceof HTMLElement)) return;
      control.click();
      control.click();
    });
    await expect(page).toHaveURL(addressOf(board, "chats"));
    if (link !== "nothing") return;
    await page.waitForTimeout(PLACE_IS_STEADY_MS);
    await expect(page).toHaveURL(addressOf(board, "chats"));
    await page.goBack();
    await expect(page).toHaveURL(addressOf(board, "work"));
  });
