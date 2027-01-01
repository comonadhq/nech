import { randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import {
  assertZeroAxeViolations,
  choose,
  openWorkspacePage,
  signOut,
  test,
  type Board,
} from "./support/harness";

const question = (page: Page) => page.getByTestId("sign-out-question");
const title = (page: Page) => page.getByLabel("Title (optional)");
const arrived = (page: Page) =>
  page
    .getByRole("form", { name: "Upload a file" })
    .getByText("offer.txt arrived in #general.");
const tile = (page: Page) => page.getByTestId("file-tile").first();
const upload = (page: Page) =>
  page.getByRole("button", { name: "Upload a file", exact: true });
const offer = "Lisbon tables";
const pick = (page: Page, name = "offer.txt") =>
  page.locator('#artefact-file-input input[type="file"]').setInputFiles({
    name,
    mimeType: "text/plain",
    buffer: Buffer.from("Twelve tables for April"),
  });

async function stayOnReload(page: Page) {
  const next = page.waitForEvent("dialog", { timeout: 5000 });
  await page.evaluate(() => {
    setTimeout(() => window.location.reload(), 0);
  });
  const dialog = await next;
  expect(dialog.type()).toBe("beforeunload");
  await dialog.dismiss();
}

async function stayOnSignOut(
  page: Page,
  state: "refused" | "unknown" | "chosen" | "title",
) {
  await signOut(page);
  const dialog = question(page);
  await expect(dialog.or(page.getByLabel("Password"))).toBeVisible();
  await expect(dialog).toContainText("Board");
  await expect(dialog).toContainText(
    state === "title" ? "the text you wrote" : "offer.txt",
  );
  if (state === "unknown")
    await expect(dialog).toContainText("may already be in the chat");
  else await expect(dialog).not.toContainText("may already be in the chat");
  await expect(dialog).not.toContainText(offer);
  await dialog.getByRole("button", { name: "Stay here" }).click();
  await expect(dialog).toHaveCount(0);
}

for (const state of ["refused", "unknown", "chosen", "title"] as const) {
  test(`[control:library-leave-draft] ${state} survives Stay here and a cancelled reload away from the Library`, async ({
    page,
    board,
  }) => {
    await board.bob.login(page, "artefacts");
    await choose(page, "Chat", "#general");
    if (state !== "chosen") await title(page).fill(offer);
    if (state !== "title") await pick(page);
    if (state === "refused" || state === "unknown") {
      await page.route("**/api/workspaces/*/artefacts", async (route) => {
        if (route.request().method() !== "POST") return route.fallback();
        if (state === "refused")
          return route.fulfill({ status: 400, json: {} });
        return route.abort("connectionreset");
      });
      await upload(page).click();
      await expect(tile(page)).toContainText(
        state === "refused"
          ? "Nech did not take this file"
          : "Nech does not know if this file arrived",
      );
    }
    await openWorkspacePage(page, "Library", "Memory");
    await stayOnSignOut(page, state);
    await stayOnReload(page);
    await openWorkspacePage(page, "Library", "Artefacts");
    if (state !== "title") await expect(tile(page)).toContainText("offer.txt");
    if (state !== "chosen") await expect(title(page)).toHaveValue(offer);
    if (state === "unknown")
      await expect(
        page.getByRole("button", { name: "Try again", exact: true }),
      ).toBeEnabled();
  });
}

async function addWorkspace({ sql, bob }: Board, name = "Market") {
  const id = randomUUID();
  const slug = "market-" + id.slice(0, 8);
  const owner = randomUUID();
  const chat = randomUUID();
  await sql`insert into public.workspaces(id,slug,name) values (${id},${slug},${name})`;
  await sql`insert into public.participants(id,workspace_id,kind,role,user_id,display_name)
    values (${owner},${id},'human','owner',${bob.user},'Bob Member')`;
  await sql`insert into public.conversations(id,workspace_id,kind) values (${chat},${id},'public_channel')`;
  await sql`insert into public.channels(conversation_id,workspace_id,slug,name) values (${chat},${id},'general','General')`;
  await sql`insert into public.conversation_members(workspace_id,conversation_id,participant_id,role)
    values (${id},${chat},${owner},'owner')`;
  return slug;
}

test("[control:library-leave-names] the address identifies a draft when two workspaces have the same name, and a failed sign-out keeps it", async ({
  board,
  page,
}) => {
  const other = await addWorkspace(board, "Board");
  await board.bob.login(page, "artefacts");
  await title(page).fill(offer);
  await page.route("**/api/auth/logout", (route) => route.abort());
  await signOut(page);
  const dialog = question(page);
  await expect(dialog).toContainText(`Library in Board /w/${board.slug}`);
  await expect(dialog).not.toContainText(other);
  await dialog.getByRole("button", { name: "Sign out" }).click();
  const state = page.getByTestId("sign-out-state");
  await expect(state).toContainText("Nech does not know if you are signed out");
  await state.getByRole("button", { name: "Stay here" }).click();
  await stayOnReload(page);
  await expect(title(page)).toHaveValue(offer);
});

test("[control:library-leave-workspaces] the workspace list names both drafts and signing out asks only once", async ({
  board,
  page,
}) => {
  const slug = await addWorkspace(board);
  await board.bob.login(page, "artefacts");
  const file = "invoice-" + "lisbon".repeat(27) + ".txt";
  await pick(page, file);
  await page.getByTestId("workspace-menu-trigger").click();
  await page.getByTestId("workspace-switch-item-" + slug).click();
  await expect(page.getByTestId("workspace-menu-trigger")).toContainText(
    "Market",
  );
  await openWorkspacePage(page, "Library", "Artefacts");
  await page.getByLabel("Description (optional)").fill(offer);
  await page.getByTestId("workspace-menu-trigger").click();
  await page.getByTestId("workspace-menu-directory").click();
  await page.waitForURL("**/onboarding");
  const questions: string[] = [];
  page.on("dialog", (dialog) => {
    questions.push(dialog.type());
    void dialog.accept();
  });
  await page.getByRole("button", { name: "Sign out" }).click();
  const dialog = question(page);
  await expect(dialog.or(page.getByLabel("Password"))).toBeVisible();
  await expect(dialog.locator("strong")).toHaveText([
    "Library in Board",
    "Library in Market",
  ]);
  await expect(dialog).toContainText(file);
  await expect(dialog).not.toContainText(offer);
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 844 });
    expect(
      await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth),
    ).toBe(true);
    if (width === 390) {
      const heights = await dialog
        .getByRole("button")
        .evaluateAll((buttons) =>
          buttons.map((button) => button.getBoundingClientRect().height),
        );
      expect(heights).toHaveLength(2);
      expect(Math.min(...heights)).toBeGreaterThanOrEqual(44);
    }
    for (const colorScheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme });
      await assertZeroAxeViolations(page, "Library drafts in two workspaces");
      if (process.env.LIBRARY_SHOTS) {
        await page.screenshot({
          path: `${process.env.LIBRARY_SHOTS}/${colorScheme}-${width}.png`,
        });
      }
    }
  }
  await dialog.getByRole("button", { name: "Sign out" }).click();
  await page.waitForURL("**/login");
  expect(questions).toEqual([]);
});

