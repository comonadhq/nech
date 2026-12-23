import { randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import { parseCreatedInvitation } from "../src/lib/contacts-model";
import {
  assertZeroAxeViolations,
  field,
  seedAgentToken,
  test,
  webOrigin,
} from "./support/harness";

const apiOrigin = process.env.NECH_API_URL ?? "http://127.0.0.1:3701";

async function assertNoHorizontalOverflow(
  page: Page,
  label: string,
): Promise<void> {
  const metrics = await page.evaluate(() => {
    const feed = document.querySelector('[data-testid="message-feed"]');
    const viewport =
      feed?.closest('[data-slot="scroll-area-viewport"]') ?? null;
    const ancestorOverflows: string[] = [];
    for (
      let el: Element | null = feed;
      el !== null && el !== document.documentElement;
      el = el.parentElement
    ) {
      if (el.scrollWidth > el.clientWidth) {
        const tag =
          el.getAttribute("data-testid") ??
          el.getAttribute("data-slot") ??
          el.tagName.toLowerCase();
        ancestorOverflows.push(`${tag}:${el.scrollWidth}>${el.clientWidth}`);
      }
    }
    return {
      docScrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      hasFeed: feed !== null,
      hasViewport: viewport !== null,
      viewportScrollWidth: viewport?.scrollWidth ?? -1,
      viewportClientWidth: viewport?.clientWidth ?? -1,
      ancestorOverflows,
    };
  });
  expect(
    metrics.docScrollWidth,
    `document overflow on ${label}: scrollWidth=${metrics.docScrollWidth} > innerWidth=${metrics.innerWidth}`,
  ).toBeLessThanOrEqual(metrics.innerWidth);
  expect(metrics.hasFeed, `missing message-feed on ${label}`).toBe(true);
  expect(metrics.hasViewport, `missing feed scroll viewport on ${label}`).toBe(
    true,
  );
  expect(
    metrics.viewportScrollWidth,
    `feed viewport overflow on ${label}: scrollWidth=${metrics.viewportScrollWidth} > clientWidth=${metrics.viewportClientWidth}`,
  ).toBeLessThanOrEqual(metrics.viewportClientWidth);
  expect(
    metrics.ancestorOverflows,
    `feed ancestor overflow on ${label}`,
  ).toEqual([]);
}

test.describe("Rich message presentation E2E", () => {
  test("[control:rich-message-e2e] renders Markdown, safe links, deceptive host hints, toggle-gated collapse with focus expand and edit re-measure, mobile tables without overflow, and no-ResizeObserver fallback", async ({
    board,
    browser,
    page,
  }) => {
    const { alice, bob, slug } = board;
    const longChannelId = randomUUID();
    const longChannelSlug = "w".repeat(63);
    const longOpsId = randomUUID();
    const longOpsName = "Cloud Infrastructure Operations and Incident Response";
    await board.sql`insert into public.conversations(id,workspace_id,kind) values (${longChannelId},${board.id},'public_channel')`;
    await board.sql`insert into public.channels(conversation_id,workspace_id,slug,name) values (${longChannelId},${board.id},${longChannelSlug},'Long Channel')`;
    await board.sql`insert into public.conversation_members(workspace_id,conversation_id,participant_id,role) values (${board.id},${longChannelId},${alice.id},'owner')`;
    await board.sql`insert into public.participants(id,workspace_id,kind,role,user_id,display_name,handle) values (${longOpsId},${board.id},'agent','member',null,${longOpsName},'ops')`;
    await board.sql`insert into public.conversation_members(workspace_id,conversation_id,participant_id,role) values (${board.id},${board.general},${longOpsId},'member')`;

    const richMarkdown = [
      `[START] Release update for #vault, #${longChannelSlug}, and #unjoined`,
      "",
      "# Section headline",
      "",
      "Check **bold**, *italic*, ~~old~~, `inline #vault`, @bob, and See [@ops](https://example.com).",
      "Compare [https://a.com/login](https://b.com/phish) and https://example.com/docs.",
      "",
      "| Service | Region | Latency | Status | Owner |",
      "| :--- | :---: | ---: | :--- | :--- |",
      "| api-gateway-eu-west | lhr1-primary-edge | 12ms | healthy | alice-platform-team |",
      "",
      "> > > > ```typescript-react-language-server",
      "> > > > const nestedCode = true;",
      "> > > > ```",
      "",
      "> > > > ```json title=customer_account_reconciliation_report_2026_12_23.json",
      '> > > > {"ok":true}',
      "> > > > ```",
    ].join("\n");

    const longBodyLines = Array.from(
      { length: 48 },
      (_, idx) => `Detailed release verification line number ${idx + 1}`,
    );
    const longCodeLines = Array.from(
      { length: 24 },
      (_, idx) => `const item${idx} = ${idx};`,
    );
    const longMessage = [
      "[PLAN] Long rollout report",
      "",
      ...longBodyLines,
      "",
      "```ts title=rollout-check",
      ...longCodeLines,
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
    const vaultLink = richCard
      .getByTestId("channel-link")
      .filter({ hasText: "#vault" });
    await expect(vaultLink).toHaveText("#vault");
    await expect(vaultLink).toHaveAttribute(
      "href",
      `/w/${slug}/channels/vault`,
    );
    const longChannelLink = richCard
      .getByTestId("channel-link")
      .filter({ hasText: `#${longChannelSlug}` });
    await expect(longChannelLink).toHaveText(`#${longChannelSlug}`);
    await expect(longChannelLink).toHaveAttribute(
      "href",
      `/w/${slug}/channels/${longChannelSlug}`,
    );
    await expect(richCard.getByTestId("mention-link")).toHaveText("@bob");
    await expect(richCard.getByTestId("mention-link")).toHaveAttribute(
      "href",
      `/w/${slug}/agents?participantId=${bob.id}`,
    );
    await expect(richCard.getByTestId("mention-chip")).toHaveText(
      `@${longOpsName}`,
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

    const denyClipboard = async (): Promise<void> => {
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
    };

    const isVisibleInFeedAndWindow = async (
      locator: ReturnType<typeof longCard.getByTestId>,
    ): Promise<boolean> =>
      locator.evaluate((el) => {
        const vp = el.closest('[data-slot="scroll-area-viewport"]');
        const rect = el.getBoundingClientRect();
        const vpRect = vp?.getBoundingClientRect();
        return (
          rect.height > 0 &&
          rect.top >= 0 &&
          rect.bottom <= window.innerHeight &&
          (vpRect === undefined ||
            (rect.top >= vpRect.top && rect.bottom <= vpRect.bottom))
        );
      });

    const copyBtn = longCard.getByTestId("copy-code-button");
    const longCopyStatus = longCard.getByTestId("copy-code-status");

    const waitAnimationFrames = async (count: number): Promise<void> => {
      await page.evaluate(async (frames) => {
        for (let frame = 0; frame < frames; frame += 1) {
          await new Promise<void>((resolve) =>
            requestAnimationFrame(() => resolve()),
          );
        }
      }, count);
    };

    const verifyKeyboardCopyExpansion = async (
      direction: "Tab" | "Shift+Tab",
      viewportLabel: string,
      arrowUpPresses: number,
    ): Promise<void> => {
      await expect(clippedRegion).toHaveAttribute("data-clipped", "true");
      await expect(toggle).toHaveText("Show more");
      await denyClipboard();
      if (direction === "Tab") {
        await richCard.getByRole("button", { name: "Delete" }).focus();
        await page.keyboard.press("Tab");
      } else {
        await toggle.focus();
        await page.keyboard.press("Shift+Tab");
      }
      await expect(copyBtn).toBeFocused();
      await expect(clippedRegion).toHaveAttribute("data-clipped", "false");
      await expect(toggle).toHaveText("Show less");
      await expect(toggle).toHaveAttribute("aria-expanded", "true");
      expect(
        await isVisibleInFeedAndWindow(copyBtn),
        `copy button clipped before Enter on ${viewportLabel} ${direction}`,
      ).toBe(true);
      await page.keyboard.press("Enter");
      await expect(longCopyStatus).toContainText(
        "Clipboard unavailable. Select and copy manually.",
      );
      await waitAnimationFrames(24);
      expect(
        await isVisibleInFeedAndWindow(copyBtn),
        `copy button clipped after first Enter on ${viewportLabel} ${direction}`,
      ).toBe(true);
      expect(
        await isVisibleInFeedAndWindow(longCopyStatus),
        `copy notice clipped after first Enter on ${viewportLabel} ${direction}`,
      ).toBe(true);

      for (let press = 0; press < arrowUpPresses; press += 1) {
        await page.keyboard.press("ArrowUp");
      }
      for (let extra = 0; extra < 8; extra += 1) {
        if (!(await isVisibleInFeedAndWindow(longCopyStatus))) {
          break;
        }
        await page.keyboard.press("ArrowUp");
        await waitAnimationFrames(2);
      }
      await expect(copyBtn).toBeFocused();
      await expect
        .poll(() => isVisibleInFeedAndWindow(longCopyStatus))
        .toBe(false);
      await page.keyboard.press("Enter");
      await waitAnimationFrames(24);
      await expect(copyBtn).toBeFocused();
      expect(
        await isVisibleInFeedAndWindow(copyBtn),
        `copy button clipped after second Enter on ${viewportLabel} ${direction}`,
      ).toBe(true);
      expect(
        await isVisibleInFeedAndWindow(longCopyStatus),
        `copy notice clipped after second Enter on ${viewportLabel} ${direction}`,
      ).toBe(true);
    };

    await verifyKeyboardCopyExpansion("Tab", "1280x720", 5);
    await copyBtn.evaluate((btn) => {
      const vp = btn.closest('[data-slot="scroll-area-viewport"]');
      if (vp === null) return;
      const vpRect = vp.getBoundingClientRect();
      const btnRect = btn.getBoundingClientRect();
      vp.scrollTop += btnRect.bottom - vpRect.top + 2;
    });
    await expect(copyBtn).toBeFocused();
    expect(
      await isVisibleInFeedAndWindow(copyBtn),
      "expected copy button clipped above feed top before third Enter",
    ).toBe(false);
    expect(
      await isVisibleInFeedAndWindow(longCopyStatus),
      "expected copy notice visible while button sits above feed top",
    ).toBe(true);
    await page.keyboard.press("Enter");
    await waitAnimationFrames(24);
    await expect(copyBtn).toBeFocused();
    expect(
      await isVisibleInFeedAndWindow(copyBtn),
      "copy button clipped after third Enter when notice was already visible",
    ).toBe(true);
    expect(
      await isVisibleInFeedAndWindow(longCopyStatus),
      "copy notice clipped after third Enter when button started above feed",
    ).toBe(true);

    await page.reload();
    await verifyKeyboardCopyExpansion("Shift+Tab", "1280x720", 5);

    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await verifyKeyboardCopyExpansion("Tab", "390x844", 11);
    await page.reload();
    await verifyKeyboardCopyExpansion("Shift+Tab", "390x844", 11);

    const readScrollPositions = async (): Promise<{
      readonly feedScrollTop: number;
      readonly windowScrollY: number;
    }> =>
      copyBtn.evaluate((btn) => {
        const vp = btn.closest('[data-slot="scroll-area-viewport"]');
        return {
          feedScrollTop: vp?.scrollTop ?? 0,
          windowScrollY: window.scrollY,
        };
      });

    const installDeferredClipboard = async (): Promise<void> => {
      await page.evaluate(() => {
        Object.defineProperty(navigator, "clipboard", {
          configurable: true,
          value: {
            writeText: () =>
              new Promise<void>((resolve, reject) => {
                window.addEventListener(
                  "nech-test-settle-clipboard",
                  (event) => {
                    if (
                      event instanceof CustomEvent &&
                      event.detail === "resolve"
                    ) {
                      resolve();
                    } else {
                      reject(new Error("delayed denied"));
                    }
                  },
                  { once: true },
                );
              }),
          },
        });
      });
    };

    const verifyDeferredCopyRespectsManualScroll = async (options: {
      readonly width: number;
      readonly height: number;
      readonly input: "wheel" | "PageUp";
      readonly outcome: "resolve" | "reject";
    }): Promise<void> => {
      const label = `${options.width}x${options.height} ${options.input} ${options.outcome}`;
      await page.setViewportSize({
        width: options.width,
        height: options.height,
      });
      await page.reload();
      await expect(clippedRegion).toHaveAttribute("data-clipped", "true");
      await installDeferredClipboard();
      await toggle.focus();
      await page.keyboard.press("Shift+Tab");
      await expect(copyBtn).toBeFocused();
      await expect(clippedRegion).toHaveAttribute("data-clipped", "false");
      const beforeScroll = await readScrollPositions();
      await page.keyboard.press("Enter");

      if (options.input === "wheel") {
        const vpBox = await feed
          .locator("..")
          .locator('[data-slot="scroll-area-viewport"]')
          .or(page.locator('[data-slot="scroll-area-viewport"]').first())
          .first()
          .boundingBox();
        const visibleLeft = vpBox !== null ? Math.max(0, vpBox.x) : 0;
        const visibleRight =
          vpBox !== null
            ? Math.min(options.width, vpBox.x + vpBox.width)
            : options.width;
        const visibleTop = vpBox !== null ? Math.max(0, vpBox.y) : 0;
        const visibleBottom =
          vpBox !== null
            ? Math.min(options.height, vpBox.y + vpBox.height)
            : options.height;
        const cx =
          visibleRight > visibleLeft
            ? (visibleLeft + visibleRight) / 2
            : options.width / 2;
        const cy =
          visibleBottom > visibleTop
            ? (visibleTop + visibleBottom) / 2
            : options.height / 2;
        await page.mouse.move(cx, cy);
        await page.mouse.wheel(0, -800);
        await waitAnimationFrames(10);
      } else {
        await page.keyboard.press("PageUp");
        await waitAnimationFrames(24);
      }

      const userScroll = await readScrollPositions();
      const movedUp =
        userScroll.feedScrollTop < beforeScroll.feedScrollTop - 50 ||
        userScroll.windowScrollY < beforeScroll.windowScrollY - 50;
      expect(movedUp, `manual scroll did not move up on ${label}`).toBe(true);

      await page.evaluate((targetOutcome) => {
        window.dispatchEvent(
          new CustomEvent("nech-test-settle-clipboard", {
            detail: targetOutcome,
          }),
        );
      }, options.outcome);

      await expect(longCopyStatus).toContainText(
        options.outcome === "resolve"
          ? "rollout-check copied to clipboard."
          : "Clipboard unavailable. Select and copy manually.",
      );
      await waitAnimationFrames(24);

      const afterScroll = await readScrollPositions();
      expect(
        Math.abs(afterScroll.feedScrollTop - userScroll.feedScrollTop),
        `delayed copy moved feed scroll on ${label}: user=${userScroll.feedScrollTop} after=${afterScroll.feedScrollTop}`,
      ).toBeLessThanOrEqual(2);
      expect(
        Math.abs(afterScroll.windowScrollY - userScroll.windowScrollY),
        `delayed copy moved window scroll on ${label}: user=${userScroll.windowScrollY} after=${afterScroll.windowScrollY}`,
      ).toBeLessThanOrEqual(2);
    };

    await verifyDeferredCopyRespectsManualScroll({
      width: 1280,
      height: 720,
      input: "wheel",
      outcome: "reject",
    });
    await verifyDeferredCopyRespectsManualScroll({
      width: 1280,
      height: 720,
      input: "PageUp",
      outcome: "resolve",
    });
    await verifyDeferredCopyRespectsManualScroll({
      width: 390,
      height: 844,
      input: "wheel",
      outcome: "resolve",
    });
    await verifyDeferredCopyRespectsManualScroll({
      width: 390,
      height: 844,
      input: "PageUp",
      outcome: "reject",
    });

    await page.setViewportSize({ width: 1280, height: 720 });
    await page.reload();
    await expect(clippedRegion).toHaveAttribute("data-clipped", "true");
    await toggle.click();
    await expect(clippedRegion).toHaveAttribute("data-clipped", "false");
    await expect(toggle).toHaveText("Show less");

    await denyClipboard();
    await page.evaluate(() => {
      const regions = Array.from(
        document.querySelectorAll('body > div[aria-live="polite"]'),
      ).filter((node): node is HTMLElement => node instanceof HTMLElement);
      document.documentElement.dataset.liveRegionCount = String(regions.length);
      document.documentElement.dataset.liveMutations = "0";
      const observer = new MutationObserver((records) => {
        if (records.length > 0) {
          const current = Number(
            document.documentElement.dataset.liveMutations ?? "0",
          );
          document.documentElement.dataset.liveMutations = String(current + 1);
        }
      });
      for (const region of regions) {
        region.dataset.liveRegionMounted = "true";
        observer.observe(region, {
          childList: true,
          characterData: true,
          subtree: true,
        });
      }
    });

    const clickAndCountLiveMutations = async (): Promise<number> => {
      await page.evaluate(() => {
        document.documentElement.dataset.liveMutations = "0";
      });
      await copyBtn.click();
      await waitAnimationFrames(4);
      return page.evaluate(() =>
        Number(document.documentElement.dataset.liveMutations ?? "0"),
      );
    };

    const denyMutationsFirst = await clickAndCountLiveMutations();
    await expect(longCopyStatus).toContainText(
      "Clipboard unavailable. Select and copy manually.",
    );
    const denyMutationsSecond = await clickAndCountLiveMutations();
    await page.evaluate(() => {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: async () => undefined,
        },
      });
    });
    const copyMutationsFirst = await clickAndCountLiveMutations();
    await expect(copyBtn).toHaveText("Copied");
    await expect(longCopyStatus).toContainText(
      "rollout-check copied to clipboard.",
    );
    const copyMutationsSecond = await clickAndCountLiveMutations();
    expect(
      [
        denyMutationsFirst,
        denyMutationsSecond,
        copyMutationsFirst,
        copyMutationsSecond,
      ].map((count) => count > 0),
      `expected live region mutation on every repeated copy result, got [${denyMutationsFirst}, ${denyMutationsSecond}, ${copyMutationsFirst}, ${copyMutationsSecond}]`,
    ).toEqual([true, true, true, true]);
    const mountedLiveRegions = await page.evaluate(() => {
      const regions = Array.from(
        document.querySelectorAll('body > div[aria-live="polite"]'),
      ).filter((node): node is HTMLElement => node instanceof HTMLElement);
      return {
        beforeCount: Number(
          document.documentElement.dataset.liveRegionCount ?? "0",
        ),
        afterCount: regions.length,
        allSameNodes: regions.every(
          (region) => region.dataset.liveRegionMounted === "true",
        ),
      };
    });
    expect(mountedLiveRegions.beforeCount).toBeGreaterThan(0);
    expect(mountedLiveRegions.afterCount).toBe(mountedLiveRegions.beforeCount);
    expect(mountedLiveRegions.allSameNodes).toBe(true);

    const getterErrors: string[] = [];
    const recordGetterError = (error: Error): void => {
      getterErrors.push(error.message);
    };
    page.on("pageerror", recordGetterError);
    try {
      await page.evaluate(() => {
        Object.defineProperty(navigator, "clipboard", {
          configurable: true,
          get() {
            throw new DOMException("blocked", "NotAllowedError");
          },
        });
      });
      await expect(copyBtn).toHaveText("Copied");
      await copyBtn.click();
      await waitAnimationFrames(4);
      expect(
        getterErrors,
        `throwing clipboard getter caused page errors: ${getterErrors.join("; ")}`,
      ).toEqual([]);
      await expect(longCopyStatus).toContainText(
        "Clipboard unavailable. Select and copy manually.",
      );
      await expect(copyBtn).toHaveText("Copy");
    } finally {
      page.off("pageerror", recordGetterError);
    }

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

    await longCard.getByRole("button", { name: "View history" }).click();
    const revisionsDialog = page.getByRole("dialog");
    await expect(
      revisionsDialog.getByRole("heading", { name: "Edit history" }),
    ).toBeVisible();
    await expect(revisionsDialog.getByTestId("revision-item")).toHaveCount(2);
    const revScrollRoot = revisionsDialog
      .locator('[data-slot="scroll-area"]')
      .first();
    const revScrollViewport = revScrollRoot.locator(
      '[data-slot="scroll-area-viewport"]',
    );
    const revMetricsBefore = await revScrollViewport.evaluate((el) => ({
      clientHeight: el.clientHeight,
      scrollHeight: el.scrollHeight,
    }));
    expect(revMetricsBefore.scrollHeight).toBeGreaterThan(
      revMetricsBefore.clientHeight,
    );
    const revBox = await revScrollRoot.boundingBox();
    expect(revBox).not.toBeNull();
    if (revBox !== null) {
      await page.mouse.move(
        revBox.x + revBox.width / 2,
        revBox.y + revBox.height / 2,
      );
      await page.mouse.wheel(0, revMetricsBefore.scrollHeight);
    }
    await expect
      .poll(async () =>
        revScrollViewport.evaluate((el) => ({
          scrollTop: el.scrollTop,
          reachedBottom: el.scrollTop + el.clientHeight >= el.scrollHeight - 2,
        })),
      )
      .toEqual(
        expect.objectContaining({
          reachedBottom: true,
        }),
      );
    const revScrollTopAfter = await revScrollViewport.evaluate(
      (el) => el.scrollTop,
    );
    expect(revScrollTopAfter).toBeGreaterThan(0);
    await assertZeroAxeViolations(page, "Rich messages Edit history");
    await revisionsDialog.getByRole("button", { name: "Close" }).click();
    await expect(revisionsDialog).toHaveCount(0);

    await longCard.getByRole("button", { name: "Reply in thread" }).click();
    const threadDrawer = page.getByTestId("thread-drawer");
    await expect(threadDrawer).toBeVisible();
    await expect(
      threadDrawer.getByTestId("message-collapse-toggle"),
    ).toHaveCount(0);
    await page.getByRole("button", { name: "Close thread" }).click();

    await assertZeroAxeViolations(page, "Rich messages desktop");

    await page.setViewportSize({ width: 390, height: 844 });
    const richToggle = richCard.getByTestId("message-collapse-toggle");
    await expect(richToggle).toBeVisible();
    await richToggle.click();
    await expect(richCard.locator("[data-clipped]")).toHaveAttribute(
      "data-clipped",
      "false",
    );
    await expect(
      richCard.getByRole("region", { name: "Message table" }),
    ).toBeVisible();
    await expect(
      richCard.locator(
        '[data-slot="scroll-area-scrollbar"][data-orientation="horizontal"]',
      ),
    ).toHaveCount(1);
    const nestedFenceOverflow = await richCard
      .getByText("typescript-react-language-server", { exact: true })
      .evaluate((badge) => {
        const card = badge.closest("div.overflow-hidden");
        if (!card) return Number.POSITIVE_INFINITY;
        return (
          badge.getBoundingClientRect().right -
          card.getBoundingClientRect().right
        );
      });
    expect(nestedFenceOverflow).toBeLessThanOrEqual(0.5);
    await page.evaluate(() => {
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value: {
          writeText: async () => undefined,
        },
      });
    });
    const longTitleLabel =
      "json title=customer_account_reconciliation_report_2026_12_23.json";
    const longTitleCopyBtn = richCard.getByRole("button", {
      name: `Copy ${longTitleLabel}`,
    });
    await expect(longTitleCopyBtn).toBeVisible();
    await longTitleCopyBtn.click();
    const copiedStatus = richCard
      .getByTestId("copy-code-status")
      .filter({ hasText: `${longTitleLabel} copied to clipboard.` });
    await expect(copiedStatus).toBeVisible();
    const statusOverflow = await copiedStatus.evaluate(
      (el) => el.scrollWidth - el.clientWidth,
    );
    expect(statusOverflow).toBeLessThanOrEqual(0.5);
    await assertNoHorizontalOverflow(page, "Rich messages 390x844");
    await assertZeroAxeViolations(page, "Rich messages 390x844");

    await page.setViewportSize({ width: 1280, height: 800 });
    await vaultLink.click();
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

    const noObserverContext = await browser.newContext();
    try {
      await noObserverContext.addInitScript(() => {
        Reflect.deleteProperty(window, "ResizeObserver");
      });
      await noObserverContext.addCookies(cookies);
      const noObserverFeedPage = await noObserverContext.newPage();
      const feedErrors: string[] = [];
      noObserverFeedPage.on("pageerror", (error) => {
        feedErrors.push(error.message);
      });
      await noObserverFeedPage.goto(`${webOrigin}/w/${slug}/channels/general`);
      expect(
        await noObserverFeedPage.evaluate(() => typeof ResizeObserver),
      ).toBe("undefined");
      const noObserverFeed = noObserverFeedPage.getByTestId("message-feed");
      const noObserverRichCard = noObserverFeed.locator(
        `[data-message-id="${richId}"]`,
      );
      const noObserverLongCard = noObserverFeed.locator(
        `[data-message-id="${longId}"]`,
      );
      await expect(
        noObserverRichCard.getByRole("region", { name: "Message table" }),
      ).toHaveAttribute("tabindex", "0");
      await expect(
        noObserverRichCard.locator('[data-slot="scroll-area-scrollbar"]'),
      ).toHaveCount(0);
      await expect(
        noObserverLongCard.locator("[data-clipped]"),
      ).toHaveAttribute("data-clipped", "false");
      await expect(
        noObserverLongCard.getByTestId("message-collapse-toggle"),
      ).toHaveCount(0);
      await expect(noObserverLongCard).toContainText("Expanded again line 28");
      await noObserverLongCard
        .getByRole("button", { name: "View history" })
        .click();
      const noObserverDialog = noObserverFeedPage.getByRole("dialog");
      await expect(
        noObserverDialog.getByRole("heading", { name: "Edit history" }),
      ).toBeVisible();
      await expect(noObserverDialog.getByTestId("revision-item")).toHaveCount(
        2,
      );
      const noObserverRevVp = noObserverDialog
        .locator('[data-slot="scroll-area-viewport"]')
        .first();
      await expect(noObserverRevVp).toHaveAttribute("tabindex", "0");
      await assertZeroAxeViolations(
        noObserverFeedPage,
        "Rich messages Edit history without ResizeObserver",
      );
      await noObserverRevVp.focus();
      await noObserverFeedPage.keyboard.press("PageDown");
      await expect
        .poll(async () => noObserverRevVp.evaluate((el) => el.scrollTop))
        .toBeGreaterThan(0);
      await noObserverDialog.getByRole("button", { name: "Close" }).click();
      await expect(noObserverDialog).toHaveCount(0);
      expect(feedErrors).toEqual([]);
    } finally {
      await noObserverContext.close();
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
      await guestPage.close();

      const noObserverGuestPage = await guestContext.newPage();
      const guestErrors: string[] = [];
      noObserverGuestPage.on("pageerror", (error) => {
        guestErrors.push(error.message);
      });
      await noObserverGuestPage.addInitScript(() => {
        Reflect.deleteProperty(window, "ResizeObserver");
      });
      await noObserverGuestPage.goto(`${webOrigin}/guest`);
      expect(
        await noObserverGuestPage.evaluate(() => typeof ResizeObserver),
      ).toBe("undefined");
      await expect(
        noObserverGuestPage.getByTestId("guest-messages-panel"),
      ).toBeVisible();
      const noObserverGuestList =
        noObserverGuestPage.getByTestId("guest-message-list");
      await expect(noObserverGuestList).toContainText("Guest check");
      await alice.message(
        [
          "| Key | Value |",
          "| --- | --- |",
          "| guest-row | visible-cell |",
        ].join("\n"),
      );
      await expect(noObserverGuestList).toContainText("visible-cell");
      await expect(noObserverGuestList).toContainText("Guest check");
      await expect(
        noObserverGuestList.getByRole("region", { name: "Message table" }),
      ).toHaveAttribute("tabindex", "0");
      expect(guestErrors).toEqual([]);
      await assertZeroAxeViolations(
        noObserverGuestPage,
        "Rich messages Guest View without ResizeObserver",
      );
    } finally {
      await guestContext.close();
    }
  });

  test("[control:sh-e2e-sender-harness] renders Sender Harness badges, inline link and agent mention icons, composer previews, 390x844 mobile zero overflow, and Guest View masking", async ({
    board,
    browser,
    page,
  }) => {
    const { alice } = board;
    const agentToken = await seedAgentToken(board, [
      "messages:read",
      "messages:send",
    ]);

    async function sendAsAgent(
      text: string,
      senderHarness: string,
    ): Promise<string> {
      const response = await fetch(`${apiOrigin}/v1/messages`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${agentToken}`,
          "x-nech-workspace-id": board.id,
        },
        body: JSON.stringify({
          conversationId: board.general,
          blocks: [{ type: "text", text }],
          senderHarness,
          idempotencyKey: randomUUID(),
        }),
      });
      expect(response.status).toBe(201);
      return field(await response.json());
    }

    const t3MessageId = await sendAsAgent(
      "Check https://t3.codes/ and https://cohere.com/ and https://resend.com/ with @alpha-bot",
      "t3-code",
    );
    const longHarnessLabel = "W".repeat(40);
    const longHarnessMessageId = await sendAsAgent(
      "Mobile wrapping check for a 40-character custom sender harness badge.",
      longHarnessLabel,
    );

    await alice.login(page, "channels/general");
    const feed = page.getByTestId("message-feed");

    const t3Card = feed.locator(`[data-message-id="${t3MessageId}"]`);
    const t3Badge = t3Card.getByTestId("sender-badge");
    await expect(t3Badge).toHaveText("T3 Code");
    await expect(t3Badge).toHaveAttribute("data-sender-harness", "T3 Code");
    await expect(
      t3Badge.locator('[data-harness-icon="t3-code"]'),
    ).toBeVisible();
    await expect(t3Card).toContainText("@alpha-bot");
    await expect(t3Card.locator('[data-link-icon="t3-code"]')).toBeVisible();
    await expect(t3Card.locator('[data-link-icon="cohere"]')).toBeVisible();
    await expect(t3Card.locator('[data-link-icon="resend"]')).toBeVisible();
    await expect(
      t3Card.getByTestId("mention-link").locator("[data-harness-icon]"),
    ).toBeVisible();

    const longCard = feed.locator(
      `[data-message-id="${longHarnessMessageId}"]`,
    );
    await expect(longCard.getByTestId("sender-badge")).toHaveText(
      longHarnessLabel,
    );

    const composer = page.getByLabel("Message #general");
    await composer.fill(
      "Review @alpha-bot with https://t3.codes/ and https://cohere.com/",
    );
    await expect(
      page.getByLabel("Mention preview").locator("[data-harness-icon]"),
    ).toBeVisible();
    await expect(
      page.getByLabel("Link preview").locator('[data-link-icon="t3-code"]'),
    ).toBeVisible();
    await expect(
      page.getByLabel("Link preview").locator('[data-link-icon="cohere"]'),
    ).toBeVisible();
    await composer.fill("");

    await assertZeroAxeViolations(page, "Sender Harness desktop member feed");

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(longCard.getByTestId("sender-badge")).toBeVisible();
    await assertNoHorizontalOverflow(page, "Sender Harness 390x844 feed");
    await assertZeroAxeViolations(page, "Sender Harness 390x844 feed");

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
          scopes: ["messages:read"],
          requireApproval: false,
          credentialTtlSeconds: 3600,
          expiresInSeconds: 3600,
        },
      },
    );
    expect(inviteRes.status()).toBe(201);
    const share = parseCreatedInvitation(await inviteRes.json());
    if (share === undefined) {
      throw new Error("Expected guest invitation");
    }
    const guestContext = await browser.newContext();
    try {
      const guestPage = await guestContext.newPage();
      await guestPage.goto(share.url);
      await guestPage.getByLabel("Display name").fill("Harness Guest");
      await guestPage
        .getByLabel("External identifier")
        .fill("harness-guest@example.test");
      await guestPage
        .getByRole("button", { name: "Redeem and open Guest Web View" })
        .click();
      await guestPage.waitForURL((url) => url.pathname === "/guest");
      await expect(guestPage.getByTestId("guest-messages-panel")).toBeVisible();

      await sendAsAgent(
        "Guest visibility check https://t3.codes/ and https://cohere.com/",
        "Google Antigravity",
      );

      const guestList = guestPage.getByTestId("guest-message-list");
      await expect(guestList).toContainText("Guest visibility check");
      await expect(guestList.getByTestId("sender-badge")).toHaveText("Agent");
      await expect(guestList).not.toContainText("Google Antigravity");
      await expect(guestList.locator("[data-harness-icon]")).toHaveCount(0);
      await expect(guestList.locator("[data-sender-harness]")).toHaveCount(0);
      await expect(guestList.locator('[data-link-icon="globe"]')).toHaveCount(
        2,
      );
      await expect(guestList.locator('[data-link-icon="t3-code"]')).toHaveCount(
        0,
      );
      await expect(guestList.locator('[data-link-icon="cohere"]')).toHaveCount(
        0,
      );
      await assertZeroAxeViolations(guestPage, "Sender Harness Guest View");
    } finally {
      await guestContext.close();
    }
  });
});
