import { expect } from "@playwright/test";
import { test, webOrigin } from "./support/harness";

const CLOSES_SLOWLY =
  "[data-ending-style] { opacity: 0; transition: opacity 4s linear !important; }";

test("[control:closing-popup] one press on Escape closes only the filter, and the keys of the list work while it still goes away", async ({
  page,
  board,
}) => {
  for (const title of ["Call the printer", "Van for Tuesday"])
    await board.bob.write("requests", {
      conversationId: board.general,
      assigneeParticipantId: board.alice.id,
      title,
      body: "Please do this before Friday.",
    });
  await board.alice.login(page);
  await page.goto(`${webOrigin}/w/${board.slug}`);
  await page.addStyleTag({ content: CLOSES_SLOWLY });
  const pane = page.locator("[data-slot=side-pane]");
  const filter = page.getByRole("dialog");
  const leaving = page.locator("[role=dialog][data-ending-style]");
  const rows = page.getByTestId("report-row");
  await rows.nth(0).click();
  await expect(pane).toBeVisible();

  await page.getByRole("button", { name: "Filter", exact: true }).click();
  await expect(filter).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(leaving).toHaveCount(1);
  await expect(pane).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(pane).toHaveCount(0);
  await expect(rows.nth(0)).toBeFocused();
  await page.keyboard.press("j");
  await expect(rows.nth(1)).toBeFocused();
  await expect(leaving).toHaveCount(1);
});
