import { expect, type Locator } from "@playwright/test";
import { joinChat, makeBrowserLink, openBrowserOfGuest } from "./support/guest";
import { assertZeroAxeViolations, closeContext, test } from "./support/harness";
import { backToChats, expectSafeControls, setSafeArea } from "./support/phone";

test("[control:phone-safe-chat] a message and a thread reply clear the edges in both orientations", async ({
  page,
  board,
}) => {
  await board.alice.message("Can you book the van?");
  await board.alice.login(page);
  await setSafeArea(page);
  const chat = page.getByTestId("composer-area");
  const thread = page.getByTestId("thread-drawer");
  const check = async (area: Locator) => {
    const controls = area.locator(
      'textarea, [aria-label="Attach files"], [aria-label="Send message"], [aria-label="Send reply"]',
    );
    await expect(controls).toHaveCount(3);
    await expectSafeControls(controls);
  };
  await chat.getByRole("textbox").fill("I can book it today.");
  await check(chat);
  await expectSafeControls(backToChats(page));
  await assertZeroAxeViolations(page, "chat above the home indicator");
  await setSafeArea(page, "landscape");
  await check(chat);
  await page.getByRole("button", { name: "Reply in thread" }).click();
  await thread
    .getByRole("textbox", { name: "Reply in thread" })
    .fill("Which day?");
  await check(thread);
  await assertZeroAxeViolations(page, "thread in landscape");
  await setSafeArea(page);
  await check(thread);
  await assertZeroAxeViolations(page, "thread above the home indicator");
});

test("[control:phone-safe-guest] a guest can scroll the message field and Send above the home indicator", async ({
  board,
  browser,
}) => {
  const link = await makeBrowserLink(board);
  const { context, tab } = await openBrowserOfGuest(browser);
  try {
    await joinChat(tab, link);
    await setSafeArea(tab);
    const field = tab.getByLabel("Post to #General");
    const send = tab.getByRole("button", { name: "Send message" });
    await field.fill("We need six tables.");
    await send.evaluate((button) => button.scrollIntoView({ block: "center" }));
    await expect(send).toBeEnabled();
    await expectSafeControls(field.or(send), "page");
    await assertZeroAxeViolations(tab, "the chat of a guest");
  } finally {
    await closeContext(context);
  }
});
