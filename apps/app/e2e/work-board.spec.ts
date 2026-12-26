import { expect } from "@playwright/test";
import {
  assertZeroAxeViolations,
  field,
  press,
  test,
  type Board,
} from "./support/harness";
import {
  group,
  notice,
  openWork,
  pane,
  paneButton,
  row,
  rows,
} from "./support/work";

async function seedBoard(board: Board) {
  const ask = async (title: string) => {
    const { request } = await board.bob.write("requests", {
      conversationId: board.general,
      assigneeParticipantId: board.alice.id,
      title,
      body: title,
      requiresReview: false,
    });
    return field(request);
  };
  const van = await ask("Van for Tuesday");
  const text = await ask("Text for our stand");
  await board.alice.write("requests/accept", { requestId: text });
  for (let n = 1; n <= 12; n += 1) {
    const requestId = await ask(`Old task ${n}`);
    await board.bob.write("requests/cancel", { requestId });
  }
  const done = await ask("Labels for 24 boxes");
  await board.alice.write("requests/accept", { requestId: done });
  await board.alice.write("requests/respond", {
    requestId: done,
    text: "All boxes have one.",
  });
  await board.bob.write("requests", {
    conversationId: board.general,
    claimable: true,
    title: "Names for the spring sofa",
    body: "Three ideas",
  });
  return { van, text };
}

test("[control:b06-e2e-board] the board shows each task one time in four columns, also the newest finished ones, and a card opens its task", async ({
  page,
  board,
}) => {
  const { van } = await seedBoard(board);
  await board.alice.login(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openWork(page, board);
  await page.getByRole("radio", { name: "Board" }).click();
  await expect(page).toHaveURL(/view=board/);
  const columns = page.locator("[data-slot=board-column]");
  await expect(columns).toHaveCount(4);
  await expect(columns.nth(0)).toContainText("Not started");
  await expect(columns.nth(0)).toContainText("Names for the spring sofa");
  await expect(columns.nth(1)).toContainText("Text for our stand");
  await expect(columns.nth(2)).toContainText("Van for Tuesday");
  await expect(columns.nth(3)).toContainText("Labels for 24 boxes");
  await expect(rows(page, "Closed")).toHaveCount(10);
  await group(page, "Closed")
    .getByRole("button", { name: /Show more/ })
    .click();
  await expect(rows(page, "Closed")).toHaveCount(12);
  await row(page, "Van for Tuesday").getByTestId("work-row").click();
  await expect(page).toHaveURL(new RegExp(`requestId=${van}`, "u"));
  await expect(row(page, "Van for Tuesday")).toBeInViewport({ ratio: 1 });
  await press(paneButton(page, "Accept work"));
  await expect(notice(page)).toHaveText("Accepted. Van for Tuesday");
  await expect(columns.nth(1)).toContainText("Van for Tuesday");
  await expect(row(page, "Van for Tuesday")).toHaveCount(1);
  await page.reload();
  await expect(columns).toHaveCount(4);
  await page.keyboard.press("Escape");
  await expect(pane(page)).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(columns).toHaveCount(0);
  await expect(group(page, "In progress")).toBeVisible();
});

test("[control:b06-e2e-board-narrow] beside an open task a card says who has it in full, and the last column is one scroll away", async ({
  page,
  board,
}) => {
  await seedBoard(board);
  await board.alice.login(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openWork(page, board, "?view=board");
  const card = row(page, "Van for Tuesday");
  await expect(card.getByText("Bob Member", { exact: true })).toBeVisible();
  await card.getByTestId("work-row").click();
  await expect(paneButton(page, "Accept work")).toBeVisible();
  await expect(card.getByText("Bob Member", { exact: true })).toBeHidden();
  const holder = card.getByText("You", { exact: true });
  await expect(holder).toBeVisible();
  expect(
    await holder.evaluate((name) => name.scrollWidth <= name.clientWidth),
  ).toBe(true);
  const last = page.locator("[data-slot=board-column]").nth(3);
  await expect(last).not.toBeInViewport({ ratio: 0.9 });
  await last.getByTestId("work-row").first().focus();
  await expect(last).toBeInViewport({ ratio: 0.9 });
});

for (const theme of ["light", "dark"] as const)
  test(`[control:b06-e2e-board-axe] the board has no accessibility finding in the ${theme} theme`, async ({
    page,
    board,
  }) => {
    await seedBoard(board);
    await page.emulateMedia({ colorScheme: theme });
    await page.setViewportSize({ width: 1440, height: 900 });
    await board.alice.login(page);
    await openWork(page, board, "?view=board");
    await expect(rows(page, "Finished")).toHaveCount(1);
    await assertZeroAxeViolations(page, `board ${theme}`);
    const shots = process.env.WORK_SHOTS;
    if (shots !== undefined)
      await page.screenshot({ path: `${shots}/board-${theme}-1440.png` });
    await row(page, "Text for our stand").getByTestId("work-row").click();
    await expect(paneButton(page, "Send result")).toBeVisible();
    await assertZeroAxeViolations(page, `board with a task ${theme}`);
    if (shots !== undefined)
      await page.screenshot({ path: `${shots}/board-open-${theme}-1440.png` });
  });
