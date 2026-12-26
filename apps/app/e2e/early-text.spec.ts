import { expect, type Locator, type Page } from "@playwright/test";
import { test, webOrigin } from "./support/harness";

async function holdScripts(page: Page): Promise<() => void> {
  const scripts = Promise.withResolvers<void>();
  await page.route("**/_next/static/**/*.js*", async (route) => {
    await scripts.promise;
    await route.continue();
  });
  return scripts.resolve;
}

const waitUntilReady = (control: Locator) =>
  expect
    .poll(() =>
      control.evaluate((node) =>
        Object.keys(node).some((key) => key.startsWith("__reactFiber")),
      ),
    )
    .toBe(true);

const addButtonOfPasswordManager = (beside: Locator) =>
  beside.evaluate((node) =>
    node.after(document.createElement("password-manager-button")),
  );

for (const [form, address] of [
  ["Sign in", "/login"],
  ["Create account", "/login?mode=signup"],
] as const)
  for (const hasManager of [false, true])
    test(`[control:sign-in-early-text] "${form}" keeps an e-mail and a password that a person types before the page is ready, ${hasManager ? "also with the button of a password manager in the form" : "and the person can go on"}`, async ({
      page,
    }) => {
      const release = await holdScripts(page);
      await page.goto(webOrigin + address, { waitUntil: "commit" });
      const tab = page.getByRole("tab", { name: form, exact: true });
      const email = page.getByLabel("Email");
      const password = page.getByLabel("Password");
      await expect(tab).toHaveAttribute("aria-selected", "true");
      await email.fill("lena@shop.test");
      await password.fill("a long password");
      if (hasManager) await addButtonOfPasswordManager(password);
      release();
      await waitUntilReady(tab);
      await expect(email).toHaveValue("lena@shop.test");
      await expect(password).toHaveValue("a long password");
      await email.press("End");
      await page.keyboard.type("x");
      await expect(email).toHaveValue("lena@shop.testx");
      await expect(password).toHaveValue("a long password");
    });
