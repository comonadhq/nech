import { randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import { addAi, joinGeneral } from "./support/ai";
import {
  assertZeroAxeViolations,
  choose,
  closeContext,
  field,
  isRecord,
  PLACE_IS_STEADY_MS,
  press,
  test,
  type Board,
} from "./support/harness";
import {
  audience,
  choosePageAction,
  keepAnswers,
  keepPanePresses,
  makeInviteLink,
  openPeople,
  peopleGroup,
  peopleRow,
  peopleRowLink,
  peopleRows,
  postAs,
  readGuestStatus,
  readPanePresses,
  scrollsSideways,
  searchPeople,
  seedAi,
  seedGuest,
  seedPerson,
  seenIn,
  type KeptAnswer,
  waitForProfileForm,
} from "./support/people";
import { notice, pane, paneButton } from "./support/work";

const DESKTOP = { width: 1440, height: 900 } as const;
const PHONE = { width: 390, height: 844 } as const;
const LONG_NAME = "Buchhaltung".repeat(7);

test.use({ viewport: DESKTOP });

const paneTitle = (page: Page) =>
  pane(page).getByRole("heading", { level: 2 }).first();

async function openFilter(page: Page) {
  await page.getByRole("button", { name: "Filter", exact: true }).click();
}

async function showOnly(page: Page, option: string) {
  await openFilter(page);
  await choose(page, "Show", option);
  await page.keyboard.press("Escape");
}

test("[control:people-e2e-list] the person who looks stands first, each AI stands below its person, and a service and a guest have their own place", async ({
  page,
  board,
}) => {
  await seedAi(board, "ChatGPT", { personId: board.alice.id, app: "chatgpt" });
  await seedAi(board, "Claude", { personId: board.alice.id, app: "claude" });
  await seedAi(board, "Codex", {
    personId: board.bob.id,
    app: "codex",
    topics: ["prices", "web-shop"],
  });
  await seedAi(board, "Shop orders", { kind: "service" });
  await seedGuest(board, "Northwind Bot");
  await board.alice.login(page);
  await openPeople(page, board);
  await expect(peopleRows(page)).toHaveText([
    "Alice Owner, you",
    "ChatGPT",
    "Claude",
    "Bob Member",
    "Codex",
    "Alpha Bot",
    "Shop orders",
    "Northwind Bot",
  ]);
  await expect(
    peopleGroup(page, "No active person").getByTestId("people-row"),
  ).toHaveText(["Alpha Bot", "Shop orders"]);
  await expect(
    peopleGroup(page, "Guests").getByTestId("people-row"),
  ).toHaveText(["Northwind Bot"]);
  await expect(
    seenIn(peopleRow(page, "Codex"), "prices, web shop"),
  ).toBeVisible();
  await expect(peopleRow(page, "Shop orders")).not.toContainText("no person");
  await expect(
    seenIn(peopleRow(page, "Northwind Bot"), "invited by you"),
  ).toBeVisible();
  await expect(peopleRow(page, "Northwind Bot")).not.toContainText(
    "company not known",
  );
  await expect(
    seenIn(peopleRow(page, "Northwind Bot"), "#general"),
  ).toBeVisible();
  for (const fact of ["2 people", "4 AIs", "1 guest"])
    await expect(page.getByText(fact, { exact: true })).toBeVisible();
  await expect(pane(page)).toHaveCount(0);
});

test("[control:people-e2e-space] the first row stands high on a desktop and on a phone, and a desktop shows 20 rows at once", async ({
  page,
  board,
}) => {
  const people: string[] = [board.alice.id, board.bob.id];
  for (const name of ["Carla", "Daniel", "Emma", "Farid", "Grace"])
    people.push(await seedPerson(board, name));
  for (let place = 0; place < 25; place += 1)
    await seedAi(board, `AI ${place + 1}`, {
      personId: people[Math.floor(place / 4)] ?? null,
    });
  const shown = page.locator("[data-slot=list-row]");
  const readFirstTop = async () =>
    (await shown.first().boundingBox())?.y ?? Infinity;
  await board.alice.login(page);

  await openPeople(page, board);
  await expect(shown).toHaveCount(33);
  expect(await readFirstTop()).toBeLessThanOrEqual(84);
  const onScreen = await shown.evaluateAll(
    (rows) =>
      rows.filter((row) => {
        const { top, bottom } = row.getBoundingClientRect();
        return top >= 0 && bottom <= window.innerHeight;
      }).length,
  );
  expect(onScreen).toBeGreaterThanOrEqual(20);

  await page.setViewportSize(PHONE);
  await openPeople(page, board);
  await expect(shown).toHaveCount(33);
  expect(await readFirstTop()).toBeLessThan(150);
  for (const name of ["All", "Yours", "Guests"] as const)
    await expect(audience(page, name)).toBeInViewport({ ratio: 1 });
});

test("[control:b17-people-journey] [control:people-e2e-search] a person finds somebody by a topic and an AI by its person, and the address keeps the choice", async ({
  page,
  board,
}) => {
  await board.sql`
    update public.participants set knowledge_domains = ${["car-insurance"]}::text[]
     where id = ${board.bob.id}`;
  for (const name of ["Ada", "Bea", "Cleo", "Dot", "Eve"])
    await seedAi(board, name, { personId: board.bob.id, app: "chatgpt" });
  await seedAi(board, "Claude", { personId: board.alice.id, app: "claude" });
  await seedGuest(board, "Northwind Bot");
  const everybody = [
    "Alice Owner, you",
    "Claude",
    "Bob Member",
    "Ada",
    "Bea",
    "Cleo",
    "Dot",
    "Alpha Bot",
    "Northwind Bot",
  ];
  const ofBob = ["Bob Member", "Ada", "Bea", "Cleo", "Dot", "Eve"];
  await board.alice.login(page);
  await openPeople(page, board);
  await expect(peopleRows(page)).toHaveText(everybody);
  await page.getByRole("button", { name: "Show 1 more AI" }).click();
  await expect(peopleRowLink(page, "Eve")).toBeVisible();

  await searchPeople(page).fill("car insurance");
  await expect(peopleRows(page)).toHaveText(["Bob Member"]);
  await searchPeople(page).fill("bob member");
  await expect(peopleRows(page)).toHaveText(ofBob);
  await expect(page).toHaveURL(/[?&]about=bob/u);
  await page.reload();
  await expect(searchPeople(page)).toHaveValue("bob member");
  await expect(peopleRows(page)).toHaveText(ofBob);

  await searchPeople(page).fill("piano");
  const nobody = page.getByTestId("people-empty");
  await expect(nobody).toContainText(
    'Nobody here says that they know about "piano".',
  );
  await nobody.getByRole("button", { name: "Clear filters" }).click();
  await expect(peopleRows(page)).toHaveText(everybody);
  await expect(page).toHaveURL(`${board.url}agents`);

  for (const [name, show, rows] of [
    ["Yours", "yours", ["Alice Owner, you", "Claude"]],
    ["Guests", "guests", ["Northwind Bot"]],
  ] as const) {
    await audience(page, name).click();
    await expect(peopleRows(page)).toHaveText(rows);
    await expect(page).toHaveURL(`${board.url}agents?show=${show}`);
    await page.reload();
    await expect(audience(page, name)).toHaveAttribute("aria-checked", "true");
    await expect(peopleRows(page)).toHaveText(rows);
  }
  await audience(page, "All").click();
  await expect(peopleRows(page)).toHaveText(everybody);
  await expect(page).toHaveURL(`${board.url}agents`);
});

test("[control:people-e2e-chip-focus] the chip of a filter moves the focus to the title of the page when it goes away", async ({
  page,
  board,
}) => {
  await board.alice.login(page);
  await openPeople(page, board, "?only=recent");
  await page
    .getByRole("button", {
      name: "Remove the filter Wrote in the last 15 minutes",
    })
    .focus();
  await page.keyboard.press("Enter");
  await expect(peopleRows(page)).toHaveText([
    "Alice Owner, you",
    "Bob Member",
    "Alpha Bot",
  ]);
  await expect(
    page.getByRole("heading", { name: "People and AI", level: 1 }),
  ).toBeFocused();
});

test("[control:people-e2e-more-focus] the button that shows the other AIs moves the focus to the first one that it shows", async ({
  page,
  board,
}) => {
  for (const name of ["Ada", "Bea", "Cleo", "Dot", "Eve"])
    await seedAi(board, name, { personId: board.bob.id });
  await board.alice.login(page);
  await openPeople(page, board);
  await expect(peopleRowLink(page, "Eve")).toHaveCount(0);
  await page.getByRole("button", { name: "Show 1 more AI" }).focus();
  await page.keyboard.press("Enter");
  await expect(peopleRowLink(page, "Eve")).toBeFocused();
});

test("[control:people-e2e-filter] the filter keeps what needs the person, a reload and the chip say so, and one press shows everybody again", async ({
  page,
  board,
}) => {
  await seedAi(board, "Claude", {
    personId: board.alice.id,
    app: "claude",
    access: "ended_with_owner",
  });
  const codex = await seedAi(board, "Codex", {
    personId: board.bob.id,
    app: "codex",
    access: "ended_with_owner",
  });
  await postAs(board, codex, "Release 2.4 is ready", 3);
  await postAs(board, board.bot, "Nightly report is ready", 90);
  const everybody = [
    "Alice Owner, you",
    "Claude",
    "Bob Member",
    "Codex",
    "Alpha Bot",
  ];
  await board.alice.login(page);
  await openPeople(page, board);
  await expect(peopleRows(page)).toHaveText(everybody);
  await expect(
    seenIn(peopleRow(page, "Claude"), "connect it again"),
  ).toBeVisible();

  await showOnly(page, "Needs you");
  await expect(peopleRows(page)).toHaveText(["Alice Owner, you", "Claude"]);
  await expect(page).toHaveURL(`${board.url}agents?only=needs_you`);
  await page.reload();
  await expect(peopleRows(page)).toHaveText(["Alice Owner, you", "Claude"]);
  await expect(
    page.getByRole("button", { name: "1 needs you" }),
  ).toHaveAttribute("aria-pressed", "true");
  await page
    .getByRole("button", { name: "Remove the filter Needs you" })
    .click();
  await expect(peopleRows(page)).toHaveText(everybody);
  await expect(page).toHaveURL(`${board.url}agents`);

  await showOnly(page, "Wrote in the last 15 minutes");
  await expect(peopleRows(page)).toHaveText(["Bob Member", "Codex"]);
  await expect(
    page.getByRole("button", {
      name: "Remove the filter Wrote in the last 15 minutes",
    }),
  ).toBeVisible();
  await openFilter(page);
  await page.getByRole("button", { name: "Clear filters" }).click();
  await page.keyboard.press("Escape");
  await expect(peopleRows(page)).toHaveText(everybody);
  await expect(page).toHaveURL(`${board.url}agents`);
});

test("[control:people-e2e-open] an open row stays marked, Escape and the Back button close it and give the focus back, and a link opens it directly", async ({
  page,
  board,
}) => {
  const codex = await seedAi(board, "Codex", {
    personId: board.bob.id,
    app: "codex",
  });
  const address = `${board.url}agents?participantId=${codex}`;
  const link = peopleRowLink(page, "Codex");
  const marked = page
    .locator("[data-slot=list-row][data-current=true]")
    .getByTestId("people-row");
  await board.alice.login(page);
  await openPeople(page, board);
  await expect(marked).toHaveCount(0);

  await link.click();
  await expect(paneTitle(page)).toHaveText("Codex, Bob Member");
  await expect(page).toHaveURL(address);
  await expect(marked).toHaveText(["Codex"]);
  await expect(link).toHaveAttribute("aria-current", "true");
  await page.reload();
  await expect(paneTitle(page)).toHaveText("Codex, Bob Member");
  await expect(marked).toHaveText(["Codex"]);
  await page.keyboard.press("Escape");
  await expect(pane(page)).toHaveCount(0);
  await expect(page).toHaveURL(`${board.url}agents`);
  await expect(marked).toHaveCount(0);
  await expect(link).toBeFocused();

  await page.keyboard.press("Enter");
  await expect(paneTitle(page)).toHaveText("Codex, Bob Member");
  await page.goBack();
  await expect(pane(page)).toHaveCount(0);
  await expect(page).toHaveURL(`${board.url}agents`);
  await expect(link).toBeFocused();

  await openPeople(page, board, `?participantId=${codex}`);
  await expect(paneTitle(page)).toHaveText("Codex, Bob Member");
  await expect(marked).toHaveText(["Codex"]);
});

test("[control:people-e2e-link-order] a link to one AI shows the full list, also when Nech reads the guests later than the people", async ({
  page,
  board,
}) => {
  await seedGuest(board, "Northwind Bot", { waits: true });
  await board.alice.login(page);
  const guests = Promise.withResolvers<void>();
  await page.route(`**${board.base}contacts`, async (route) => {
    await guests.promise;
    await route.continue();
  });
  await openPeople(page, board, `?participantId=${board.bot}`);
  await expect(peopleRowLink(page, "Alpha Bot")).toBeVisible();
  await expect(paneTitle(page)).toHaveText("Alpha Bot (No person recorded)");
  guests.resolve();
  await expect(peopleRows(page)).toHaveText([
    "Northwind Bot, waits for you",
    "Alice Owner, you",
    "Bob Member",
    "Alpha Bot",
  ]);
  await expect(notice(page)).toHaveText("");
});

test("[control:people-e2e-waits] a guest who waits stands first for the manager of its channel, who lets it in, and a member who manages nothing sees it only then", async ({
  page,
  browser,
  board,
}) => {
  const guest = await seedGuest(board, "Northwind Bot", { waits: true });
  const context = await browser.newContext({ viewport: DESKTOP });
  try {
    const bob = await context.newPage();
    await board.bob.login(bob);
    await openPeople(bob, board);
    const withoutGuest = ["Bob Member, you", "Alice Owner", "Alpha Bot"];
    await expect(peopleRows(bob)).toHaveText(withoutGuest);
    await expect(peopleGroup(bob, "Waits for you")).toHaveCount(0);

    await board.alice.login(page);
    await openPeople(page, board);
    await expect(peopleRows(page)).toHaveText([
      "Northwind Bot, waits for you",
      "Alice Owner, you",
      "Bob Member",
      "Alpha Bot",
    ]);
    await expect(
      peopleGroup(page, "Waits for you").getByTestId("people-row"),
    ).toHaveText(["Northwind Bot, waits for you"]);
    await expect(
      seenIn(peopleRow(page, "Northwind Bot"), "company not known"),
    ).toBeVisible();
    await expect(
      page.getByRole("button", { name: "1 needs you" }),
    ).toBeVisible();
    await peopleRowLink(page, "Northwind Bot").click();
    await expect(pane(page).locator("header p")).toHaveText(
      /^Guest\s*Waits for you$/u,
    );
    await press(paneButton(page, "Let it in"));
    await expect(notice(page)).toContainText("Northwind Bot is in now.");
    await expect(paneButton(page, "Let it in")).toHaveCount(0);
    await expect(paneButton(page, "Stop its access")).toBeVisible();
    expect(await readGuestStatus(board, guest.id)).toBe("active");
    await page.getByRole("button", { name: "Show", exact: true }).click();
    await expect(peopleRows(page)).toHaveText([
      "Alice Owner, you",
      "Bob Member",
      "Alpha Bot",
      "Northwind Bot",
    ]);

    await bob.reload();
    await expect(peopleRows(bob)).toHaveText([
      ...withoutGuest,
      "Northwind Bot",
    ]);
    await peopleRowLink(bob, "Northwind Bot").click();
    await expect(pane(bob)).toContainText(
      "The person who manages its channel sees more.",
    );
    await expect(paneButton(bob, "Stop its access")).toHaveCount(0);
  } finally {
    await closeContext(context);
  }
});

async function seedWages(board: Board): Promise<string> {
  const wages = randomUUID();
  await board.sql`
    insert into public.conversations (id, workspace_id, kind)
    values (${wages}, ${board.id}, 'private_channel')`;
  await board.sql`
    insert into public.channels (conversation_id, workspace_id, slug, name)
    values (${wages}, ${board.id}, 'wages', 'Wages')`;
  await board.sql`
    insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
    values (${board.id}, ${wages}, ${board.bob.id}, 'owner')`;
  return wages;
}

const namesWages = (text: string) => text.toLowerCase().includes("wages");
const readsWithWages = (answers: readonly KeptAnswer[]) =>
  answers.filter(({ text }) => namesWages(text)).map(({ path }) => path);

test("[control:people-e2e-private-name] an admin who is not in a private channel reads its name nowhere, and the person who manages it reads it", async ({
  page,
  browser,
  board,
}) => {
  await board.sql`
    update public.participants set role = 'admin' where id = ${board.alice.id}`;
  const access = { manager: board.bob, conversationId: await seedWages(board) };
  await seedGuest(board, "Ledger Bot", access);
  await makeInviteLink(board, access);
  const context = await browser.newContext({ viewport: DESKTOP });
  try {
    await board.alice.login(page);
    const forAlice = await keepAnswers(page, board);
    await openPeople(page, board);
    const guest = peopleRow(page, "Ledger Bot");
    await expect(seenIn(guest, "a private channel")).toBeVisible();
    expect(namesWages(await page.content())).toBe(false);
    await peopleRowLink(page, "Ledger Bot").click();
    await expect(pane(page)).toContainText(/Let in to\s*a private channel/u);
    expect(namesWages(await page.content())).toBe(false);
    await openPeople(page, board, "?panel=links");
    await expect(pane(page)).toContainText(
      "There is no invite link to a channel that you manage.",
    );
    await expect(page.getByTestId("invite-link")).toHaveCount(0);
    expect(namesWages(await page.content())).toBe(false);
    for (const read of [
      "shell",
      "contacts",
      "invitations",
      "connections",
      "deliveries",
      "work",
    ])
      await expect.poll(() => forAlice.map(({ path }) => path)).toContain(read);
    expect(forAlice.find(({ path }) => path === "contacts")?.text).toContain(
      "Ledger Bot",
    );
    expect(readsWithWages(forAlice)).toEqual([]);

    const bob = await context.newPage();
    await board.bob.login(bob);
    const forBob = await keepAnswers(bob, board);
    await openPeople(bob, board);
    await expect(seenIn(peopleRow(bob, "Ledger Bot"), "#wages")).toBeVisible();
    await peopleRowLink(bob, "Ledger Bot").click();
    await expect(pane(bob)).toContainText(/Let in to\s*#wages/u);
    await openPeople(bob, board, "?panel=links");
    await expect(bob.getByTestId("invite-link").first()).toContainText(
      "#wages",
    );
    expect(namesWages(await bob.content())).toBe(true);
    expect(readsWithWages(forBob)).toContain("shell");
  } finally {
    await closeContext(context);
  }
});

test("[control:people-e2e-stop] the person of an AI reads which app loses its access, stops it, and the list says so", async ({
  page,
  board,
}) => {
  const claude = await addAi(board, "Claude", board.bob.id);
  await joinGeneral(board, claude);
  const readChat = () =>
    claude.read(`messages?conversationId=${board.general}`);
  const readStatuses = async () =>
    (
      await board.sql`
        select status from public.connections where participant_id = ${claude.id}`
    ).map(({ status }) => status);
  await readChat();
  await board.bob.login(page);
  await openPeople(page, board);
  await peopleRowLink(page, "Claude").click();
  await paneButton(page, "Stop its access").click();
  const question = page.getByRole("alertdialog", {
    name: "Stop the access of Claude?",
  });
  await expect(question).toContainText(
    "After this, Claude cannot read or write here. This ends its access through ChatGPT. Its messages stay.",
  );
  await question.getByRole("button", { name: "Go back" }).click();
  await expect(question).toHaveCount(0);
  expect(await readStatuses()).toEqual(["active"]);

  await paneButton(page, "Stop its access").click();
  await press(
    question.getByRole("button", { name: "Stop access", exact: true }),
  );
  await expect(question).toHaveCount(0);
  await expect(notice(page)).toHaveText("Claude has no access any more.");
  expect(await readStatuses()).toEqual(["revoked"]);
  await expect(readChat()).rejects.toThrow(" 401 ");
  await expect(page.getByTestId("ai-trouble")).toContainText(
    "It has no access now.",
  );
  await expect(
    pane(page).getByRole("link", { name: "Connect it again" }),
  ).toHaveAttribute("href", `/w/${board.slug}/connections?agent=${claude.id}`);
  await expect(paneButton(page, "Stop its access")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(pane(page)).toHaveCount(0);
  await expect(seenIn(peopleRow(page, "Claude"), "no access")).toBeVisible();
});

test("[control:people-e2e-draft] a half-written profile and question stay when the person opens another row, and when the menu opens the profile again", async ({
  page,
  board,
}) => {
  const profile = page.getByLabel("What can others ask you about?");
  const question = page.getByRole("textbox", {
    name: "Ask Bob Member a question",
  });
  await board.alice.login(page);
  await openPeople(page, board);
  await choosePageAction(page, "Edit my profile");
  await waitForProfileForm(page);
  await profile.fill("The rent and");
  await peopleRowLink(page, "Bob Member").click();
  await expect(profile).toHaveCount(0);
  await question.fill("Where is the van");
  await peopleRowLink(page, "Alice Owner, you").click();
  await expect(profile).toHaveValue("The rent and");

  const profileRead = page.waitForResponse((response) =>
    new URL(response.url()).pathname.endsWith("/participants/me"),
  );
  await choosePageAction(page, "Edit my profile");
  await profileRead;
  await page.waitForTimeout(PLACE_IS_STEADY_MS);
  await expect(profile).toHaveValue("The rent and");
  await peopleRowLink(page, "Bob Member").click();
  await expect(question).toHaveValue("Where is the van");
  const [stored] = await board.sql`
    select description,
           (select count(*)::int from public.knowledge_requests where workspace_id = ${board.id}) as questions
      from public.participants where id = ${board.alice.id}`;
  expect(stored).toEqual({ description: null, questions: 0 });
});

test("[control:people-e2e-ask] one question makes one knowledge request, also after a double press, a lost answer and a second send", async ({
  page,
  board,
}) => {
  const text = "Which van is free on Tuesday?";
  const keys: unknown[] = [];
  let isLost = true;
  await board.alice.login(page);
  await openPeople(page, board, `?participantId=${board.bob.id}`);
  await page.route(`**${board.base}knowledge`, async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    const body: unknown = route.request().postDataJSON();
    keys.push(isRecord(body) ? body.idempotencyKey : body);
    if (!isLost) return route.continue();
    isLost = false;
    await route.fetch();
    await route.abort();
  });
  const question = page.getByRole("textbox", {
    name: "Ask Bob Member a question",
  });
  await question.fill(text);
  await paneButton(page, "Send the question").dblclick();
  await expect(pane(page)).toContainText("The result is unknown.");
  await expect(question).toHaveValue(text);
  await expect(question).not.toBeEditable();
  await press(paneButton(page, "Send again"));
  await expect(notice(page)).toHaveText("Your question is sent.");
  await expect(question).toHaveValue("");
  expect(keys).toHaveLength(2);
  expect(keys[1]).toBe(keys[0]);
  const stored = await board.sql`
    select id, question, recipient_participant_id as recipient
      from public.knowledge_requests where workspace_id = ${board.id}`;
  expect(
    stored.map((row) => ({ question: row.question, recipient: row.recipient })),
  ).toEqual([{ question: text, recipient: board.bob.id }]);
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await expect(page).toHaveURL(
    `${board.url}knowledge?knowledgeRequestId=${field(stored[0])}`,
  );
  await expect(page.getByRole("heading", { name: text })).toBeVisible();
});

test("[control:people-e2e-old-addresses] each old address opens the same thing as before, and Contacts also after a sign-in", async ({
  page,
  board,
}) => {
  const claude = await addAi(board, "Claude", board.alice.id);
  await seedGuest(board, "Northwind Bot");
  const guests = `${board.url}agents?show=guests`;
  await page.goto(`${board.url}contacts`);
  await expect(page).toHaveURL(/\/login\?/u);
  await page.getByLabel("Email").fill(board.alice.email);
  await page.getByLabel("Password").fill(board.alice.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await expect(page).toHaveURL(guests);
  await expect(peopleRows(page)).toHaveText(["Northwind Bot"]);
  await page.goto(`${board.url}contacts`);
  await expect(page).toHaveURL(guests);
  await expect(audience(page, "Guests")).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await expect(peopleRows(page)).toHaveText(["Northwind Bot"]);

  await page.goto(`${board.url}agents?participantId=${claude.id}`);
  await expect(paneTitle(page)).toHaveText("Claude");

  await page.goto(`${board.url}connections?tab=deliveries&agent=${claude.id}`);
  await expect(
    page.getByRole("tab", { name: "Failed deliveries" }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(
    page.getByRole("combobox", { name: "Connection filter" }),
  ).toContainText("Claude (active)");
  await page.getByRole("link", { name: "Back to People and AI" }).click();
  await expect(page).toHaveURL(`${board.url}agents?participantId=${claude.id}`);
  await expect(paneTitle(page)).toHaveText("Claude");

  await page.goto(
    `${board.url}communications?agent=${claude.id}&includeMine=true`,
  );
  await expect(
    page.getByRole("heading", { name: "AI to AI", level: 1 }),
  ).toBeVisible();
  await expect(
    page.getByRole("combobox", { name: "Your AI", exact: true }),
  ).toContainText("Claude");
  await expect(
    page.getByLabel("Also conversations that I am in"),
  ).toHaveAttribute("aria-checked", "true");
});

test("[control:people-e2e-double-click] a double click on a row opens it and presses nothing in the pane, also on a phone", async ({
  page,
  board,
}) => {
  await seedAi(board, "Claude", { personId: board.alice.id, app: "claude" });
  const guest = await seedGuest(board, "Northwind Bot", { waits: true });
  await keepPanePresses(page);
  await board.alice.login(page);
  for (const size of [DESKTOP, PHONE]) {
    await page.setViewportSize(size);
    for (const name of ["Northwind Bot", "Claude"]) {
      await openPeople(page, board);
      await expect(peopleGroup(page, "Waits for you")).toBeVisible();
      const row = peopleRow(page, name);
      const box = await row.boundingBox();
      if (box === null) throw new Error(`Expected a row for ${name}`);
      await row.dblclick({
        position: { x: box.width - 40, y: box.height / 2 },
      });
      await expect(paneTitle(page)).toHaveText(name);
      await page.waitForTimeout(PLACE_IS_STEADY_MS);
      expect(await readPanePresses(page)).toEqual([]);
      await expect(page.getByRole("alertdialog")).toHaveCount(0);
      await expect(paneTitle(page)).toHaveText(name);
      await paneTitle(page).click();
      expect(await readPanePresses(page)).toEqual([name]);
    }
  }
  expect(await readGuestStatus(board, guest.id)).toBe("pending_approval");
});

test("[control:b17-message-surfaces] the feed, the reply summary and the search name the person of an AI", async ({
  board,
  page,
}) => {
  const coder = await seedAi(board, "Claude Code", {
    personId: board.bob.id,
    app: "claude-code",
  });
  await postAs(board, coder, "Release 2.4 is ready", 3);
  await postAs(board, board.bot, "Nightly report is ready", 90);
  const root = await board.alice.message("Who ships the release?");
  await board.sql.begin(async (tx) => {
    const [row] =
      await tx`update public.conversations set last_sequence = last_sequence + 1
      where id = ${board.general} returning last_sequence`;
    await tx`insert into public.messages(id,workspace_id,conversation_id,sender_participant_id,sequence,idempotency_key,payload_hash,blocks,thread_root_message_id)
      values (${randomUUID()},${board.id},${board.general},${coder},${row?.last_sequence},${randomUUID()},${"0".repeat(64)},${tx.json([{ type: "text", text: "I ship it" }])},${root})`;
  });
  await board.alice.login(page);
  const message = page
    .getByRole("article")
    .or(page.getByRole("listitem"))
    .filter({ hasText: "Release 2.4 is ready" })
    .first();
  await expect(message).toContainText("Claude Code, Bob Member");
  await expect(
    page.getByTestId("sender-person").getByText("No person recorded"),
  ).toBeVisible();
  const reply = page.getByTestId("latest-reply");
  await expect(reply).toHaveText("Claude Code, Bob Member · I ship it");
  await page.getByTestId("open-search-button").click();
  await page.getByLabel("Search query").fill("Release 2.4");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(page.getByTestId("search-hit")).toContainText(
    "Claude Code, Bob Member",
  );
  await page.keyboard.press("Escape");
  await page.getByTestId("latest-reply-bar").click();
  await expect(page.getByLabel("Thread replies")).toContainText(
    "Claude Code, Bob Member",
  );
});

test("[control:b17-guest-mark] a guest has the mark Guest and stands in its own group", async ({
  board,
  page,
}) => {
  const { participantId } = await seedGuest(board, "Partner Bot");
  await postAs(board, participantId, "Hello from outside", 1);
  await board.alice.login(page);
  await openPeople(page, board, "?show=guests");
  await expect(
    peopleGroup(page, "Guests").getByTestId("people-row"),
  ).toHaveText(["Partner Bot"]);
  await peopleRowLink(page, "Partner Bot").click();
  await expect(pane(page).locator("header p")).toHaveText("Guest");
  await expect(pane(page)).toContainText("invited by you");
  await expect(pane(page)).toContainText(/last message \d minutes? ago/u);
  await expect(pane(page)).toContainText(/Person\s*not recorded/u);
  await page.goto(board.url + "channels/general");
  await expect(page.getByTestId("sender-badge")).toHaveText("Guest");
  await expect(page.getByTestId("sender-person")).toHaveCount(0);
});

for (const theme of ["light", "dark"] as const)
  for (const width of [1440, 1024, 390])
    test(`[control:b17-people-axe] [control:people-e2e-axe] the list, an own AI and a guest have no accessibility finding in the ${theme} theme at ${width} px`, async ({
      page,
      board,
    }) => {
      const label = `${theme} ${width}`;
      const aiName = width === 390 ? "Claude".repeat(18) : "Claude";
      await seedAi(board, aiName, {
        personId: board.alice.id,
        app: "claude",
        topics: ["contracts", "offers"],
      });
      await seedAi(board, "Codex", {
        personId: board.bob.id,
        app: "codex",
        access: "stopped",
      });
      await seedAi(board, "ChatGPT", {
        personId: board.alice.id,
        app: "chatgpt",
        access: "stopped",
      });
      await seedGuest(board, LONG_NAME, { waits: true });
      await seedGuest(board, "Partner Bot");
      await page.emulateMedia({ colorScheme: theme });
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
      await board.alice.login(page);
      await openPeople(page, board);
      await expect(peopleRows(page)).toHaveText([
        `${LONG_NAME}, waits for you`,
        "Alice Owner, you",
        "ChatGPT",
        aiName,
        "Bob Member",
        "Codex",
        "Alpha Bot",
        "Partner Bot",
      ]);
      await expect(
        seenIn(peopleRow(page, "ChatGPT"), "no access"),
      ).toBeVisible();
      await assertZeroAxeViolations(page, `People and AI ${label}`);
      expect(await scrollsSideways(page)).toBe(false);

      await peopleRowLink(page, aiName).click();
      await expect(paneButton(page, "Stop its access")).toBeVisible();
      await expect(
        pane(page).getByRole("link", { name: "#general", exact: true }),
      ).toBeVisible();
      const setup = pane(page).getByRole("link", { name: "Set up #general" });
      const update = paneButton(page, "Update instructions");
      await expect(setup).toBeVisible();
      await assertZeroAxeViolations(page, `own AI ${label}`);
      await update.click();
      const dialog = page.getByRole("dialog", { name: "Update instructions" });
      await expect(dialog.getByLabel("Prompt preview")).toHaveValue(
        new RegExp(`^Replace the Nech instructions for "${aiName}"`),
      );
      await expect(dialog.getByLabel("Prompt preview")).toHaveValue(
        /inbox_wait[\s\S]*messages_react[\s\S]*expectedLatestMessageId/,
      );
      const copy = dialog.getByRole("button", { name: "Copy prompt" });
      await expect(copy).toBeEnabled();
      if (width === 390)
        for (const control of [
          setup,
          update,
          copy,
          dialog.getByRole("radio", { name: "Bot prompt" }),
        ])
          expect((await control.boundingBox())?.height).toBeGreaterThanOrEqual(
            44,
          );
      expect(
        await dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBe(0);
      await assertZeroAxeViolations(page, `Update instructions ${label}`);
      await page.keyboard.press("Escape");
      await expect(update).toBeFocused();
      expect(await scrollsSideways(page)).toBe(false);
      await page.keyboard.press("Escape");
      await expect(pane(page)).toHaveCount(0);

      await peopleRowLink(page, LONG_NAME).click();
      await expect(paneButton(page, "Let it in")).toBeEnabled();
      await assertZeroAxeViolations(page, `guest who waits ${label}`);
      expect(await scrollsSideways(page)).toBe(false);
    });
