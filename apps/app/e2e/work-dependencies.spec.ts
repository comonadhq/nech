import { expect, type Page } from "@playwright/test";
import { EXPECTED_PERSON_ID_HEADER } from "../src/lib/tab-person";
import {
  assertZeroAxeViolations,
  field,
  press,
  test,
  webOrigin,
  type Board,
} from "./support/harness";
import { openWork, pane, paneButton, row } from "./support/work";

async function trip(board: Board) {
  const request = async (title: string, earlier: string[] = [], pool = false) =>
    field(
      (
        await board.bob.write("requests", {
          conversationId: board.general,
          title,
          body: "Check the arrangements for Friday.",
          requiresReview: false,
          ...(pool
            ? { claimable: true }
            : { assigneeParticipantId: board.alice.id }),
          dependsOnRequestIds: earlier,
        })
      ).request,
    );
  const train = await request("Check the train times");
  const hotel = await request("Confirm the hotel booking");
  await request("Send the itinerary", [train, hotel]);
  await request("Book a taxi", [train], true);
  await request("Reserve a table", [hotel], true);
  await board.alice.write("requests/respond", {
    requestId: hotel,
    text: "Two rooms confirmed.",
  });
  return train;
}
async function check(page: Page, name: string) {
  await assertZeroAxeViolations(page, name);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
}

for (const theme of ["light", "dark"] as const)
  for (const width of [1440, 390])
    test(`[control:work-dependencies] waiting and ready tasks in ${theme} at ${width}`, async ({
      page,
      board,
    }) => {
      const train = await trip(board);
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await page.emulateMedia({ colorScheme: theme });
      await board.alice.login(page, "work");
      const waiting = "Waiting on 1 task";
      const taxi = row(page, "Book a taxi");
      const itinerary = row(page, "Send the itinerary");
      await expect(
        taxi.getByText(waiting, { exact: true }).filter({ visible: true }),
      ).toBeVisible();
      await expect(taxi).not.toContainText("free to take");
      await expect(itinerary).toContainText(waiting);
      await expect(
        row(page, "Reserve a table")
          .getByText("Ready", { exact: true })
          .filter({ visible: true }),
      ).toBeVisible();
      await check(page, "Trip tasks");
      if (process.env.NECH_WORK_DEPENDENCY_PICTURES)
        await page.screenshot({
          path: `${process.env.NECH_WORK_DEPENDENCY_PICTURES}/${width === 390 ? "phone" : "desktop"}-${theme}.png`,
        });
      await itinerary.getByTestId("work-row").click();
      await expect(pane(page)).toContainText("Check the train times");
      await expect(paneButton(page, "Accept work")).toBeDisabled();
      await page.keyboard.press("Escape");
      await taxi.getByTestId("work-row").click();
      await expect(pane(page)).toContainText(waiting);
      await expect(pane(page)).toContainText(
        "Wait for the earlier task to finish first.",
      );
      const take = paneButton(page, "Take");
      await expect(take).toBeDisabled();
      await check(page, "Waiting task");
      await board.alice.write("requests/respond", {
        requestId: train,
        text: "The train arrives at noon.",
      });
      await expect(
        pane(page).getByText("Ready", { exact: true }),
      ).toBeVisible();
      await expect(take).toBeEnabled();
      await expect(taxi).toContainText("Ready");
      await check(page, "Ready task");
      await press(take);
      await expect(paneButton(page, "Keep it")).toBeVisible();
    });

