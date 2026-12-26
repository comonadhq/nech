import { expect } from "@playwright/test";
import { test, webOrigin } from "./support/harness";

for (const [form, address, door] of [
  ["Sign in", "/login", "/api/auth/login"],
  ["Create account", "/login?mode=signup", "/api/auth/signup"],
] as const)
  for (const way of ["Enter", "the button"] as const)
    test(`[control:sign-in-focus] after a refused "${form}" with ${way}, the next letter goes into the password`, async ({
      page,
    }) => {
      const answer = Promise.withResolvers<void>();
      let requests = 0;
      await page.route(`**${door}`, async (route) => {
        requests += 1;
        await answer.promise;
        await route.fulfill({
          status: 401,
          json: { error: { message: "Invalid email or password." } },
        });
      });
      await page.goto(webOrigin + address);
      const email = page.getByLabel("Email");
      const password = page.getByLabel("Password");
      const send = page
        .locator("form")
        .getByRole("button", { name: /Sign|Creat/ });
      await expect
        .poll(() =>
          send.evaluate((node) =>
            Object.keys(node).some((key) => key.startsWith("__reactFiber")),
          ),
        )
        .toBe(true);
      await email.fill("lena@shop.test");
      await password.fill("a wrong password");
      if (way === "Enter") await password.press("Enter");
      else await send.click();
      await expect(password).not.toBeEditable();
      if (way === "Enter") await password.press("Enter");
      answer.resolve();
      await expect(page.getByText("Invalid email or password.")).toBeVisible();
      await expect(password).toBeFocused();
      await page.keyboard.press("End");
      await page.keyboard.type("x");
      await expect(password).toHaveValue("a wrong passwordx");
      expect(requests).toBe(1);
    });
