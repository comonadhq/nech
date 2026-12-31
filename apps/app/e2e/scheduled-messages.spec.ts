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
      const attempts: (string | null)[] = [];
      let immediate = 0;
      await page.route("**/messages", async (route) => {
        if (route.request().method() === "POST") immediate++;
        await route.continue();
      });
      await page.route("**/messages/scheduled", async (route) => {
        if (route.request().method() !== "POST") return route.continue();
        attempts.push(route.request().postData());
        if (attempts.length === 1) {
          const committed = await route.fetch();
          expect(committed.ok()).toBe(true);
          return route.abort();
        }
        if (attempts.length === 2) return route.fulfill({ status: 503 });
        return route.continue();
      });
      await button("Schedule message").click();
      await expect(page.getByText(/Nech could not confirm/)).toBeVisible();
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(composer.locator("textarea")).toHaveValue(message);
      await expect(button("Send message")).toBeDisabled();
      await composer.locator("textarea").evaluate((field) => {
        if (!(field instanceof HTMLTextAreaElement) || !field.form)
          throw new Error("Missing composer form");
        field.form.requestSubmit();
      });
      await check("Unconfirmed schedule");
      if (process.env.NECH_SCHEDULE_PICTURES)
        await page.screenshot({
          path: `${process.env.NECH_SCHEDULE_PICTURES}/unconfirmed-${width}-${theme}.png`,
        });
      await page.reload();
      await expect(button("Check again")).toBeVisible();
      await expect(button("Send message")).toBeDisabled();
      await expect(button("Clear draft")).toBeVisible();
      await button("Check again").click();
      await expect(button("1 scheduled message")).toBeVisible();
      await expect(composer.locator("textarea")).toHaveValue("");
      expect(attempts).toHaveLength(3);
      expect(new Set(attempts).size).toBe(1);
      await page.reload();
      await button("1 scheduled message").click();
      await expect(composer.locator("textarea")).toHaveValue("");
      expect(immediate).toBe(0);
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

test("[control:schedule-recover] a lost reply confirms automatically with one schedule and no immediate post", async ({
  board,
  page,
}) => {
  await board.alice.message("The florist can deliver on Friday morning.");
  await board.bob.login(page);
  const composer = page.getByTestId("composer-area");
  const message = "Please confirm the delivery address.";
  let immediate = 0;
  page.on("request", (request) => {
    if (
      request.method() === "POST" &&
      new URL(request.url()).pathname.endsWith("/messages")
    )
      immediate++;
  });
  await composer.locator("textarea").fill(message);
  await page.getByRole("button", { name: "Schedule", exact: true }).click();
  await page.route(
    "**/messages/scheduled",
    async (route) => {
      const response = await route.fetch();
      expect(response.ok()).toBe(true);
      await route.abort();
    },
    { times: 1 },
  );
  await page
    .getByRole("button", { name: "Schedule message", exact: true })
    .click();
  await expect(composer.locator("textarea")).toHaveValue("");
  await composer
    .getByRole("button", { name: "1 scheduled message", exact: true })
    .click();
  await expect(composer.getByText(message)).toHaveCount(1);
  expect(immediate).toBe(0);
});

test("[control:schedule-rejection] a refusal keeps the draft editable and an uncertain draft can be cleared", async ({
  board,
  page,
}) => {
  await board.alice.message("The florist can deliver on Friday morning.");
  await board.bob.login(page);
  const composer = page.getByTestId("composer-area");
  const button = (name: string) =>
    page.getByRole("button", { name, exact: true });
  const field = composer.locator("textarea");
  await field.fill("Please confirm the address.");
  let calls = 0;
  await page.route("**/messages/scheduled", async (route) => {
    calls++;
    if (calls === 1) return route.fulfill({ status: 400 });
    return route.abort();
  });
  await button("Schedule").click();
  await button("Schedule message").click();
  await expect(
    page.getByText(/Nech could not schedule this message/),
  ).toBeVisible();
  await button("Cancel").click();
  await expect(button("Send message")).toBeEnabled();
  expect(calls).toBe(1);
  await field.fill("Please confirm the new address.");
  await button("Schedule").click();
  await button("Schedule message").click();
  await expect(button("Send message")).toBeDisabled();
  await button("Clear draft").click();
  await expect(field).toHaveValue("");
  await expect(field).toBeEditable();
  expect(calls).toBe(3);
});
