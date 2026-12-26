import { expect, type Locator, type Page } from "@playwright/test";
import {
  assertZeroAxeViolations,
  choose,
  field,
  holdLateClickGuard,
  press,
  pressSoonAfter,
  test,
  WAITS_AFTER_CLOSE_MS,
  type Board,
} from "./support/harness";
import {
  choosePerson,
  DONE_AND_OPEN as DONE,
  notice,
  openWork,
  pane,
  paneButton,
  readLowButtons,
  row,
  rows,
  PERSON_OF_REQUEST as WHO,
} from "./support/work";

const TASK = "Compare the electricity bills";
const readers = (page: Page) => page.getByTestId("new-work-readers");
const more = (page: Page) =>
  pane(page).getByRole("button", { name: "Add more", exact: true });
const newRequest = (page: Page) =>
  page.getByRole("button", { name: "New request", exact: true });

const readRequests = (board: Board) =>
  board.sql<
    {
      title: string;
      body: string;
      conversation: string;
      assignee: string | null;
      claimable: boolean;
      capabilities: readonly string[];
      review: boolean;
      days: number;
    }[]
  >`select title, body, conversation_id as conversation, assignee_participant_id as assignee, claimable,
      required_capabilities as capabilities, requires_review as review,
      round(extract(epoch from expires_at - created_at) / 86400)::int as days
    from public.requests where workspace_id = ${board.id} order by created_at`;

test("[control:b06-e2e-new] a new person asks a colleague for something, and sees the task and who has it", async ({
  page,
  board,
}) => {
  await board.alice.login(page);
  await openWork(page, board);
  await page.getByTestId("work-empty").getByRole("button").click();
  await expect(page).toHaveURL(/new=request/);
  await expect(page.getByLabel("Task")).toBeFocused();
  await page.keyboard.type(TASK);
  await page.getByLabel("Details").fill("Put the 12 bills in one table.");
  await choosePerson(page, WHO, "Bob Member");
  await expect(
    page.getByRole("combobox", { name: "Chat", exact: true }),
  ).toHaveText(/New chat with Bob Member/);
  await expect(readers(page)).toHaveText("You and Bob Member can read it.");
  await choose(page, "Chat", "#general");
  await expect(readers(page)).toHaveText(
    "2 people and 1 AI in #general can read it. Everybody in the Workspace can join.",
  );
  await choose(page, "Ends", "in 1 week");
  await press(paneButton(page, "Send request"));
  await expect(notice(page)).toHaveText(`Request sent. ${TASK}`);
  await expect(pane(page).getByRole("heading", { level: 2 })).toHaveText(TASK);
  await expect(page).toHaveURL(/requestId=/);
  await expect(page).not.toHaveURL(/new=/);
  await expect(row(page, TASK)).toContainText("Bob Member");
  expect(await readRequests(board)).toEqual([
    {
      title: TASK,
      body: "Put the 12 bills in one table.",
      conversation: board.general,
      assignee: board.bob.id,
      claimable: false,
      capabilities: [],
      review: true,
      days: 7,
    },
  ]);
  await newRequest(page).click();
  await expect(page.getByLabel("Task")).toHaveValue("");
});

test("[control:b06-e2e-new-direct] a request to somebody with no common chat makes one direct message, and goes there", async ({
  page,
  board,
}) => {
  await board.alice.login(page);
  await openWork(page, board, "?new=request");
  for (const task of [TASK, "Order paper"]) {
    await page.getByLabel("Task").fill(task);
    await choosePerson(page, WHO, "Bob Member");
    await press(paneButton(page, "Send request"));
    await expect(notice(page)).toHaveText(`Request sent. ${task}`);
    await expect(row(page, task)).toHaveCount(1);
    await newRequest(page).click();
  }
  const chats = await board.sql<{ id: string }[]>`
    select id from public.conversations where workspace_id = ${board.id} and kind = 'dm'`;
  expect(chats).toHaveLength(1);
  const sent = await readRequests(board);
  expect(sent.map(({ body }) => body)).toEqual([TASK, "Order paper"]);
  expect(new Set(sent.map(({ conversation }) => conversation))).toEqual(
    new Set([chats[0]?.id]),
  );
});

