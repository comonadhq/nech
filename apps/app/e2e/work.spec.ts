import { randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import {
  assertZeroAxeViolations,
  choose,
  field,
  press,
  requestApproval,
  test,
  type Board,
} from "./support/harness";
import {
  group,
  notice,
  openWork,
  pane,
  paneButton,
  readLowButtons,
  row,
  rows,
} from "./support/work";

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
    requiresReview: true,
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

for (const query of ["", "?view=board", "?view=approvals"])
  test(`[control:b06-e2e-nav-mark] the navigation marks Work on work${query}, also after a reload and beside an open item`, async ({
    page,
    board,
  }) => {
    await seedWork(board);
    await requestApproval(board, {
      action: "publish",
      consequences: "Public release",
      reason: "Review draft",
      parameters: {},
    });
    await board.alice.login(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await openWork(page, board, query);
    const marked = page
      .getByRole("navigation", { name: "Workspace navigation" })
      .locator("[aria-current=page]");
    await expect(marked).toHaveText(["Work"]);
    await page.getByTestId("work-row").first().click();
    await expect(pane(page)).toBeVisible();
    await expect(marked).toHaveText(["Work"]);
    await page.reload();
    await expect(pane(page)).toBeVisible();
    await expect(marked).toHaveText(["Work"]);
    const filter = page.getByRole("button", { name: "Filter", exact: true });
    await expect(filter).toBeVisible();
    expect(
      await filter.evaluate(
        (button) => button.scrollWidth <= button.clientWidth,
      ),
    ).toBe(true);
  });

test("[control:b06-e2e-titles] the list, the board and the open task show a removed title in words, and a hidden character as its number", async ({
  page,
  board,
}) => {
  const { van } = await seedWork(board);
  await askFor(board, "bob", "Lamp\u202E above bench four");
  const [origin] = await board.sql`
    select id from public.messages where request_id = ${van} and kind = 'request' order by sequence limit 1`;
  await board.alice.api(`messages/${origin?.id}/redact`, {
    messageId: origin?.id,
    reason: "confidential",
  });
  await board.alice.login(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const query of ["", "?view=board"]) {
    await openWork(page, board, query);
    await expect(row(page, "Removed by an admin")).toHaveCount(1);
    await expect(row(page, "Lamp[U+202E] above bench four")).toHaveCount(1);
  }
  await row(page, "Removed by an admin").getByTestId("work-row").click();
  await expect(pane(page).getByRole("heading", { level: 2 })).toHaveText(
    "Removed by an admin",
  );
  await expect(paneButton(page, "Accept work")).toBeEnabled();
  await expect(pane(page)).not.toContainText("[redacted]");
});

test("[control:b06-e2e-old-addresses] the old page of the requests, the old tab of a chat and the link in its header open the same place on Work, also after a sign-in", async ({
  page,
  board,
}) => {
  const { van } = await seedWork(board);
  const direct = field(
    await board.alice.api("direct-messages", {
      participantIds: [board.bob.id],
    }),
    "conversationId",
  );
  const readAddress = () =>
    Object.fromEntries(new URL(page.url()).searchParams);
  await page.goto(`${board.url}requests?requestId=${van}`);
  await page.getByLabel("Email").fill(board.alice.email);
  await page.getByLabel("Password").fill(board.alice.password);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.waitForURL(/\/work\?/u);
  expect(readAddress()).toEqual({ requestId: van });
  await expect(
    pane(page).getByRole("heading", { name: "Van for Tuesday" }),
  ).toBeVisible();
  for (const [old, chat] of [
    ["channels/general", board.general],
    [`dm/${direct}`, direct],
  ] as const) {
    await page.goto(`${board.url}${old}?view=tasks`);
    await page.waitForURL(/\/work\?/u);
    expect(readAddress()).toEqual({ in: chat });
  }
  await page.goto(`${board.url}channels/general`);
  await page
    .getByRole("main")
    .getByRole("link", { name: "Work", exact: true })
    .click();
  await page.waitForURL(/\/work\?/u);
  expect(readAddress()).toEqual({ in: board.general });
  await expect(page.getByTestId("work-row")).toHaveCount(4);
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

test("[control:b06-e2e-fits] the filter shows only the free tasks that fit the person, also on a phone", async ({
  page,
  board,
}) => {
  await seedWork(board);
  await board.bob.write("requests", {
    conversationId: board.general,
    claimable: true,
    requiredCapabilities: ["taxes"],
    title: "Tax form for December",
    body: "One page",
  });
  await board.alice.login(page);
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await openWork(page, board);
    await expect(page.getByTestId("work-row")).toHaveCount(5);
    await page.getByRole("button", { name: "Filter", exact: true }).click();
    await choose(page, "Free tasks", "Free, and it fits you (1)");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("work-row")).toHaveText([
      "Names for the spring sofa, not started",
    ]);
    await expect(
      page.getByRole("button", { name: "Remove the filter Fits you" }),
    ).toBeVisible();
  }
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

const steps = (page: Page) => page.getByTestId("work-steps").locator("li");

test("[control:b06-e2e-accept] a person reads a task, accepts it and sends the result, and the list shows each step at once", async ({
  page,
  board,
}) => {
  await seedWork(board);
  await board.alice.login(page);
  await openWork(page, board);
  await row(page, "Van for Tuesday").getByTestId("work-row").click();
  await expect(page).toHaveURL(/requestId=/);
  await expect(pane(page)).toContainText("Bob Member asked");
  await expect(pane(page)).toContainText("Please do this: Van for Tuesday");
  await expect(pane(page)).toContainText("Ends in 2 d");
  await expect(paneButton(page, "Decline")).toBeEnabled();
  await press(paneButton(page, "Accept work"));
  await expect(notice(page)).toHaveText("Accepted. Van for Tuesday");
  await expect(
    pane(page).getByRole("heading", { name: "Van for Tuesday" }),
  ).toBeFocused();
  await expect(rows(page, "Needs you")).toHaveCount(0);
  await expect(rows(page, "In progress")).toHaveCount(3);
  const result = page.getByLabel("Your result");
  await expect(result).toBeVisible();
  await press(paneButton(page, "Send result"));
  await expect(page.getByTestId("work-readiness")).toHaveText(
    'Write your text first, then select "Send result".',
  );
  await result.fill("The van is here at nine");
  await press(paneButton(page, "Send result"));
  await expect(notice(page)).toHaveText("Result sent. Van for Tuesday");
  await expect(rows(page, "Waits for other people")).toHaveText([
    "Van for Tuesday, waits for Bob Member",
  ]);
  await expect(pane(page)).toContainText("The van is here at nine");
  await expect(steps(page)).toContainText([
    "Bob Member asked for this",
    "You accepted",
    "You sent a result",
  ]);
  await page.goBack();
  await expect(pane(page)).toHaveCount(0);
  await expect(
    row(page, "Van for Tuesday").getByTestId("work-row"),
  ).toBeFocused();
});

test("[control:b06-e2e-send-back] a person who asked reads the result, and a send back needs to say what must change", async ({
  page,
  board,
}) => {
  const { trip } = await seedWork(board);
  await board.bob.write("requests/respond", {
    requestId: trip,
    text: "Hotel Mirador, five rooms",
  });
  await board.alice.login(page);
  await openWork(page, board, `?requestId=${trip}`);
  await expect(pane(page)).toContainText("You asked");
  await expect(pane(page)).toContainText("Hotel Mirador, five rooms");
  await expect(paneButton(page, "Accept result")).toBeVisible();
  await press(paneButton(page, "Send back"));
  const change = page.getByLabel("Say what must change");
  await expect(change).toBeFocused();
  await expect(paneButton(page, "Accept result")).toHaveCount(0);
  await press(paneButton(page, "Send back"));
  await expect(page.getByTestId("work-readiness")).toHaveText(
    'Write your text first, then select "Send back".',
  );
  await change.fill("Say the price too");
  await paneButton(page, "Go back").click();
  await expect(paneButton(page, "Accept result")).toBeVisible();
  await press(paneButton(page, "Send back"));
  await expect(change).toHaveValue("Say the price too");
  await press(paneButton(page, "Send back"));
  await expect(notice(page)).toHaveText("Sent back. Trip to the fair");
  await expect(pane(page)).toContainText("What must change");
  await expect(steps(page).last()).toContainText("You sent it back");
});

test("[control:b06-e2e-take] a person takes a free task, keeps it longer and gives it back", async ({
  page,
  board,
}) => {
  const { free } = await seedWork(board);
  await board.alice.login(page);
  await openWork(page, board, `?requestId=${free}`);
  await expect(pane(page)).toContainText("Nobody has it yet");
  await press(paneButton(page, "Take"));
  await expect(notice(page)).toHaveText(
    "You have it for one hour. Names for the spring sofa",
  );
  await expect(pane(page)).toContainText(/You have it for (59 min|1 h) more/);
  await expect(page.getByLabel("Your result")).toBeVisible();
  await press(paneButton(page, "Keep it"));
  await expect(notice(page)).toHaveText(
    "You have it for one more hour. Names for the spring sofa",
  );
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Give it back" }).click();
  await expect(
    page.getByLabel("Reason, if you want to give one"),
  ).toBeVisible();
  await press(paneButton(page, "Give it back"));
  await expect(notice(page)).toHaveText(
    "Given back. Names for the spring sofa",
  );
  await expect(pane(page)).toContainText("Nobody has it yet");
});

test("[control:b06-e2e-lost-answer] after a lost answer the text stays, and a second send stores one result", async ({
  page,
  board,
}) => {
  const { text } = await seedWork(board);
  await board.alice.login(page);
  await openWork(page, board, `?requestId=${text}`);
  await page.getByLabel("Your result").fill("60 words for the wall");
  const keys: unknown[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().includes(text))
      keys.push(request.postDataJSON().idempotencyKey);
  });
  await page.route(`**/requests/${text}`, async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    await route.abort();
  });
  await press(paneButton(page, "Send result"));
  await expect(pane(page)).toContainText("The result is unknown.");
  await expect(row(page, "Text for our stand")).toContainText(
    "The result is unknown. Open it, and send again.",
  );
  await expect(page.getByLabel("Your result")).toHaveValue(
    "60 words for the wall",
  );
  await page.unroute(`**/requests/${text}`);
  await press(paneButton(page, "Send again"));
  await expect(notice(page)).toHaveText("Result sent. Text for our stand");
  expect(keys).toHaveLength(2);
  expect(keys[1]).toBe(keys[0]);
  const [stored] =
    await board.sql`select count(*)::int as n from public.request_responses where request_id = ${text}`;
  expect(stored?.n).toBe(1);
});

test("[control:b06-e2e-many] with 1,000 tasks and an open one, 100 changes move no row, and one press shows them", async ({
  page,
  board,
}) => {
  test.setTimeout(120_000);
  const ids = Array.from({ length: 1_000 }, () => randomUUID());
  await board.sql`
    insert into public.requests (id, workspace_id, conversation_id, requester_participant_id, assignee_participant_id,
      title, body, requires_review, status, correlation_id, expires_at, transition_count, create_idempotency_key,
      create_payload_hash, created_at, updated_at, claimable, required_capabilities)
    select id, ${board.id}, ${board.general}, ${board.bob.id}, ${board.alice.id}, 'Task ' || n, 'Do it', true, 'requested',
      gen_random_uuid(), now() + interval '3 days', 1, 'many-' || n, repeat('0', 64), now() - n * interval '1 minute',
      now() - n * interval '1 minute', false, '{}'
    from unnest(${ids}::uuid[]) with ordinality as made(id, n)`;
  let reads = 0;
  page.on("request", (request) => {
    if (/\/work\?/u.test(request.url()) && request.url().includes("/api/"))
      reads += 1;
  });
  await board.alice.login(page);
  await openWork(page, board);
  await expect(
    page.getByRole("heading", { name: "Needs you 1000" }),
  ).toBeVisible();
  await expect(rows(page, "Needs you")).toHaveCount(50);
  const open = row(page, "Task 30");
  await open.getByTestId("work-row").click();
  await expect(paneButton(page, "Accept work")).toBeEnabled();
  const before = await open.boundingBox();
  const readsBefore = reads;
  for (let first = 0; first < 100; first += 20)
    await Promise.all(
      ids
        .slice(first, first + 20)
        .filter((_, place) => first + place !== 29)
        .map((requestId) => board.bob.write("requests/cancel", { requestId })),
    );
  await expect(rows(page, "Needs you").first()).toHaveText("Task 1, needs you");
  await expect(notice(page)).toHaveText("98 tasks changed.", {
    timeout: 30_000,
  });
  await expect(page.getByRole("button", { name: "901 need you" })).toBeVisible({
    timeout: 30_000,
  });
  expect(await open.boundingBox()).toEqual(before);
  await expect(rows(page, "Needs you")).toHaveCount(50);
  expect(reads - readsBefore).toBeLessThanOrEqual(8);
  await page.getByRole("button", { name: "Show", exact: true }).click();
  await expect(notice(page)).toHaveText("");
  await expect(rows(page, "Needs you").first()).toHaveText(
    "Task 30, needs you",
  );
  await expect(
    page.getByRole("heading", { name: "Needs you 901" }),
  ).toBeVisible();
});

test("[control:b06-e2e-news-elsewhere] when the answer is lost after the person left the page, the news leads back to the task", async ({
  page,
  board,
}) => {
  const { text } = await seedWork(board);
  await board.alice.login(page);
  await openWork(page, board, `?requestId=${text}`);
  await page.getByLabel("Your result").fill("60 words for the wall");
  let release = () => {};
  const isReleased = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(`**/requests/${text}`, async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    await isReleased;
    await route.abort();
  });
  await press(paneButton(page, "Send result"));
  await expect(page.getByTestId("work-readiness")).toHaveText(
    "This is on its way.",
  );
  await page.getByRole("link", { name: "People and AI" }).first().click();
  await page.waitForURL(/agents/);
  release();
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await page.waitForURL(
    (url) =>
      url.pathname.endsWith("/work") &&
      url.searchParams.get("requestId") === text,
  );
  await expect(pane(page)).toContainText("The result is unknown.");
  await expect(page.getByLabel("Your result")).toHaveValue(
    "60 words for the wall",
  );
});

