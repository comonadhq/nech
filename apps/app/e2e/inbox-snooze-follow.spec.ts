import { expect } from "@playwright/test";
import { assertZeroAxeViolations, test } from "./support/harness";

for (const theme of ["light", "dark"] as const) {
  for (const width of [1440, 390]) {
    test(`[control:thread-preference] snooze and mute independently in ${theme} at ${width}`, async ({
      board,
      page,
    }) => {
      const text = "The printer will confirm the delivery time tomorrow.";
      await board.alice.message(text);
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await page.emulateMedia({ colorScheme: theme });
      await board.bob.login(page);
      const card = page.getByTestId("message-item").filter({ hasText: text });
      await card.hover();
      await card
        .getByRole("button", { name: "Reply in thread", exact: true })
        .click();
      const panel = page.getByTestId("thread-drawer");
      const button = (name: string) =>
        panel.getByRole("button", { name, exact: true });
      const check = async (state: string) => {
        await assertZeroAxeViolations(page, state);
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        ).toBe(true);
        expect(
          await panel.evaluate((el) => el.scrollWidth <= el.clientWidth),
        ).toBe(true);
      };
      await button("Snooze").click();
      await expect(page.getByText("3 hours", { exact: true })).toBeVisible();
      await expect(page.getByText("Tomorrow", { exact: true })).toBeVisible();
      await check("Snooze choices");
      await page.getByText("1 hour", { exact: true }).click();
      const status = panel.getByText(/Snoozed until/);
      await expect(status).toBeVisible();
      await button("Mute thread").click();
      const muted = panel.getByText(/mentions still reach you/i);
      await expect(muted).toBeVisible();
      await page.reload();
      await expect(status).toBeVisible();
      await expect(muted).toBeVisible();
      await check("Muted and snoozed");
      if (process.env.NECH_INBOX_PICTURES)
        await page.screenshot({
          path: `${process.env.NECH_INBOX_PICTURES}/${width === 390 ? "phone" : "desktop"}-${theme}.png`,
        });
      await button("Snooze").click();
      await page.getByText("Wake now", { exact: true }).click();
      await expect(status).toHaveCount(0);
      await expect(muted).toBeVisible();
      await button("Follow thread").click();
      await expect(button("Mute thread")).toBeVisible();
      await check("Following again");
    });
  }
}
