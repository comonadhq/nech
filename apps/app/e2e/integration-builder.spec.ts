import { expect } from "@playwright/test";
import { assertZeroAxeViolations, test } from "./support/harness";

for (const theme of ["light", "dark"] as const) {
  for (const width of [390, 1440]) {
    test(`[control:builder-publish] review rules for the current channel in ${theme} at ${width} px`, async ({
      page,
      board,
    }) => {
      await page.setViewportSize({ width, height: 844 });
      await page.emulateMedia({ colorScheme: theme });
      await board.alice.api("channel-instructions", {
        conversationId: board.general,
        body: "Ask Dana before sending an offer.",
      });
      await board.alice.login(page);
      await page.getByRole("tab", { name: "Instructions" }).click();
      const builder = page.getByRole("region", {
        name: "Channel integration builder",
      });
      await expect(builder.getByText("Custom v1")).toBeVisible();
      await builder.getByRole("radio", { name: "Upgrade existing" }).click();
      await expect(builder.getByLabel("Prompt preview")).toHaveValue(
        /^Upgrade Nech[\s\S]*whoami[\s\S]*inbox_wait[\s\S]*Project conventions/,
      );
      await assertZeroAxeViolations(page, "Upgrade existing");
      await builder.getByRole("radio", { name: "Several projects" }).click();
      await builder
        .getByLabel("Repository 1")
        .fill("git@github.com:acme/offers.git");
      await builder.getByRole("button", { name: "Add project" }).click();
      await builder
        .getByLabel("Repository 2")
        .fill("https://github.com/acme/offers");
      await expect(
        builder.getByText("Choose one channel for each repository."),
      ).toBeVisible();
      const copy = builder.getByRole("button", { name: "Copy prompt" });
      await expect(copy).toBeDisabled();
      await builder.getByLabel("Repository 2").fill("github.com/acme/orders");
      await expect(copy).toBeEnabled();
      await builder.getByRole("combobox", { name: "AI or client" }).click();
      await page.getByRole("option", { name: /ChatGPT preset/ }).click();
      await expect(builder.getByLabel("Prompt preview")).toHaveValue(
        /^Replace the Nech instructions[\s\S]*#general[\s\S]*#vault/,
      );
      await builder.getByRole("radio", { name: "Updates only" }).click();
      await builder.getByRole("switch", { name: "Shared facts" }).click();
      const body = page.getByLabel("Instruction body");
      await expect(body).toHaveValue("Ask Dana before sending an offer.");
      const load = builder.getByRole("button", {
        name: "Load into channel instructions",
      });
      const publish = page.getByRole("button", { name: "Publish v2" });
      if (width === 390) {
        for (const item of [copy, load, publish])
          expect((await item.boundingBox())?.height).toBeGreaterThanOrEqual(44);
      }
      expect(
        await builder.evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBe(0);
      await assertZeroAxeViolations(page, "Channel integration builder");
      await load.click();
      await expect(body).toBeFocused();
      await expect(body).toHaveValue(
        /Mode: Updates only[\s\S]*Shared facts: Off/,
      );
      await expect(body).not.toHaveValue(/acme|vault/);
      await publish.click();
      await expect(builder.getByText("Live v2")).toBeVisible();
      await expect(load).toHaveCount(0);
      await expect(page.getByTestId("instruction-version-1")).toContainText(
        "Ask Dana before sending an offer.",
      );
    });
  }
}
