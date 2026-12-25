import { randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import {
  assertZeroAxeViolations,
  closeContext,
  field,
  requestApproval,
  seedAgentToken,
  test,
  webOrigin,
  type Board,
} from "./support/harness";

const DEPLOY = {
  action: "deploy.production",
  reason: "All 214 checks passed on staging",
  consequences: "Customers get the new version. A write lock holds 4 minutes.",
  parameters: { commit: "3298afd0", target: "production" },
};
const LONG_SCRIPT = Array.from({ length: 40 }, (_, n) => `step ${n}`).join(
  "\n",
);

const row = (page: Page, title: string) =>
  page
    .getByTestId("report-row")
    .filter({ has: page.getByText(title, { exact: true }) });
const needsYou = (page: Page) => page.getByTestId("report-group-needs_you");
const pane = (page: Page) => page.getByTestId("waiting-detail");
const navCount = (page: Page) => page.getByTestId("needs-you-count");
const approve = (page: Page, action = DEPLOY.action) =>
  page.getByRole("button", { name: `Approve ${action}`, exact: true });

const readiness = (page: Page) =>
  page.getByTestId("approval-readiness").or(page.getByTestId("item-readiness"));
const PLACE_IS_STEADY_MS = 900;
const WORKS_NOW = "The buttons work now.";

async function openHome(page: Page, board: Board, query = ""): Promise<void> {
  await page.goto(`${webOrigin}/w/${board.slug}${query}`);
  await expect(page.getByTestId("home-summary")).toHaveText(/need/);
}

async function statusOf(board: Board, approvalId: string): Promise<unknown> {
  const [stored] =
    await board.sql`select status from public.approvals where id = ${approvalId}`;
  return stored?.status;
}

async function countDecisions(board: Board, approvalId: string) {
  const [stored] =
    await board.sql`select count(*)::int as n from public.approval_decisions where approval_id = ${approvalId}`;
  return stored?.n;
}

async function makeOlder(board: Board, approvalId: string, minutes: number) {
  await board.sql`alter table public.approvals disable trigger user`;
  try {
    await board.sql`update public.approvals set created_at = created_at - ${minutes} * interval '1 minute' where id = ${approvalId}`;
  } finally {
    await board.sql`alter table public.approvals enable trigger user`;
  }
}

test("[control:b05-e2e-each-kind] each person finds exactly the items that wait for them, and the number in the navigation is the number of rows", async ({
  page,
  browser,
  board,
}) => {
  await requestApproval(board, DEPLOY);
  await board.bob.write("requests", {
    conversationId: board.general,
    assigneeParticipantId: board.alice.id,
    title: "Check the invoice text",
    body: "Is the total right?",
  });
  await board.bob.write("handoffs", {
    conversationId: board.general,
    recipientParticipantId: board.alice.id,
    title: "Finish the launch page",
    objective: "Publish the page",
    summary: "The text is ready",
    expectedResult: "A live page",
  });
  await board.bob.write("knowledge/requests", {
    conversationId: board.general,
    recipientParticipantId: board.alice.id,
    question: "Which bank do we use?",
    purpose: "Pay the supplier",
  });
  await board.alice.write("requests", {
    conversationId: board.general,
    assigneeParticipantId: board.bob.id,
    title: "Order new chairs",
    body: "Six chairs",
  });
  await board.alice.login(page);
  await expect(navCount(page)).toHaveText("4");
  await openHome(page, board);
  await expect(page.getByTestId("home-summary")).toHaveText("4 need you");
  await expect(needsYou(page).getByTestId("report-row")).toHaveCount(4);
  for (const title of [
    DEPLOY.action,
    "Check the invoice text",
    "Finish the launch page",
    "Which bank do we use?",
  ])
    await expect(row(page, title)).toHaveCount(1);
  await expect(row(page, "Order new chairs")).toHaveCount(0);
  await expect(row(page, DEPLOY.action)).toContainText("Approve or decline");
  const context = await browser.newContext();
  try {
    const bob = await context.newPage();
    await board.bob.login(bob);
    await openHome(bob, board);
    await expect(bob.getByTestId("home-summary")).toHaveText("1 needs you");
    await expect(navCount(bob)).toHaveText("1");
    await expect(needsYou(bob).getByTestId("report-row")).toHaveText(
      /Order new chairs/,
    );
  } finally {
    await closeContext(context);
  }
});

test("[control:b05-e2e-two-steps] a person opens Nech and approves in 2 steps, after the full text", async ({
  page,
  board,
}) => {
  const approval = await requestApproval(board, DEPLOY);
  await board.alice.login(page, "agents");
  await page.getByRole("link", { name: /^Home\s*1 needs you$/ }).click();
  const text = pane(page).getByTestId("approval-text");
  for (const part of [
    DEPLOY.consequences,
    DEPLOY.reason,
    "deploy.production",
    "3298afd0",
    "production",
  ])
    await expect(text).toContainText(part);
  await expect(pane(page)).toContainText(/Expires in 23 hours/);
  await expect(pane(page)).not.toContainText(approval.hash);
  await pane(page).getByRole("button", { name: "Technical details" }).click();
  await expect(pane(page)).toContainText(approval.hash);
  const below = await Promise.all(
    [text, approve(page)].map(async (part) => (await part.boundingBox())?.y),
  );
  expect(below[0]).toBeLessThan(below[1] ?? 0);
  await page.waitForTimeout(PLACE_IS_STEADY_MS);
  await approve(page).click();
  await expect(page.getByTestId("home-decided")).toHaveText(
    "Approved deploy.production. Alpha Bot can do this once.",
  );
  await expect(page.getByTestId("home-summary")).toHaveText(
    "Nothing needs you",
  );
  await expect(navCount(page)).toHaveCount(0);
  expect(await statusOf(board, approval.id)).toBe("approved");
});

test("[control:b05-e2e-folded] Approve works only after all of a long text is open, and hidden characters show", async ({
  page,
  board,
}) => {
  const approval = await requestApproval(board, {
    ...DEPLOY,
    parameters: { script: LONG_SCRIPT, file: "safe\u202Egnp.exe" },
  });
  await board.alice.login(page);
  await openHome(page, board);
  await expect(pane(page)).toContainText("safe[U+202E]gnp.exe");
  await expect(pane(page)).toContainText("step 11");
  await expect(pane(page)).not.toContainText("step 39");
  await expect(pane(page)).toContainText("28 more lines");
  await expect(page.getByTestId("approval-readiness")).toHaveText(
    "Show all of the text before you approve.",
  );
  await expect(approve(page)).toBeDisabled();
  await page.keyboard.press("a");
  const openText = page.getByRole("button", { name: "Show all of the text" });
  await expect(openText).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(pane(page)).toContainText("step 39");
  await expect(approve(page)).toBeEnabled();
  expect(await statusOf(board, approval.id)).toBe("pending");
});

test("[control:b05-e2e-no-accident] a double click, a held key and the keys A and D never decide a second item", async ({
  page,
  board,
}) => {
  const first = await requestApproval(board, DEPLOY);
  const second = await requestApproval(board, {
    ...DEPLOY,
    action: "delete.backups",
  });
  await makeOlder(board, second.id, 5);
  await board.alice.login(page);
  await openHome(page, board);
  await expect(approve(page)).toBeEnabled();
  for (const key of ["a", "d"]) await page.keyboard.press(key);
  await expect(
    page.getByRole("button", { name: "Decline", exact: true }),
  ).toBeFocused();
  expect(await countDecisions(board, first.id)).toBe(0);
  await approve(page).click({ clickCount: 3, delay: 20 });
  await expect(page.getByTestId("report-title")).toHaveText("delete.backups");
  await expect(approve(page, "delete.backups")).toBeDisabled();
  await expect(readiness(page)).toHaveText("The buttons work in a moment.");
  await expect(page.getByTestId("report-title")).toBeFocused();
  await page.mouse.click(0, 0);
  await expect(readiness(page)).toHaveText(WORKS_NOW);
  expect(await statusOf(board, first.id)).toBe("approved");
  expect(await statusOf(board, second.id)).toBe("pending");
  await page.keyboard.press("a");
  await expect(approve(page, "delete.backups")).toBeFocused();
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(page.getByTestId("home-decided")).toContainText(
    "Approved delete.backups.",
  );
  expect(await countDecisions(board, second.id)).toBe(1);
});

test("[control:b05-e2e-held-key] a key that stays down on the first of two Approvals decides one, and the pane keeps its row when a newer Approval comes", async ({
  page,
  board,
}) => {
  const first = await requestApproval(board, DEPLOY);
  const second = await requestApproval(board, {
    ...DEPLOY,
    action: "delete.backups",
  });
  await makeOlder(board, second.id, 5);
  await board.alice.login(page);
  await openHome(page, board);
  await expect(approve(page)).toBeEnabled();
  const newest = await requestApproval(board, {
    ...DEPLOY,
    action: "send.invoice",
  });
  await expect(row(page, "send.invoice")).toHaveCount(1, { timeout: 25_000 });
  await expect(page.getByTestId("report-title")).toHaveText(DEPLOY.action);
  await expect(approve(page)).toBeEnabled();
  await page.keyboard.press("a");
  for (let turn = 0; turn < 60; turn += 1) {
    await page.keyboard.down("Enter");
    await page.waitForTimeout(30);
  }
  await page.keyboard.up("Enter");
  await expect(page.getByTestId("home-decided")).toContainText(
    "Approved deploy.production.",
  );
  await expect(readiness(page)).toHaveText(WORKS_NOW);
  expect(await countDecisions(board, first.id)).toBe(1);
  expect(await countDecisions(board, second.id)).toBe(0);
  expect(await countDecisions(board, newest.id)).toBe(0);
});

test("[control:b05-e2e-phone-double-tap] on a phone a double tap on a row opens it and decides nothing", async ({
  page,
  board,
}) => {
  const approval = await requestApproval(board, DEPLOY);
  const request = await board.bob.write("requests", {
    conversationId: board.general,
    assigneeParticipantId: board.alice.id,
    title: "Check the invoice text",
    body: "Is the total right?",
  });
  await page.setViewportSize({ width: 390, height: 844 });
  await board.alice.login(page);
  for (const title of ["Check the invoice text", DEPLOY.action]) {
    await openHome(page, board);
    await expect(pane(page)).toHaveCount(0);
    const place = await row(page, title).boundingBox();
    if (place === null) throw new Error(title);
    for (const part of [0.2, 0.5, 0.8]) {
      const x = place.x + place.width * part;
      const y = place.y + place.height / 2;
      await page.mouse.click(x, y, { clickCount: 3, delay: 20 });
      await expect(pane(page)).toBeVisible();
      await expect(readiness(page)).toHaveText(
        /^(The buttons work now|The page moved)/,
      );
      await page.goBack();
      await expect(pane(page)).toHaveCount(0);
    }
  }
  expect(await countDecisions(board, approval.id)).toBe(0);
  const [stored] =
    await board.sql`select status from public.requests where id = ${field(request.request)}`;
  expect(stored?.status).toBe("requested");
});

test("[control:b05-e2e-left-home] a decision that is confirmed after the person left Home changes only the number", async ({
  page,
  board,
}) => {
  const approval = await requestApproval(board, DEPLOY);
  await requestApproval(board, { ...DEPLOY, action: "send.invoice" });
  await board.alice.login(page);
  await openHome(page, board);
  await row(page, DEPLOY.action).click();
  await expect(approve(page)).toBeEnabled();
  let release = () => {};
  const isReleased = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/decide", async (route) => {
    await isReleased;
    await route.continue();
  });
  await approve(page).click();
  await expect(readiness(page)).toHaveText("Your decision is on its way.");
  await page.getByRole("link", { name: "People and AI", exact: true }).click();
  await expect(pane(page)).toHaveCount(0);
  await page.waitForURL((url) => url.pathname !== `/w/${board.slug}`);
  const address = page.url();
  release();
  await expect(navCount(page)).toHaveText("1");
  await page.waitForTimeout(500);
  expect(page.url()).toBe(address);
  expect(await statusOf(board, approval.id)).toBe("approved");
});

