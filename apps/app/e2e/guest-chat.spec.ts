import { expect, type Page } from "@playwright/test";
import { joinChat, makeBrowserLink, openBrowserOfGuest } from "./support/guest";
import {
  assertZeroAxeViolations,
  closeContext,
  field,
  randomClientAddress,
  signInPasswordToken,
  test,
} from "./support/harness";
import { expectSafeControls, setSafeArea } from "./support/phone";

async function picture(page: Page, name: string) {
  const folder = process.env.NECH_GUEST_PICTURES;
  if (folder) await page.screenshot({ path: folder + "/" + name + ".png" });
}

const updates = [
  "The train arrives at noon.",
  "We can meet by the ticket office.",
  "I booked a table for six.",
  "The hotel has room for everyone.",
  "I sent the tickets to Dana.",
  "We have an extra seat on the return trip.",
];

for (const phone of [true, false]) {
  test(`[control:guest-history] a guest opens the last of 61 messages on ${phone ? "a phone" : "desktop"} and keeps the first during a live update`, async ({
    board,
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: phone
        ? { width: 390, height: 844 }
        : { width: 1440, height: 900 },
      hasTouch: phone,
      isMobile: phone,
      timezoneId: "Asia/Tokyo",
      extraHTTPHeaders: { "x-real-ip": randomClientAddress() },
    });
    try {
      const tab = await context.newPage();
      const errors: string[] = [];
      tab.on("pageerror", (error) => errors.push(error.message));
      tab.on("console", (msg) => {
        if (/hydration|did not match/i.test(msg.text()))
          errors.push(msg.text());
      });
      const original = await board.alice.message(
        "Trip 1. Meet at the station.",
      );
      for (let i = 2; i <= 61; i++)
        await board.alice.message(`Trip ${i}. ${updates[i % updates.length]}`);
      await joinChat(
        tab,
        await makeBrowserLink(board, {
          scopes: [
            "messages:read",
            "messages:send",
            "artefacts:read",
            "artefacts:write",
          ],
        }),
      );
      if (phone) await setSafeArea(tab);
      const last = tab.getByText(/^Trip 61\./);
      await expect(last).toBeInViewport({ ratio: 1 });
      const feed = tab.getByTestId("guest-feed");
      const send = tab.getByRole("button", { name: "Send message" });
      await expect(tab.getByTestId("guest-stream-status")).toHaveText("Live");
      await expect(feed.getByText("Today", { exact: true })).toHaveCount(1);
      const timestamp = feed.locator("time").last();
      const local = await timestamp.evaluate((node) =>
        new Intl.DateTimeFormat("en-GB", {
          timeZone: "Asia/Tokyo",
          hour: "2-digit",
          minute: "2-digit",
          hour12: false,
        }).format(new Date(node.getAttribute("datetime") ?? "")),
      );
      await expect(timestamp).toHaveText(local);
      expect(errors).toEqual([]);
      if (phone) {
        await expectSafeControls(
          send
            .or(tab.getByLabel("Post to #General"))
            .or(tab.getByTestId("guest-logout-button")),
        );
        for (const button of [
          send,
          tab.getByTestId("guest-logout-button"),
          tab.getByRole("button", { name: "Files", exact: true }),
          tab.getByRole("button", { name: "Before you write" }),
          tab.getByRole("button", { name: "Refresh" }),
        ]) {
          const box = await button.boundingBox();
          expect(box?.height).toBeGreaterThanOrEqual(44);
          expect(box?.width).toBeGreaterThanOrEqual(44);
        }
      }
      expect((await feed.boundingBox())?.height).toBeGreaterThan(
        phone ? 422 : 450,
      );
      for (const colorScheme of ["light", "dark"] as const) {
        await tab.emulateMedia({ colorScheme });
        await assertZeroAxeViolations(tab, "guest chat " + colorScheme);
        await expect(last).toBeInViewport({ ratio: 1 });
        if (phone || colorScheme === "light")
          await picture(
            tab,
            `chat-${phone ? "phone" : "desktop"}-${colorScheme}`,
          );
      }
      const older = tab.getByRole("button", { name: "Load older messages" });
      const first = tab.getByText(/^Trip 1\./);
      await expect(first).toHaveCount(0);
      await feed.evaluate((node) => {
        node.scrollTop = 0;
      });
      if (phone) {
        await tab.route(
          "**/api/guest/messages?beforeSequence=*",
          (route) => route.abort("connectionreset"),
          { times: 1 },
        );
        await older.click();
        await expect(
          feed.getByText("Nech could not load older messages. Try again."),
        ).toBeVisible();
        await expect(last).toHaveCount(1);
      }
      const anchor = tab.getByText(/^Trip 12\./);
      const top = await anchor.evaluate(
        (node) => node.getBoundingClientRect().top,
      );
      await older.click();
      await expect(first).toHaveCount(1);
      await expect(older).toHaveCount(0);
      await expect
        .poll(() => anchor.evaluate((node) => node.getBoundingClientRect().top))
        .toBeCloseTo(top, 0);
      await board.alice.message("See you there!");
      await expect(feed.getByText("See you there!")).toHaveCount(1);
      await expect(first).toHaveCount(1);
      await expect(anchor).toBeInViewport();
      const endpoint =
        (process.env.NECH_API_URL ?? "http://127.0.0.1:3701") + "/v1/messages";
      const headers = {
        authorization:
          "Bearer " +
          (await signInPasswordToken(board.alice.email, board.alice.password)),
        "x-nech-workspace-id": board.id,
      };
      const target = { conversationId: board.general, messageId: original };
      const edit = await tab.request.patch(endpoint, {
        headers,
        data: {
          ...target,
          blocks: [{ type: "text", text: "Meet at platform nine." }],
        },
      });
      expect(edit.status()).toBe(200);
      const updated = feed.getByText("Meet at platform nine.");
      await expect(updated).toHaveCount(1);
      await expect(first).toHaveCount(0);
      const deleted = await tab.request.delete(endpoint, {
        headers,
        params: target,
      });
      expect(deleted.status()).toBe(200);
      await expect(updated).toHaveCount(0);
      await expect(feed.getByText("Message deleted.")).toHaveCount(1);
      await expect(feed.getByText(/^Trip 2\./)).toHaveCount(1);
      await expect(feed.getByText("See you there!")).toHaveCount(1);
      await expect(older).toHaveCount(0);
    } finally {
      await closeContext(context);
    }
  });
}

