import { expect } from "@playwright/test";
import { addAi } from "./support/ai";
import { press, test, type Board } from "./support/harness";
import {
  audience,
  choosePageAction,
  openPeople,
  peopleGroup,
  peopleRow,
  peopleRowLink,
  peopleRows,
  seedAi,
  seedGuest,
  seenIn,
  waitForProfileForm,
} from "./support/people";
import { notice, pane, paneButton } from "./support/work";

const DESKTOP = { width: 1440, height: 900 } as const;
const PHONE = { width: 390, height: 844 } as const;

test.use({ viewport: DESKTOP });

test("[control:people-e2e-new-guest] a guest who starts to wait shows on an open page within one minute, also when the live connection is down", async ({
  page,
  board,
}) => {
  await page.clock.install();
  await board.alice.login(page);
  await page.route("**/v1/realtime/events**", (route) => route.abort());
  await openPeople(page, board);
  await expect(peopleGroup(page, "Waits for you")).toHaveCount(0);
  await seedGuest(board, "Northwind Bot", { waits: true });
  await page.waitForTimeout(2_000);
  await expect(page.getByRole("button", { name: "1 needs you" })).toHaveCount(
    0,
  );
  await page.clock.fastForward(61_000);
  await expect(page.getByRole("button", { name: "1 needs you" })).toBeVisible();
  const show = page.getByRole("button", { name: "Show", exact: true });
  await show.or(peopleRowLink(page, "Northwind Bot")).first().click();
  await expect(
    peopleGroup(page, "Waits for you").getByTestId("people-row"),
  ).toHaveText(["Northwind Bot, waits for you"]);
});

test("[control:people-e2e-profile-again] a profile that cannot be read says so, and Try again opens it", async ({
  page,
  board,
}) => {
  await board.alice.login(page);
  await openPeople(page, board);
  const profile = /\/participants\/[^/?]+$/u;
  await page.route(profile, (route) => route.fulfill({ status: 503 }));
  await choosePageAction(page, "Edit my profile");
  const note = page.getByRole("listitem", {
    name: "Nech could not open your profile to change it",
  });
  await expect(note).toBeVisible();
  await expect(pane(page)).toContainText("Nech could not read this profile");
  await page.unroute(profile);
  await note.getByRole("button", { name: "Try again" }).click();
  await waitForProfileForm(page);
});

test("[control:people-e2e-role-change] a person who manages no guests any more sees no company, end or link of a guest on the open page", async ({
  page,
  board,
}) => {
  await board.sql`
    update public.participants set role = 'admin' where id = ${board.bob.id}`;
  await seedGuest(board, "Northwind Bot");
  await board.bob.login(page);
  await openPeople(page, board);
  const place = seenIn(peopleRow(page, "Northwind Bot"), "#general");
  await expect(place).toBeVisible();
  await peopleRowLink(page, "Northwind Bot").click();
  await expect(pane(page)).toContainText(/Let in to\s*#general/u);
  await expect(paneButton(page, "Stop its access")).toBeVisible();

  await board.sql`
    update public.participants set role = 'member' where id = ${board.bob.id}`;
  await board.alice.message("The roles are new.");
  await expect(pane(page)).toContainText(
    "The person who manages its channel sees more.",
  );
  await expect(paneButton(page, "Stop its access")).toHaveCount(0);
  await expect(place).toHaveCount(0);
  await page.getByRole("button", { name: "More", exact: true }).click();
  await expect(
    page.getByRole("menuitem", { name: "Edit my profile" }),
  ).toBeVisible();
  await expect(
    page.getByRole("menuitem", { name: "Invite links" }),
  ).toHaveCount(0);
});

test("[control:people-e2e-trouble-seen] on a phone an AI that needs its person stands in the list, also as the fifth AI", async ({
  page,
  board,
}) => {
  for (const name of ["Ada", "Bea", "Cleo", "Dot", "Eve"])
    await seedAi(board, name, { personId: board.bob.id, app: "chatgpt" });
  await seedAi(board, "Fay", {
    personId: board.bob.id,
    app: "claude",
    access: "ended_with_owner",
  });
  await page.setViewportSize(PHONE);
  await board.bob.login(page);
  await openPeople(page, board);
  await expect(peopleRows(page)).toHaveText([
    "Bob Member, you",
    "Ada",
    "Bea",
    "Cleo",
    "Dot",
    "Fay",
    "Alice Owner",
    "Alpha Bot",
  ]);
  await expect(
    seenIn(peopleRow(page, "Fay"), "connect it again"),
  ).toBeVisible();
  await page.getByRole("button", { name: "Show 1 more AI" }).focus();
  await page.keyboard.press("Enter");
  await expect(peopleRowLink(page, "Eve")).toBeFocused();
});

test("[control:people-e2e-pane-focus] an AI that opens from the pane of its person takes the focus to its title, and Escape brings it to its row", async ({
  page,
  board,
}) => {
  await seedAi(board, "Ada", { personId: board.bob.id, app: "chatgpt" });
  await board.alice.login(page);
  await openPeople(page, board, `?participantId=${board.bob.id}`);
  await pane(page).getByRole("link", { name: "Ada" }).focus();
  await page.keyboard.press("Enter");
  await expect(
    pane(page).getByRole("heading", { level: 2, name: "Ada" }),
  ).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(pane(page)).toHaveCount(0);
  await expect(peopleRowLink(page, "Ada")).toBeFocused();
});

test("[control:people-e2e-phone-search] on a phone the search field stays when the person deletes its last letter", async ({
  page,
  board,
}) => {
  await page.setViewportSize(PHONE);
  await board.alice.login(page);
  await openPeople(page, board);
  await page.getByRole("button", { name: "Who knows about" }).click();
  const field = page.getByRole("searchbox", { name: "Who knows about" });
  await expect(field).toBeFocused();
  await page.keyboard.type("b");
  await expect(field).toHaveValue("b");
  await page.keyboard.press("Backspace");
  await expect(field).toHaveValue("");
  await expect(field).toBeFocused();
  await page.keyboard.type("Bob");
  await expect(field).toHaveValue("Bob");
  await expect(peopleRows(page).first()).toHaveText("Bob Member");
  await expect(page).toHaveURL(/[?&]about=Bob(&|$)/u);

  await page.reload();
  await expect(field).toHaveValue("Bob");
  await field.focus();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Backspace");
  await expect(field).toBeFocused();
});

test("[control:people-e2e-clear-focus] Clear filters on the empty page keeps the focus on the page, and the bar never leads to an empty list", async ({
  page,
  board,
}) => {
  await seedGuest(board, "Northwind Bot", { waits: true });
  await board.alice.login(page);
  await openPeople(page, board, "?about=piano");
  await page.getByRole("button", { name: "Clear filters" }).focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("heading", { name: "People and AI", level: 1 }),
  ).toBeFocused();

  await audience(page, "Yours").click();
  await expect(peopleRows(page)).toHaveText(["Alice Owner, you"]);
  await press(page.getByRole("button", { name: "1 needs you" }));
  await expect(peopleRows(page)).toHaveText(["Northwind Bot, waits for you"]);
  await expect(audience(page, "All")).toHaveAttribute("aria-checked", "true");
});