test("[control:b05-e2e-other-page] a decision on the page Approvals changes the number in the navigation at once", async ({
  page,
  board,
}) => {
  const approval = await requestApproval(board, DEPLOY);
  await requestApproval(board, { ...DEPLOY, action: "send.invoice" });
  await board.alice.login(page, `approvals?approvalId=${approval.id}`);
  await expect(navCount(page)).toHaveText("2");
  await expect(approve(page)).toBeEnabled();
  await approve(page).click();
  await expect(
    page.getByRole("dialog", { name: "Approval details" }),
  ).toContainText("Approved deploy.production.");
  await expect(navCount(page)).toHaveText("1");
});

test("[control:b05-e2e-unknown] after a lost answer the row stays, and a second send stores one decision", async ({
  page,
  board,
}) => {
  const approval = await requestApproval(board, DEPLOY);
  await requestApproval(board, { ...DEPLOY, action: "send.invoice" });
  await board.alice.login(page);
  await openHome(page, board);
  await row(page, DEPLOY.action).click();
  await expect(approve(page)).toBeEnabled();
  const keys: unknown[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/decide"))
      keys.push(request.postDataJSON().idempotencyKey);
  });
  await page.route("**/decide", async (route) => {
    await route.abort();
  });
  await page.getByLabel(/^Note or question/).fill("Ship it");
  await approve(page).click();
  await expect(pane(page)).toContainText("The result is unknown.");
  await expect(row(page, DEPLOY.action)).toHaveCount(1);
  await expect(approve(page)).toBeDisabled();
  await row(page, "send.invoice").click();
  await expect(approve(page, "send.invoice")).toBeEnabled();
  await row(page, DEPLOY.action).click();
  await expect(pane(page)).toContainText("The result is unknown.");
  await expect(page.getByLabel(/^Note or question/)).toHaveValue("Ship it");
  await page.unroute("**/decide");
  await page.getByRole("button", { name: "Send again" }).click();
  await expect(page.getByTestId("home-decided")).toContainText(
    "Approved deploy.production.",
  );
  expect(keys).toHaveLength(2);
  expect(keys[1]).toBe(keys[0]);
  expect(await countDecisions(board, approval.id)).toBe(1);
});

