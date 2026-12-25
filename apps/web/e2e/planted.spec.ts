import { expect, test } from "@playwright/test";

test("planted: a public page has no such heading", async ({ page }) => {
  await page.goto("/docs/memory");
  await expect(page.getByRole("heading", { name: "Not there" })).toBeVisible();
});