test("[control:b06-e2e-double-click] a double click on a row opens it and presses no button, also on a phone", async ({
  page,
  board,
}) => {
  const { van } = await seedWork(board);
  await board.alice.login(page);
  for (const size of [
    { width: 1440, height: 900 },
    { width: 390, height: 844 },
  ]) {
    await page.setViewportSize(size);
    await openWork(page, board);
    await row(page, "Van for Tuesday").getByTestId("work-row").dblclick();
    await expect(paneButton(page, "Accept work")).toBeVisible();
    await page.waitForTimeout(900);
    const [stored] =
      await board.sql`select status from public.requests where id = ${van}`;
    expect(stored?.status).toBe("requested");
  }
});

test("[control:b06-e2e-next] in the view of what needs you, the next task opens after an action", async ({
  page,
  board,
}) => {
  await seedWork(board);
  await askFor(board, "bob", "Lamp above bench four");
  await board.alice.login(page);
  await openWork(page, board);
  await page.getByRole("button", { name: "2 need you" }).click();
  await expect(page.getByTestId("work-row")).toHaveCount(2);
  await row(page, "Lamp above bench four").getByTestId("work-row").click();
  await press(paneButton(page, "Accept work"));
  await expect(
    pane(page).getByRole("heading", { name: "Van for Tuesday" }),
  ).toBeFocused();
  await expect(notice(page)).toHaveText("Accepted. Lamp above bench four");
  await press(paneButton(page, "Accept work"));
  await expect(notice(page)).toHaveText("Accepted. Van for Tuesday");
  await expect(
    pane(page).getByRole("heading", { name: "Van for Tuesday" }),
  ).toBeFocused();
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
      await row(page, "Van for Tuesday").getByTestId("work-row").click();
      await expect(paneButton(page, "Accept work")).toBeEnabled();
      await assertZeroAxeViolations(page, `open task ${theme} ${width}`);
      if (width === 390) expect(await readLowButtons(page)).toEqual([]);
      if (process.env.WORK_SHOTS !== undefined)
        await page.screenshot({
          path: `${process.env.WORK_SHOTS}/open-${theme}-${width}.png`,
        });
      await page.keyboard.press("Escape");
      await expect(pane(page)).toHaveCount(0);
      await expect(viewSwitch.getByRole("radio")).toHaveText(
        width === 390
          ? ["Requests", "Approvals"]
          : ["Requests", "Board", "Approvals"],
      );
    });
