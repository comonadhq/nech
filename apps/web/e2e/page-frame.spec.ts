import { expect, test, type Locator } from "@playwright/test";

const leftOf = async (part: Locator) =>
  Math.round((await part.first().boundingBox())?.x ?? NaN);

test("the text of an agent row starts as far left as the text of a prompt row", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/docs/agents");
  expect(await leftOf(page.locator(".docs-row-detail"))).toBe(
    await leftOf(page.locator(".page-rows dd")),
  );
});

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