const connect = (board: Board, participantId: string, app: string) =>
  board.sql`
    insert into public.connections (workspace_id, participant_id, transport, provider, status)
    values (${board.id}, ${participantId}, 'mcp', ${app}, 'active')`;

const readAccess = async (board: Board, participantId: string) =>
  (
    await board.sql`
      select status from public.connections
       where participant_id = ${participantId} order by created_at, id`
  ).map(({ status }) => status);

test("[control:people-e2e-stop-each] Stop its access also ends a connection that came after the page and after the question", async ({
  page,
  board,
}) => {
  const claude = await addAi(board, "Claude", board.bob.id);
  await board.bob.login(page);
  await openPeople(page, board);
  await peopleRowLink(page, "Claude").click();
  await expect(paneButton(page, "Stop its access")).toBeVisible();
  await connect(board, claude.id, "codex");
  await paneButton(page, "Stop its access").click();
  const question = page.getByRole("alertdialog", {
    name: "Stop the access of Claude?",
  });
  await expect(question).toContainText(/through Codex and ChatGPT/u);
  await connect(board, claude.id, "gemini");
  await press(
    question.getByRole("button", { name: "Stop access", exact: true }),
  );
  await expect(notice(page)).toHaveText("Claude has no access any more.");
  expect(await readAccess(board, claude.id)).toEqual([
    "revoked",
    "revoked",
    "revoked",
  ]);
});

test("[control:people-e2e-connect-again] Connect it again gives the same AI a new connection, and its trouble goes away", async ({
  page,
  board,
}) => {
  const ada = await seedAi(board, "Ada", {
    personId: board.bob.id,
    app: "claude",
    access: "stopped",
  });
  const countAis = async () =>
    (
      await board.sql`
        select id from public.participants
         where workspace_id = ${board.id} and kind = 'agent'`
    ).length;
  const before = await countAis();
  await board.bob.login(page);
  await openPeople(page, board, `?participantId=${ada}`);
  await pane(page).getByRole("link", { name: "Connect it again" }).click();
  await expect(
    page.getByRole("heading", { name: "Connections and keys", level: 1 }),
  ).toBeVisible();
  await expect(page.getByText(/Ada has no access now\./u)).toBeVisible();
  await page.getByRole("button", { name: "Connect it again" }).click();
  await expect
    .poll(async () => (await readAccess(board, ada)).toSorted())
    .toEqual(["active", "revoked"]);
  expect(await countAis()).toBe(before);

  await openPeople(page, board, `?participantId=${ada}`);
  await expect(paneButton(page, "Stop its access")).toBeVisible();
  await expect(page.getByTestId("ai-trouble")).toHaveCount(0);
});

test("[control:people-e2e-no-field] an AI with no access has no field for a question, and says why", async ({
  page,
  board,
}) => {
  await seedAi(board, "Ada", {
    personId: board.alice.id,
    app: "claude",
    access: "stopped",
  });
  await board.bob.login(page);
  await openPeople(page, board);
  await peopleRowLink(page, "Ada").click();
  await expect(pane(page)).toContainText(
    "It has no access now, so it cannot read a question.",
  );
  await expect(pane(page).getByRole("textbox")).toHaveCount(0);
});
