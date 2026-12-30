import { expect, type Locator, type Page } from "@playwright/test";
import { joinChat, makeBrowserLink, openBrowserOfGuest } from "./support/guest";
import { assertZeroAxeViolations, closeContext, test } from "./support/harness";
import { expectSafeControls, setSafeArea } from "./support/phone";

const waiting = (tab: Page) => tab.getByTestId("guest-pending-approval-alert");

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

test("[control:guest-wait-phone] a guest sees who can let them in before the chat opens", async ({
  board,
  browser,
}) => {
  const { context, tab } = await openBrowserOfGuest(browser);
  try {
    const link = await makeBrowserLink(board, { requireApproval: true });
    await joinChat(tab, link);
    await expect(waiting(tab)).toContainText("A manager must let you in first");
    await setSafeArea(tab);
    await expectSafeControls(
      waiting(tab)
        .or(tab.getByTestId("guest-expiry-countdown"))
        .or(tab.getByTestId("guest-external-badge")),
    );
    await expect(tab.getByRole("heading", { level: 1 })).toContainText(
      "Board / #General",
    );
    await expect(tab.getByText(/You are here as Dana Reed/)).toBeVisible();
    await expect(tab.getByText("Before you write")).toHaveCount(0);
    await expect(tab.getByTestId("webmcp-status")).toHaveCount(0);
    await thumb(tab.getByTestId("guest-logout-button"));
    await checkPage(tab, "waiting");
    await tab.goto(link);
    await setSafeArea(tab);
    await thumb(tab.getByRole("link", { name: "Open the chat" }));
  } finally {
    await closeContext(context);
  }
});
