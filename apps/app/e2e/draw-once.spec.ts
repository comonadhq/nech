import { expect } from "@playwright/test";
import { countDrawn, drawnOn } from "./support/drawn";
import { test } from "./support/harness";

const MESSAGES_AND_TABLES =
  '[data-testid="message-item"], [role="region"][aria-label="Message table"]';

for (const width of [1440, 390]) {
  test(`[control:draw-once] a chat at ${width} px keeps the messages and the table that the server drew`, async ({
    board,
    page,
  }) => {
    for (const text of ["First", "Second", "| Key |\n| --- |\n| blue |"])
      await board.alice.message(text);
    await page.setViewportSize({ width, height: 844 });
    await board.bob.login(page);
    await countDrawn(page, MESSAGES_AND_TABLES);
    await page.reload();
    await expect(page.getByTestId("realtime-status")).toHaveText("Live");
    await page
      .getByRole("textbox", { name: "Message #general" })
      .fill("The page works");
    expect(await drawnOn(page)).toEqual({ drawn: 4, gone: 0 });
  });

  test(`[control:draw-once-thread] a link to a Thread at ${width} px opens it ${width === 390 ? "over" : "beside"} the chat`, async ({
    board,
    page,
  }) => {
    const root = await board.alice.message("The root of a Thread");
    await page.setViewportSize({ width, height: 844 });
    await board.bob.login(page);
    await page.goto(`${page.url()}?thread=${root}`);
    await expect(page.getByTestId("thread-drawer")).toBeVisible();
    await expect(page.getByRole("dialog", { name: "Thread" })).toHaveCount(
      width === 390 ? 1 : 0,
    );
    await expect(
      page.getByRole("separator", { name: "Resize thread panel" }),
    ).toHaveCount(width === 390 ? 0 : 1);
  });
}

test("[control:draw-once-width] a change of the width moves the open Thread and keeps the chat", async ({
  board,
  page,
}) => {
  const root = await board.alice.message("The root of a Thread");
  await page.setViewportSize({ width: 1440, height: 844 });
  await board.bob.login(page);
  await countDrawn(page, '[data-testid="message-feed"]');
  await page.goto(`${page.url()}?thread=${root}`);
  const beside = page.getByRole("separator", { name: "Resize thread panel" });
  const over = page.getByRole("dialog", { name: "Thread" });
  await expect(beside).toHaveCount(1);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(over).toHaveCount(1);
  await expect(beside).toHaveCount(0);
  await page.setViewportSize({ width: 1440, height: 844 });
  await expect(beside).toHaveCount(1);
  await expect(over).toHaveCount(0);
  expect(await drawnOn(page)).toEqual({ drawn: 1, gone: 0 });
});
