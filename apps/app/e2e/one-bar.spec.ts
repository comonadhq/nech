import { expect, type Page } from "@playwright/test";
import { requestApproval, test } from "./support/harness";

const bars = (page: Page) =>
  page
    .locator("[data-testid=mobile-shell-bar], [data-slot=page-bar]")
    .filter({ visible: true });
const menu = (page: Page) =>
  page.getByRole("button", { name: "Open navigation" });
const drawer = (page: Page) => page.getByTestId("mobile-nav-drawer");
const cutWidth = (page: Page): Promise<number> =>
  bars(page)
    .locator("[data-slot=page-facts]")
    .evaluate((facts) => facts.scrollWidth - facts.clientWidth);

for (const [name, path] of [
  ["Home", ""],
  ["Work", "work"],
] as const)
  test(`[control:one-bar] on a phone ${name} has one bar with the menu, its name and what needs the person`, async ({
    page,
    board,
  }) => {
    await requestApproval(board, {
      action: "deploy.production",
      reason: "All checks passed",
      consequences: "Customers get the new version.",
      parameters: { target: "production" },
    });
    await board.bob.write("requests", {
      conversationId: board.general,
      assigneeParticipantId: board.alice.id,
      title: "Van for Tuesday",
      body: "Please do this.",
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await board.alice.login(page);
    for (const width of [390, 375, 360, 352, 320]) {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(board.url + path);
      const title = page.getByRole("heading", { level: 1, name });
      await expect(title).toBeInViewport({ ratio: 1 });
      await expect(bars(page)).toHaveCount(1);
      expect(await bars(page).first().boundingBox()).toMatchObject({
        y: 0,
        height: 48,
      });
      await expect(
        bars(page)
          .getByText(/needs? you/u, { exact: false })
          .first(),
      ).toBeInViewport({ ratio: 1 });
      expect(await cutWidth(page), `cut at ${width} px`).toBeLessThanOrEqual(0);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth - innerWidth,
        ),
      ).toBeLessThanOrEqual(0);
      await menu(page).click();
      await expect(drawer(page)).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(drawer(page)).toBeHidden();
      await expect(menu(page)).toBeFocused();
    }
  });

test("[control:one-bar-calm] with nothing open, Home cuts no words at any width of a phone", async ({
  page,
  board,
}) => {
  await page.setViewportSize({ width: 430, height: 844 });
  await board.alice.login(page);
  await page.goto(board.url);
  const calm = bars(page).getByText("Nothing needs you");
  await expect(calm).toBeInViewport({ ratio: 1 });
  for (const width of [430, 412, 390, 360, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(calm).toHaveCount(1);
    if (width < 416) await expect(calm).toBeHidden();
    expect(await cutWidth(page), `cut at ${width} px`).toBeLessThanOrEqual(0);
  }
});

test("[control:one-bar-focus] after a page change on a phone, the focus is on the name of the new page", async ({
  page,
  board,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await board.alice.login(page);
  await page.goto(board.url);
  await menu(page).press("Enter");
  await drawer(page)
    .getByRole("link", { name: "Work", exact: true })
    .press("Enter");
  const title = (name: string) =>
    page.getByRole("heading", { level: 1, name, exact: true });
  await expect(title("Work")).toBeFocused();
  await menu(page).press("Enter");
  await drawer(page)
    .getByRole("link", { name: "People and AI", exact: true })
    .press("Enter");
  await expect(title("People and AI")).toBeFocused();
});

test("[control:one-bar-search] on a phone the search of Home is one press away, at each width below the sidebar", async ({
  page,
  board,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await board.alice.login(page);
  await page.goto(board.url);
  for (const width of [320, 390, 600, 767]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(bars(page)).toHaveCount(1);
    await page.getByRole("button", { name: "Quick switch" }).click();
    await expect(page.getByLabel("Quick switcher")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByLabel("Quick switcher")).toHaveCount(0);
  }
});

test("[control:one-bar-height] each list page and a chat end at the lower edge of a phone", async ({
  page,
  board,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await board.alice.login(page);
  for (const path of [
    "",
    "work",
    "work?view=approvals",
    "agents",
    "channels/general",
  ]) {
    await page.goto(board.url + path);
    await expect(bars(page)).toHaveCount(1);
    await expect
      .poll(() =>
        page.evaluate(() => {
          const main = document.querySelector("main");
          return {
            lowerEdge: main?.getBoundingClientRect().bottom,
            pageScroll: document.documentElement.scrollHeight - innerHeight,
          };
        }),
      )
      .toEqual({ lowerEdge: 844, pageScroll: 0 });
  }

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.evaluate(() =>
    window.localStorage.setItem("nech.sidebar.mode", "collapsed"),
  );
  await page.goto(`${board.url}connections`);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect
    .poll(() =>
      page.evaluate(() => {
        const frame = document.querySelector("main")?.parentElement;
        return frame ? getComputedStyle(frame).minHeight : null;
      }),
    )
    .toBe("852px");
});
