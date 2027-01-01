import { expect, type Locator, type Page } from "@playwright/test";
import { joinChat, makeBrowserLink, openBrowserOfGuest } from "./support/guest";
import {
  assertZeroAxeViolations,
  closeContext,
  field,
  test,
  webOrigin,
  type Board,
} from "./support/harness";
import { expectSafeControls, setSafeArea } from "./support/phone";

const end = (tab: Page) => tab.getByTestId("guest-terminal-state");
const waiting = (tab: Page) => tab.getByTestId("guest-pending-approval-alert");
const message = (tab: Page) => tab.getByLabel("Post to #General");
const draft = "Please check the invoice.";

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

async function contactId(board: Board) {
  const [guest] = await board.sql<{ id: string }[]>`
    select id from public.contacts where workspace_id = ${board.id}`;
  return field(guest);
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
    await expect(tab.getByTestId("guest-guardrails-banner")).toContainText(
      "A manager must let you in first",
    );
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

test("[control:guest-end-blocked] a live block gives the reason and keeps the draft", async ({
  board,
  browser,
}) => {
  const { context, tab } = await openBrowserOfGuest(browser);
  try {
    await joinChat(tab, await makeBrowserLink(board));
    await expect(tab.getByTestId("guest-stream-status")).toHaveText("Live");
    await message(tab).fill(draft);
    await board.alice.api("contacts/block", {
      contactId: await contactId(board),
    });
    await expect(end(tab)).toBeVisible();
    await expect(end(tab)).toHaveAttribute("data-terminal-reason", "blocked");
    await setSafeArea(tab);
    await expect(end(tab)).toContainText("An admin blocked your access");
    await expect(
      tab.getByLabel("The text from your message field"),
    ).toHaveValue(draft);
    await thumb(tab.getByRole("button", { name: "Copy text" }));
    await checkPage(tab, "ended-blocked");
  } finally {
    await closeContext(context);
  }
});

test("[control:guest-new-tab] joining a newer chat ends the old view and keeps its text", async ({
  board,
  browser,
}) => {
  const { context, tab } = await openBrowserOfGuest(browser);
  try {
    await joinChat(tab, await makeBrowserLink(board));
    await expect(tab.getByTestId("guest-stream-status")).toHaveText("Live");
    await message(tab).fill(draft);
    const other = await context.newPage();
    await joinChat(
      other,
      await makeBrowserLink(board, { requireApproval: true }),
    );
    await expect(waiting(other)).toBeVisible();
    await expect(end(tab)).toHaveAttribute("data-terminal-reason", "replaced");
    await setSafeArea(tab);
    await expect(end(tab)).toContainText("You opened a newer link");
    await expect(
      tab.getByLabel("The text from your message field"),
    ).toHaveValue(draft);
    await thumb(tab.getByRole("button", { name: "Open the newer chat" }));
    await checkPage(tab, "replaced");
    await other.reload();
    await expect(waiting(other)).toBeVisible();
  } finally {
    await closeContext(context);
  }
});

test("[control:guest-end-expired] the stream reports expiry while the phone clock is behind", async ({
  board,
  browser,
}) => {
  const { context, tab } = await openBrowserOfGuest(browser);
  try {
    await tab.clock.install({ time: new Date(Date.now() - 60_000) });
    await tab.route(
      "**/api/guest/events",
      async (route) => {
        await board.sql`update private.credentials set expires_at = clock_timestamp() + interval '4 seconds'
        where workspace_id = ${board.id} and principal_kind = 'external-contact'`;
        await route.continue();
      },
      { times: 1 },
    );
    await joinChat(tab, await makeBrowserLink(board));
    await expect(tab.getByTestId("guest-stream-status")).toHaveText("Live");
    await message(tab).fill(draft);
    await expect(end(tab)).toHaveAttribute("data-terminal-reason", "expired");
    await expect(end(tab)).toContainText("Your access time is over");
    await expect(
      tab.getByLabel("The text from your message field"),
    ).toHaveValue(draft);
    await setSafeArea(tab);
    await thumb(tab.getByRole("button", { name: "Copy text" }));
    await checkPage(tab, "expired");
  } finally {
    await closeContext(context);
  }
});

test("[control:guest-end-rotated] a manager renews access and the old key stops working", async ({
  board,
  browser,
}) => {
  const { context, tab } = await openBrowserOfGuest(browser);
  try {
    await joinChat(tab, await makeBrowserLink(board));
    await expect(tab.getByTestId("guest-stream-status")).toHaveText("Live");
    await message(tab).fill(draft);
    await board.alice.api("contacts/rotate-credential", {
      contactId: await contactId(board),
    });
    await expect(end(tab)).toHaveAttribute("data-terminal-reason", "revoked");
    await expect(end(tab)).toContainText(
      "A manager stopped or renewed your access.",
    );
    await expect(
      tab.getByLabel("The text from your message field"),
    ).toHaveValue(draft);
    await setSafeArea(tab);
    await checkPage(tab, "revoked");
  } finally {
    await closeContext(context);
  }
});

test("[control:guest-end-left] only the tab that confirms a leave discards its text", async ({
  board,
  browser,
}) => {
  const { context, tab } = await openBrowserOfGuest(browser);
  try {
    await joinChat(tab, await makeBrowserLink(board));
    const other = await context.newPage();
    await other.goto(webOrigin + "/guest");
    for (const page of [tab, other]) {
      await expect(page.getByTestId("guest-stream-status")).toHaveText("Live");
      await message(page).fill(draft);
    }
    await tab.getByTestId("guest-logout-button").click();
    await tab
      .getByRole("alertdialog")
      .getByRole("button", { name: "Leave the chat" })
      .click();
    for (const page of [tab, other]) {
      await expect(end(page)).toHaveAttribute(
        "data-terminal-reason",
        "logged_out",
      );
      await expect(end(page)).toContainText("You left the chat");
    }
    await expect(tab.getByRole("button", { name: "Copy text" })).toHaveCount(0);
    await expect(
      other.getByLabel("The text from your message field"),
    ).toHaveValue(draft);
    await setSafeArea(tab);
    await checkPage(tab, "logged out");
  } finally {
    await closeContext(context);
  }
});

test("[control:guest-end-missing] no chat opens without a valid cookie", async ({
  browser,
}) => {
  const { context, tab } = await openBrowserOfGuest(browser);
  try {
    for (const malformed of [false, true]) {
      if (malformed)
        await context.addCookies([
          { name: "nech_guest_session", value: "malformed", url: webOrigin },
        ]);
      await tab.goto(webOrigin + "/guest");
      await expect(end(tab)).toHaveAttribute("data-terminal-reason", "missing");
      await expect(end(tab)).toContainText("You are not in a chat");
      await setSafeArea(tab);
      await checkPage(tab, "missing");
    }
  } finally {
    await closeContext(context);
  }
});

for (const path of ["poll", "reload", "message", "file"] as const) {
  test(`[control:guest-block-paths] a block reaches the guest on ${path}`, async ({
    board,
    browser,
  }) => {
    const { context, tab } = await openBrowserOfGuest(browser);
    try {
      const pending = path === "poll";
      await tab.route("**/api/guest/events", (route) => route.abort());
      await joinChat(
        tab,
        await makeBrowserLink(board, {
          requireApproval: pending,
          scopes: [
            "messages:read",
            "messages:send",
            "artefacts:read",
            "artefacts:write",
          ],
        }),
      );
      if (pending) await expect(waiting(tab)).toBeVisible();
      else if (path === "reload") {
        await expect(message(tab)).toBeVisible();
        await tab.goto("about:blank");
      } else await message(tab).fill(draft);
      if (path === "file") {
        await tab.getByRole("button", { name: "Files", exact: true }).click();
        await tab
          .locator('#guest-artefact-file-input input[type="file"]')
          .setInputFiles({
            name: "invoice.txt",
            mimeType: "text/plain",
            buffer: Buffer.from("Invoice for April"),
          });
        await expect(
          tab.getByTestId("guest-upload-artefact-button"),
        ).toBeEnabled();
      }
      const id = await contactId(board);
      if (pending) await board.alice.api("contacts/approve", { contactId: id });
      await board.alice.api("contacts/block", { contactId: id });
      if (pending) await expect(waiting(tab)).toBeVisible();
      if (path === "reload") await tab.goto(webOrigin + "/guest");
      if (path === "message")
        await tab.getByRole("button", { name: "Send message" }).click();
      if (path === "file")
        await tab.getByTestId("guest-upload-artefact-button").click();
      await expect(end(tab)).toHaveAttribute("data-terminal-reason", "blocked");
      if (path === "message" || path === "file")
        await expect(
          tab.getByLabel("The text from your message field"),
        ).toHaveValue(draft);
    } finally {
      await closeContext(context);
    }
  });
}

test("[control:guest-leave-after-stop] a late leave after a manager changes the key keeps the draft", async ({
  board,
  browser,
}) => {
  const { context, tab } = await openBrowserOfGuest(browser);
  try {
    await tab.route("**/api/guest/events", (route) => route.abort());
    await joinChat(tab, await makeBrowserLink(board));
    await message(tab).fill(draft);
    await tab.getByTestId("guest-logout-button").click();
    await board.alice.api("contacts/rotate-credential", {
      contactId: await contactId(board),
    });
    await tab
      .getByRole("alertdialog")
      .getByRole("button", { name: "Leave the chat" })
      .click();
    await expect(end(tab)).toBeVisible();
    expect(await end(tab).getAttribute("data-terminal-reason")).toBe("revoked");
    await expect(
      tab.getByLabel("The text from your message field"),
    ).toHaveValue(draft);
  } finally {
    await closeContext(context);
  }
});
