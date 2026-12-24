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

test("the date line of the changelog leaves the whole focus ring in view when a reader goes back", async ({
  page,
}) => {
  await page.setViewportSize({ width: 720, height: 450 });
  await page.goto("/changelog");
  await page.locator("footer a").first().focus();
  const cut: string[] = [];
  let seen = 0;
  for (let press = 0; press < 80; press += 1) {
    await page.keyboard.press("Shift+Tab");
    const place = await page.evaluate(() => {
      const link = document.activeElement;
      const date = link?.closest(".release-day")?.querySelector("h2");
      if (!link || !date) return null;
      const { outlineOffset, outlineWidth } = getComputedStyle(link);
      const ring = parseFloat(outlineOffset) + parseFloat(outlineWidth);
      return {
        name: link.textContent ?? "",
        ringTop: link.getBoundingClientRect().top - ring,
        dateBottom: date.getBoundingClientRect().bottom,
      };
    });
    if (place === null) continue;
    seen += 1;
    if (place.ringTop < place.dateBottom) cut.push(place.name);
  }
  expect(seen).toBeGreaterThan(20);
  expect(cut).toEqual([]);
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
