import { expect } from "@playwright/test";
import { test, assertZeroAxeViolations, closeContext } from "./support/harness";

for (const theme of ["light", "dark"] as const) {
  for (const width of [1440, 390]) {
    test(`[control:thread-labels] label, filter and clear a thread in ${theme} at ${width}`, async ({
      board,
      page,
      browser,
    }) => {
      const text = "The hotel sent the invoice for both rooms.";
      const other = "The train tickets are in the shared folder.";
      await board.alice.message(other);
      await board.alice.message(text);
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await page.emulateMedia({ colorScheme: theme });
      await board.bob.login(page);
      const context = await browser.newContext();
      try {
        const viewer = await context.newPage();
        await board.alice.login(viewer);
        await expect(viewer.getByText(text, { exact: true })).toBeVisible();
        const row = page.getByTestId("message-item").filter({ hasText: text });
        const edit = row.getByRole("button", { name: "Label", exact: true });
        const check = async (name: string) => {
          await assertZeroAxeViolations(page, name);
          expect(
            await page.evaluate(
              () => document.documentElement.scrollWidth <= innerWidth,
            ),
          ).toBe(true);
        };
        await edit.click();
        await page.getByLabel("Label name", { exact: true }).fill("invoice");
        await page.getByLabel("Value", { exact: true }).fill("pending");
        await page.getByRole("button", { name: "Save label" }).click();
        const pending = row.getByRole("button", { name: "invoice: pending" });
        await expect(pending).toBeVisible();
        await expect(
          viewer.getByRole("button", { name: "invoice: pending" }),
        ).toBeVisible();
        await check("Labeled thread");
        await pending.click();
        await expect(page.getByText(other)).toHaveCount(0);
        const clear = page.getByRole("button", { name: "Clear label filter" });
        await expect(clear).toBeVisible();
        await expect(pending).toBeVisible();
        await check("Filtered thread");
        await edit.click();
        await page.getByRole("button", { name: "Edit invoice" }).click();
        await page.getByLabel("Value", { exact: true }).fill("paid");
        await check("Edit label");
        if (process.env.NECH_LABEL_PICTURES)
          await page.screenshot({
            path: `${process.env.NECH_LABEL_PICTURES}/${width === 390 ? "phone" : "desktop"}-${theme}.png`,
          });
        await page.getByRole("button", { name: "Save label" }).click();
        await expect(
          page.getByText("No threads match this label."),
        ).toBeVisible();
        await check("No matching threads");
        await page.getByRole("button", { name: "Clear filters" }).click();
        await expect(page.getByText(other)).toBeVisible();
        const paid = row.getByRole("button", { name: "invoice: paid" });
        await paid.click();
        await clear.click();
        await expect(page.getByText(other)).toBeVisible();
        await edit.click();
        await page.getByRole("button", { name: "Remove invoice" }).click();
        await expect(paid).toHaveCount(0);
      } finally {
        await closeContext(context);
      }
    });
  }
}
