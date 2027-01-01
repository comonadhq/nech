import { expect, type Page } from "@playwright/test";
import { joinChat, makeBrowserLink, openBrowserOfGuest } from "./support/guest";
import {
  assertZeroAxeViolations,
  closeContext,
  field,
  test,
  webOrigin,
  type Board,
} from "./support/harness";
import { openPeople, peopleRow, peopleRowLink } from "./support/people";
import { pane } from "./support/work";

const GUEST = "Dana Reed";
const LEAVE = "**/api/guest/session/leave";
const UNSENT = "We can deliver on Tuesday.";

const end = (tab: Page) => tab.getByTestId("guest-terminal-state");
const waitsForYes = (tab: Page) =>
  tab.getByTestId("guest-pending-approval-alert");
const question = (tab: Page) =>
  tab.getByRole("alertdialog", { name: "Leave #General of Board?" });

async function pressLeave(tab: Page): Promise<void> {
  await tab.getByRole("button", { name: "Leave the chat" }).click();
  await question(tab).getByRole("button", { name: "Leave the chat" }).click();
}

async function checkEachView(tab: Page, name: string): Promise<void> {
  for (const colorScheme of ["light", "dark"] as const)
    for (const width of [390, 1_440]) {
      await tab.emulateMedia({ colorScheme });
      await tab.setViewportSize({ width, height: 844 });
      await assertZeroAxeViolations(tab, `${name} ${colorScheme} ${width}`);
    }
  await tab.emulateMedia({ colorScheme: "light" });
}

const statusOf = async (board: Board) => {
  const [row] = await board.sql<
    { status: string; isOwn: boolean; members: string }[]
  >`
    select ct.status, ct.revoked_by_participant_id = ct.participant_id as "isOwn",
        (select count(*)::text from public.conversation_members cm
          where cm.participant_id = ct.participant_id and cm.revoked_at is null) as members
      from public.contacts ct where ct.workspace_id = ${board.id}`;
  return row;
};

test("[control:guest-leaves-e2e] after a guest leaves, each tab says so, the key is dead, and the manager reads that the guest left", async ({
  board,
  browser,
  page,
}) => {
  const link = await makeBrowserLink(board);
  await board.alice.login(page);
  const { context, tab } = await openBrowserOfGuest(browser);
  try {
    await joinChat(tab, link);
    const second = await context.newPage();
    await second.goto(`${webOrigin}/guest`);
    await second.getByLabel("Post to #General").fill(UNSENT);
    await openPeople(page, board, "?show=guests");
    await expect(peopleRow(page, GUEST)).toBeVisible();

    await tab.getByRole("button", { name: "Leave the chat" }).click();
    await expect(question(tab)).toBeVisible();
    await checkEachView(tab, "guest-question");
    await question(tab).getByRole("button", { name: "Leave the chat" }).click();

    for (const one of [tab, second])
      await expect(end(one)).toContainText("You left the chat");
    await expect(
      second.getByLabel("The text from your message field"),
    ).toHaveValue(UNSENT);
    await checkEachView(tab, "guest-left");
    expect(await statusOf(board)).toEqual({
      status: "revoked",
      isOwn: true,
      members: "0",
    });

    await expect(peopleRow(page, GUEST)).toContainText("left the chat");
    await peopleRowLink(page, GUEST).click();
    await expect(pane(page)).toContainText("Left the chat");
    await expect(pane(page)).toContainText(
      `${GUEST} left the chat and has no access. To let them in again, make a new link.`,
    );
    await expect(
      pane(page).getByRole("button", { name: "Stop its access" }),
    ).toHaveCount(0);
    await checkEachView(page, "manager-left");

    await tab.goto(link);
    await expect(tab.getByRole("heading", { level: 1 })).toHaveText(
      "This link does not open a chat",
    );
  } finally {
    await closeContext(context);
  }
});

test("[control:guest-leaves-e2e-waiting] a guest who waits can leave, and a late yes says that the guest left", async ({
  board,
  browser,
  page,
}) => {
  const link = await makeBrowserLink(board, { requireApproval: true });
  await board.alice.login(page);
  const { context, tab } = await openBrowserOfGuest(browser);
  try {
    await tab.goto(link);
    await tab.getByLabel("Your name").fill(GUEST);
    await tab.getByRole("button", { name: "Join the chat" }).click();
    await expect(waitsForYes(tab)).toBeVisible();
    const [guest] = await board.sql<{ id: string }[]>`
      select participant_id as id from public.contacts where workspace_id = ${board.id}`;
    await openPeople(page, board, `?participantId=${field(guest)}`);
    const letIn = pane(page).getByRole("button", {
      name: "Let it in",
      exact: true,
    });
    await expect(letIn).toBeVisible();

    await tab.getByRole("button", { name: "Leave the chat" }).click();
    await expect(question(tab)).toContainText(
      "After this, nobody can let you in with this link.",
    );
    await question(tab).getByRole("button", { name: "Leave the chat" }).click();
    await expect(end(tab)).toContainText("You left the chat");

    await letIn.click();
    await expect(pane(page)).toContainText(
      `${GUEST} left the chat. To let them in again, make a new link.`,
    );
    await expect(letIn).toHaveCount(0);
    await checkEachView(page, "manager-late");
    expect(await statusOf(board)).toMatchObject({ status: "revoked" });
  } finally {
    await closeContext(context);
  }
});

test("[control:guest-leaves-e2e-lost] when the end is not confirmed, the chat stays open, and a second press ends it", async ({
  board,
  browser,
}) => {
  const link = await makeBrowserLink(board);
  const { context, tab } = await openBrowserOfGuest(browser);
  try {
    await joinChat(tab, link);
    await tab.route(LEAVE, (route) =>
      route.fulfill({
        status: 503,
        json: { error: { code: "STORAGE_UNAVAILABLE", message: "later" } },
      }),
    );
    await pressLeave(tab);
    await expect(
      tab.getByText("Nech could not end your access", { exact: false }),
    ).toBeVisible();
    await expect(tab.getByLabel("Post to #General")).toBeVisible();
    await checkEachView(tab, "guest-not-ended");
    expect(await statusOf(board)).toMatchObject({ status: "active" });
    await tab.unroute(LEAVE);
    await pressLeave(tab);
    await expect(end(tab)).toContainText("You left the chat");
    expect(await statusOf(board)).toMatchObject({ status: "revoked" });
  } finally {
    await closeContext(context);
  }
});
