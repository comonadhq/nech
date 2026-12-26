import { randomUUID } from "node:crypto";
import { expect, type Browser, type Page } from "@playwright/test";
import {
  assertZeroAxeViolations,
  closeContext,
  field,
  test,
  webOrigin,
  type Board,
} from "./support/harness";

const waitsForYes = (tab: Page) =>
  tab.getByTestId("guest-pending-approval-alert");
const title = (tab: Page) => tab.getByRole("heading", { level: 1 });

const makeBrowserLink = async (board: Board): Promise<string> =>
  field(
    await board.alice.api("invitations", {
      conversationId: board.general,
      accessMode: "web_view",
      historyMode: "authorised",
      requireApproval: true,
      scopes: ["messages:read", "messages:send"],
      credentialTtlSeconds: 604_800,
    }),
    "url",
  );

async function openBrowserOfGuest(browser: Browser) {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    extraHTTPHeaders: { "x-real-ip": randomUUID() },
  });
  return { context, tab: await context.newPage() };
}

async function join(tab: Page, link: string): Promise<void> {
  await tab.goto(link);
  await tab.getByLabel("Your name").fill("Dana Reed");
  await tab.getByRole("button", { name: "Join the chat" }).click();
  await expect(waitsForYes(tab)).toBeVisible();
}

async function expectCleanPage(tab: Page, name: string): Promise<void> {
  for (const colorScheme of ["light", "dark"] as const)
    for (const width of [390, 1_440]) {
      await tab.emulateMedia({ colorScheme });
      await tab.setViewportSize({ width, height: 844 });
      await assertZeroAxeViolations(tab, `${name} ${colorScheme} ${width}`);
      expect(
        await tab.evaluate(
          () => document.documentElement.scrollWidth - innerWidth,
        ),
      ).toBeLessThanOrEqual(0);
    }
}

test("[control:guest-way-back] a guest who opens the old link again comes back into the chat of this browser", async ({
  board,
  browser,
}) => {
  const link = await makeBrowserLink(board);
  const { context, tab } = await openBrowserOfGuest(browser);
  try {
    await join(tab, link);
    const pages: string[] = [];
    for (const dead of [link, link.slice(0, -5)]) {
      const answer = await tab.goto(dead);
      expect(answer?.status()).toBe(404);
      await expect(title(tab)).toHaveText("Your chat is in this browser");
      pages.push(await tab.getByRole("main").innerText());
    }
    expect(pages[0]).toContain("#General of Board");
    expect(pages[1]).toBe(pages[0]);
    await expectCleanPage(tab, "way back");
    await tab.getByRole("link", { name: "Open the chat" }).click();
    await expect(tab).toHaveURL(`${webOrigin}/guest`);
    await expect(waitsForYes(tab)).toBeVisible();
    await tab.getByRole("button", { name: "Leave the chat" }).click();
    await expect(tab.getByTestId("guest-terminal-state")).toBeVisible();
    await tab.goto(link);
    await expect(title(tab)).toHaveText("This link does not open a chat");
  } finally {
    await closeContext(context);
  }
});

test("[control:guest-second-link] before a guest joins with a second link, the page names the chat that this browser then loses", async ({
  board,
  browser,
}) => {
  const [first, second] = [
    await makeBrowserLink(board),
    await makeBrowserLink(board),
  ];
  const { context, tab } = await openBrowserOfGuest(browser);
  try {
    await tab.goto(first);
    await expect(title(tab)).toBeVisible();
    await expect(tab.getByTestId("guest-chat-here")).toHaveCount(0);
    await join(tab, first);
    await tab.goto(second);
    const notice = tab.getByTestId("guest-chat-here");
    await expect(notice).toContainText("#General of Board");
    await expect(notice).toContainText("you need a new link");
    await expectCleanPage(tab, "second link");
    await notice.getByRole("link", { name: "Open that chat" }).click();
    await expect(waitsForYes(tab)).toBeVisible();
  } finally {
    await closeContext(context);
  }
});

test("[control:guest-lost-join] after a lost answer to the join, the page leads to the chat that is already in this browser", async ({
  board,
  browser,
}) => {
  const link = await makeBrowserLink(board);
  const { context, tab } = await openBrowserOfGuest(browser);
  try {
    let isLost = true;
    await tab.route("**/api/connect/*/redeem", async (route) => {
      if (!isLost) return route.continue();
      isLost = false;
      await route.fetch();
      await route.abort();
    });
    await tab.goto(link);
    await tab.getByLabel("Your name").fill("Dana Reed");
    const joinChat = tab.getByRole("button", { name: "Join the chat" });
    await joinChat.click();
    await expect(tab.getByRole("alert")).toBeVisible();
    await joinChat.click();
    const notice = tab.getByTestId("connect-joined");
    await expect(notice).toContainText(
      "You joined, but the chat did not open here",
    );
    await expect(notice).not.toContainText("token");
    await notice.getByRole("button", { name: "Load the page again" }).click();
    await expect(title(tab)).toHaveText("Your chat is in this browser");
    await tab.getByRole("link", { name: "Open the chat" }).click();
    await expect(waitsForYes(tab)).toBeVisible();
  } finally {
    await closeContext(context);
  }
});
