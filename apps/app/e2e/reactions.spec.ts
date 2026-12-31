import { expect } from "@playwright/test";
import { test, assertZeroAxeViolations, closeContext } from "./support/harness";

for (const theme of ["light", "dark"] as const) {
  for (const width of [1440, 390]) {
    test(`[control:message-reactions] react quietly in ${theme} at ${width}`, async ({
      board,
      page,
      browser,
    }) => {
      const text = "The hotel confirmed both rooms.";
      await board.alice.message(text);
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await page.emulateMedia({ colorScheme: theme });
      await board.bob.login(page);
      const other = await browser.newContext();
      try {
        const viewer = await other.newPage();
        await board.alice.login(viewer);
        const row = page.getByTestId("message-item").filter({ hasText: text });
        const react = row.getByRole("button", { name: "React", exact: true });
        const pill = row.getByRole("button", { name: "👍 1" });
        const seen = viewer.getByRole("button", { name: "👍 1" });
        await expect(viewer.getByText(text, { exact: true })).toBeVisible();
        await react.click();
        await page.getByRole("button", { name: "👍", exact: true }).click();
        await expect(pill).toHaveAttribute("aria-pressed", "true");
        await expect(seen).toHaveAttribute("aria-pressed", "false");
        await react.click();
        await expect(
          page.getByRole("button", { name: "🎉", exact: true }),
        ).toBeVisible();
        await assertZeroAxeViolations(page, "Reaction picker");
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        ).toBe(true);
        if (process.env.NECH_REACTION_PICTURES)
          await page.screenshot({
            path: `${process.env.NECH_REACTION_PICTURES}/${width === 390 ? "phone" : "desktop"}-${theme}.png`,
          });
        await page.keyboard.press("Escape");
        await expect(react).toBeFocused();
        await pill.click();
        await expect(pill).toHaveCount(0);
        await expect(seen).toHaveCount(0);
      } finally {
        await closeContext(other);
      }
    });
  }
}