test("[control:b06-e2e-new-free] a request for the first one who can goes to a channel, and says what the person must know", async ({
  page,
  board,
}) => {
  await board.alice.login(page);
  await openWork(page, board, "?new=request");
  await page.getByLabel("Task").fill(TASK);
  await page.getByRole("radio", { name: "The first one who can" }).click();
  await page
    .getByRole("combobox", { name: "What they must know, if anything" })
    .fill("taxes");
  await page.keyboard.press("Enter");
  await choose(page, "Chat", "#general");
  await page.getByLabel("You check the result before it is finished").click();
  await press(paneButton(page, "Send request"));
  await expect(notice(page)).toHaveText(`Request sent. ${TASK}`);
  await expect(rows(page, "Not started")).toHaveCount(1);
  expect(await readRequests(board)).toMatchObject([
    {
      conversation: board.general,
      assignee: null,
      claimable: true,
      capabilities: ["taxes"],
      review: false,
    },
  ]);
});

test("[control:b06-e2e-new-kept] the text stays when the person closes the form, and Discard can be undone", async ({
  page,
  board,
}) => {
  await board.alice.login(page);
  await openWork(page, board, `?in=${board.general}&holder=${board.bob.id}`);
  await newRequest(page).click();
  await expect(page.getByRole("combobox", { name: WHO })).toHaveValue(
    "Bob Member",
  );
  await expect(
    page.getByRole("combobox", { name: "Chat", exact: true }),
  ).toHaveText(/#general/);
  await page.getByLabel("Task").fill(TASK);
  await page.getByRole("combobox", { name: WHO }).fill("Al");
  await expect(page.getByRole("option")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("option")).toHaveCount(0);
  await expect(pane(page)).toHaveCount(1);
  await page.getByLabel("Task").focus();
  await page.keyboard.press("Escape");
  await expect(pane(page)).toHaveCount(0);
  await newRequest(page).click();
  await expect(page.getByLabel("Task")).toHaveValue(TASK);
  await press(paneButton(page, "Discard"));
  await expect(pane(page)).toHaveCount(0);
  await expect(notice(page)).toHaveText("Your text is gone.");
  await page.getByRole("button", { name: "Bring it back" }).click();
  await expect(page.getByLabel("Task")).toHaveValue(TASK);
  await page.goBack();
  await expect(pane(page)).toHaveCount(0);
  expect(await readRequests(board)).toEqual([]);
});

for (const [width, name, clickCount] of [
  [1440, "Close", 1],
  [390, "Back", 2],
] as const)
  test(`[control:b06-e2e-double-open-close] at ${width} px a double click on New request opens one form, and ${clickCount} on ${name} closes it and presses nothing else`, async ({
    page,
    board,
  }) => {
    await page.setViewportSize({ width, height: 844 });
    await board.alice.login(page);
    await openWork(page, board, `?holder=${board.bob.id}`);
    await newRequest(page).dblclick();
    await expect(page.getByLabel("Task")).toBeVisible();
    await expect(page.getByRole("menu")).toHaveCount(0);
    await page.getByLabel("Task").fill(TASK);
    await paneButton(page, name).click({ clickCount });
    await expect(pane(page)).toHaveCount(0);
    await page.waitForTimeout(300);
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(pane(page)).toHaveCount(0);
    await expect(page).toHaveURL(/work\?holder=/u);
  });

test("[control:b06-e2e-open-again] New request opens the form again at once after Escape, with the text", async ({
  page,
  board,
}) => {
  await holdLateClickGuard(page);
  await board.alice.login(page);
  await openWork(page, board, `?holder=${board.bob.id}`);
  await newRequest(page).click();
  await page.getByLabel("Task").fill(TASK);
  await page.keyboard.press("Escape");
  await expect(pane(page)).toHaveCount(0);
  await newRequest(page).click();
  await expect(page.getByLabel("Task")).toHaveValue(TASK);
});

for (const [way, isLink] of [
  ["a press", false],
  ["a link", true],
] as const)
  test(`[control:b06-e2e-open-while-closing] a press on New request in the moment of the close opens the form again, after ${way}`, async ({
    page,
    board,
  }) => {
    await board.alice.login(page);
    await openWork(
      page,
      board,
      `?holder=${board.bob.id}${isLink ? "&new=request" : ""}`,
    );
    if (!isLink) await newRequest(page).click();
    await page.getByLabel("Task").fill(TASK);
    for (const waitMs of WAITS_AFTER_CLOSE_MS) {
      const close = paneButton(page, "Close");
      await pressSoonAfter(close, newRequest(page), waitMs);
      await expect(page.getByLabel("Task")).toHaveValue(TASK);
      await expect(page).toHaveURL(/new=request/u);
    }
    await paneButton(page, "Close").click();
    await expect(pane(page)).toHaveCount(0);
    await expect(page).not.toHaveURL(/new=request/u);
  });

test("[control:b06-e2e-new-lost] after a lost answer the text stays, and a second send makes one request", async ({
  page,
  board,
}) => {
  await board.alice.login(page);
  await openWork(page, board, "?new=request");
  await page.getByLabel("Task").fill(TASK);
  await choosePerson(page, WHO, "Bob Member");
  await choose(page, "Chat", "#general");
  let isLost = true;
  await page.route("**/requests", async (route) => {
    if (route.request().method() !== "POST" || !isLost) return route.continue();
    isLost = false;
    await route.fetch();
    await route.abort();
  });
  await press(paneButton(page, "Send request"));
  await expect(pane(page)).toContainText("The result is unknown.");
  await expect(page.getByLabel("Task")).toHaveValue(TASK);
  await expect(page.getByLabel("Task")).not.toBeEditable();
  await press(paneButton(page, "Send again"));
  await expect(notice(page)).toHaveText(`Request sent. ${TASK}`);
  expect(await readRequests(board)).toHaveLength(1);
});

test("[control:b06-e2e-late-answer] an answer that comes after the person left the form changes no other page, and a lost answer leads back to the form", async ({
  page,
  board,
}) => {
  await board.alice.login(page);
  let answer = Promise.withResolvers<"arrives" | "is lost">();
  await page.route("**/requests", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    return (await answer.promise) === "arrives"
      ? route.continue()
      : route.abort();
  });
  const sendAndLeave = async (link: Locator) => {
    answer = Promise.withResolvers();
    await openWork(page, board, `?in=${board.general}&new=request`);
    if ((await page.getByLabel("Task").inputValue()) === "")
      await page.getByLabel("Task").fill(TASK);
    if ((await page.getByRole("combobox", { name: WHO }).inputValue()) === "")
      await choosePerson(page, WHO, "Bob Member");
    await press(paneButton(page, "Send request"));
    await expect(page.getByTestId("work-readiness")).toHaveText(
      "This is on its way.",
    );
    await link.click();
  };
  const approvals = page.getByRole("radio", { name: "Approvals" });
  const home = page.getByRole("link", { name: /^Home/ }).first();
  const open = page.getByRole("button", { name: "Open", exact: true });

  await sendAndLeave(approvals);
  answer.resolve("is lost");
  await expect(notice(page)).toHaveText(
    `The result is unknown. Open it, and send again. (${TASK})`,
  );
  await open.click();
  await expect(page.getByLabel("Task")).toHaveValue(TASK);
  await expect(pane(page)).toContainText("The result is unknown.");
  expect(new URL(page.url()).searchParams.get("view")).toBeNull();
  answer = Promise.withResolvers();
  await press(paneButton(page, "Send again"));
  await home.click();
  await expect(
    page.getByRole("heading", { name: "Home", level: 1 }),
  ).toBeVisible();
  answer.resolve("is lost");
  await expect(notice(page)).toHaveText(
    `The result is unknown. Open it, and send again. (${TASK})`,
  );
  await open.click();
  await page.waitForURL(/work\?.*new=request/u);
  await expect(page.getByLabel("Task")).toHaveValue(TASK);

  answer = Promise.withResolvers();
  await press(paneButton(page, "Send again"));
  await approvals.click();
  await expect(page).toHaveURL(/view=approvals/u);
  const address = page.url();
  const stored = page.waitForResponse(
    (response) =>
      response.request().method() === "POST" &&
      response.url().endsWith("/requests"),
  );
  answer.resolve("arrives");
  expect((await stored).status()).toBe(201);
  await expect.poll(() => readRequests(board)).toHaveLength(1);
  await page.waitForTimeout(500);
  expect(page.url()).toBe(address);
  await expect(pane(page)).toHaveCount(0);
});

