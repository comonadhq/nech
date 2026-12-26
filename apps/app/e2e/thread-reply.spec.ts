import { expect, type Browser, type Page } from "@playwright/test";
import { closeContext, test, type Board } from "./support/harness";

const drawerOf = (page: Page) => page.getByTestId("thread-drawer");
const replyOf = (page: Page) =>
  drawerOf(page).getByRole("textbox", { name: "Reply in thread" });
const channelChoiceOf = (page: Page) =>
  drawerOf(page).getByRole("checkbox", { name: "Also send to channel" });

async function openThread(page: Page, text: string): Promise<void> {
  const card = page.getByTestId("message-item").filter({ hasText: text });
  await card.hover();
  await card.getByRole("button", { name: /reply/i }).first().click();
  await expect(replyOf(page)).toBeVisible();
}

test("[control:reply-stays] a reply that nobody sent stays when the window gets narrow and wide, after Close, and in its own thread only", async ({
  board,
  page,
}) => {
  await board.alice.message("Who has the invoice?");
  await board.alice.message("Who books the trip?");
  await board.bob.login(page);
  await page.setViewportSize({ width: 1200, height: 844 });
  await openThread(page, "Who has the invoice?");
  await replyOf(page).fill("I have it, one minute");
  await channelChoiceOf(page).click();

  for (const width of [500, 1200]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(drawerOf(page)).toHaveCount(1);
    await expect(replyOf(page)).toHaveValue("I have it, one minute");
    await expect(channelChoiceOf(page)).toBeChecked();
  }

  await openThread(page, "Who books the trip?");
  await expect(replyOf(page)).toHaveValue("");
  await replyOf(page).fill("Not me");
  await expect(channelChoiceOf(page)).not.toBeChecked();
  await drawerOf(page).getByRole("button", { name: "Close thread" }).click();
  await expect(drawerOf(page)).toHaveCount(0);
  await openThread(page, "Who has the invoice?");
  await expect(replyOf(page)).toHaveValue("I have it, one minute");

  await channelChoiceOf(page).click();
  await drawerOf(page).getByRole("button", { name: "Send reply" }).click();
  await expect(
    drawerOf(page)
      .getByTestId("thread-message-body")
      .filter({ hasText: "I have it, one minute" }),
  ).toBeVisible();
  await expect(replyOf(page)).toHaveValue("");
});

test("[control:reply-unsent-asks-phone] on a phone, one failed reply with only a text is enough for the question of the browser", async ({
  board,
  browser,
}) => {
  await board.alice.message("Who has the invoice?");
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  const page = await context.newPage();
  await board.bob.login(page);
  await page.route("**/api/workspaces/*/messages", (route) =>
    route.request().method() === "POST" ? route.abort() : route.continue(),
  );
  await openThread(page, "Who has the invoice?");
  await replyOf(page).fill("I have it");
  await drawerOf(page).getByRole("button", { name: "Send reply" }).tap();
  await expect(drawerOf(page).getByTestId("unsent-message")).toHaveAttribute(
    "data-status",
    "failed",
  );
  await drawerOf(page).getByRole("button", { name: "Close thread" }).tap();
  await expect(drawerOf(page)).toHaveCount(0);

  const question = page.waitForEvent("dialog");
  await page.evaluate(() => {
    setTimeout(() => window.location.reload(), 0);
  });
  const dialog = await question;
  expect(dialog.type()).toBe("beforeunload");
  await dialog.dismiss();
  await openThread(page, "Who has the invoice?");
  await expect(drawerOf(page).getByTestId("unsent-message")).toContainText(
    "I have it",
  );
  await closeContext(context);
});

test("[control:reply-unsent-asks] a reply that failed keeps its text and its files, and the browser asks before the page closes", async ({
  board,
  page,
}) => {
  await board.alice.message("Who has the invoice?");
  await board.bob.login(page);
  await page.route("**/api/workspaces/*/artefacts", (route) =>
    route.request().method() === "POST" ? route.abort() : route.continue(),
  );
  await openThread(page, "Who has the invoice?");
  const chooser = page.waitForEvent("filechooser");
  await drawerOf(page).getByRole("button", { name: "Attach files" }).click();
  await page.getByRole("menuitem", { name: "From this device" }).click();
  await (
    await chooser
  ).setFiles({
    name: "invoice.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("Chair,120"),
  });
  await replyOf(page).fill("Here it is");
  await drawerOf(page).getByRole("button", { name: "Send reply" }).click();
  const unsent = drawerOf(page).getByTestId("unsent-message");
  await expect(unsent).toHaveAttribute("data-status", "failed");
  await expect(unsent).toContainText("Here it is");
  await expect(unsent).toContainText("invoice.csv");

  const question = page.waitForEvent("dialog");
  await page.evaluate(() => {
    setTimeout(() => window.location.reload(), 0);
  });
  const dialog = await question;
  expect(dialog.type()).toBe("beforeunload");
  await dialog.dismiss();
  await expect(unsent).toContainText("Here it is");

  await page.unroute("**/api/workspaces/*/artefacts");
  await unsent.getByRole("button", { name: "Retry" }).click();
  await expect(drawerOf(page).getByTestId("artefact-card")).toHaveCount(1, {
    timeout: 30_000,
  });
  await expect(unsent).toHaveCount(0);
});