test("[control:b05-e2e-refused] a stale or refused decision keeps the row and says why", async ({
  page,
  board,
}) => {
  const approval = await requestApproval(board, DEPLOY);
  await board.alice.login(page);
  await openHome(page, board);
  await expect(approve(page)).toBeEnabled();
  await page.route("**/decide", (route) =>
    route.fulfill({
      status: 402,
      json: { error: { code: "QUOTA_EXCEEDED", message: "read only" } },
    }),
  );
  await approve(page).click();
  await expect(pane(page)).toContainText("The Workspace is read-only now");
  await expect(row(page, DEPLOY.action)).toHaveCount(1);
  await page.unroute("**/decide");
  let release = () => {};
  const isReleased = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/decide", async (route) => {
    await isReleased;
    await route.continue();
  });
  await approve(page).click();
  await board.alice.write("approvals/decide", {
    approvalId: approval.id,
    decision: "decline",
  });
  release();
  await expect(pane(page)).toContainText("This Approval changed.");
  await expect(pane(page)).toContainText("Declined");
  await expect(approve(page)).toHaveCount(0);
  expect(await statusOf(board, approval.id)).toBe("declined");
});

test("[control:b05-e2e-question] a question goes to the AI, and the Approval comes back after the answer", async ({
  page,
  board,
}) => {
  const approval = await requestApproval(board, DEPLOY);
  await board.alice.login(page);
  await openHome(page, board);
  await page.getByRole("button", { name: "Ask a question" }).click();
  await expect(page.getByTestId("approval-readiness")).toHaveText(
    "Write your question first.",
  );
  const note = page.getByLabel(/^Note or question/);
  await expect(note).toBeFocused();
  await note.fill("Is the backup ready?");
  await page.getByRole("button", { name: "Ask a question" }).click();
  await expect(page.getByTestId("home-decided")).toContainText(
    "Question about deploy.production sent.",
  );
  await expect(page.getByTestId("home-summary")).toHaveText(
    "Nothing needs you",
  );
  await page.goto(`${board.url}approvals?approvalId=${approval.id}`);
  const dialog = page.getByRole("dialog", { name: "Approval details" });
  await expect(dialog).toContainText(
    "Waits for an answer from Alpha Bot. You can decide at any time.",
  );
  await expect(approve(page)).toBeEnabled();
  const [origin] =
    await board.sql`select id from public.messages where approval_id = ${approval.id} and kind = 'approval_request'`;
  const token = await seedAgentToken(board, ["messages:read", "messages:send"]);
  await openHome(page, board);
  const answer = await fetch(`${process.env.NECH_API_URL}/v1/messages`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
      "x-nech-workspace-id": board.id,
    },
    body: JSON.stringify({
      conversationId: board.general,
      threadRootMessageId: origin?.id,
      blocks: [{ type: "text", text: "Yes, from 09:00" }],
      idempotencyKey: randomUUID(),
    }),
  });
  expect(answer.status).toBe(201);
  await expect(row(page, DEPLOY.action)).toContainText(
    "Your question has an answer",
    {
      timeout: 25_000,
    },
  );
  await expect(pane(page)).toContainText("Alpha Bot answered your question.");
  await expect(pane(page)).toContainText("Question: Is the backup ready?");
  await expect(pane(page)).toContainText("Answer: Yes, from 09:00");
  await expect(
    pane(page).getByRole("link", { name: "Open the Thread" }),
  ).toHaveAttribute("href", new RegExp(`thread=${origin?.id}`));
});