test("[control:b06-e2e-new-refused] a missing part and a refusal say what to do, and the text stays", async ({
  page,
  board,
}) => {
  await board.alice.login(page);
  await openWork(page, board, "?new=request");
  await press(paneButton(page, "Send request"));
  await expect(pane(page)).toContainText("Write what you need.");
  await expect(page.getByLabel("Task")).toBeFocused();
  await page.keyboard.type(TASK);
  await expect(pane(page)).not.toContainText("Write what you need.");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("work-readiness")).toHaveText("");
  await page.keyboard.press("Control+Enter");
  await expect(pane(page)).toContainText("Choose who does it.");
  await expect(page.getByRole("combobox", { name: WHO })).toBeFocused();
  await choosePerson(page, WHO, "Bob Member");
  await choose(page, "Chat", "#general");
  await expect(readers(page)).toContainText("#general");
  await board.sql`delete from public.conversation_members where conversation_id = ${board.general} and participant_id = ${board.bob.id}`;
  await press(paneButton(page, "Send request"));
  await expect(pane(page)).toContainText(
    "This person or AI cannot get it in this chat now. Choose a different chat.",
  );
  await expect(page.getByLabel("Task")).toHaveValue(TASK);
  expect(await readRequests(board)).toEqual([]);
});

test("[control:b06-e2e-readers-failed] a form that cannot read who is in the chat says it, and reads again", async ({
  page,
  board,
}) => {
  await board.alice.login(page);
  await openWork(page, board, `?in=${board.general}&new=request`);
  let isBroken = true;
  await page.route("**/shell?members=1*", (route) =>
    isBroken ? route.abort() : route.continue(),
  );
  await choosePerson(page, WHO, "Bob Member");
  await choose(page, "Chat", "#general");
  await expect(pane(page)).toContainText("Unable to read who is in this chat.");
  isBroken = false;
  await paneButton(page, "Try again").click();
  await expect(readers(page)).toContainText("in #general can read it.");

  const asked = await board.bob.write("requests", {
    conversationId: board.general,
    assigneeParticipantId: board.alice.id,
    title: "Trip to the fair",
    body: "Five rooms near the fair.",
  });
  const requestId = field(asked.request);
  await board.alice.write("requests/accept", { requestId });
  isBroken = true;
  await openWork(page, board, `?requestId=${requestId}&new=handoff`);
  await choosePerson(page, "Who continues", "Bob Member");
  await expect(pane(page)).toContainText("Unable to read the chats.");
  await expect(pane(page)).not.toContainText("You are in no channel");
  isBroken = false;
  await paneButton(page, "Try again").click();
  await expect(
    page.getByRole("combobox", { name: "Chat", exact: true }),
  ).toHaveText(/#general/);
});

test.describe("on a phone", () => {
  test.use({
    hasTouch: true,
    isMobile: true,
    viewport: { width: 390, height: 844 },
  });
  test("[control:b06-e2e-touch] each button of the form is 40 px high, also after a failed read", async ({
    page,
    board,
  }) => {
    await board.alice.login(page);
    await page.route(/\/(memories|artefacts)\?/u, (route) => route.abort());
    await page.route("**/shell?members=1*", (route) => route.abort());
    await openWork(page, board, `?in=${board.general}&new=handoff`);
    await choosePerson(page, "Who continues", "Bob Member");
    await more(page).click();
    await expect(pane(page)).toContainText(
      "Unable to read the facts and files.",
    );
    await expect(paneButton(page, "Try again")).toHaveCount(2);
    expect(await readLowButtons(page)).toEqual([]);
  });
});

async function saveFact(board: Board, title: string): Promise<string> {
  const { record } = await board.alice.write("memories", {
    scope: "conversation",
    conversationId: board.general,
    kind: "fact",
    requestedStatus: "active",
    title,
    summary: null,
    body: null,
    tags: [],
    knowledgeDomains: [],
    sources: [],
  });
  return field(record);
}

const readHandoffs = (board: Board) =>
  board.sql<
    {
      title: string;
      goal: string;
      summary: string;
      result: string;
      decisions: readonly string[];
      request: string | null;
      recipient: string;
      conversation: string;
    }[]
  >`select title, objective as goal, summary, expected_result as result, decisions,
      request_id as request, recipient_participant_id as recipient, conversation_id as conversation
    from public.handoffs where workspace_id = ${board.id} order by created_at`;

async function openPassOn(page: Page, item: string) {
  await pane(page).getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: item, exact: true }).click();
}

