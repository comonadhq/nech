import { expect, type Page } from "@playwright/test";
import { parseCreatedInvitation } from "../src/lib/contacts-model";
import { assertZeroAxeViolations, test, webOrigin } from "./support/harness";

async function assertNoHorizontalOverflow(
  page: Page,
  label: string,
): Promise<void> {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(
    metrics.scrollWidth,
    `horizontal overflow on ${label}: scrollWidth=${metrics.scrollWidth} > innerWidth=${metrics.innerWidth}`,
  ).toBeLessThanOrEqual(metrics.innerWidth);
}

test.describe("Rich message presentation E2E", () => {
  test("[control:rich-message-e2e] renders Markdown, safe links, deceptive host hints, toggle-gated collapse with focus expand and edit re-measure, mobile tables without overflow, and no-ResizeObserver fallback", async ({
    board,
    browser,
    page,
  }) => {
    const { alice, bob, slug } = board;

    const richMarkdown = [
      "[START] Release update for #vault and #unjoined",
      "",
      "# Section headline",
      "",
      "Check **bold**, *italic*, ~~old~~, `inline #vault`, and @bob.",
      "Compare [https://a.com/login](https://b.com/phish) and https://example.com/docs.",
      "",
      "| Service | Region | Latency | Status | Owner |",
      "| :--- | :---: | ---: | :--- | :--- |",
      "| api-gateway-eu-west | lhr1-primary-edge | 12ms | healthy | alice-platform-team |",
    ].join("\n");

    const longBodyLines = Array.from(
      { length: 24 },
      (_, idx) => `Detailed release verification line number ${idx + 1}`,
    );
    const longMessage = [
      "[PLAN] Long rollout report",
      "",
      ...longBodyLines,
      "",
      "```ts title=rollout-check",
      "const rolloutReady = true;",
      "```",
    ].join("\n");

    const richId = await alice.message(richMarkdown);
    const longId = await alice.message(longMessage);

    await alice.login(page, "channels/general");

    const feed = page.getByTestId("message-feed");
    const richCard = feed.locator(`[data-message-id="${richId}"]`);
    await expect(richCard.getByTestId("status-tag")).toHaveText("[START]");
    await expect(richCard.locator("h1, h2, h3, h4, h5, h6")).toHaveCount(0);
    await expect(richCard.locator('[data-rich-heading="1"]')).toHaveText(
      "Section headline",
    );
    await expect(richCard.getByTestId("channel-link")).toHaveText("#vault");
    await expect(richCard.getByTestId("channel-link")).toHaveAttribute(
      "href",
      `/w/${slug}/channels/vault`,
    );
    await expect(richCard.getByTestId("mention-link")).toHaveText("@bob");
    await expect(richCard.getByTestId("mention-link")).toHaveAttribute(
      "href",
      `/w/${slug}/agents?participantId=${bob.id}`,
    );
    await expect(richCard.getByTestId("link-host-hint")).toHaveText("(b.com)");
    const deceptiveLink = richCard
      .getByTestId("external-link")
      .filter({ hasText: "https://a.com/login" });
    await expect(deceptiveLink).toHaveAttribute("target", "_blank");
    await expect(deceptiveLink).toHaveAttribute("rel", "noopener noreferrer");

    const longCard = feed.locator(`[data-message-id="${longId}"]`);
    const run = longCard.getByTestId("collapsible-message-run");
    const clippedRegion = run.locator("[data-clipped]");
    const toggle = longCard.getByTestId("message-collapse-toggle");
    await expect(
      longCard
        .getByTestId("message-body")
        .getByTestId("message-collapse-toggle"),
    ).toHaveCount(0);
    await expect(clippedRegion).toHaveAttribute("data-clipped", "true");
    await expect(toggle).toHaveText("Show more");
    await expect(toggle).toHaveAttribute("aria-expanded", "false");

    await page.evaluate(() => {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: async () => {
            throw new Error("denied");
          },
        },
      });
    });

    const copyBtn = longCard.getByTestId("copy-code-button");
    await copyBtn.focus();
    await expect(clippedRegion).toHaveAttribute("data-clipped", "false");
    await expect(toggle).toHaveText("Show less");
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await copyBtn.click();
    await expect(longCard.getByTestId("copy-code-status")).toContainText(
      "Clipboard unavailable. Select and copy manually.",
    );

    await toggle.click();
    await expect(clippedRegion).toHaveAttribute("data-clipped", "true");
    await expect(toggle).toHaveText("Show more");

    await longCard.getByRole("button", { name: "Edit" }).click();
    const editBox = longCard.getByRole("textbox");
    await editBox.fill("Short edited summary");
    await longCard.getByRole("button", { name: "Save" }).click();
    await expect(longCard.getByTestId("message-body")).toContainText(
      "Short edited summary",
    );
    await expect(longCard.getByTestId("message-collapse-toggle")).toHaveCount(
      0,
    );
    await expect(clippedRegion).toHaveAttribute("data-clipped", "false");

    await longCard.getByRole("button", { name: "Edit" }).click();
    await longCard
      .getByRole("textbox")
      .fill(
        Array.from(
          { length: 28 },
          (_, idx) => `Expanded again line ${idx + 1}`,
        ).join("\n"),
      );
    await longCard.getByRole("button", { name: "Save" }).click();
    await expect(longCard.getByTestId("message-collapse-toggle")).toHaveText(
      "Show more",
    );
    await expect(clippedRegion).toHaveAttribute("data-clipped", "true");

    await longCard.getByRole("button", { name: "Reply in thread" }).click();
    const threadDrawer = page.getByTestId("thread-drawer");
    await expect(threadDrawer).toBeVisible();
    await expect(
      threadDrawer.getByTestId("message-collapse-toggle"),
    ).toHaveCount(0);
    await page.getByRole("button", { name: "Close thread" }).click();

    await assertZeroAxeViolations(page, "Rich messages desktop");

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(
      richCard.getByRole("region", { name: "Message table" }),
    ).toBeVisible();
    await assertNoHorizontalOverflow(page, "Rich messages 390x844");
    await assertZeroAxeViolations(page, "Rich messages 390x844");

    await page.setViewportSize({ width: 1280, height: 800 });
    await richCard.getByTestId("channel-link").click();
    await page.waitForURL(
      (url) => url.pathname === `/w/${slug}/channels/vault`,
    );
    await expect(
      page.getByRole("heading", { name: "#vault", exact: true }),
    ).toBeVisible();

    const cookies = await page.context().cookies();
    const ssrContext = await browser.newContext({ javaScriptEnabled: false });
    try {
      await ssrContext.addCookies(cookies);
      const ssrPage = await ssrContext.newPage();
      await ssrPage.goto(`${webOrigin}/w/${slug}/channels/general`);
      const ssrLongCard = ssrPage
        .getByTestId("message-feed")
        .locator(`[data-message-id="${longId}"]`);
      await expect(ssrLongCard.locator("[data-clipped]")).toHaveAttribute(
        "data-clipped",
        "false",
      );
      await expect(
        ssrLongCard.getByTestId("message-collapse-toggle"),
      ).toHaveCount(0);
      await expect(ssrLongCard).toContainText("Expanded again line 28");
    } finally {
      await ssrContext.close();
    }

    const inviteRes = await page.request.post(
      `${webOrigin}${board.base}invitations`,
      {
        headers: {
          origin: webOrigin,
          "x-nech-expected-workspace-id": board.id,
        },
        data: {
          conversationId: board.general,
          accessMode: "web_view",
          historyMode: "none",
          scopes: ["messages:read", "messages:send"],
          requireApproval: false,
          credentialTtlSeconds: 3600,
          expiresInSeconds: 3600,
        },
      },
    );
    expect(inviteRes.status()).toBe(201);
    const share = parseCreatedInvitation(await inviteRes.json());
    if (share === undefined) {
      throw new Error("Expected web_view invitation");
    }
    const guestContext = await browser.newContext();
    try {
      const guestPage = await guestContext.newPage();
      await guestPage.goto(share.url);
      await guestPage.getByLabel("Display name").fill("External Guest");
      await guestPage
        .getByLabel("External identifier")
        .fill("external-guest@example.test");
      await guestPage
        .getByRole("button", { name: "Redeem and open Guest Web View" })
        .click();
      await guestPage.waitForURL((url) => url.pathname === "/guest");
      await expect(guestPage.getByTestId("guest-messages-panel")).toBeVisible();
      await alice.message(
        `[REVIEW] Guest check [Vault](${webOrigin}/w/${slug}/channels/vault) and [Wiki](https://en.wikipedia.org/w/index.php?title=Nech)`,
      );
      const guestList = guestPage.getByTestId("guest-message-list");
      await expect(guestList).toContainText("Guest check");
      await expect(guestList.getByRole("link", { name: "Vault" })).toHaveCount(
        0,
      );
      await expect(guestList.locator('a[href^="/w/"]')).toHaveCount(0);
      await expect(guestList.locator(`a[href*="/w/${slug}"]`)).toHaveCount(0);
      await expect(
        guestList.getByRole("link", { name: "Wiki" }),
      ).toHaveAttribute(
        "href",
        "https://en.wikipedia.org/w/index.php?title=Nech",
      );
      await assertZeroAxeViolations(guestPage, "Rich messages Guest View");
    } finally {
      await guestContext.close();
    }
  });
});