test("[control:b05-e2e-other-kinds] a person decides a Request, a Handoff and a question in the pane", async ({
  page,
  board,
}) => {
  const request = await board.bob.write("requests", {
    conversationId: board.general,
    assigneeParticipantId: board.alice.id,
    title: "Check the invoice text",
    body: "Is the total right?",
  });
  await board.alice.login(page);
  await openHome(page, board);
  await expect(pane(page)).toContainText("Is the total right?");
  await page.getByRole("button", { name: "Decline", exact: true }).click();
  await expect(page.getByTestId("home-decided")).toHaveText(
    "Declined. Check the invoice text",
  );
  const [declined] =
    await board.sql`select status from public.requests where id = ${field(request.request)}`;
  expect(declined?.status).toBe("declined");
  await board.bob.write("handoffs", {
    conversationId: board.general,
    recipientParticipantId: board.alice.id,
    title: "Finish the launch page",
    objective: "Publish the page",
    summary: "The text is ready",
    expectedResult: "A live page",
  });
  await openHome(page, board);
  await expect(pane(page)).toContainText("A live page");
  await page.getByRole("button", { name: "Ask a question" }).click();
  await expect(page.getByLabel("Note or question")).toBeFocused();
  await page.getByLabel("Note or question").fill("Which address?");
  await page.getByRole("button", { name: "Ask a question" }).click();
  await expect(page.getByTestId("home-decided")).toHaveText(
    "Question sent. Finish the launch page",
  );
  await board.bob.write("knowledge/requests", {
    conversationId: board.general,
    recipientParticipantId: board.alice.id,
    question: "Which bank do we use?",
    purpose: "Pay the supplier",
  });
  await openHome(page, board);
  await expect(pane(page)).toContainText("Pay the supplier");
  await page.getByLabel("Answer", { exact: true }).fill("The blue one");
  await page.getByRole("button", { name: "Send answer" }).click();
  await expect(page.getByTestId("home-summary")).toHaveText(
    "Nothing needs you",
  );
});