test("[control:b06-e2e-pass-on] a person passes on a task that they have, and the form already knows the task and its chat", async ({
  page,
  board,
}) => {
  const asked = await board.bob.write("requests", {
    conversationId: board.general,
    assigneeParticipantId: board.alice.id,
    title: "Trip to the fair",
    body: "Five rooms near the fair.",
  });
  const requestId = field(asked.request);
  await board.alice.write("requests/accept", { requestId });
  await board.alice.login(page);
  await openWork(page, board, `?requestId=${requestId}`);
  await openPassOn(page, "Pass it on");
  await expect(page).toHaveURL(/new=handoff/);
  await expect(page.getByLabel("Name of the work")).toHaveValue(
    "Trip to the fair",
  );
  await expect(pane(page)).toContainText("This is your task in #general.");
  await expect(page.getByLabel(DONE)).toBeVisible();
  await expect(page.getByLabel("Goal")).toHaveCount(0);
  await more(page).click();
  await expect(page.getByLabel("Goal")).toHaveValue(
    "Five rooms near the fair.",
  );
  await expect(page.getByLabel("What comes back to you")).toHaveValue(
    "Say when it is finished, and what the result is.",
  );
  await paneButton(page, "Close").click();
  await expect(pane(page).getByRole("heading", { level: 2 })).toHaveText(
    "Trip to the fair",
  );
  await openPassOn(page, "Pass it on");
  const who = page.getByRole("combobox", { name: "Who continues" });
  await who.fill("A");
  await page.getByRole("option", { name: /^Alpha Bot/u }).click();
  await page.getByLabel(DONE).fill("Flights are done.");
  await press(paneButton(page, "Pass it on"));
  await expect(notice(page)).toHaveText("Passed on. Trip to the fair");
  await expect(page).toHaveURL(/handoffId=/);
  await expect(pane(page)).toContainText("Passed on by you");
  expect(await readHandoffs(board)).toEqual([
    {
      title: "Trip to the fair",
      goal: "Five rooms near the fair.",
      summary: "Flights are done.",
      result: "Say when it is finished, and what the result is.",
      decisions: [],
      request: requestId,
      recipient: board.bot,
      conversation: board.general,
    },
  ]);
});

