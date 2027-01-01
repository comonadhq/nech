import { expect, type Page } from "@playwright/test";
import { assertZeroAxeViolations, test, webOrigin } from "./support/harness";
import { choosePageAction } from "./support/people";
import {
  backToChats,
  back,
  morePage,
  moreTab,
  tab,
  tabs,
} from "./support/phone";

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

async function assertSingleNavLandmark(page: Page): Promise<void> {
  await expect(
    page.locator('nav[aria-label="Workspace navigation"]'),
  ).toHaveCount(1);
}

test.describe("B01 mobile 390x844 shell, More, and zero-overflow gates", () => {
  test("[control:b01-mobile-overflow-app] renders the tabs and More across auth and workspace views with zero overflow and zero WCAG violations", async ({
    page,
    board,
  }) => {
    await board.alice.message("Mobile viewport check in #general");

    await page.goto(webOrigin + "/login");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await assertNoHorizontalOverflow(page, "/login");
    await assertZeroAxeViolations(page, "/login (390x844)");

    await board.alice.login(page, "channels/general");

    await expect(page.getByTestId("mobile-shell-bar")).toBeHidden();
    await expect(backToChats(page)).toBeVisible();
    await expect(
      page.locator('aside[aria-label="Workspace navigation"]'),
    ).not.toBeVisible();
    await assertSingleNavLandmark(page);

    const mainBox = await page.locator("main").first().boundingBox();
    expect(mainBox).not.toBeNull();
    if (mainBox !== null) {
      expect(mainBox.y).toBeLessThanOrEqual(96);
    }

    await assertNoHorizontalOverflow(page, "#general");
    await assertZeroAxeViolations(page, "#general (390x844)");

    await backToChats(page).click();
    await page.waitForURL(`${webOrigin}/w/${board.slug}/chats`);
    await assertNoHorizontalOverflow(page, "Chats");
    await assertZeroAxeViolations(page, "Chats (390x844)");
    await moreTab(page).click();
    await expect(morePage(page)).toBeVisible();
    await assertSingleNavLandmark(page);
    await assertNoHorizontalOverflow(page, "More");
    await assertZeroAxeViolations(page, "More (390x844)");

    const viewsToCheck = [
      ["Library", "Artefacts", `/w/${board.slug}/artefacts`],
      ["Library", "Knowledge", `/w/${board.slug}/knowledge`],
      ["Library", "Memory", `/w/${board.slug}/memory`],
      ["Settings", "Settings", `/w/${board.slug}/settings`],
      ["Settings", "Personal email and Telegram", `/w/${board.slug}/adapters`],
      ["Settings", "Plan and usage", `/w/${board.slug}/billing`],
      ["Settings", "Activity", `/w/${board.slug}/activity`],
    ] as const;

    const checkView = async (label: string, expectedPath: string) => {
      await page.waitForURL((url) => url.pathname === expectedPath);

      await expect(
        page.getByRole("heading", { level: 1 }).first(),
      ).toBeVisible();
      await assertSingleNavLandmark(page);
      await assertNoHorizontalOverflow(page, label);
      await assertZeroAxeViolations(page, `${label} (390x844)`);
    };
    for (const [destination, label, expectedPath] of viewsToCheck) {
      await morePage(page)
        .getByRole("link", { name: destination, exact: true })
        .click();
      if (destination === "Settings") {
        if (label !== "Settings")
          await page
            .getByRole("main")
            .getByRole("link", { name: label, exact: true })
            .click();
      } else
        await page
          .getByRole("navigation", { name: destination + " pages" })
          .getByRole("link", { name: label, exact: true })
          .click();
      await checkView(label, expectedPath);
      await expect(tabs(page)).toBeHidden();
      await back(page).click();
      await expect(page).toHaveURL(board.url + "more");
    }

    const peoplePath = `/w/${board.slug}/agents`;
    await tab(page, "People and AI").click();
    await expect(page.getByTestId("people-row").first()).toBeVisible();
    await checkView("People and AI", peoplePath);
    await choosePageAction(page, "Connections and keys");
    await checkView("Connections and keys", `/w/${board.slug}/connections`);
    await back(page).click();
    await expect(page).toHaveURL(board.url + "agents");
    await page.goto(`${webOrigin}/w/${board.slug}/contacts`);
    await expect(page.getByTestId("people-empty")).toBeVisible();
    await checkView("Contacts", peoplePath);

    await tab(page, "Home").click();
    await checkView("Home", `/w/${board.slug}`);
    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("menuitem", { name: "All approvals" }).click();
    await checkView("Work", `/w/${board.slug}/work`);
    await tab(page, "Home").click();
    await tab(page, "Work").click();
    await checkView("Work", `/w/${board.slug}/work`);

    await page.goto(webOrigin + "/onboarding");
    await expect(
      page.getByRole("heading", { name: "Your Workspaces", level: 1 }),
    ).toBeVisible();
    await assertNoHorizontalOverflow(page, "/onboarding");
    await assertZeroAxeViolations(page, "/onboarding (390x844)");
  });

  test("[control:phone-more-direct] Back replaces a direct link with More", async ({
    page,
    board,
  }) => {
    await board.bob.login(page, "channels/general");

    const headingFit = await page
      .getByRole("heading", { name: "#general", level: 1 })
      .evaluate((el) => ({
        scrollWidth: el.scrollWidth,
        clientWidth: el.clientWidth,
      }));
    expect(headingFit.scrollWidth).toBeLessThanOrEqual(headingFit.clientWidth);

    await page.goto(webOrigin + `/w/${board.slug}/memory`);
    await back(page).click();
    await expect(page).toHaveURL(board.url + "more");
    await page.goBack();
    await expect(page).toHaveURL(board.url + "channels/general");

    await page.goto(webOrigin + `/w/${board.slug}/connections`);
    await expect(
      page.getByRole("heading", { name: "Connections and keys", level: 1 }),
    ).toBeVisible();
    await assertNoHorizontalOverflow(page, "member /connections");
    await assertZeroAxeViolations(page, "member /connections (390x844)");
  });

  test("[control:phone-more-resize] More and Quick switch survive a resize across the sidebar boundary", async ({
    page,
    board,
  }) => {
    await board.alice.login(page, "more");
    for (const width of [1280, 767, 768, 390]) {
      await page.setViewportSize({ width, height: 844 });
      await expect(morePage(page)).toBeVisible();
      await expect(tabs(page)).toHaveCount(width < 768 ? 1 : 0);
      await expect(
        page.getByRole("complementary", { name: "Workspace navigation" }),
      ).toHaveCount(width >= 768 ? 1 : 0);
      await assertSingleNavLandmark(page);
    }
    await page.keyboard.press("ControlOrMeta+k");
    const quickHeading = page.getByRole("heading", { name: "Quick switch" });
    await expect(quickHeading).toBeVisible();
    await assertNoHorizontalOverflow(page, "QuickSwitcher (390x844)");

    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(quickHeading).toBeVisible();
    await expect(page.locator('[data-slot="drawer-backdrop"]')).toHaveCount(0);
    await assertSingleNavLandmark(page);
  });

  test("[control:b03-mobile-onboarding-390] runs 10-preset member onboarding, and agents connect drawer at 390x844 with zero overflow", async ({
    page,
    board,
  }) => {
    await board.bob.login(page, "channels/general");

    await page.goto(webOrigin + `/w/${board.slug}/connections`);
    await expect(
      page.getByRole("heading", { name: "Connections and keys", level: 1 }),
    ).toBeVisible();
    await page.getByTestId("agent-preset-claude-code").click();
    await page.getByLabel("Display name").fill("Mobile Claude Bot");
    await page.getByRole("button", { name: "Create connection" }).click();
    await expect(page.getByTestId("agent-setup-guide-card")).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Open integration builder" }),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "Add connection", exact: true }),
    ).toBeVisible();
    await expect(page.getByLabel("Display name", { exact: true })).toHaveCount(
      0,
    );
    await expect(page.getByTestId("enrolled-channels-badge")).toContainText(
      "Enrolled in 1 channel",
    );
    await assertNoHorizontalOverflow(
      page,
      "member /connections after create (390x844)",
    );
    await assertZeroAxeViolations(
      page,
      "member /connections after create (390x844)",
    );

    await page.goto(webOrigin + `/w/${board.slug}/agents`);
    await page
      .getByRole("button", { name: "Add your AI", exact: true })
      .click();
    const addAiDialog = page.getByRole("dialog", { name: "Add your AI" });
    await expect(addAiDialog).toBeVisible();
    await assertNoHorizontalOverflow(page, "add your AI dialog (390x844)");
    await assertZeroAxeViolations(page, "add your AI dialog (390x844)");
    await addAiDialog.getByRole("button", { name: "Close" }).click();
    await expect(addAiDialog).not.toBeVisible();
  });
});
