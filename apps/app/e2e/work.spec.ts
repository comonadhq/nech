import { expect, type Page } from "@playwright/test";
import {
  assertZeroAxeViolations,
  field,
  test,
  webOrigin,
  type Board,
} from "./support/harness";

const group = (page: Page, name: string) =>
  page
    .locator("[data-slot=list-group]")
    .filter({ has: page.getByRole("heading", { name }) });
const rows = (page: Page, name: string) =>
  group(page, name).getByTestId("work-row");
const row = (page: Page, title: string) =>
  page
    .locator("[data-slot=list-row]")
    .filter({ has: page.getByTestId("work-row").filter({ hasText: title }) });
const notice = (page: Page) =>
  page.locator("[data-slot=list-notice] [role=status]");

async function openWork(page: Page, board: Board, query = ""): Promise<void> {
  await page.goto(`${webOrigin}/w/${board.slug}/work${query}`);
  await expect(
    page.getByRole("heading", { name: "Work", level: 1 }),
  ).toBeVisible();
  await expect(page.getByTestId("work-loading")).toHaveCount(0);
}

async function askFor(
  board: Board,
  from: "alice" | "bob",
  title: string,
): Promise<string> {
  const to = from === "alice" ? board.bob : board.alice;
  const answer = await board[from].write("requests", {
    conversationId: board.general,
    assigneeParticipantId: to.id,
    title,
    body: `Please do this: ${title}`,
  });
  return field(answer.request);
}

async function seedWork(board: Board) {
  const van = await askFor(board, "bob", "Van for Tuesday");
  const text = await askFor(board, "bob", "Text for our stand");
  const trip = await askFor(board, "alice", "Trip to the fair");
  await board.alice.write("requests/accept", { requestId: text });
  await board.bob.write("requests/accept", { requestId: trip });
  const free = await board.bob.write("requests", {
    conversationId: board.general,
    claimable: true,
    title: "Names for the spring sofa",
    body: "Three ideas, short",
  });
  return { van, text, trip, free: field(free.request) };
}

test("[control:b06-e2e-groups] each task has one row in its group, with who asked, who has it and the next step", async ({
  page,
  board,
}) => {
  await seedWork(board);
  await board.alice.login(page);
  await openWork(page, board);
  await expect(rows(page, "Needs you")).toHaveText([
    "Van for Tuesday, needs you",
  ]);
  await expect(rows(page, "In progress")).toHaveCount(2);
  await expect(rows(page, "Not started")).toHaveText([
    "Names for the spring sofa, not started",
  ]);
  const van = row(page, "Van for Tuesday");
  await expect(van).toContainText("Bob Member");
  await expect(van).toContainText("#general");
  await expect(van.getByText("Decide", { exact: true })).toBeVisible();
  await expect(
    row(page, "Text for our stand").getByText("Write result"),
  ).toBeVisible();
  await expect(row(page, "Names for the spring sofa")).toContainText(
    "free to take",
  );
  await expect(
    row(page, "Names for the spring sofa").locator("button"),
  ).toHaveCount(0);
  for (const fact of ["1 needs you", "1 in your hands", "1 free to take"])
    await expect(page.getByRole("button", { name: fact })).toBeVisible();
});

test("[control:b06-e2e-empty] a new person sees one sentence about the page, and no list", async ({
  page,
  board,
}) => {
  await board.alice.login(page);
  await openWork(page, board);
  await expect(page.getByTestId("work-empty")).toContainText(
    "Ask a person or an AI for something, and see here who has it and when it is done.",
  );
  await expect(page.getByTestId("work-empty")).toContainText(
    "Your AI can do this too.",
  );
  await expect(page.locator("[data-slot=list-group]")).toHaveCount(0);
  await assertZeroAxeViolations(page, "empty Work");
});

test("[control:b06-e2e-filters] a filter is in the address, a reload keeps it, and its chip removes it", async ({
  page,
  board,
}) => {
  await seedWork(board);
  await board.alice.login(page);
  await openWork(page, board);
  await page.getByRole("button", { name: "1 free to take" }).click();
  await expect(page).toHaveURL(/show=open/);
  await expect(page.getByTestId("work-row")).toHaveCount(1);
  await page.reload();
  await expect(page.getByTestId("work-row")).toHaveCount(1);
  await expect(
    page.getByRole("button", { name: "1 free to take" }),
  ).toHaveAttribute("aria-pressed", "true");
  await page
    .getByRole("button", { name: "Remove the filter Free to take" })
    .click();
  await expect(page).not.toHaveURL(/show=/);
  await expect(page.getByTestId("work-row")).toHaveCount(4);
  await expect(
    page.getByRole("heading", { name: "Work", level: 1 }),
  ).toBeFocused();
  await openWork(page, board, `?holder=${board.bob.id}`);
  await expect(
    page.getByRole("button", { name: "Remove the filter Bob Member has it" }),
  ).toBeVisible();
  await expect(page.getByTestId("work-row")).toHaveCount(1);
});

test("[control:b06-e2e-held] while a row has the focus, a change moves no row, and one press shows the new order", async ({
  page,
  board,
}) => {
  const { van } = await seedWork(board);
  await board.alice.login(page);
  await openWork(page, board);
  const link = row(page, "Van for Tuesday").getByTestId("work-row");
  await link.focus();
  await board.bob.write("requests/cancel", { requestId: van });
  await expect(notice(page)).toHaveText("One task changed.", {
    timeout: 25_000,
  });
  await expect(rows(page, "Needs you")).toHaveCount(1);
  await expect(link).toBeFocused();
  await page.getByRole("button", { name: "Show", exact: true }).click();
  await expect(rows(page, "Needs you")).toHaveCount(0);
  await expect(group(page, "Needs you")).toContainText("Nothing waits");
  await expect(notice(page)).toHaveText("");
});

test("[control:b06-e2e-closed] finished and closed tasks come only when a person opens their line", async ({
  page,
  board,
}) => {
  const { van } = await seedWork(board);
  await board.bob.write("requests/cancel", { requestId: van });
  await board.alice.login(page);
  await openWork(page, board);
  await expect(page.getByText("Van for Tuesday")).toHaveCount(0);
  await group(page, "Closed").getByRole("button", { name: /Show/ }).click();
  await expect(rows(page, "Closed")).toHaveText(["Van for Tuesday, closed"]);
  await expect(row(page, "Van for Tuesday")).toContainText("cancelled");
  await group(page, "Closed").getByRole("button", { name: /Hide/ }).click();
  await expect(page.getByText("Van for Tuesday")).toHaveCount(0);
});

for (const theme of ["light", "dark"] as const)
  for (const width of [1440, 1024, 390])
    test(`[control:b06-e2e-axe] Work has no accessibility finding in the ${theme} theme at ${width} px`, async ({
      page,
      board,
    }) => {
      await seedWork(board);
      await page.emulateMedia({ colorScheme: theme });
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await board.alice.login(page);
      await openWork(page, board);
      await expect(page.getByTestId("work-row")).toHaveCount(4);
      await assertZeroAxeViolations(page, `Work ${theme} ${width}`);
      if (process.env.WORK_SHOTS !== undefined)
        await page.screenshot({
          path: `${process.env.WORK_SHOTS}/real-${theme}-${width}.png`,
        });
      const metrics = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.innerWidth);
      const viewSwitch = page.getByRole("radiogroup", {
        name: "What the page shows",
      });
      await expect(viewSwitch.getByRole("radio")).toHaveText(
        width === 390
          ? ["Requests", "Approvals"]
          : ["Requests", "Board", "Approvals"],
      );
    });