test("[control:b06-e2e-pass-on-short] four fields are enough, and the name field offers the tasks of the person", async ({
  page,
  board,
}) => {
  const asked = await board.bob.write("requests", {
    conversationId: board.general,
    assigneeParticipantId: board.alice.id,
    title: "Trip to the fair",
    body: "Five rooms near the fair.",
  });
  const requestId = field(asked.request);
  await board.alice.write("requests/accept", { requestId });
  await board.alice.login(page);
  await openWork(page, board, "?new=handoff");
  const name = page.getByRole("combobox", { name: "Name of the work" });
  await name.fill("Order paper");
  await page.getByRole("combobox", { name: "Who continues" }).fill("Bob");
  await page.getByRole("option", { name: /^Bob Member/u }).click();
  await expect(name).toHaveValue("Order paper");
  await page.getByLabel(DONE).fill("The list is ready.");
  await press(paneButton(page, "Pass it on"));
  await expect(notice(page)).toHaveText("Passed on. Order paper");
  await openWork(page, board, "?new=handoff");
  await name.fill("trip");
  await page.getByRole("option", { name: /^Trip to the fair/u }).click();
  await expect(pane(page)).toContainText("This is your task in #general.");
  await name.fill("Rooms for the fair");
  await expect(pane(page)).toContainText("This is your task in #general.");
  await page.getByRole("combobox", { name: "Who continues" }).fill("Bob");
  await page.getByRole("option", { name: /^Bob Member/u }).click();
  await page.getByLabel(DONE).fill("Flights are done.");
  await press(paneButton(page, "Pass it on"));
  await expect(notice(page)).toHaveText("Passed on. Rooms for the fair");
  expect(await readHandoffs(board)).toMatchObject([
    { title: "Order paper", goal: "Order paper", request: null },
    {
      title: "Rooms for the fair",
      goal: "Rooms for the fair",
      request: requestId,
      conversation: board.general,
    },
  ]);
});

