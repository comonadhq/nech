import type { Locator, Page } from "@playwright/test";
import { choose } from "./harness";

const GROUPS = {
  needs_you: /^(Needs you|Waits for a person)/u,
  in_progress: "In progress",
  quiet: "Silent",
  finished: "Finished",
} as const;

export const homeGroup = (page: Page, id: keyof typeof GROUPS): Locator =>
  page
    .locator("[data-slot=list-group]")
    .filter({ has: page.getByRole("heading", { name: GROUPS[id] }) });

const isTitle = (title: string) =>
  new RegExp(
    `^${title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(, needs you|, waits for a person)?$`,
    "u",
  );

export const homeRow = (page: Page, title: string): Locator =>
  page.locator("[data-slot=list-row]").filter({
    has: page.getByTestId("report-row").filter({ hasText: isTitle(title) }),
  });

export const homeRowLink = (page: Page, title: string): Locator =>
  homeRow(page, title).getByTestId("report-row");

export const paneTitle = (page: Page): Locator =>
  page.locator("[data-slot=side-pane] h2");

export const homeNotice = (page: Page): Locator =>
  page.locator("[data-slot=list-notice] [role=status]");

export async function filterHome(
  page: Page,
  label: "AI" | "Channel" | "Stage",
  option: string,
): Promise<void> {
  await page.getByRole("button", { name: "Filter", exact: true }).click();
  await choose(page, label, option);
  await page.keyboard.press("Escape");
}

export async function clearHomeFilters(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Filter", exact: true }).click();
  await page.getByRole("button", { name: "Clear filters" }).click();
  await page.keyboard.press("Escape");
}

export async function chooseHomeAudience(
  page: Page,
  name: "For you" | "All AI",
): Promise<void> {
  const choice = page.getByRole("radio", { name, exact: true });
  const isInFilter = (page.viewportSize()?.width ?? 1280) < 640;
  if (isInFilter)
    await page.getByRole("button", { name: "Filter", exact: true }).click();
  await choice.click();
  if (isInFilter) await page.keyboard.press("Escape");
}