test("[control:work-edit-hold] the requester sees why the task paused before answering", async ({
  page,
  board,
  browser,
}) => {
  const root = await board.bob.message("The train leaves on Friday.");
  const requestId = field(
    (
      await board.alice.write("requests", {
        conversationId: board.general,
        title: "Book the train",
        body: "Check the date first.",
        threadRootMessageId: root,
        claimable: true,
      })
    ).request,
  );
  const editor = await browser.newPage();
  try {
    await board.bob.login(editor);
    const reply = await editor.request.patch(
      webOrigin + board.base + "messages",
      {
        headers: {
          origin: webOrigin,
          [EXPECTED_PERSON_ID_HEADER]: board.bob.user,
        },
        data: {
          conversationId: board.general,
          messageId: root,
          blocks: [{ type: "text", text: "The train leaves on Saturday." }],
          expectedRevision: 0,
        },
      },
    );
    expect(reply.status()).toBe(200);
  } finally {
    await editor.close();
  }
  await board.alice.login(page);
  await openWork(page, board, "?requestId=" + requestId);
  await expect(pane(page)).toContainText(
    "Someone edited the message for this task. Check the change before you answer.",
  );
  await page.getByLabel("Your answer").fill("Use Saturday.");
  await press(paneButton(page, "Send answer"));
  await expect(page.getByLabel("Your answer")).toHaveCount(0);
  await expect(pane(page)).not.toContainText(
    "Check the change before you answer.",
  );
});

for (const theme of ["light", "dark"] as const)
  for (const width of [1440, 390])
    test(`[control:work-dependency-retry] retry earlier tasks in ${theme} at ${width}`, async ({
      page,
      board,
    }) => {
      await trip(board);
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await page.emulateMedia({ colorScheme: theme });
      const retry = Promise.withResolvers<void>();
      const isScan = (url: URL) =>
        url.pathname.endsWith("/requests") &&
        url.searchParams.get("role") === "any" &&
        url.searchParams.get("status") === "open";
      let unavailable = true;
      await page.route(isScan, async (route) => {
        if (unavailable)
          return route.fulfill({
            status: 503,
            json: { error: { message: "Service unavailable" } },
          });
        await retry.promise;
        await route.continue();
      });
      await board.alice.login(page, "work?show=open");
      const taxi = row(page, "Book a taxi");
      const table = row(page, "Reserve a table");
      const list = page.locator("[data-slot=list-column]");
      const alert = page
        .getByRole("alert")
        .filter({ hasText: "Nech could not check the earlier tasks." });
      await expect(taxi).toBeVisible();
      await page.route(
        (url) =>
          url.pathname.startsWith("/api/") && url.pathname.endsWith("/work"),
        async (route) => {
          await retry.promise;
          await route.continue();
        },
      );
      await expect(list).not.toContainText(/free to take/i);
      await expect(alert).toBeVisible();
      await expect(taxi).toContainText("State not known");
      await expect(table).not.toContainText("Ready");
      await check(page, "Earlier tasks not known");
      if (process.env.NECH_WORK_DEPENDENCY_PICTURES)
        await page.screenshot({
          path: `${process.env.NECH_WORK_DEPENDENCY_PICTURES}/error-${width}-${theme}.png`,
        });
      await page.getByRole("button", { name: "Filter", exact: true }).click();
      await expect(
        page.getByRole("combobox", { name: "Assignment" }),
      ).toContainText("Unassigned (2)");
      await page.keyboard.press("Escape");
      await table.getByTestId("work-row").click();
      await expect(paneButton(page, "Take")).toBeDisabled();
      await expect(pane(page)).not.toContainText("Ready");
      await page.keyboard.press("Escape");
      try {
        unavailable = false;
        await Promise.all([
          page.waitForRequest((request) => isScan(new URL(request.url()))),
          alert.getByRole("button", { name: "Try again" }).click(),
        ]);
        await expect(taxi).toContainText("Checking earlier tasks");
        await expect(list).not.toContainText(/free to take/i);
        await expect(alert).toHaveCount(0);
        await check(page, "Checking earlier tasks");
      } finally {
        retry.resolve();
      }
      await expect(taxi).toContainText("Waiting on 1 task");
      await expect(taxi).not.toContainText("free to take");
      await expect(table).toContainText("Ready");
      await expect(alert).toHaveCount(0);
      await check(page, "Earlier tasks checked again");
    });
