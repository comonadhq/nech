import { randomUUID } from "node:crypto";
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

const keptDays = async (board: Board) => {
  const [row] = await board.sql<{ files: number; messages: number }[]>`
    select revoked_blob_retention_days as files, deleted_message_retention_days as messages
    from public.workspace_retention_settings where workspace_id = ${board.id}`;
  return row;
};

const days = (page: Page, name: string) =>
  page.getByRole("spinbutton", { name: new RegExp(name, "u") });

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

test("[control:deletion-export-not-complete] an owner reads before the deletion that files are missing, also when the export got ready after the page opened", async ({
  page,
  board,
}) => {
  await board.alice.login(page, "activity?tab=deletion");
  const schedule = page.getByRole("button", { name: "Schedule deletion" });
  await schedule.click();
  await expect(question(page)).toContainText("You have no export to download.");
  await question(page).getByRole("button", { name: "Keep workspace" }).click();
  await expect(question(page)).toHaveCount(0);

  const id = randomUUID();
  await board.sql`
    insert into public.workspace_exports (
      id, workspace_id, requested_by_participant_id, status, idempotency_key,
      storage_bucket, storage_object_key, size_bytes, sha256, manifest_sha256,
      binaries_truncated, created_at, completed_at, expires_at
    ) values (
      ${id}, ${board.id}, ${board.alice.id}, 'ready', ${id},
      'workspace-exports', ${`${board.id}/exports/${id}/0.zip`}, 128,
      ${"a".repeat(64)}, ${"b".repeat(64)}, true, now(), now(),
      now() + interval '7 days'
    )`;
  await schedule.click();
  await expect(question(page)).toContainText(
    "It also leaves out files that Nech did not check yet, and texts of AIs that wait for a yes.",
  );
  await expect(question(page)).toContainText(
    /Your export of \d+ \p{L}+ is without some files\. Nech deletes them too\./u,
  );
  await assertZeroAxeViolations(page, "the question that names an export");
  await question(page).getByRole("button", { name: "Keep workspace" }).click();
  await page.getByRole("tab", { name: "Exports" }).click();
  await expect(page.getByRole("tabpanel")).toContainText(
    "This export is not complete. Some files did not fit, because an export holds about 100 MB of files. The file manifest.json in the ZIP names them.",
  );
  await expect(page.getByRole("link", { name: "Download ZIP" })).toBeVisible();
});

test("[control:retention-two-admins] a save changes only the number of the person, and a shorter time asks first", async ({
  page,
  board,
}) => {
  await board.alice.login(page, "activity?tab=retention");
  const changeElsewhere = async (messages: number) => {
    const answer = await page.request.patch(
      `${webOrigin}${board.base}compliance/retention`,
      {
        headers: {
          origin: webOrigin,
          [EXPECTED_PERSON_ID_HEADER]: board.alice.user,
        },
        data: { deletedMessageRetentionDays: messages },
      },
    );
    expect(answer.status()).toBe(200);
  };
  const save = page.getByRole("button", { name: "Save retention" });
  const saved = page
    .getByRole("status")
    .filter({ hasText: "Retention saved." });
  await days(page, "revokedBlob").fill("45");
  await changeElsewhere(60);
  await save.click();
  await expect(saved).toBeVisible();
  expect(await keptDays(board)).toEqual({ files: 45, messages: 60 });
  await expect(days(page, "deletedMessage")).toHaveValue("60");

  await days(page, "deletedMessage").fill("50");
  await changeElsewhere(75);
  await save.click();
  await expect(
    page.getByText(
      "deletedMessageRetentionDays changed to 75 days after you opened this page. You wrote 50.",
    ),
  ).toBeVisible();
  expect(await keptDays(board)).toEqual({ files: 45, messages: 75 });

  await page.waitForTimeout(PLACE_IS_STEADY_MS);
  await save.click();
  await expect(question(page)).toContainText(
    "The earlier versions of messages that somebody deleted more than 50 days ago.",
  );
  await assertZeroAxeViolations(page, "the question of a shorter time");
  await question(page).getByRole("button", { name: "Keep the data" }).click();
  expect(await keptDays(board)).toEqual({ files: 45, messages: 75 });
  await save.click();
  await question(page).getByRole("button", { name: "Delete and save" }).click();
  await expect(saved).toBeVisible();
  await expect(question(page)).toHaveCount(0);
  expect(await keptDays(board)).toEqual({ files: 45, messages: 50 });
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

test("[control:retention-lost-answer] while a save runs the numbers are closed, and after a lost answer the page says what is stored", async ({
  page,
  board,
}) => {
  await board.alice.login(page, "activity?tab=retention");
  const messages = days(page, "deletedMessage");
  const save = page.getByRole("button", { name: "Save retention" });
  const isHeld = Promise.withResolvers<void>();
  let isStored = true;
  await page.route("**/compliance/retention", async (route) => {
    if (route.request().method() === "GET") {
      await isHeld.promise;
      await route.continue();
      return;
    }
    if (isStored) await route.fetch();
    await route.abort();
  });
  await messages.fill("60");
  await save.press("Enter");
  await expect(messages).toHaveAttribute("readonly", "");
  await expect(save).toBeFocused();
  isHeld.resolve();
  await expect(
    page.getByRole("status").filter({ hasText: "Retention saved." }),
  ).toBeVisible();
  expect(await keptDays(board)).toEqual({ files: 30, messages: 60 });
  await expect(messages).not.toHaveAttribute("readonly");

  isStored = false;
  await messages.fill("80");
  await save.click();
  await expect(page.locator("main").getByRole("alert")).toBeVisible();
  expect(await keptDays(board)).toEqual({ files: 30, messages: 60 });
  await expect(messages).toHaveValue("80");
});

test("[control:retention-held-key] a held key and a quick second press do not count for a number that the person did not see yet", async ({
  page,
  board,
}) => {
  await board.alice.login(page, "activity?tab=retention");
  const messages = days(page, "deletedMessage");
  const save = page.getByRole("button", { name: "Save retention" });
  const words =
    "deletedMessageRetentionDays changed to 45 days after you opened this page. You wrote 60.";
  const warning = page.getByText(words);
  await messages.fill("60");
  const elsewhere = await page.request.patch(
    `${webOrigin}${board.base}compliance/retention`,
    {
      headers: {
        origin: webOrigin,
        [EXPECTED_PERSON_ID_HEADER]: board.alice.user,
      },
      data: { deletedMessageRetentionDays: 45 },
    },
  );
  expect(elsewhere.status()).toBe(200);
  await save.evaluate((button, seen) => {
    if (!(button instanceof HTMLElement)) return;
    const watch = new MutationObserver(() => {
      if (document.body.textContent?.includes(seen) !== true) return;
      watch.disconnect();
      setTimeout(() => {
        button.click();
        button.dataset.quickPress = "done";
      }, 100);
    });
    watch.observe(document.body, { childList: true, subtree: true });
  }, words);
  await save.focus();
  await page.keyboard.down("Enter");
  await expect(warning).toBeVisible();
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(save).toHaveAttribute("data-quick-press", "done");
  await page.waitForTimeout(PLACE_IS_STEADY_MS);
  await expect(warning).toBeVisible();
  expect(await keptDays(board)).toEqual({ files: 30, messages: 45 });
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(
    page.getByRole("status").filter({ hasText: "Retention saved." }),
  ).toBeVisible();
  expect(await keptDays(board)).toEqual({ files: 30, messages: 60 });
});