test("[control:library-leave-live] an arrival updates the open question and removes the reload warning", async ({
  page,
  board,
}) => {
  await board.bob.login(page, "artefacts");
  await choose(page, "Chat", "#general");
  const received = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  await page.route("**/api/workspaces/*/artefacts", async (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    received.resolve();
    await release.promise;
    await route.continue();
  });
  await pick(page);
  await upload(page).click();
  const dialog = question(page);
  try {
    await received.promise;
    await signOut(page);
    await expect(dialog).toContainText("“offer.txt” is still on its way.");
  } finally {
    release.resolve();
  }
  await expect(dialog).toContainText("Nothing waits to go out any more.");
  await expect(dialog).not.toContainText("offer.txt");
  await dialog.getByRole("button", { name: "Stay here" }).click();
  await expect(arrived(page)).toBeVisible();
  expect(
    await page.evaluate(() =>
      window.dispatchEvent(new Event("beforeunload", { cancelable: true })),
    ),
  ).toBe(true);
});

for (const state of ["empty", "arrived"] as const) {
  test(`[control:library-leave-clear] ${state} causes no question`, async ({
    page,
    board,
  }) => {
    await board.bob.login(page, "artefacts");
    await choose(page, "Chat", "#general");
    if (state === "arrived") {
      await pick(page);
      await title(page).fill(offer);
      await upload(page).click();
      await expect(arrived(page)).toBeVisible();
    }
    expect(
      await page.evaluate(() =>
        window.dispatchEvent(new Event("beforeunload", { cancelable: true })),
      ),
    ).toBe(true);
    await signOut(page);
    await expect(page.getByLabel("Password")).toBeVisible();
    await expect(question(page)).toHaveCount(0);
  });
}
