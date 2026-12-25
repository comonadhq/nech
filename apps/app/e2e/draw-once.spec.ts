import { expect } from "@playwright/test";
import { test } from "./support/harness";

for (const width of [1440, 390]) {
  test(`[control:draw-once] a chat at ${width} px keeps the messages that the server drew`, async ({
    board,
    page,
  }) => {
    for (const text of ["First", "Second", "Third"])
      await board.alice.message(text);
    await page.setViewportSize({ width, height: 844 });
    await board.bob.login(page);
    await page.addInitScript(() => {
      const drawn = new Set<Element>();
      Reflect.set(window, "drawnMessages", drawn);
      new MutationObserver(() => {
        for (const message of document.querySelectorAll(
          '[data-testid="message-item"]',
        ))
          drawn.add(message);
      }).observe(document, { childList: true, subtree: true });
    });
    await page.reload();
    await expect(page.getByTestId("realtime-status")).toHaveText("Live");
    await page
      .getByRole("textbox", { name: "Message #general" })
      .fill("The page works");
    expect(
      await page.evaluate(() => {
        const drawn: unknown = Reflect.get(window, "drawnMessages");
        return drawn instanceof Set ? drawn.size : 0;
      }),
    ).toBe(3);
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
