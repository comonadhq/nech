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

  test("[control:ce-e2e-chat-ux-avatars] renders dual-layer avatars, smart links, 5-minute grouping across non-UTC midnight without hydration errors, clickable plain latestReply, compact thread header, mobile 390x844 touch, and Guest View isolation", async ({
    board,
    browser,
  }) => {
    const { alice, sql } = board;
    const claudeBotId = randomUUID();
    const sharedBotId = randomUUID();
    const claudeConnId = randomUUID();
    const sharedConnId = randomUUID();
    const claudePat = `nech_pat_${randomUUID().replaceAll("-", "")}${randomUUID().replaceAll("-", "")}`;
    const sharedPat = `nech_pat_${randomUUID().replaceAll("-", "")}${randomUUID().replaceAll("-", "")}`;
    const { hashBearerToken } = await import("@nech/auth");

    await sql`insert into public.participants(id,workspace_id,kind,role,user_id,display_name,handle,owner_participant_id) values
      (${claudeBotId},${board.id},'agent','member',null,'Claude Runner','claude-runner',${alice.id}),
      (${sharedBotId},${board.id},'agent','member',null,'Shared Runner','shared-runner',${alice.id})`;
    await sql`insert into public.conversation_members(workspace_id,conversation_id,participant_id,role) values
      (${board.id},${board.general},${claudeBotId},'member'),
      (${board.id},${board.general},${sharedBotId},'member')`;
    await sql`insert into public.connections(id,workspace_id,participant_id,transport,provider) values
      (${claudeConnId},${board.id},${claudeBotId},'mcp','claude-code'),
      (${sharedConnId},${board.id},${sharedBotId},'mcp','custom')`;
    await sql`insert into private.credentials(id,workspace_id,participant_id,connection_id,principal_kind,token_hash,scopes) values
      (${randomUUID()},${board.id},${claudeBotId},${claudeConnId},'machine',${hashBearerToken(claudePat)},${["messages:read", "messages:send"]}::text[]),
      (${randomUUID()},${board.id},${sharedBotId},${sharedConnId},'machine',${hashBearerToken(sharedPat)},${["messages:read", "messages:send"]}::text[])`;

    async function sendMachine(
      token: string,
      text: string,
      extra: Readonly<Record<string, unknown>> = {},
    ): Promise<string> {
      const res = await fetch(`${apiOrigin}/v1/messages`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${token}`,
          "x-nech-workspace-id": board.id,
        },
        body: JSON.stringify({
          conversationId: board.general,
          blocks: [{ type: "text", text }],
          idempotencyKey: randomUUID(),
          ...extra,
        }),
      });
      expect(res.status).toBe(201);
      return field(await res.json());
    }

    const humanFirstId = await alice.message(
      "Check https://github.com/comonadhq/nech/pull/64 and [https://github.com/a/b/pull/1](https://github.com/a/b/pull/1) and https://linear.app/nech/issue/NECH-42/avatars and http://localhost:3700/status and [https://a.com/login](https://b.com/phish) with @claude-runner",
    );
    const humanSecondId = await alice.message(
      "Grouped follow-up within five minutes before edit.",
    );
    const groupedLinkId = await alice.message(
      `${"W".repeat(42)} [open](https://example.com/path/42)`,
    );

    const longPreviewText = `previewwrapcheck ${Array.from({ length: 24 }, (_, idx) => `segment${idx}`).join(" ")}`;
    const agentDualId = await sendMachine(
      claudePat,
      `Dual-layer check with **bold** and [docs](https://t3.codes/) for search preview verification. ${longPreviewText}`,
      { senderHarness: "Codex" },
    );
    const threadReplyEarlyId = await sendMachine(
      sharedPat,
      "Midnight boundary reply before rollover.",
      { threadRootMessageId: agentDualId, senderHarness: "T3 Code" },
    );
    const threadReplyLateId = await sendMachine(
      sharedPat,
      "**Shipped** clean [PR #73](https://github.com/comonadhq/nech/pull/73) with `zero` raw Markdown.",
      { threadRootMessageId: agentDualId, senderHarness: "T3 Code" },
    );
    const customPromotedId = await sendMachine(
      sharedPat,
      "Promoted custom agent check with Google Antigravity.",
      { senderHarness: "Google Antigravity" },
    );

    await sql`update public.messages set posted_at = '2026-12-23T07:58:00.000Z' where id = ${humanFirstId}`;
    await sql`update public.messages set posted_at = '2026-12-23T08:01:00.000Z', revision_count = 1, edited_at = '2026-12-23T08:01:30.000Z' where id = ${humanSecondId}`;
    await sql`update public.messages set posted_at = '2026-12-23T08:01:30.000Z' where id = ${groupedLinkId}`;
    await sql`update public.messages set posted_at = '2026-12-23T08:02:00.000Z' where id = ${agentDualId}`;
    await sql`update public.messages set posted_at = '2026-12-23T07:59:00.000Z' where id = ${threadReplyEarlyId}`;
    await sql`update public.messages set posted_at = '2026-12-23T08:01:00.000Z' where id = ${threadReplyLateId}`;
    await sql`update public.messages set posted_at = '2026-12-23T08:03:00.000Z' where id = ${customPromotedId}`;

    const laContext = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      timezoneId: "America/Los_Angeles",
    });
    await laContext.route("https://example.com/**", (route) =>
      route.fulfill({
        status: 200,
        contentType: "text/html",
        body: "<!doctype html><title>ok</title>",
      }),
    );
    const laErrors: string[] = [];
    const laConsoleErrors: string[] = [];
    try {
      const page = await laContext.newPage();
      page.on("pageerror", (error) => laErrors.push(error.message));
      page.on("console", (msg) => {
        if (msg.type() === "error") laConsoleErrors.push(msg.text());
      });

      await alice.login(page, "channels/general");
      const feed = page.getByTestId("message-feed");
      await expect(feed.getByTestId("feed-day-divider")).toHaveCount(2);

      const firstCard = feed.locator(`[data-message-id="${humanFirstId}"]`);
      const secondCard = feed.locator(`[data-message-id="${humanSecondId}"]`);
      await expect(firstCard).toHaveAttribute("data-grouped", "false");
      await expect(secondCard).toHaveAttribute("data-grouped", "false");
      const firstAvatar = firstCard.locator('[data-avatar-variant="human"]');
      await expect(firstAvatar).toHaveAttribute("data-avatar-shape", "circle");
      const [firstAvatarBox, firstBodyBox] = await Promise.all([
        firstAvatar.boundingBox(),
        firstCard.getByTestId("message-body").boundingBox(),
      ]);
      expect(firstAvatarBox).not.toBeNull();
      expect(firstBodyBox).not.toBeNull();
      if (firstAvatarBox !== null && firstBodyBox !== null) {
        expect(firstAvatarBox.y).toBeLessThanOrEqual(firstBodyBox.y);
        expect(firstAvatarBox.x + firstAvatarBox.width).toBeLessThanOrEqual(
          firstBodyBox.x,
        );
        expect(firstBodyBox.width).toBeGreaterThanOrEqual(700);
      }
      await expect(secondCard.getByTestId("edited-badge")).toHaveText("Edited");

      const groupedLinkCard = feed.locator(
        `[data-message-id="${groupedLinkId}"]`,
      );
      await expect(groupedLinkCard).toHaveAttribute("data-grouped", "true");
      const openLink = groupedLinkCard.getByRole("link", { name: "open" });
      const groupedToolbar = groupedLinkCard.getByTestId(
        "message-actions-toolbar",
      );
      const [linkBox, toolbarBox] = await Promise.all([
        openLink.boundingBox(),
        groupedToolbar.boundingBox(),
      ]);
      expect(linkBox).not.toBeNull();
      expect(toolbarBox).not.toBeNull();
      if (linkBox !== null && toolbarBox !== null) {
        const overlapsHorizontally =
          linkBox.x < toolbarBox.x + toolbarBox.width &&
          linkBox.x + linkBox.width > toolbarBox.x;
        const overlapsVertically =
          linkBox.y < toolbarBox.y + toolbarBox.height &&
          linkBox.y + linkBox.height > toolbarBox.y;
        expect(overlapsHorizontally && overlapsVertically).toBe(false);
      }
      const popupPromise = page.waitForEvent("popup");
      await openLink.click();
      const popup = await popupPromise;
      expect(popup.url()).toBe("https://example.com/path/42");
      await popup.close();
      await expect(page.getByTestId("thread-drawer")).toHaveCount(0);

      await expect(
        firstCard.locator('[data-smart-link="github_pr"]'),
      ).toContainText("github.com/comonadhq/nech#64");
      const explicitUrlLink = firstCard.getByRole("link", {
        name: "https://github.com/a/b/pull/1",
        exact: true,
      });
      await expect(explicitUrlLink).toBeVisible();
      await expect(explicitUrlLink).not.toHaveAttribute("data-smart-link");
      await expect(
        firstCard.locator('[data-smart-link="linear_issue"]'),
      ).toContainText("linear.app/NECH-42");
      await expect(firstCard.getByTestId("link-host-hint")).toHaveText(
        "(b.com)",
      );
      await expect(firstCard.getByTestId("mention-link")).toContainText(
        "@claude-runner",
      );

      const dualCard = feed.locator(`[data-message-id="${agentDualId}"]`);
      await expect(
        dualCard.locator('[data-avatar-base-icon="claude-code"]'),
      ).toHaveAttribute("data-avatar-corner-icon", "codex");
      const replyBar = dualCard.getByTestId("latest-reply-bar");
      await expect(replyBar).toBeVisible();
      await expect(dualCard.getByTestId("latest-reply")).toContainText(
        "Shared Runner, Alice Owner · Shipped clean PR #73 with zero raw Markdown.",
      );
      await expect(dualCard.getByTestId("latest-reply")).not.toContainText(
        "**",
      );
      await expect(
        replyBar.locator('[data-avatar-base-icon="t3-code"]'),
      ).toBeVisible();

      const promotedCard = feed.locator(
        `[data-message-id="${customPromotedId}"]`,
      );
      await expect(
        promotedCard.locator('[data-avatar-base-icon="antigravity"]'),
      ).toBeVisible();
      await expect(
        promotedCard.locator("[data-avatar-corner-badge]"),
      ).toHaveCount(0);

      await replyBar.click();
      const drawer = page.getByTestId("thread-drawer");
      await expect(drawer).toBeVisible();
      await expect(drawer.getByTestId("feed-day-divider")).toHaveCount(2);
      await expect(
        drawer.getByRole("button", { name: "Extract memories" }),
      ).toBeVisible();
      await expect(
        drawer.getByRole("button", { name: "Save as memory" }),
      ).toBeVisible();
      await assertZeroAxeViolations(page, "Chat UX desktop thread drawer");
      await page.getByRole("button", { name: "Close thread" }).click();

      await page.getByTestId("open-search-button").click();
      const searchDialog = page.getByRole("dialog");
      await searchDialog.getByLabel("Search query").fill("verification");
      await searchDialog
        .getByRole("button", { name: "Search", exact: true })
        .click();
      const hit = searchDialog.getByTestId("search-hit").first();
      await expect(hit).toContainText(
        "Dual-layer check with bold and docs for search preview verification.",
      );
      await expect(hit).not.toContainText("**bold**");
      await searchDialog.getByRole("button", { name: "Close" }).click();

      const midnightPage = await laContext.newPage();
      await midnightPage.clock.install({
        time: new Date("2026-12-23T07:59:50.000Z"),
      });
      await midnightPage.goto(`${webOrigin}/w/${board.slug}/channels/general`);
      const midnightFeed = midnightPage.getByTestId("message-feed");
      const dec22Divider = midnightFeed.locator(
        '[data-testid="feed-day-divider"][data-day-key="2026-12-22"]',
      );
      const dec23Divider = midnightFeed.locator(
        '[data-testid="feed-day-divider"][data-day-key="2026-12-23"]',
      );
      await expect(dec22Divider).toContainText("Today");
      await midnightPage.clock.fastForward(15_000);
      await expect(dec22Divider).toContainText("Yesterday");
      await expect(dec23Divider).toContainText("Today");
      await midnightPage.close();

      expect(laErrors).toEqual([]);
      expect(
        laConsoleErrors.filter(
          (entry) =>
            entry.includes("#418") ||
            entry.includes("#425") ||
            entry.toLowerCase().includes("hydration"),
        ),
      ).toEqual([]);
      await assertZeroAxeViolations(page, "Chat UX desktop LA timezone");
    } finally {
      await laContext.close();
    }

    const tokyoMobileCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
      timezoneId: "Asia/Tokyo",
    });
    const tokyoErrors: string[] = [];
    const tokyoConsoleErrors: string[] = [];
    try {
      const mobilePage = await tokyoMobileCtx.newPage();
      mobilePage.on("pageerror", (error) => tokyoErrors.push(error.message));
      mobilePage.on("console", (msg) => {
        if (msg.type() === "error") tokyoConsoleErrors.push(msg.text());
      });

      await alice.login(mobilePage, "channels/general");
      const feed = mobilePage.getByTestId("message-feed");
      await expect(feed.getByTestId("feed-day-divider")).toHaveCount(1);
      const firstMobileCard = feed.locator(
        `[data-message-id="${humanFirstId}"]`,
      );
      const [mobileAvatarBox, mobileBodyBox] = await Promise.all([
        firstMobileCard.locator('[data-avatar-variant="human"]').boundingBox(),
        firstMobileCard.getByTestId("message-body").boundingBox(),
      ]);
      expect(mobileAvatarBox).not.toBeNull();
      expect(mobileBodyBox).not.toBeNull();
      if (mobileAvatarBox !== null && mobileBodyBox !== null) {
        expect(mobileAvatarBox.y).toBeLessThanOrEqual(mobileBodyBox.y);
        expect(mobileAvatarBox.x + mobileAvatarBox.width).toBeLessThanOrEqual(
          mobileBodyBox.x,
        );
        expect(mobileBodyBox.width).toBeGreaterThanOrEqual(240);
      }
      const secondCard = feed.locator(`[data-message-id="${humanSecondId}"]`);
      await expect(secondCard).toHaveAttribute("data-grouped", "true");
      await expect(secondCard.getByTestId("edited-badge")).toHaveText("Edited");
      await assertNoHorizontalOverflow(
        mobilePage,
        "Chat UX 390x844 touch Tokyo",
      );

      await mobilePage.getByTestId("open-search-button").click();
      const mobileSearchDialog = mobilePage.getByRole("dialog");
      await mobileSearchDialog
        .getByLabel("Search query")
        .fill("previewwrapcheck");
      await mobileSearchDialog
        .getByRole("button", { name: "Search", exact: true })
        .click();
      const mobileSnippet = mobileSearchDialog
        .getByTestId("search-hit-snippet")
        .first();
      await expect(mobileSnippet).toContainText("previewwrapcheck");
      const searchLineMetrics = await mobileSnippet.evaluate((el) => {
        const style = getComputedStyle(el);
        const lineHeight = Number.parseFloat(style.lineHeight) || 20;
        const rect = el.getBoundingClientRect();
        const dialog = el.closest('[role="dialog"]');
        return {
          height: rect.height,
          lineHeight,
          scrollWidth: el.scrollWidth,
          clientWidth: el.clientWidth,
          dialogOverflow: dialog ? dialog.scrollWidth - dialog.clientWidth : 0,
        };
      });
      expect(searchLineMetrics.height).toBeLessThanOrEqual(
        Math.ceil(searchLineMetrics.lineHeight * 1.5),
      );
      expect(searchLineMetrics.scrollWidth).toBeGreaterThan(
        searchLineMetrics.clientWidth,
      );
      expect(searchLineMetrics.dialogOverflow).toBeLessThanOrEqual(1);
      await mobileSearchDialog.getByRole("button", { name: "Close" }).click();

      await mobilePage.getByTestId("mobile-quick-switch-trigger").click();
      const quickDialog = mobilePage.getByRole("dialog");
      await quickDialog.getByLabel("Quick switcher").fill("previewwrapcheck");
      const quickMsgItem = quickDialog
        .locator('[data-key^="message:"] [data-slot="command-item-text"]')
        .first();
      await expect(quickMsgItem).toContainText("previewwrapcheck");
      const quickMetrics = await quickMsgItem.evaluate((el) => {
        const style = getComputedStyle(el);
        const lineHeight = Number.parseFloat(style.lineHeight) || 20;
        const rect = el.getBoundingClientRect();
        const dialog = el.closest('[role="dialog"]');
        return {
          height: rect.height,
          lineHeight,
          dialogOverflow: dialog ? dialog.scrollWidth - dialog.clientWidth : 0,
        };
      });
      expect(quickMetrics.height).toBeLessThanOrEqual(
        Math.ceil(quickMetrics.lineHeight * 1.5),
      );
      expect(quickMetrics.dialogOverflow).toBeLessThanOrEqual(1);
      await quickDialog.getByRole("button", { name: "Close" }).click();

      await mobilePage.goto(`${webOrigin}/w/${board.slug}/communications`);
      await mobilePage.getByLabel("Include my conversations").click();
      await mobilePage
        .getByLabel("Search agent messages")
        .fill("previewwrapcheck");
      await mobilePage.getByRole("button", { name: "Search" }).click();
      const oversightSnippet = mobilePage
        .getByTestId("oversight-search-hit-snippet")
        .first();
      await expect(oversightSnippet).toContainText("previewwrapcheck");
      const oversightMetrics = await oversightSnippet.evaluate((el) => {
        const style = getComputedStyle(el);
        const lineHeight = Number.parseFloat(style.lineHeight) || 20;
        return {
          height: el.getBoundingClientRect().height,
          lineHeight,
          docOverflow: document.documentElement.scrollWidth - window.innerWidth,
        };
      });
      expect(oversightMetrics.height).toBeLessThanOrEqual(
        Math.ceil(oversightMetrics.lineHeight * 1.5),
      );
      expect(oversightMetrics.docOverflow).toBeLessThanOrEqual(0);
      await mobilePage.goto(`${webOrigin}/w/${board.slug}/channels/general`);

      await assertZeroAxeViolations(mobilePage, "Chat UX 390x844 touch Tokyo");
      expect(tokyoErrors).toEqual([]);
      expect(
        tokyoConsoleErrors.filter(
          (entry) =>
            entry.includes("#418") ||
            entry.includes("#425") ||
            entry.toLowerCase().includes("hydration"),
        ),
      ).toEqual([]);

      const inviteRes = await mobilePage.request.post(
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
      if (share === undefined) throw new Error("Expected guest invitation");
      const guestCtx = await browser.newContext();
      try {
        const guestPage = await guestCtx.newPage();
        await guestPage.goto(share.url);
        await guestPage.getByLabel("Display name").fill("Avatar Guest");
        await guestPage
          .getByLabel("External identifier")
          .fill("avatar-guest@example.test");
        await guestPage
          .getByRole("button", { name: "Redeem and open Guest Web View" })
          .click();
        await guestPage.waitForURL((url) => url.pathname === "/guest");
        await expect(
          guestPage.getByTestId("guest-messages-panel"),
        ).toBeVisible();

        const guestMsgId = await sendMachine(
          claudePat,
          "Guest avatar check https://github.com/comonadhq/nech/pull/64",
          { senderHarness: "Codex" },
        );
        await sendMachine(sharedPat, "Guest thread reply **masked** check.", {
          threadRootMessageId: guestMsgId,
          senderHarness: "T3 Code",
        });

        const guestList = guestPage.getByTestId("guest-message-list");
        await expect(guestList).toContainText("Guest avatar check");
        await expect(
          guestList.locator('[data-avatar-surface="guest"]').first(),
        ).toBeVisible();
        await expect(
          guestList.locator("[data-avatar-corner-badge]"),
        ).toHaveCount(0);
        await expect(guestList.locator("[data-harness-icon]")).toHaveCount(0);
        await expect(
          guestList.locator('[data-color-mode="brand"]'),
        ).toHaveCount(0);
        await expect(guestList).not.toContainText("Codex");
        await expect(guestList).not.toContainText("T3 Code");
        await assertZeroAxeViolations(guestPage, "Chat UX Guest View");
      } finally {
        await guestCtx.close();
      }
    } finally {
      await tokyoMobileCtx.close();
    }
  });
});