test("[control:b05-e2e-answer-is-kept] the answer to a question stays when the person looks at a different row, and a lost answer goes again with the same key", async ({
  page,
  board,
}) => {
  await requestApproval(board, DEPLOY);
  const question = await board.bob.write("knowledge/requests", {
    conversationId: board.general,
    recipientParticipantId: board.alice.id,
    question: "Which bank do we use?",
    purpose: "Pay the supplier",
  });
  const id = field(question.request);
  await board.alice.login(page);
  await openHome(page, board);
  const answer = page.getByLabel("Answer", { exact: true });
  const lookAway = async () => {
    await row(page, DEPLOY.action).click();
    await expect(approve(page)).toBeVisible();
    await row(page, "Which bank do we use?").click();
    await expect(answer).toHaveValue("The blue one");
  };
  await row(page, "Which bank do we use?").click();
  await answer.fill("The blue one");
  await lookAway();
  const keys: unknown[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().endsWith(`/${id}`))
      keys.push(request.postDataJSON().idempotencyKey);
  });
  await page.route(`**/knowledge/${id}`, async (route) => {
    if (route.request().method() === "POST") await route.abort();
    else await route.fallback();
  });
  await page.getByRole("button", { name: "Send answer" }).click();
  await expect(pane(page)).toContainText("The result is unknown.");
  await lookAway();
  await page.unroute(`**/knowledge/${id}`);
  await page.getByRole("button", { name: "Send again" }).click();
  await expect(page.getByTestId("home-decided")).toHaveText(
    "Answer sent. Which bank do we use?",
  );
  expect(keys).toHaveLength(2);
  expect(keys[1]).toBe(keys[0]);
});

