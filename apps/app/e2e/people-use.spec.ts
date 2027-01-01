import { expect, type Page } from "@playwright/test";
import { test } from "./support/harness";
import {
  openPeople,
  peopleRow,
  peopleRowLink,
  peopleRows,
  searchPeople,
  seedAi,
  seedGuest,
  seenIn,
} from "./support/people";
import { pane, paneButton } from "./support/work";

test.use({ viewport: { width: 1440, height: 900 } });

const title = (page: Page) =>
  page.getByRole("heading", { name: "People and AI", level: 1 });

test("[control:people-e2e-try-again-focus] Try again with the keyboard keeps the focus on the page, also when it fails again", async ({
  page,
  board,
}) => {
  await board.alice.login(page);
  const list = `**${board.base}shell?*directory=1*`;
  await page.route(list, (route) => route.fulfill({ status: 503, json: {} }));
  await page.goto(`${board.url}agents`);
  const again = page.getByRole("button", { name: "Try again" }).first();
  for (let turn = 0; turn < 2; turn += 1) {
    await again.focus();
    await page.keyboard.press("Enter");
    await expect(page.locator("body")).not.toBeFocused();
    await expect(title(page)).toBeFocused();
  }
  await page.unroute(list);
  await again.focus();
  await page.keyboard.press("Enter");
  await expect(peopleRows(page).first()).toBeVisible();
  await expect(title(page)).toBeFocused();
});

test("[control:people-e2e-need-filter-focus] the filter of what needs the person keeps the focus on the page when it goes away", async ({
  page,
  board,
}) => {
  await board.alice.login(page);
  await openPeople(page, board, "?only=needs_you");
  await page.getByRole("button", { name: "0 need you" }).focus();
  await page.keyboard.press("Enter");
  await expect(peopleRows(page).first()).toHaveText("Alice Owner, you");
  await expect(title(page)).toBeFocused();
});

test("[control:people-e2e-hide-stopped] Hide closes the group of guests with no access, also with a filter and with an open guest", async ({
  page,
  board,
}) => {
  const guest = await seedGuest(board, "Northwind Bot");
  await seedGuest(board, "Harbour Bot");
  await board.sql`
    update public.contacts set status = 'blocked', blocked_at = now()
     where workspace_id = ${board.id}`;
  await board.alice.login(page);
  await openPeople(page, board, "?show=guests");
  await expect(peopleRows(page)).toHaveCount(2);
  await page.getByRole("button", { name: "Hide" }).click();
  await expect(peopleRows(page)).toHaveCount(0);
  await page
    .getByRole("button", { name: /^Guests with no access .*Show$/u })
    .click();
  await expect(peopleRows(page)).toHaveCount(2);

  await openPeople(page, board, `?participantId=${guest.participantId}`);
  await expect(pane(page)).toContainText("Northwind Bot");
  await page.getByRole("button", { name: "Hide" }).click();
  await expect(peopleRowLink(page, "Harbour Bot")).toHaveCount(0);
  await expect(peopleRowLink(page, "Northwind Bot")).toHaveCount(1);
});

for (const width of [560, 640, 760])
  test(`[control:people-e2e-large-text] with a large text size at ${width} px the search, the switch and Invite are there`, async ({
    page,
    board,
  }) => {
    await page.addInitScript(() => {
      const style = document.createElement("style");
      style.textContent = "html { font-size: 24px }";
      document.documentElement.append(style);
    });
    await page.setViewportSize({ width, height: 900 });
    await board.alice.login(page);
    await openPeople(page, board);
    await expect(
      page.getByRole("radio", { name: "Yours", exact: true }),
    ).toBeVisible();
    await expect(
      searchPeople(page).or(
        page.getByRole("button", { name: "Who knows about" }),
      ),
    ).toBeVisible();
    const invite = page.getByRole("button", { name: "Invite", exact: true });
    if (!(await invite.isVisible()))
      await page.getByRole("button", { name: "More", exact: true }).click();
    await expect(
      invite.or(page.getByRole("menuitem", { name: "Invite", exact: true })),
    ).toBeVisible();
  });

test("[control:people-e2e-trouble-beside-pane] an AI that needs its person says it also while a pane is open", async ({
  page,
  board,
}) => {
  await seedAi(board, "Fay", {
    personId: board.alice.id,
    app: "claude",
    access: "ended_with_owner",
  });
  await board.alice.login(page);
  await openPeople(page, board, `?participantId=${board.bob.id}`);
  for (const width of [1024, 1280, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(paneButton(page, "Close")).toBeVisible();
    await expect(
      seenIn(peopleRow(page, "Fay"), "connect it again"),
      `at ${width} px`,
    ).toHaveCount(1);
  }
});
