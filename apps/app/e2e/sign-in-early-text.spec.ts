import { expect } from "@playwright/test";
import { test, webOrigin } from "./support/harness";

for (const [form, address] of [
  ["Sign in", "/login"],
  ["Create account", "/login?mode=signup"],
] as const)
  test(`[control:sign-in-early-text] "${form}" keeps an e-mail and a password that a person types before the page is ready`, async ({
    page,
  }) => {
    const scripts = Promise.withResolvers<void>();
    await page.route("**/_next/static/**/*.js*", async (route) => {
      await scripts.promise;
      await route.continue();
    });
    await page.goto(webOrigin + address, { waitUntil: "commit" });
    await expect(page.getByRole("tab", { name: form })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    await page.getByLabel("Email").fill("lena@shop.test");
    await page.getByLabel("Password").fill("a long password");
    scripts.resolve();
    const other = page.getByRole("tab", { name: form, exact: true });
    await expect
      .poll(() =>
        other.evaluate((tab) =>
          Object.keys(tab).some((key) => key.startsWith("__reactFiber")),
        ),
      )
      .toBe(true);
    await expect(page.getByLabel("Email")).toHaveValue("lena@shop.test");
    await expect(page.getByLabel("Password")).toHaveValue("a long password");
    await page.getByLabel("Email").press("End");
    await page.keyboard.type("x");
    await expect(page.getByLabel("Email")).toHaveValue("lena@shop.testx");
    await expect(page.getByLabel("Password")).toHaveValue("a long password");
  });
