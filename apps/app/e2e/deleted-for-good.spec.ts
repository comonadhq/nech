import { expect, type Page } from "@playwright/test";
import { EXPECTED_PERSON_ID_HEADER } from "../src/lib/tab-person";
import {
  assertZeroAxeViolations,
  PLACE_IS_STEADY_MS,
  test,
  webOrigin,
  type Board,
} from "./support/harness";

const planned = async (board: Board) => {
  const [row] = await board.sql<{ planned: boolean }[]>`
    select deletion_due_at is not null as planned from public.workspaces where id = ${board.id}`;
  return row?.planned;
};

const question = (page: Page) => page.getByTestId("danger-question");

for (const width of [390, 1280])
  test(`[control:deletion-double-press] at ${width} px, two quick presses plan no deletion, and the question says what goes away`, async ({
    page,
    board,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await board.alice.login(page, "activity?tab=deletion");
    const schedule = page.getByRole("button", { name: "Schedule deletion" });
    await schedule.dblclick();
    await page.waitForTimeout(PLACE_IS_STEADY_MS);
    expect(await planned(board)).toBe(false);
    await expect(question(page)).toContainText(
      "Nech deletes all chats, files, facts and connections of Board",
    );
    await expect(question(page)).toContainText(
      "From now until then, everybody can read, and nobody can write or start work.",
    );
    await assertZeroAxeViolations(page, "the question of the deletion");
    await question(page)
      .getByRole("button", { name: "Keep workspace" })
      .click();
    await expect(question(page)).toHaveCount(0);

    await schedule.click();
    const confirm = question(page).getByRole("button", {
      name: "Delete in 7 days",
    });
    await expect(confirm).toBeDisabled();
    await page.route("**/compliance/deletion", async (route) => {
      await route.fetch();
      await route.abort();
    });
    await confirm.click();
    await expect(page.getByText(/7 days remaining/u)).toBeVisible();
    expect(await planned(board)).toBe(true);
    await page.unroute("**/compliance/deletion");
    await page.getByRole("button", { name: "Cancel deletion" }).click();
    await expect(page.getByText("No deletion scheduled.")).toBeVisible();
    expect(await planned(board)).toBe(false);
  });

test("[control:deletion-unknown] a plan from elsewhere stays, and with no connection the page says that it does not know", async ({
  page,
  board,
}) => {
  await board.alice.login(page, "activity?tab=deletion");
  await page.getByRole("button", { name: "Schedule deletion" }).click();
  const planElsewhere = await page.request.post(
    `${webOrigin}${board.base}compliance/deletion`,
    {
      headers: {
        origin: webOrigin,
        [EXPECTED_PERSON_ID_HEADER]: board.alice.user,
      },
      data: {},
    },
  );
  expect(planElsewhere.status()).toBe(201);
  await question(page)
    .getByRole("button", { name: "Delete in 7 days" })
    .click();
  await expect(page.getByText(/7 days remaining/u)).toBeVisible();
  expect(await planned(board)).toBe(true);

  await page.route("**/compliance/**", (route) => route.abort());
  await page.getByRole("button", { name: "Cancel deletion" }).click();
  await expect(
    page.getByText("Nech does not know now if a deletion is planned."),
  ).toBeVisible();
  await page.unroute("**/compliance/**");
  await page.getByRole("button", { name: "Look again" }).dblclick();
  await expect(page.getByText(/7 days remaining/u)).toBeVisible();
  await page.waitForTimeout(PLACE_IS_STEADY_MS);
  expect(await planned(board)).toBe(true);
});
