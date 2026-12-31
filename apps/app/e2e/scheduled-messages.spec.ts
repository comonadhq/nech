import { expect } from "@playwright/test";
import { assertZeroAxeViolations, test } from "./support/harness";

for (const theme of ["light", "dark"] as const) {
  for (const width of [1440, 390]) {
    test(`[control:schedule-composer] schedule and cancel in ${theme} at ${width}`, async ({
      board,
      page,
    }) => {
      await board.alice.message("The florist can deliver on Friday morning.");
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await page.emulateMedia({ colorScheme: theme });
      await board.bob.login(page);
      const composer = page.getByTestId("composer-area");
      const message = "Please confirm the delivery address before lunch.";
      const button = (name: string) =>
        page.getByRole("button", { name, exact: true });
      const check = async (label: string) => {
        await assertZeroAxeViolations(page, label);
        expect(
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        ).toBe(true);
        expect(
          await composer.evaluate((el) => el.scrollWidth <= el.clientWidth),
        ).toBe(true);
      };
      await composer.locator("textarea").fill(message);
      await button("Schedule").click();
      await expect(page.getByLabel("Local date and time")).toBeVisible();
      await check("Schedule a message");
      await button("In 1 hour").click();
      if (width === 1440 && theme === "light") {
        await page.route(
          "**/messages/scheduled",
          async (route) => {
            const response = await route.fetch();
            expect(response.ok()).toBe(true);
            await route.abort();
          },
          { times: 1 },
        );
        await button("Schedule message").click();
        await expect(
          page.getByText(
            "Nech could not confirm the schedule. Your draft is here. Try again.",
          ),
        ).toBeVisible();
        await expect(composer.locator("textarea")).toHaveValue(message);
      }
      await button("Schedule message").click();
      await expect(button("1 scheduled message")).toBeVisible();
      await expect(composer.locator("textarea")).toHaveValue("");
      await page.reload();
      await button("1 scheduled message").click();
      await expect(composer.getByText(message)).toBeVisible();
      await check("Scheduled messages");
      if (process.env.NECH_SCHEDULE_PICTURES)
        await page.screenshot({
          path: `${process.env.NECH_SCHEDULE_PICTURES}/${width === 390 ? "phone" : "desktop"}-${theme}.png`,
        });
      await composer
        .getByRole("button", { name: "Cancel", exact: true })
        .click();
      await expect(button("1 scheduled message")).toHaveCount(0);
      await check("Cancelled message");
    });
  }
}
