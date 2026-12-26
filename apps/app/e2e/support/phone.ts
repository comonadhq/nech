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
