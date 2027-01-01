import { expect } from "@playwright/test";
import { closeContext, test } from "./support/harness";

test("[control:message-delete-twice] a double tap or a held Enter key on Delete only asks, and the message stays", async ({
  board,
  browser,
}) => {
  await board.bob.message("The roof is ready");
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  try {
    const page = await context.newPage();
    await board.bob.login(page);
    const deletions: string[] = [];
    page.on("request", (request) => {
      if (request.method() === "DELETE") deletions.push(request.url());
    });
    const message = page
      .getByTestId("message-item")
      .filter({ hasText: "The roof is ready" });
    const start = message.getByRole("button", { name: "Delete", exact: true });
    const confirm = message.getByRole("button", { name: "Confirm delete" });
    const box = await start.boundingBox();
    if (box === null) throw new Error("no place of Delete");
    const place = [box.x + box.width / 2, box.y + box.height / 2] as const;
    await page.touchscreen.tap(...place);
    await expect(confirm).toBeVisible();
    await page.touchscreen.tap(...place);
    await page.waitForTimeout(300);
    expect(deletions).toEqual([]);
    await expect(confirm).toBeVisible();
    await message.getByRole("button", { name: "Cancel" }).tap();

    await start.focus();
    for (let press = 0; press < 20; press += 1) {
      await page.keyboard.down("Enter");
      await page.waitForTimeout(30);
    }
    await page.keyboard.up("Enter");
    expect(deletions).toEqual([]);

    await confirm.tap();
    await expect(page.getByTestId("deleted-tombstone")).toHaveCount(1);
    expect(deletions).toHaveLength(1);
  } finally {
    await closeContext(context);
  }
});
