import { expect, type Locator, type Page } from "@playwright/test";

export const PHONE = { width: 390, height: 844 } as const;

export const tabs = (page: Page): Locator =>
  page.getByRole("navigation", { name: "Main pages" });

export const tab = (page: Page, name: string): Locator =>
  tabs(page).getByRole("link", { name: new RegExp(`^${name}( ?,|$)`, "u") });

export const moreTab = (page: Page): Locator =>
  tabs(page).getByRole("button", { name: /^More pages/u });

export const menuButton = (page: Page): Locator =>
  page.getByRole("button", { name: /^Open navigation(,|$)/u });

export const backToChats = (page: Page): Locator =>
  page.getByRole("link", { name: "Back to Chats", exact: true });

export const menuOf = (page: Page): Locator =>
  page.getByTestId("mobile-nav-drawer");

export async function openMenu(page: Page): Promise<Locator> {
  await menuButton(page).or(moreTab(page)).click();
  await expect(menuOf(page)).toBeVisible();
  return menuOf(page);
}

export const listPlace = (page: Page): Promise<number> =>
  page
    .locator("[data-slot=list-scroller]")
    .evaluate((scroller) => scroller.scrollTop);

export async function setSafeArea(
  page: Page,
  orientation: "portrait" | "landscape" = "portrait",
) {
  const landscape = orientation === "landscape";
  await page.setViewportSize(landscape ? { width: 844, height: 390 } : PHONE);
  await page.evaluate((turned) => {
    const { style } = document.documentElement;
    style.setProperty("--nech-safe-top", turned ? "0px" : "47px");
    style.setProperty("--nech-safe-left", turned ? "47px" : "0px");
    style.setProperty("--nech-safe-right", turned ? "47px" : "0px");
    style.setProperty("--nech-safe-bottom", "34px");
  }, landscape);
}

export async function expectSafeControls(
  controls: Locator,
  scroll: "page" | "inside" = "inside",
) {
  await expect(controls.first()).toBeVisible();
  const outside = await controls.evaluateAll((nodes) => {
    const side = innerWidth > innerHeight ? 47 : 0;
    return nodes.flatMap((node) => {
      const { left, right, top, bottom } = node.getBoundingClientRect();
      return left < side ||
        right > innerWidth - side ||
        top < (side ? 0 : 47) ||
        bottom > innerHeight - 34
        ? [
            {
              name: node.getAttribute("aria-label") ?? node.textContent,
              left,
              right,
              top,
              bottom,
            },
          ]
        : [];
    });
  });
  expect(outside).toEqual([]);
  const overflow = await controls.page().evaluate(() => ({
    horizontal: document.documentElement.scrollWidth - innerWidth,
    vertical: document.documentElement.scrollHeight - innerHeight,
  }));
  expect(overflow.horizontal).toBe(0);
  if (scroll === "inside") expect(overflow.vertical).toBe(0);
}