test("[control:b05-e2e-claimed-request] a person answers, sends back and accepts a Request that somebody claimed", async ({
  page,
  board,
}) => {
  const title = "Count the open invoices";
  const pool = await board.alice.write("requests", {
    conversationId: board.general,
    claimable: true,
    requiresReview: true,
    title,
    body: "How many are open?",
    input: { year: 2026 },
  });
  const requestId = field(pool.request);
  const claim = await board.bob.write("requests/claim", {
    requestId,
    leaseSeconds: 600,
  });
  const leaseToken = claim.claimedLeaseToken;
  await board.bob.write("requests/ask-input", {
    requestId,
    leaseToken,
    question: "Which month?",
  });
  await board.alice.login(page);
  await openHome(page, board);
  const press = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  const decided = page.getByTestId("home-decided");
  await expect(pane(page)).toContainText("Which month?");
  await expect(pane(page).getByTestId("parameters")).toHaveText("year2026");
  await page.getByLabel("Your answer").fill("December");
  await press("Send the answer");
  await expect(decided).toHaveText(`Answer sent. ${title}`);
  for (const [text, action, field, done] of [
    ["Seven", "Send back", "Add the total", "Sent back"],
    ["Seven, 900 pounds", "Accept the result", "", "Result accepted"],
  ] as const) {
    await board.bob.write("requests/respond", {
      requestId,
      leaseToken,
      text,
      data: { open: 7 },
    });
    await openHome(page, board);
    await expect(pane(page)).toContainText(text);
    await expect(pane(page)).toContainText("Data of the result");
    await page.getByLabel("Note or question").fill(field);
    await press(action);
    await expect(decided).toHaveText(`${done}. ${title}`);
  }
  const [stored] =
    await board.sql`select status from public.requests where id = ${requestId}`;
  expect(stored?.status).toBe("completed");
});

test("[control:b05-e2e-filter] a filter hides rows, and Home still says how many items need the person", async ({
  page,
  board,
}) => {
  await requestApproval(board, DEPLOY);
  await board.alice.login(page);
  await openHome(page, board, "?stage=BLOCKED");
  await expect(page.getByTestId("home-summary")).toHaveText(
    "1 needs you. These filters show 0.",
  );
  await expect(page.getByTestId("reports-empty")).toContainText(
    "matches these filters",
  );
  await expect(page.getByText("Nothing needs you now")).toHaveCount(0);
});