test("[control:guest-drafts] main and two threads keep their text through a send and the end of access", async ({
  board,
  browser,
}) => {
  const { tab, context } = await openBrowserOfGuest(browser);
  try {
    const a = await board.alice.message("How much is the ticket?");
    const b = await board.alice.message("When does the train leave?");
    await joinChat(
      tab,
      await makeBrowserLink(board, {
        scopes: [
          "messages:read",
          "messages:send",
          "artefacts:read",
          "artefacts:write",
        ],
      }),
    );
    await setSafeArea(tab);
    const main = tab.getByLabel("Post to #General");
    const reply = tab.getByLabel("Reply in thread");
    const open = async (id: string) =>
      tab
        .getByTestId("guest-message-" + id)
        .getByRole("button", {
          name: /^(Reply in thread|Open thread \(\d+\))$/,
        })
        .click();
    const back = async () =>
      tab.getByRole("button", { name: "Back to all messages" }).click();
    const files = tab.getByRole("button", { name: "Files", exact: true });
    await files.click();
    await tab
      .locator('#guest-artefact-file-input input[type="file"]')
      .setInputFiles({
        name: "tickets.txt",
        mimeType: "text/plain",
        buffer: Buffer.from("Seats 1 and 2"),
      });
    await tab.getByRole("button", { name: "Upload file" }).click();
    await expect(tab.getByText("No file selected")).toBeVisible();
    await files.click();
    const tick = tab.getByRole("checkbox", { name: "tickets.txt" });
    await expect(tick).toBeVisible({ timeout: 40000 });
    await tick.click();
    await main.fill("Main draft");
    await open(a);
    await expect(reply).toHaveValue("");
    await expect(tick).not.toBeChecked();
    await reply.fill("Reply A");
    await back();
    await expect(main).toHaveValue("Main draft");
    await open(b);
    await expect(tick).not.toBeChecked();
    await tick.click();
    await reply.fill("Reply B");
    await back();
    await open(a);
    await expect(reply).toHaveValue("Reply A");
    await expect(tab.getByText("How much is the ticket?")).toBeVisible();
    await expect(tick).not.toBeChecked();
    await picture(tab, "thread-draft-phone-light");
    let lost = false;
    await tab.route("**/api/guest/messages", async (route) => {
      if (lost || route.request().method() !== "POST") return route.fallback();
      lost = true;
      expect((await route.fetch()).ok()).toBe(true);
      await route.abort("connectionreset");
    });
    await tab.getByRole("button", { name: "Send message" }).click();
    await expect(tab.getByText("No answer from the server.")).toBeVisible();
    await back();
    await expect(tick).toBeChecked();
    await open(a);
    await expect(tab.getByText("No answer from the server.")).toBeVisible();
    await tab.getByRole("button", { name: "Send message" }).click();
    await expect(reply).toHaveValue("");
    await expect(tab.getByText("Reply A", { exact: true })).toBeVisible();
    await back();
    await expect(main).toHaveValue("Main draft");
    await open(b);
    await expect(reply).toHaveValue("Reply B");
    await expect(tick).toBeChecked();
    await back();
    await open(a);
    await expect(reply).toHaveValue("");
    await tab.getByTestId("guest-logout-button").click();
    await expect(tab.getByRole("alertdialog")).toContainText(
      "The text in the message field goes away.",
    );
    await tab.getByRole("button", { name: "Go back" }).click();
    const [guest] = await board.sql<
      { id: string }[]
    >`select id from public.contacts where workspace_id = ${board.id}`;
    await board.alice.api("contacts/block", { contactId: field(guest) });
    await expect(
      tab.getByLabel("The text from your message field"),
    ).toHaveValue("Main chat\nMain draft\n\nThread 1\nReply B");
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await tab.getByRole("button", { name: "Copy text" }).click();
    await expect(tab.getByText("You copied the text.")).toBeVisible();
    expect(await tab.evaluate(() => navigator.clipboard.readText())).toBe(
      "Main chat\nMain draft\n\nThread 1\nReply B",
    );
  } finally {
    await closeContext(context);
  }
});

test("[control:guest-long-thread] a pinned thread opens at its newest reply and follows the next one", async ({
  board,
  browser,
}) => {
  const { tab, context } = await openBrowserOfGuest(browser);
  try {
    const root = await board.alice.message("Trip plans");
    for (let i = 1; i <= 61; i++)
      await board.alice.message("Seat " + i, board.general, root);
    const link = field(
      await board.alice.api("invitations", {
        conversationId: board.general,
        accessMode: "web_view",
        historyMode: "thread_only",
        pinnedThreadRootId: root,
        requireApproval: false,
        scopes: ["messages:read", "messages:send"],
        credentialTtlSeconds: 604800,
      }),
      "url",
    );
    await joinChat(tab, link);
    await setSafeArea(tab);
    await expect(tab.getByText("Seat 61", { exact: true })).toBeInViewport({
      ratio: 1,
    });
    await expect(tab.getByTestId("guest-stream-status")).toHaveText("Live");
    await board.alice.message("Seat 62", board.general, root);
    await expect(tab.getByText("Seat 62", { exact: true })).toBeInViewport({
      ratio: 1,
    });
    await expect(tab.getByText("Seat 1", { exact: true })).toHaveCount(1);
  } finally {
    await closeContext(context);
  }
});