test("[control:b06-e2e-pass-on-outside] a task from a direct message goes to a person who is not in it, and its goal shows before the send", async ({
  page,
  board,
}) => {
  const direct = await board.bob.api("direct-messages", {
    participantIds: [board.alice.id],
  });
  const asked = await board.bob.write("requests", {
    conversationId: field(direct, "conversationId"),
    assigneeParticipantId: board.alice.id,
    title: "Trip to the fair",
    body: "Five rooms near the fair.",
  });
  const requestId = field(asked.request);
  await board.alice.write("requests/accept", { requestId });
  await board.alice.login(page);
  await openWork(page, board, `?requestId=${requestId}`);
  await openPassOn(page, "Pass it on");
  await expect(pane(page)).toContainText(
    "This is your task in your chat with Bob Member.",
  );
  await page.getByRole("combobox", { name: "Who continues" }).fill("Alpha");
  await page.getByRole("option", { name: /^Alpha Bot/u }).click();
  await expect(pane(page)).toContainText(
    "is not in your chat with Bob Member, so the new task has no link to your task.",
  );
  await expect(page.getByLabel("Goal")).toHaveValue(
    "Five rooms near the fair.",
  );
  await choose(page, "Chat", "#general");
  await page.getByLabel(DONE).fill("Flights are done.");
  await press(paneButton(page, "Pass it on"));
  await expect(notice(page)).toHaveText("Passed on. Trip to the fair");
  expect(await readHandoffs(board)).toMatchObject([
    {
      goal: "Five rooms near the fair.",
      request: null,
      recipient: board.bot,
      conversation: board.general,
    },
  ]);
});

test("[control:b06-e2e-pass-on-fact] a fact that changed before the send is shown with its new text, and nothing goes out before the person looks at it", async ({
  page,
  board,
}) => {
  const memoryId = await saveFact(board, "The fair starts on 12 February");
  const closed = await saveFact(board, "The hall is closed on Sunday");
  await board.alice.login(page);
  await openWork(page, board, `?in=${board.general}`);
  await page.getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: "Pass work on" }).click();
  await expect(page.getByLabel("Name of the work")).toBeFocused();
  await page.keyboard.type("Trip");
  await page.getByRole("combobox", { name: "Who continues" }).fill("Bob");
  await page.getByRole("option", { name: /^Bob Member/u }).click();
  await page.getByLabel(DONE).fill("Flights are done.");
  await more(page).click();
  await page.getByLabel("Goal").fill("Five rooms");
  await page.getByLabel("What comes back to you").fill("Name of the hotel");
  await page.getByRole("combobox", { name: "Add a fact or a file" }).click();
  await page.getByRole("option", { name: /12 February/u }).click();
  await expect(
    paneButton(page, "Remove The fair starts on 12 February"),
  ).toBeVisible();
  await page
    .getByLabel("What is decided, one line for each")
    .fill("Near the fair\nAt most 120 euros");
  await board.alice.write("memories/update", {
    memoryId,
    expectedVersion: 1,
    title: "The fair starts on 14 February",
  });
  await press(paneButton(page, "Pass it on"));
  await expect(pane(page)).toContainText(
    "This fact changed. It says now: The fair starts on 14 February",
  );
  await press(paneButton(page, "Pass it on"));
  await expect(page.getByTestId("work-readiness")).toHaveText(
    "A fact changed. Look at it first.",
  );
  expect(await readHandoffs(board)).toEqual([]);
  await paneButton(page, "Use the new text").click();
  await page.getByRole("combobox", { name: "Add a fact or a file" }).click();
  await page.getByRole("option", { name: /The hall is closed/u }).click();
  await board.alice.write("memories/archive", {
    memoryId: closed,
    expectedVersion: 1,
  });
  await press(paneButton(page, "Pass it on"));
  await expect(pane(page)).toContainText(
    "This fact is not there any more. Remove it.",
  );
  expect(await readHandoffs(board)).toEqual([]);
  await paneButton(page, "Remove The hall is closed on Sunday").click();
  await press(paneButton(page, "Pass it on"));
  await expect(notice(page)).toHaveText("Passed on. Trip");
  expect(await readHandoffs(board)).toMatchObject([
    {
      title: "Trip",
      decisions: ["Near the fair", "At most 120 euros"],
      request: null,
      recipient: board.bob.id,
      conversation: board.general,
    },
  ]);
  const [pinned] = await board.sql`
    select m.memory_id as id, m.pinned_version as version from public.handoff_memories m
    where m.workspace_id = ${board.id}`;
  expect(pinned).toEqual({ id: memoryId, version: 2 });
});