test("[control:b05-e2e-count] with more than one page and a new item, the count, the number and the rows agree", async ({
  page,
  board,
}) => {
  await board.sql`insert into public.approvals (workspace_id, conversation_id, requester_participant_id, required_approver_participant_id, action, parameters,
      parameters_sha256, reason, consequences, status, expires_at, create_idempotency_key, create_payload_hash, created_at)
    select ${board.id}, ${board.general}, ${board.bot}, ${board.alice.id}, 'step.' || g, '{}'::jsonb, repeat('0', 64), 'Reason', 'Consequences', 'pending',
      now() + interval '1 day', 'many-' || g, repeat('0', 64), now() - g * interval '1 minute' from generate_series(1, 60) g`;
  await board.alice.login(page);
  await openHome(page, board);
  await expect(page.getByTestId("home-summary")).toHaveText("60 need you");
  await expect(navCount(page)).toHaveText("60");
  await expect(needsYou(page).getByTestId("report-row")).toHaveCount(50);
  await page.getByRole("button", { name: "Show more (10 left)" }).click();
  await expect(needsYou(page).getByTestId("report-row")).toHaveCount(60);
  await row(page, "step.55").click();
  await requestApproval(board, DEPLOY);
  await expect(
    page.getByRole("button", { name: "Show new order, 1 more needs you" }),
  ).toBeVisible({
    timeout: 25_000,
  });
  await expect(needsYou(page).getByRole("heading", { level: 2 })).toHaveText(
    "Needs you 61",
  );
  await expect(navCount(page)).toHaveText("61");
  await expect(page.getByTestId("report-title")).toHaveText("step.55");
  await page
    .getByRole("button", { name: "Show new order, 1 more needs you" })
    .click();
  await expect(needsYou(page).getByTestId("report-row").first()).toContainText(
    DEPLOY.action,
  );
});

test("[control:b05-e2e-failed-read] after a failed read the navigation keeps its number and never shows 0", async ({
  page,
  board,
}) => {
  await requestApproval(board, DEPLOY);
  await page.route("**/reports?*", (route) => route.abort());
  await board.alice.login(page);
  await expect(
    page.getByRole("link", { name: "Home", exact: true }),
  ).toBeVisible();
  await expect(navCount(page)).toHaveCount(0);
  await page.unroute("**/reports?*");
  await openHome(page, board);
  await expect(navCount(page)).toHaveText("1");
  await page.route("**/reports?*", (route) => route.abort());
  await requestApproval(board, { ...DEPLOY, action: "send.invoice" });
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible({
    timeout: 25_000,
  });
  await expect(navCount(page)).toHaveText("1");
  await expect(row(page, DEPLOY.action)).toHaveCount(1);
});

for (const theme of ["light", "dark"] as const) {
  for (const width of [1440, 390]) {
    test(`[control:b05-e2e-axe] an Approval on Home and on its page has no accessibility finding in the ${theme} theme at ${width} px`, async ({
      page,
      board,
    }) => {
      const approval = await requestApproval(board, {
        ...DEPLOY,
        parameters: { ...DEPLOY.parameters, script: LONG_SCRIPT },
      });
      await page.emulateMedia({ colorScheme: theme });
      await page.setViewportSize({ width, height: 900 });
      await board.alice.login(page, "agents");
      await openHome(page, board);
      await row(page, DEPLOY.action).click();
      await expect(page.getByTestId("approval-readiness")).toHaveText(
        "Show all of the text before you approve.",
      );
      await assertZeroAxeViolations(page, `Approval, ${theme}, ${width}`);
      await page.getByRole("button", { name: "Show all of the text" }).click();
      await expect(approve(page)).toBeEnabled();
      await assertZeroAxeViolations(page, `Open text, ${theme}, ${width}`);
      expect(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
        ),
      ).toBeLessThanOrEqual(0);
      await page.goto(`${board.url}approvals?approvalId=${approval.id}`);
      await expect(page.getByTestId("approval-readiness")).toHaveText(
        "Show all of the text before you approve.",
      );
      await assertZeroAxeViolations(page, `Approvals, ${theme}, ${width}`);
      await openHome(page, board);
      await row(page, DEPLOY.action).click();
      await page.getByRole("button", { name: "Show all of the text" }).click();
      await approve(page).click();
      await expect(page.getByTestId("home-decided")).toContainText(
        "Approved deploy.production.",
      );
      await expect(page.getByTestId("home-summary")).toHaveText(
        "Nothing needs you",
      );
      await assertZeroAxeViolations(page, `Decided, ${theme}, ${width}`);
    });
  }
}