test("[control:reply-no-thread] a thread that did not load takes no reply, and an unsent reply stays in view with its reason", async ({
  board,
  page,
}) => {
  await board.alice.message("Who has the invoice?");
  await board.bob.login(page);
  await page.route("**/api/workspaces/*/messages", (route) =>
    route.request().method() === "POST" ? route.abort() : route.continue(),
  );
  await openThread(page, "Who has the invoice?");
  await replyOf(page).fill("I have it");
  await drawerOf(page).getByRole("button", { name: "Send reply" }).click();
  const unsent = drawerOf(page).getByTestId("unsent-message");
  await expect(unsent).toHaveAttribute("data-status", "failed");
  await drawerOf(page).getByRole("button", { name: "Close thread" }).click();

  await page.route("**/api/workspaces/*/messages/thread*", (route) =>
    route.abort(),
  );
  await openThread(page, "Who has the invoice?");
  await expect(unsent).toContainText("I have it");
  await expect(unsent.getByRole("button", { name: "Delete" })).toBeVisible();
  await expect(replyOf(page)).toBeDisabled();
});

test("[control:reply-toast-open] Open of the note shows the thread with the failed reply, also when a different thread is open", async ({
  board,
  page,
}) => {
  await board.alice.message("Who has the invoice?");
  await board.alice.message("Who books the trip?");
  await board.bob.login(page);
  const gate = Promise.withResolvers<void>();
  await page.route("**/api/workspaces/*/messages", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    await gate.promise;
    await route.abort();
  });
  await openThread(page, "Who has the invoice?");
  await replyOf(page).fill("I have it");
  await drawerOf(page).getByRole("button", { name: "Send reply" }).click();
  await openThread(page, "Who books the trip?");
  await expect(drawerOf(page)).toContainText("Who books the trip?");
  gate.resolve();
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await expect(drawerOf(page)).toContainText("Who has the invoice?");
  await expect(drawerOf(page).getByTestId("unsent-message")).toContainText(
    "I have it",
  );
});

async function deleteFirstMessage(
  board: Board,
  browser: Browser,
): Promise<void> {
  const context = await browser.newContext();
  const pageOfAlice = await context.newPage();
  await board.alice.login(pageOfAlice);
  const message = pageOfAlice.getByTestId("message-item");
  await message.hover();
  await message.getByRole("button", { name: "Delete" }).click();
  const deletion = pageOfAlice.waitForResponse(
    (response) => response.request().method() === "DELETE",
  );
  await message.getByRole("button", { name: "Confirm delete" }).click();
  expect((await deletion).ok()).toBe(true);
  await closeContext(context);
}

test("[control:reply-root-deleted] when somebody deletes the first message, the text of the reply stays readable", async ({
  board,
  browser,
  page,
}) => {
  await board.alice.message("Who has the invoice?");
  await board.bob.login(page);
  await openThread(page, "Who has the invoice?");
  await replyOf(page).fill("A long answer");
  await deleteFirstMessage(board, browser);
  await expect(drawerOf(page)).toContainText("The root message was deleted.");
  await expect(drawerOf(page).getByText("A long answer")).toBeVisible();
  await drawerOf(page)
    .getByRole("button", { name: "Delete your reply" })
    .click();
  await expect(drawerOf(page).getByText("A long answer")).toHaveCount(0);
});

test("[control:reply-root-deleted-file] when somebody deletes the first message, a person can take a chosen file away", async ({
  board,
  browser,
  page,
}) => {
  await board.alice.message("Who has the invoice?");
  await board.bob.login(page);
  await openThread(page, "Who has the invoice?");
  const chooser = page.waitForEvent("filechooser");
  await drawerOf(page).getByRole("button", { name: "Attach files" }).click();
  await page.getByRole("menuitem", { name: "From this device" }).click();
  await (
    await chooser
  ).setFiles({
    name: "invoice.csv",
    mimeType: "text/csv",
    buffer: Buffer.from("Chair,120"),
  });
  await expect(drawerOf(page).getByTestId("file-tile")).toHaveCount(1);
  await deleteFirstMessage(board, browser);
  await expect(drawerOf(page)).toContainText("The root message was deleted.");
  await expect(drawerOf(page).getByText("invoice.csv")).toBeVisible();
  await drawerOf(page)
    .getByRole("button", { name: "Delete your reply" })
    .click();
  await expect(drawerOf(page).getByText("invoice.csv")).toHaveCount(0);
  const questions: string[] = [];
  page.on("dialog", (dialog) => {
    questions.push(dialog.type());
    void dialog.accept();
  });
  await page.reload();
  expect(questions).toEqual([]);
});
