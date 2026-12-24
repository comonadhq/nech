import { expect, test } from "@playwright/test";

test.describe("the frame while a reader scrolls", () => {
  test("the contents list keeps the current entry in view, down and up again", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 720 });
    await page.goto("/docs/api", { waitUntil: "networkidle" });
    const current = page.locator('.page-contents [aria-current="location"]');
    for (const [id, title] of [
      ["memories", "Memories"],
      ["connections", "Connections"],
      ["me", "Me"],
    ] as const) {
      await page
        .locator(`#${id}`)
        .evaluate((heading) => heading.scrollIntoView());
      await expect(current).toHaveText(title);
      await expect(current).toBeInViewport({ ratio: 1 });
    }
  });
});
