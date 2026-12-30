import { expect, type Locator, type Page } from "@playwright/test";
import { makeBrowserLink, openBrowserOfGuest } from "./support/guest";
import { assertZeroAxeViolations, closeContext, test } from "./support/harness";
import { expectSafeControls, setSafeArea } from "./support/phone";

async function thumb(button: Locator) {
  await expectSafeControls(button, "page");
  expect((await button.boundingBox())?.height).toBeGreaterThanOrEqual(44);
}

async function checkPage(tab: Page, name: string) {
  for (const colorScheme of ["light", "dark"] as const) {
    await tab.emulateMedia({ colorScheme });
    await assertZeroAxeViolations(tab, name + " " + colorScheme);
  }
}

test("[control:guest-invite-phone] a guest can join without scrolling", async ({
  board,
  browser,
}) => {
  const { context, tab } = await openBrowserOfGuest(browser);
  try {
    await tab.goto(await makeBrowserLink(board));
    await setSafeArea(tab);
    const header = tab.locator("main header");
    await expect(header).toContainText("Alice Owner");
    await expect(header).toContainText("Board");
    await expect(header).toContainText("#General");
    await expectSafeControls(header.or(tab.getByLabel("Your name")), "page");
    await thumb(tab.getByRole("button", { name: "Join the chat" }));
    expect(await tab.evaluate(() => scrollY)).toBe(0);
    await expect(tab.locator("main dt")).toHaveCount(7);
    await expect(tab.getByTestId("connect-guide")).toBeVisible();
    await checkPage(tab, "invite");
  } finally {
    await closeContext(context);
  }
});
