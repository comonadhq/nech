import { expect, type Page } from "@playwright/test";
import { webOrigin, type Board } from "./harness";

export const group = (page: Page, name: string) =>
  page
    .locator("[data-slot=list-group]")
    .filter({ has: page.getByRole("heading", { name }) });
export const rows = (page: Page, name: string) =>
  group(page, name).getByTestId("work-row");
export const row = (page: Page, title: string) =>
  page
    .locator("[data-slot=list-row]")
    .filter({ has: page.getByTestId("work-row").filter({ hasText: title }) });
export const notice = (page: Page) =>
  page.locator("[data-slot=list-notice] [role=status]");

export const pane = (page: Page) => page.locator("[data-slot=side-pane]");
export const paneButton = (page: Page, name: string) =>
  pane(page).getByRole("button", { name, exact: true });
export async function openWork(
  page: Page,
  board: Board,
  query = "",
): Promise<void> {
  await page.goto(`${webOrigin}/w/${board.slug}/work${query}`);
  await expect(
    page.getByRole("heading", { name: "Work", level: 1 }),
  ).toBeVisible();
  await expect(page.getByTestId("work-loading")).toHaveCount(0);
}

export const paneState = (page: Page) => pane(page).locator("header p").first();

export async function choosePerson(
  page: Page,
  label: string,
  name: string,
): Promise<void> {
  await page.getByRole("combobox", { name: label, exact: true }).fill(name);
  await page.getByRole("option", { name: new RegExp(`^${name}`, "u") }).click();
}

export const PERSON_OF_REQUEST = "Name of the person or AI";
export const PERSON_OF_HANDOFF = "Who continues";
export const DONE_AND_OPEN = "What is done, and what is still open";

export const readLowButtons = (page: Page): Promise<readonly string[]> =>
  pane(page)
    .locator("button:visible, a[data-slot=button]:visible")
    .evaluateAll((buttons) =>
      buttons
        .filter((button) => button.getBoundingClientRect().height < 39.5)
        .map((button) => button.textContent ?? ""),
    );