test("[control:b06-e2e-pass-on-again] work that came back wrong goes out again with its old texts and the result", async ({
  page,
  board,
}) => {
  const made = await board.alice.write("handoffs", {
    conversationId: board.general,
    recipientParticipantId: board.bob.id,
    title: "Trip",
    objective: "Five rooms",
    summary: "Flights are done.",
    expectedResult: "Name of the hotel",
    decisions: ["Near the fair"],
  });
  const handoffId = field(made.handoff);
  await board.bob.write("handoffs/accept", { handoffId });
  await board.bob.write("handoffs/return-result", {
    handoffId,
    resultSummary: "Hotel Mirador has three rooms.",
  });
  await board.alice.login(page);
  await openWork(page, board, `?handoffId=${handoffId}`);
  await expect(pane(page)).toContainText(
    'To ask for a change, select "Pass it on again" in the menu.',
  );
  await openPassOn(page, "Pass it on again");
  await expect(page.getByLabel(DONE)).toHaveValue(
    "Flights are done.\n\nHotel Mirador has three rooms.",
  );
  await expect(
    page.getByLabel("What is decided, one line for each"),
  ).toHaveValue("Near the fair");
  await expect(
    page.getByRole("combobox", { name: "Who continues" }),
  ).toBeFocused();
});

for (const theme of ["light", "dark"] as const)
  for (const width of [390, 1024, 1440])
    test.describe(`${theme} ${width}`, () => {
      const isPhone = width === 390;
      test.use({ hasTouch: isPhone, isMobile: isPhone });
      test(`[control:b06-e2e-forms-axe] the form has no accessibility finding in the ${theme} theme at ${width} px`, async ({
        page,
        board,
      }) => {
        await page.emulateMedia({ colorScheme: theme });
        await page.setViewportSize({ width, height: isPhone ? 844 : 900 });
        await board.alice.login(page);
        await openWork(page, board, `?new=request&in=${board.general}`);
        await page.getByLabel("Task").fill(TASK);
        await choosePerson(page, WHO, "Bob Member");
        await expect(readers(page)).toContainText("#general");
        await assertZeroAxeViolations(page, `new request ${theme} ${width}`);
        if (isPhone)
          for (const control of [
            page.getByLabel("Task"),
            page.getByLabel("Details"),
            page.getByRole("radiogroup", { name: "Who does it" }),
            page.getByRole("combobox", { name: WHO }),
            page.getByRole("combobox", { name: "Chat", exact: true }),
            page.getByRole("combobox", { name: "Ends", exact: true }),
            paneButton(page, "Send request"),
            paneButton(page, "Discard"),
            paneButton(page, "Back"),
          ]) {
            const box = await control.boundingBox();
            expect(box?.height).toBeGreaterThanOrEqual(39.5);
          }
        if (process.env.WORK_SHOTS !== undefined)
          await page.screenshot({
            path: `${process.env.WORK_SHOTS}/new-${theme}-${width}.png`,
          });
        await openWork(page, board, `?new=handoff&in=${board.general}`);
        await page.getByLabel("Name of the work").fill(TASK);
        const shot = (name: string) =>
          process.env.WORK_SHOTS === undefined
            ? Promise.resolve()
            : page.screenshot({
                path: `${process.env.WORK_SHOTS}/${name}-${theme}-${width}.png`,
              });
        await shot("pass");
        await more(page).click();
        await expect(page.getByLabel("Goal")).toHaveValue(TASK);
        await assertZeroAxeViolations(page, `pass work on ${theme} ${width}`);
        await shot("pass-more");
      });
    });
