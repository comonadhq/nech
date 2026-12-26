import { randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import {
  assertZeroAxeViolations,
  closeContext,
  field,
  holdLateClickGuard,
  PLACE_IS_STEADY_MS,
  press,
  pressSoonAfter,
  requestApproval,
  seedAgentToken,
  test,
  WAITS_AFTER_CLOSE_MS,
  webOrigin,
  type Board,
} from "./support/harness";
import {
  homeGroup,
  homeNotice,
  homeRow as row,
  homeRowLink,
  paneTitle,
} from "./support/home";

const DEPLOY = {
  action: "deploy.production",
  reason: "All 214 checks passed on staging",
  consequences: "Customers get the new version. A write lock holds 4 minutes.",
  parameters: { commit: "3298afd0", target: "production" },
};
const BACKUPS = {
  ...DEPLOY,
  action: "delete.backups",
  consequences: "The backups of last year are gone.",
};
const INVOICE = {
  ...DEPLOY,
  action: "send.invoice",
  consequences: "Acme gets the invoice by mail.",
};
const LONG_SCRIPT = Array.from({ length: 40 }, (_, n) => `step ${n}`).join(
  "\n",
);

const needsYou = (page: Page) => homeGroup(page, "needs_you");
const pane = (page: Page) =>
  page.locator("[data-slot=side-pane]").filter({
    has: page
      .getByTestId("waiting-detail")
      .or(page.getByTestId("work-item"))
      .or(page.getByTestId("work-approval")),
  });
const navCount = (page: Page) => page.getByTestId("needs-you-count");
const approve = (page: Page, action = DEPLOY.action) =>
  page.getByRole("button", { name: `Approve ${action}`, exact: true });

const readiness = (page: Page) =>
  page.getByTestId("approval-readiness").or(page.getByTestId("work-readiness"));
const WORKS_NOW = "The buttons work now.";

async function openHome(page: Page, board: Board, query = ""): Promise<void> {
  await page.goto(`${webOrigin}/w/${board.slug}${query}`);
  await expect(page.getByTestId("home-summary")).toHaveText(/need/);
}

async function openFirst(page: Page, board: Board): Promise<void> {
  await openHome(page, board);
  await needsYou(page).getByTestId("report-row").first().click();
  await expect(pane(page)).toBeVisible();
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

async function cancelAsAi(board: Board, approvalId: string): Promise<void> {
  const token = await seedAgentToken(board, [
    "messages:read",
    "approvals:read",
    "approvals:write",
  ]);
  const response = await fetch(
    `${process.env.NECH_API_URL}/v1/approvals/cancel`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${token}`,
        "x-nech-workspace-id": board.id,
      },
      body: JSON.stringify({ approvalId }),
    },
  );
  expect(response.status).toBe(200);
}

async function makeOlder(board: Board, approvalId: string, minutes: number) {
  await board.sql.begin(async (tx) => {
    await tx`alter table public.approvals disable trigger user`;
    await tx`update public.approvals set created_at = created_at - ${minutes} * interval '1 minute' where id = ${approvalId}`;
    await tx`alter table public.approvals enable trigger user`;
  });
}

async function endPlan(board: Board) {
  await board.sql.begin(async (tx) => {
    await tx`alter table public.billing_subscriptions disable trigger user`;
    await tx`update public.billing_subscriptions set plan = 'team', status = 'canceled', canceled_at = now() where workspace_id = ${board.id}`;
    await tx`alter table public.billing_subscriptions enable trigger user`;
  });
}

const LAST_WORDS = "It also deletes the live data.";
const NOT_SHORT = {
  ...BACKUPS,
  reason: `${"This line only fills the place on a small screen.\n".repeat(9)}${LAST_WORDS}`,
};

function hasLastWordsOnTop(page: Page): Promise<boolean> {
  return page
    .getByTestId("approval-text")
    .getByText(LAST_WORDS)
    .evaluate((element) => {
      const words = document.createRange();
      words.selectNodeContents(element);
      const last = [...words.getClientRects()].at(-1);
      return (
        last !== undefined &&
        [last.top + 1, last.bottom - 1].every((y) =>
          element.contains(document.elementFromPoint(last.left + 2, y)),
        )
      );
    });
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
    DEPLOY.consequences,
    "Check the invoice text",
    "Finish the launch page",
    "Which bank do we use?",
  ])
    await expect(row(page, title)).toHaveCount(1);
  await expect(row(page, "Order new chairs")).toHaveCount(0);
  await expect(
    row(page, DEPLOY.consequences).getByTestId("report-next"),
  ).toHaveText("Ends in 23 h");
  await expect(needsYou(page)).not.toContainText(DEPLOY.action);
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

test("[control:b05-e2e-row-height] a row of an item is not taller than a row of a task, and no row is marked while no row is open", async ({
  page,
  board,
}) => {
  await board.sql`insert into public.messages (id, workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, blocks)
    values (gen_random_uuid(), ${board.id}, ${board.general}, ${board.bot}, 900, 'task', repeat('0', 64), ${board.sql.json([{ type: "text", text: "[START] Make the report fast\nNext action: measure it" }])})`;
  await requestApproval(board, DEPLOY);
  await page.setViewportSize({ width: 1440, height: 900 });
  await board.alice.login(page);
  await page.goto(`${board.url.slice(0, -1)}?whose=all`);
  const heightOf = async (title: string) =>
    (await row(page, title).boundingBox())?.height;
  await expect(row(page, "Make the report fast")).toBeVisible();
  expect(await heightOf(DEPLOY.consequences)).toBe(
    await heightOf("Make the report fast"),
  );
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await expect(pane(page)).toHaveCount(0);
    await expect(homeRowLink(page, DEPLOY.consequences)).not.toHaveAttribute(
      "aria-current",
    );
  }
});

test("[control:b05-e2e-two-steps] a person on Home approves in 2 steps, after the full text", async ({
  page,
  board,
}) => {
  const approval = await requestApproval(board, DEPLOY);
  await board.alice.login(page, "agents");
  await page.getByRole("link", { name: /^Home\s*1 needs you$/ }).click();
  await row(page, DEPLOY.consequences).click();
  const text = pane(page).getByTestId("approval-text");
  for (const part of [
    DEPLOY.consequences,
    DEPLOY.reason,
    "3298afd0",
    "production",
  ])
    await expect(text).toContainText(part);
  await expect(paneTitle(page)).toHaveText(DEPLOY.consequences);
  await expect(text.locator("> div").nth(1)).toHaveText(
    `Exact action${DEPLOY.action}`,
  );
  await expect(page.locator("[data-slot=side-pane] header")).toContainText(
    /Expires in 23 hours/,
  );
  await expect(pane(page)).not.toContainText(approval.hash);
  await pane(page).getByRole("button", { name: "Technical details" }).click();
  await expect(pane(page)).toContainText(approval.hash);
  const below = await Promise.all(
    [text, approve(page)].map(async (part) => (await part.boundingBox())?.y),
  );
  expect(below[0]).toBeLessThan(below[1] ?? 0);
  await press(approve(page));
  await expect(homeNotice(page)).toHaveText(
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
  await openFirst(page, board);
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
  await expect(readiness(page)).toHaveText("There is more text below.");
  await page.keyboard.press("a");
  await expect(
    page.getByRole("button", { name: "Show the rest" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(approve(page)).toBeEnabled();
  expect(await statusOf(board, approval.id)).toBe("pending");
});

test("[control:b05-e2e-no-accident] a double click, a held key and the keys A and D never decide a second item", async ({
  page,
  board,
}) => {
  const first = await requestApproval(board, DEPLOY);
  const second = await requestApproval(board, BACKUPS);
  await makeOlder(board, second.id, 5);
  await board.alice.login(page);
  await openFirst(page, board);
  await expect(approve(page)).toBeEnabled();
  for (const key of ["a", "d"]) await page.keyboard.press(key);
  await expect(
    page.getByRole("button", { name: "Decline", exact: true }),
  ).toBeFocused();
  expect(await countDecisions(board, first.id)).toBe(0);
  await page.waitForTimeout(PLACE_IS_STEADY_MS);
  await approve(page).click({ clickCount: 3, delay: 20 });
  await expect(paneTitle(page)).toHaveText(BACKUPS.consequences);
  await expect(approve(page, "delete.backups")).toBeDisabled();
  await expect(readiness(page)).toHaveText("The buttons work in a moment.");
  await expect(paneTitle(page)).toBeFocused();
  await page.mouse.click(0, 0);
  await expect(readiness(page)).toHaveText(WORKS_NOW);
  expect(await statusOf(board, first.id)).toBe("approved");
  expect(await statusOf(board, second.id)).toBe("pending");
  await page.keyboard.press("a");
  await expect(approve(page, "delete.backups")).toBeFocused();
  await page.keyboard.down("Enter");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(homeNotice(page)).toContainText("Approved delete.backups.");
  expect(await countDecisions(board, second.id)).toBe(1);
});

test("[control:b05-e2e-held-key] a key that stays down on the first of two Approvals decides one, and the pane keeps its row when a newer Approval comes", async ({
  page,
  board,
}) => {
  const first = await requestApproval(board, DEPLOY);
  const second = await requestApproval(board, BACKUPS);
  await makeOlder(board, second.id, 5);
  await board.alice.login(page);
  await openFirst(page, board);
  await expect(approve(page)).toBeEnabled();
  const newest = await requestApproval(board, INVOICE);
  await expect(homeNotice(page)).toHaveText("1 more needs you.", {
    timeout: 25_000,
  });
  await expect(paneTitle(page)).toHaveText(DEPLOY.consequences);
  await expect(approve(page)).toBeEnabled();
  await page.keyboard.press("a");
  for (let turn = 0; turn < 60; turn += 1) {
    await page.keyboard.down("Enter");
    await page.waitForTimeout(30);
  }
  await page.keyboard.up("Enter");
  await expect(homeNotice(page)).toContainText("Approved deploy.production.");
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
  for (const title of ["Check the invoice text", DEPLOY.consequences]) {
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
  await requestApproval(board, INVOICE);
  await board.alice.login(page);
  await openHome(page, board);
  await row(page, DEPLOY.consequences).click();
  await expect(approve(page)).toBeEnabled();
  let release = () => {};
  const isReleased = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/decide", async (route) => {
    await isReleased;
    await route.continue();
  });
  await press(approve(page));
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

test("[control:b05-e2e-text-on-other-page] a note and an unknown result stay when the person opens the full page and comes back", async ({
  page,
  board,
}) => {
  const approval = await requestApproval(board, DEPLOY);
  await board.alice.login(page);
  await openHome(page, board);
  await row(page, DEPLOY.consequences).click();
  await expect(approve(page)).toBeEnabled();
  const keys: unknown[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/decide"))
      keys.push(request.postDataJSON().idempotencyKey);
  });
  await page.route("**/decide", (route) => route.abort());
  await page.getByLabel(/^Note or question/).fill("Ship it");
  await press(approve(page));
  await expect(pane(page)).toContainText("The result is unknown.");
  await page.getByRole("link", { name: "Open the full page" }).click();
  await page.waitForURL((url) => url.pathname.endsWith("/work"));
  await expect(page.getByTestId("work-approval")).toBeVisible();
  await expect(pane(page)).toContainText("The result is unknown.");
  await page.goBack();
  await page.waitForURL((url) => url.pathname === `/w/${board.slug}`);
  await expect(pane(page)).toContainText("The result is unknown.");
  await expect(page.getByLabel(/^Note or question/)).toHaveValue("Ship it");
  await page.unroute("**/decide");
  await press(page.getByRole("button", { name: "Send again", exact: true }));
  await expect(homeNotice(page)).toContainText("Approved deploy.production.");
  expect(keys).toHaveLength(2);
  expect(keys[1]).toBe(keys[0]);
  expect(await countDecisions(board, approval.id)).toBe(1);
});

test("[control:b05-e2e-refused-elsewhere] when the server refuses a decision after the person left Home, a notice says so and opens the item", async ({
  page,
  board,
}) => {
  await requestApproval(board, DEPLOY);
  await board.alice.login(page);
  await openHome(page, board);
  await row(page, DEPLOY.consequences).click();
  await expect(approve(page)).toBeEnabled();
  let release = () => {};
  const isReleased = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/decide", async (route) => {
    await isReleased;
    await route.fulfill({
      status: 402,
      json: { error: { code: "QUOTA_EXCEEDED", message: "read only" } },
    });
  });
  await press(approve(page));
  await expect(readiness(page)).toHaveText("Your decision is on its way.");
  await page.getByRole("link", { name: "People and AI", exact: true }).click();
  await page.waitForURL((url) => url.pathname !== `/w/${board.slug}`);
  release();
  await expect(
    page.getByText(/The Workspace is read-only now.*\(Customers get the new/),
  ).toBeVisible();
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await expect(pane(page)).toContainText("The Workspace is read-only now");
  await expect(
    page.getByRole("button", { name: "Open", exact: true }),
  ).toHaveCount(0);
});

test("[control:b22-e2e-news-on-home] news about a decision that is not done moves into the notice line of Home, and never lies on a button", async ({
  page,
  board,
}) => {
  await requestApproval(board, DEPLOY);
  await requestApproval(board, INVOICE);
  await board.alice.login(page);
  await openHome(page, board);
  const goTo = async (name: string) => {
    const now = page.url();
    await page.getByRole("link", { name }).first().click();
    await page.waitForURL((url) => url.href !== now);
  };
  const releases: (() => void)[] = [];
  await page.route("**/decide", async (route) => {
    await new Promise<void>((resolve) => releases.push(resolve));
    await route.abort();
  });
  const dismiss = page.getByRole("button", { name: "Dismiss" });
  await row(page, DEPLOY.consequences).click();
  await press(approve(page));
  await expect(readiness(page)).toHaveText("Your decision is on its way.");
  await goTo("People and AI");
  releases.shift()?.();
  await expect(dismiss).toBeVisible();
  await goTo("Home");
  await expect(homeNotice(page)).toHaveText(
    `The result is unknown. Open it, and send again. (${DEPLOY.consequences})`,
  );
  await expect(dismiss).toHaveCount(0);
  await row(page, INVOICE.consequences).click();
  await press(approve(page, INVOICE.action));
  await expect(readiness(page)).toHaveText("Your decision is on its way.");
  await goTo("People and AI");
  await goTo("Home");
  releases.shift()?.();
  await expect(homeNotice(page)).toHaveText(
    `The result is unknown. Open it, and send again. (${INVOICE.consequences})`,
  );
  await expect(dismiss).toHaveCount(0);
});

test("[control:b05-e2e-other-page] a decision on Work changes the number in the navigation at once", async ({
  page,
  board,
}) => {
  const approval = await requestApproval(board, DEPLOY);
  await requestApproval(board, INVOICE);
  await board.alice.login(page, `work?approvalId=${approval.id}`);
  await expect(navCount(page)).toHaveText("2");
  await expect(approve(page)).toBeEnabled();
  await press(approve(page));
  await expect(homeNotice(page)).toContainText("Approved deploy.production.");
  await expect(navCount(page)).toHaveText("1");
});

test("[control:b05-e2e-typing] a person who goes on typing after the field went away decides nothing", async ({
  page,
  board,
}) => {
  const first = await requestApproval(board, INVOICE);
  const second = await requestApproval(board, DEPLOY);
  await board.alice.login(page);
  await openHome(page, board);
  await row(page, INVOICE.consequences).click();
  await page.getByLabel(/^Note or question/).fill("Which customer?");
  await press(page.getByRole("button", { name: "Ask a question" }));
  await expect(paneTitle(page)).toHaveText(DEPLOY.consequences);
  await page.keyboard.type("and what is the amount of it", { delay: 60 });
  await page.keyboard.press("Enter");
  await expect(readiness(page)).toHaveText(WORKS_NOW);
  await page.waitForTimeout(1_600);
  await page.keyboard.press("a");
  await expect(approve(page)).toBeFocused();
  await page.keyboard.press("Space");
  await page.waitForTimeout(500);
  expect(await countDecisions(board, first.id)).toBe(1);
  expect(await countDecisions(board, second.id)).toBe(0);
});

test("[control:b05-e2e-open-menu] while a list or a menu is open, the letters A and D never go to a decision", async ({
  page,
  board,
}) => {
  const approval = await requestApproval(board, DEPLOY);
  await board.alice.login(page);
  await openFirst(page, board);
  await expect(approve(page)).toBeEnabled();
  for (const open of [
    page.getByRole("button", { name: "Filter", exact: true }),
    page.getByRole("button", { name: "More", exact: true }),
    page.getByRole("button", { name: "Account menu" }),
  ]) {
    await open.click();
    await expect(open).toHaveAttribute("aria-expanded", "true");
    for (const key of ["d", "a"]) {
      await page.keyboard.press(key);
      expect(
        await page.evaluate(() =>
          document.activeElement?.hasAttribute("data-decision"),
        ),
      ).toBe(false);
    }
    await page.keyboard.press("Escape");
    await expect(open).toHaveAttribute("aria-expanded", "false");
  }
  expect(await countDecisions(board, approval.id)).toBe(0);
});

test("[control:b05-e2e-feed-moves] a new Message that moves the card in a chat during a scroll is a move, and the press on the old place sends nothing", async ({
  page,
  board,
}) => {
  for (let n = 0; n < 12; n += 1) await board.bob.message(`Message ${n}`);
  const approval = await requestApproval(board, DEPLOY);
  await board.alice.login(page);
  const button = approve(page);
  await press(page.getByRole("button", { name: "Technical details" }));
  await expect(button).toBeEnabled();
  await page.mouse.move(700, 400);
  await page.mouse.wheel(0, 5_000);
  await page.waitForTimeout(PLACE_IS_STEADY_MS);
  const before = await button.boundingBox();
  if (before === null) throw new Error("Expected the button");
  const isMoved = async () =>
    Math.abs(((await button.boundingBox())?.y ?? before.y) - before.y) > 10;
  const sent = board.bob.message("One more\nwith two lines");
  for (let turn = 0; turn < 200 && !(await isMoved()); turn += 1)
    await page.mouse.wheel(0, 1);
  await sent;
  expect(await isMoved()).toBe(true);
  const now = await button.boundingBox();
  if (now === null) throw new Error("Expected the button");
  await page.mouse.click(now.x + 40, now.y + now.height / 2);
  await expect(readiness(page)).toHaveText("The page moved. Select again.");
  expect(await countDecisions(board, approval.id)).toBe(0);
});

test("[control:b22-e2e-phone-kind] on a phone a row says that it is an Approval, and two Approvals with the same words name their action", async ({
  page,
  board,
}) => {
  await requestApproval(board, DEPLOY);
  await page.setViewportSize({ width: 390, height: 844 });
  await board.alice.login(page);
  await openHome(page, board);
  const first = needsYou(page).locator("[data-slot=list-row]").first();
  await expect(first).toContainText("Approval. Ends in 23 h");
  await expect(first).not.toContainText(DEPLOY.action);
  await requestApproval(board, { ...DEPLOY, action: "delete.everything" });
  await page.reload();
  for (const action of [DEPLOY.action, "delete.everything"])
    await expect(needsYou(page)).toContainText(`${action}. Ends in 23 h`);
});

for (const { width, height } of [
  { width: 1440, height: 900 },
  { width: 1280, height: 720 },
  { width: 390, height: 844 },
])
  test(`[control:b22-e2e-foot] at ${width} px a person decides about a usual Approval with no scroll`, async ({
    page,
    board,
  }) => {
    const approval = await requestApproval(board, DEPLOY);
    await page.setViewportSize({ width, height });
    await board.alice.login(page);
    await openFirst(page, board);
    const foot = page.locator("[data-slot=side-pane-foot]");
    const decline = foot.getByRole("button", { name: "Decline", exact: true });
    await expect(approve(page)).toBeInViewport({ ratio: 1 });
    await expect(decline).toBeInViewport({ ratio: 1 });
    await expect(foot.getByRole("button")).toHaveText([
      "Approve deploy.production",
      "Decline",
    ]);
    await expect(page.getByTestId("approval-text").locator("dt")).toContainText(
      ["What happens, in the words of Alpha Bot"],
    );
    await expect(page.getByText(DEPLOY.reason)).toBeInViewport({ ratio: 1 });
    await expect(readiness(page)).toHaveText(WORKS_NOW);
    expect((await foot.boundingBox())?.height).toBeLessThan(70);
    await approve(page).click();
    await expect(homeNotice(page)).toContainText("Approved deploy.production.");
    expect(await countDecisions(board, approval.id)).toBe(1);
  });

test("[control:b22-e2e-rest] Approve works only after the end of the text was on the screen, and one press goes there", async ({
  page,
  board,
}) => {
  const approval = await requestApproval(board, {
    ...DEPLOY,
    parameters: Object.fromEntries(
      Array.from({ length: 11 }, (_, n) => [`target ${n}`, `machine ${n}`]),
    ),
  });
  await page.setViewportSize({ width: 390, height: 640 });
  await board.alice.login(page);
  await openFirst(page, board);
  await expect(readiness(page)).toHaveText("There is more text below.");
  await expect(approve(page)).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "Decline", exact: true }),
  ).toBeEnabled();
  const before = await approve(page).boundingBox();
  await page.getByRole("button", { name: "Show the rest" }).click();
  await expect(page.getByText(DEPLOY.reason)).toBeInViewport();
  await expect(readiness(page)).toHaveText(WORKS_NOW);
  expect(await approve(page).boundingBox()).toEqual(before);
  await press(approve(page));
  await expect(homeNotice(page)).toContainText("Approved deploy.production.");
  expect(await countDecisions(board, approval.id)).toBe(1);
});

test("[control:b22-e2e-notice-place] on a phone the notice of the last decision never lies on the text of the next one", async ({
  page,
  board,
}) => {
  await requestApproval(board, NOT_SHORT);
  await requestApproval(board, DEPLOY);
  await page.setViewportSize({ width: 390, height: 740 });
  await board.alice.login(page);
  await openHome(page, board);
  await row(page, DEPLOY.consequences).click();
  await press(approve(page));
  await expect(paneTitle(page)).toHaveText(BACKUPS.consequences);
  await expect(homeNotice(page)).toContainText("Approved deploy.production.");
  await expect(readiness(page)).toHaveText("There is more text below.");
  const foot = await approve(page, BACKUPS.action).boundingBox();
  await page.mouse.move(195, 300);
  for (
    let turn = 0;
    turn < 80 && (await approve(page, BACKUPS.action).isDisabled());
    turn += 1
  ) {
    await page.mouse.wheel(0, 12);
    await page.waitForTimeout(30);
  }
  await expect(approve(page, BACKUPS.action)).toBeEnabled();
  await expect(homeNotice(page)).toContainText("Approved deploy.production.");
  expect(await hasLastWordsOnTop(page)).toBe(true);
  expect(await approve(page, BACKUPS.action).boundingBox()).toEqual(foot);
});

for (const [zoom, width, height] of [
  ["400 %", 320, 256],
  ["200 %", 640, 360],
] as const)
  test(`[control:b22-e2e-zoom] at a zoom of ${zoom} a person reads the whole Approval before the button works`, async ({
    page,
    board,
  }) => {
    const approval = await requestApproval(board, NOT_SHORT);
    await page.setViewportSize({ width, height });
    await board.alice.login(page);
    await openHome(page, board, `?report=${approval.id}`);
    const button = approve(page, BACKUPS.action);
    await expect(button).toBeDisabled();
    await page.waitForTimeout(PLACE_IS_STEADY_MS);
    await page.getByText(BACKUPS.consequences).last().click();
    for (
      let turn = 0;
      turn < 200 && !(await hasLastWordsOnTop(page));
      turn += 1
    ) {
      await page.mouse.wheel(0, 12);
      await page.waitForTimeout(20);
    }
    expect(await hasLastWordsOnTop(page)).toBe(true);
    await press(button);
    await expect(homeNotice(page)).toContainText("Approved delete.backups.");
    expect(await countDecisions(board, approval.id)).toBe(1);
  });

test("[control:b22-e2e-rest-keyboard] with the keyboard alone, a person goes to the end of the text and approves, and the focus is never lost", async ({
  page,
  board,
}) => {
  const approval = await requestApproval(board, NOT_SHORT);
  await page.setViewportSize({ width: 390, height: 640 });
  await board.alice.login(page);
  await openFirst(page, board);
  const button = approve(page, BACKUPS.action);
  await expect(button).toHaveAccessibleDescription("There is more text below.");
  await page.waitForTimeout(PLACE_IS_STEADY_MS);
  await page.keyboard.press("a");
  await expect(
    page.getByRole("button", { name: "Show the rest" }),
  ).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(readiness(page)).toBeFocused();
  expect(await hasLastWordsOnTop(page)).toBe(true);
  await expect(button).toHaveAccessibleDescription(WORKS_NOW);
  await page.keyboard.press("Tab");
  await expect(button).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(homeNotice(page)).toContainText("Approved delete.backups.");
  expect(await countDecisions(board, approval.id)).toBe(1);
});

test("[control:b22-e2e-tab-to-approve] the key Tab alone brings the end of the text on the screen before it comes to Approve", async ({
  page,
  board,
}) => {
  const approval = await requestApproval(board, NOT_SHORT);
  await page.setViewportSize({ width: 390, height: 640 });
  await board.alice.login(page);
  await openFirst(page, board);
  const button = approve(page, BACKUPS.action);
  await expect(button).toBeDisabled();
  const isFocused = () =>
    button.evaluate((element) => element === document.activeElement);
  let hasSeenEnd = false;
  for (let turn = 0; turn < 20 && !(await isFocused()); turn += 1) {
    await page.keyboard.press("Tab");
    await page.waitForTimeout(100);
    hasSeenEnd ||= await hasLastWordsOnTop(page);
  }
  expect(hasSeenEnd).toBe(true);
  await expect(button).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(homeNotice(page)).toContainText("Approved delete.backups.");
  expect(await countDecisions(board, approval.id)).toBe(1);
});

test("[control:b05-e2e-careful-press] a person who scrolls to the end of the text with the wheel can approve soon after", async ({
  page,
  board,
}) => {
  for (let n = 0; n < 14; n += 1)
    await board.bob.write("requests", {
      conversationId: board.general,
      assigneeParticipantId: board.alice.id,
      title: `Request ${n}`,
      body: "Please look",
    });
  const approval = await requestApproval(board, {
    ...DEPLOY,
    consequences: "Customers get the new version.\n".repeat(11),
  });
  await page.setViewportSize({ width: 1280, height: 640 });
  await board.alice.login(page);
  await openFirst(page, board);
  await expect(approve(page)).toBeDisabled();
  const place = await pane(page).boundingBox();
  if (place === null) throw new Error("Expected the pane");
  await page.mouse.move(place.x + place.width / 2, 300);
  for (
    let turn = 0;
    turn < 60 && (await approve(page).isDisabled());
    turn += 1
  ) {
    await page.mouse.wheel(0, 60);
    await page.waitForTimeout(30);
  }
  await page.waitForTimeout(300);
  const box = await approve(page).boundingBox();
  if (box === null) throw new Error("Expected the button");
  await page.mouse.click(box.x + 40, box.y + box.height / 2);
  await expect(homeNotice(page)).toContainText("Approved deploy.production.");
  expect(await countDecisions(board, approval.id)).toBe(1);
});

test("[control:b05-e2e-cancelled-while-typing] when the other side cancels, the text stays in its field and the next letters go nowhere", async ({
  page,
  board,
}) => {
  const other = await requestApproval(board, DEPLOY);
  const request = await board.bob.write("requests", {
    conversationId: board.general,
    assigneeParticipantId: board.alice.id,
    title: "Check the invoice text",
    body: "Is the total right?",
  });
  await board.alice.login(page);
  await openHome(page, board);
  await row(page, "Check the invoice text").click();
  const text = pane(page).locator("textarea");
  await press(page.getByRole("button", { name: "Decline", exact: true }));
  await expect(text).toBeFocused();
  await page.keyboard.type("Not today");
  await board.bob.write("requests/cancel", {
    requestId: field(request.request),
  });
  await expect(pane(page)).toContainText("This no longer waits for you.", {
    timeout: 20_000,
  });
  await expect(text).toBeFocused();
  await page.keyboard.type(", back in the office on Monday and a day ", {
    delay: 40,
  });
  await expect(text).toHaveValue("Not today");
  await expect(paneTitle(page)).toHaveText("Check the invoice text");
  expect(await countDecisions(board, other.id)).toBe(0);
});

test("[control:b05-e2e-no-swap] when the shown Approval leaves the list, the pane keeps it and never opens a different one by itself", async ({
  page,
  board,
}) => {
  const older = await requestApproval(board, {
    ...DEPLOY,
    parameters: { database: "drop" },
  });
  const newer = await requestApproval(board, {
    ...DEPLOY,
    parameters: { database: "keep" },
  });
  await makeOlder(board, older.id, 5);
  await board.alice.login(page);
  await openFirst(page, board);
  await expect(pane(page)).toContainText("keep");
  await cancelAsAi(board, newer.id);
  await expect(approve(page)).toHaveCount(0, { timeout: 25_000 });
  await expect(pane(page)).toContainText("keep");
  await page.getByRole("button", { name: "Show the next one" }).focus();
  await page.keyboard.press("Enter");
  await expect(paneTitle(page)).toBeFocused();
  await expect(pane(page)).toContainText("drop");
  await cancelAsAi(board, older.id);
  await expect(approve(page)).toHaveCount(0, { timeout: 25_000 });
  await page.getByRole("button", { name: "Close", exact: true }).focus();
  await page.keyboard.press("Enter");
  await expect(pane(page)).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Home", level: 1 }),
  ).toBeFocused();
});

test("[control:b05-e2e-page-jumps] when the page jumps under the finger, a press on the old place of a button sends nothing", async ({
  page,
  board,
}) => {
  const action = "delete.customer.database.backups.in.europe";
  const approval = await requestApproval(board, { ...DEPLOY, action });
  await page.setViewportSize({ width: 390, height: 460 });
  await board.alice.login(page, `work?approvalId=${approval.id}`);
  const decline = page.getByRole("button", { name: "Decline", exact: true });
  await expect(decline).toBeEnabled();
  await decline.scrollIntoViewIfNeeded();
  await page.waitForTimeout(PLACE_IS_STEADY_MS);
  const place = await decline.boundingBox();
  if (place === null) throw new Error("Expected the button");
  const middle = [
    place.x + place.width / 2,
    place.y + place.height / 2,
  ] as const;
  await page.evaluate(() => {
    document.querySelector("[data-slot=side-pane]")?.scrollBy(0, -12);
  });
  await page.mouse.click(...middle);
  await expect(readiness(page)).toHaveText("The page moved. Select again.");
  await expect(readiness(page)).toBeFocused();
  await page.keyboard.press("Space");
  await page.waitForTimeout(300);
  expect(await countDecisions(board, approval.id)).toBe(0);
  await press(decline);
  await expect
    .poll(() => statusOf(board, approval.id), { timeout: 10_000 })
    .toBe("declined");
});

test("[control:b22-e2e-double-click-place] the late clicks of a double click leave the focus on the title of the next Approval, and not in its note", async ({
  page,
  board,
}) => {
  await page.setViewportSize({ width: 1440, height: 1100 });
  await requestApproval(board, DEPLOY);
  const second = await requestApproval(board, BACKUPS);
  await makeOlder(board, second.id, 5);
  await page.clock.install();
  await board.alice.login(page);
  await openFirst(page, board);
  const title = paneTitle(page);
  await expect(title).toHaveText(DEPLOY.consequences);
  await expect(approve(page)).toBeEnabled();
  await page.waitForTimeout(PLACE_IS_STEADY_MS);
  const place = await approve(page).boundingBox();
  if (place === null) throw new Error("Expected the button");
  const middle = [
    place.x + place.width / 2,
    place.y + place.height / 2,
  ] as const;
  await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1_000);
  await page.mouse.click(...middle);
  for (let step = 0; step < 300; step += 1) {
    await page.clock.runFor(10);
    if (
      (await title.textContent()) === BACKUPS.consequences &&
      (await title.evaluate((node) => node === document.activeElement))
    )
      break;
  }
  await expect(title).toHaveText(BACKUPS.consequences);
  await expect(title).toBeFocused();
  const noteLabel = page.getByText(/^Note or question for/);
  for (let look = 0; look < 100 && !(await noteLabel.isVisible()); look += 1) {
    await page.waitForTimeout(20);
    await page.clock.runFor(1);
  }
  const label = await noteLabel.boundingBox();
  if (label === null) throw new Error("Expected the label of the note");
  for (const shift of [0, 0, middle[1] - label.y - label.height / 2]) {
    await pane(page).evaluate((content, top) => {
      content.style.marginTop = `${top}px`;
    }, shift + 16);
    await page.mouse.click(...middle, { clickCount: 2 });
    await page.clock.runFor(100);
    await expect(title).toBeFocused();
  }
  await page.clock.resume();
  await expect(readiness(page)).toHaveText(WORKS_NOW);
  await expect(title).toBeFocused();
  expect(await countDecisions(board, second.id)).toBe(0);
  await expect(page.getByLabel(/^Note or question/)).toHaveValue("");
  await page.keyboard.press("a");
  await expect(approve(page, "delete.backups")).toBeFocused();
});

for (const [wanted, words] of [
  ["note", "a click into the note goes there"],
  ["row", "a click on a different row opens it"],
] as const)
  test(`[control:b22-e2e-wanted-click] right after a decision, ${words}`, async ({
    page,
    board,
  }) => {
    await page.setViewportSize({ width: 1440, height: 1100 });
    await requestApproval(board, DEPLOY);
    const second = await requestApproval(board, BACKUPS);
    const third = await requestApproval(board, INVOICE);
    await makeOlder(board, second.id, 5);
    await makeOlder(board, third.id, 10);
    await page.clock.install();
    await board.alice.login(page);
    await openFirst(page, board);
    const title = paneTitle(page);
    await expect(title).toHaveText(DEPLOY.consequences);
    await expect(approve(page)).toBeEnabled();
    await page.waitForTimeout(PLACE_IS_STEADY_MS);
    const place = await approve(page).boundingBox();
    if (place === null) throw new Error("Expected the button");
    await page.clock.pauseAt((await page.evaluate(() => Date.now())) + 1_000);
    await page.mouse.click(
      place.x + place.width / 2,
      place.y + place.height / 2,
    );
    const isNextRead = async () =>
      (await title.textContent()) === BACKUPS.consequences &&
      (await title.evaluate((node) => node === document.activeElement));
    for (let step = 0; step < 300 && !(await isNextRead()); step += 1)
      await page.clock.runFor(10);
    await expect(title).toHaveText(BACKUPS.consequences);
    const note = page.getByLabel(/^Note or question/);
    for (let look = 0; look < 100 && !(await note.isVisible()); look += 1) {
      await page.waitForTimeout(20);
      await page.clock.runFor(1);
    }
    await (wanted === "note" ? note : row(page, INVOICE.consequences)).click();
    for (let step = 0; step < 30; step += 1) await page.clock.runFor(10);
    if (wanted === "note") {
      await expect(note).toBeFocused();
      await page.keyboard.type("Is it safe?");
      await expect(note).toHaveValue("Is it safe?");
      await expect(title).toHaveText(BACKUPS.consequences);
    } else await expect(title).toHaveText(INVOICE.consequences);
    expect(await countDecisions(board, second.id)).toBe(0);
  });

test("[control:b22-e2e-last-item] the late click of a double click on the last item opens no row of the list, and the result stays", async ({
  page,
  board,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await board.sql`insert into public.messages (id, workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, blocks)
    select gen_random_uuid(), ${board.id}, ${board.general}, ${board.bot}, 900 + n, 'task-' || n, repeat('0', 64),
      jsonb_build_array(jsonb_build_object('type', 'text', 'text', '[START] Task ' || n)) from generate_series(1, 30) n`;
  await board.sql`update public.participants set owner_participant_id = ${board.alice.id} where id = ${board.bot}`;
  await requestApproval(board, DEPLOY);
  await board.alice.login(page);
  await openFirst(page, board);
  await expect(approve(page)).toBeEnabled();
  await page.waitForTimeout(PLACE_IS_STEADY_MS);
  const place = await approve(page).boundingBox();
  if (place === null) throw new Error("Expected the button");
  const middle = [
    place.x + place.width / 2,
    place.y + place.height / 2,
  ] as const;
  await page.mouse.click(...middle);
  await expect(paneTitle(page)).toHaveCount(0);
  await page.mouse.click(...middle);
  await page.waitForTimeout(200);
  await expect(paneTitle(page)).toHaveCount(0);
  await expect(homeNotice(page)).toContainText("Approved deploy.production.");
  await expect(
    page.getByRole("heading", { name: "Home", level: 1 }),
  ).toBeFocused();
  await page.waitForTimeout(700);
  await page.mouse.click(...middle);
  await expect(paneTitle(page)).toHaveCount(1);
});

test("[control:b22-e2e-late-refusal] a refusal that comes after the person opened a different item says so first and leads back", async ({
  page,
  board,
}) => {
  await requestApproval(board, DEPLOY);
  await requestApproval(board, INVOICE);
  await board.alice.login(page);
  await openHome(page, board);
  await row(page, DEPLOY.consequences).click();
  await expect(approve(page)).toBeEnabled();
  let release = () => {};
  const isReleased = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/decide", async (route) => {
    await isReleased;
    await route.fulfill({
      status: 402,
      json: { error: { code: "QUOTA_EXCEEDED", message: "read only" } },
    });
  });
  await press(approve(page));
  await row(page, INVOICE.consequences).click();
  await expect(paneTitle(page)).toHaveText(INVOICE.consequences);
  release();
  await expect(homeNotice(page)).toHaveText(
    /^Not done yet\. .*\(Customers get the new version\..*\)$/,
  );
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await expect(paneTitle(page)).toHaveText(DEPLOY.consequences);
  await expect(pane(page)).toContainText("read-only now");
});

test("[control:b22-e2e-unknown-over] when the server has the decision but its answer is lost, the notice never says that it is not done", async ({
  page,
  board,
}) => {
  const approval = await requestApproval(board, DEPLOY);
  await requestApproval(board, INVOICE);
  await board.alice.login(page);
  await openHome(page, board);
  await row(page, DEPLOY.consequences).click();
  let release = () => {};
  const isReleased = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/decide", async (route) => {
    await isReleased;
    await route.fetch();
    await route.abort();
  });
  await press(approve(page));
  await row(page, INVOICE.consequences).click();
  await expect(paneTitle(page)).toHaveText(INVOICE.consequences);
  release();
  await expect(homeNotice(page)).toHaveText(
    /^(The result is unknown\. Open it, and send again|This no longer waits for you\. Open it to see the result)\. \(Customers get the new version\./,
  );
  await expect(homeNotice(page)).toContainText(
    `This no longer waits for you. Open it to see the result. (${DEPLOY.consequences})`,
    { timeout: 25_000 },
  );
  expect(await statusOf(board, approval.id)).toBe("approved");
  await expect(row(page, DEPLOY.consequences)).toContainText(
    "No longer needs you",
  );
  await expect(row(page, DEPLOY.consequences)).not.toContainText("unknown");
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await expect(pane(page)).toContainText("Approved");
});

test("[control:b22-e2e-next-row] a quick press on the next row opens it, also when the two presses are close", async ({
  page,
  board,
}) => {
  await requestApproval(board, DEPLOY);
  await requestApproval(board, INVOICE);
  await page.setViewportSize({ width: 1440, height: 900 });
  await board.alice.login(page);
  await openHome(page, board);
  const upper = await row(page, INVOICE.consequences).boundingBox();
  const lower = await row(page, DEPLOY.consequences).boundingBox();
  if (upper === null || lower === null) throw new Error("Expected two rows");
  expect(lower.y).toBe(upper.y + upper.height);
  await page.mouse.click(upper.x + 200, lower.y - 6);
  await expect(paneTitle(page)).toHaveText(INVOICE.consequences);
  await page.mouse.click(upper.x + 200, lower.y + 6);
  await expect(paneTitle(page)).toHaveText(DEPLOY.consequences);
});

test("[control:b22-e2e-open-again] a row opens again at once after Escape, and its Approve still waits", async ({
  page,
  board,
}) => {
  const { id } = await requestApproval(board, DEPLOY);
  await page.setViewportSize({ width: 1440, height: 900 });
  await holdLateClickGuard(page);
  await board.alice.login(page);
  await openHome(page, board);
  await homeRowLink(page, DEPLOY.consequences).click();
  await expect(paneTitle(page)).toHaveText(DEPLOY.consequences);
  await page.keyboard.press("Escape");
  await expect(pane(page)).toHaveCount(0);
  await homeRowLink(page, DEPLOY.consequences).click();
  await expect(paneTitle(page)).toHaveText(DEPLOY.consequences);
  await page.keyboard.press("Shift");
  await approve(page).dispatchEvent("click");
  await expect(approve(page)).toBeDisabled();
  await expect(readiness(page)).toHaveText("The buttons work in a moment.");
  expect(await countDecisions(board, id)).toBe(0);
});

for (const [way, isLink] of [
  ["a press", false],
  ["a link", true],
] as const)
  test(`[control:b22-e2e-open-while-closing] a press on a row in the moment of the close opens this row, after ${way}`, async ({
    page,
    board,
  }) => {
    const deploy = await requestApproval(board, DEPLOY);
    await requestApproval(board, INVOICE);
    await page.setViewportSize({ width: 1440, height: 900 });
    await board.alice.login(page);
    await openHome(page, board, isLink ? `?report=${deploy.id}` : "");
    if (!isLink) await homeRowLink(page, DEPLOY.consequences).click();
    await expect(paneTitle(page)).toHaveText(DEPLOY.consequences);
    const close = page.getByRole("button", { name: "Close", exact: true });
    for (const waitMs of WAITS_AFTER_CLOSE_MS)
      for (const { consequences } of [INVOICE, INVOICE, DEPLOY]) {
        await pressSoonAfter(close, homeRowLink(page, consequences), waitMs);
        await expect(paneTitle(page)).toHaveText(consequences);
      }
    await close.click();
    await expect(pane(page)).toHaveCount(0);
  });

test("[control:b05-e2e-second-click] the second click of a double click never sends the answer that waits in the next row", async ({
  page,
  board,
}) => {
  await board.bob.write("knowledge/requests", {
    conversationId: board.general,
    recipientParticipantId: board.alice.id,
    question: "Which bank do we use?",
    purpose: "Pay the supplier",
  });
  await requestApproval(board, DEPLOY);
  await board.alice.login(page);
  await openHome(page, board);
  await row(page, "Which bank do we use?").click();
  await page.getByLabel("Answer", { exact: true }).fill("The blue one, but");
  await row(page, DEPLOY.consequences).click();
  await press(approve(page));
  await expect(paneTitle(page)).toHaveText("Which bank do we use?");
  const send = page.getByRole("button", { name: "Send answer" });
  await expect(send).toBeDisabled();
  await send.click({ force: true });
  await page.waitForTimeout(500);
  const [stored] =
    await board.sql`select count(*)::int as n from public.knowledge_responses where workspace_id = ${board.id}`;
  expect(stored?.n).toBe(0);
});

test("[control:b05-e2e-start-of-text] a different row opens at its start, and each value of an Approval has room in the Thread", async ({
  page,
  board,
}) => {
  const lines = Array.from({ length: 90 }, (_, n) => `Line ${n}`).join("\n");
  for (const title of ["Second long Request", "First long Request"])
    await board.bob.write("requests", {
      conversationId: board.general,
      assigneeParticipantId: board.alice.id,
      title,
      body: lines,
    });
  const approval = await requestApproval(board, {
    ...DEPLOY,
    parameters: { commit: "3298afd0c1f2e3d4a5b6978812345678" },
  });
  await board.alice.login(page);
  await openHome(page, board);
  const title = paneTitle(page);
  for (const name of ["Second long Request", "First long Request"]) {
    await row(page, name).click();
    await expect(pane(page)).toContainText("Line 89");
  }
  await page
    .locator("[data-slot=side-pane-body]")
    .evaluate((body) => body.scrollTo(0, body.scrollHeight));
  await expect(title).not.toBeInViewport();
  await row(page, "Second long Request").click();
  await expect(title).toHaveText("Second long Request");
  await expect(title).toBeInViewport();
  const widthOf = async () =>
    (await page.getByTestId("parameters").locator("dd").boundingBox())?.width;
  await page.goto(`${board.url}approvals?approvalId=${approval.id}`);
  await expect(page.getByTestId("parameters")).toBeVisible();
  expect(await widthOf()).toBeGreaterThan(200);
  const [origin] =
    await board.sql`select id from public.messages where approval_id = ${approval.id}`;
  await page.goto(`${board.url}channels/general?thread=${origin?.id}`);
  const thread = page.getByRole("dialog").or(page.getByRole("complementary"));
  await expect(
    thread.getByTestId("parameters").locator("dd").first(),
  ).toBeVisible();
  const inThread = await thread
    .getByTestId("parameters")
    .locator("dd")
    .first()
    .boundingBox();
  expect(inThread?.width).toBeGreaterThan(200);
});

test("[control:b05-e2e-read-only] in a read-only Workspace the pane says so before the press, and Decline still works", async ({
  page,
  board,
}) => {
  const approval = await requestApproval(board, {
    ...DEPLOY,
    parameters: { script: LONG_SCRIPT },
  });
  await endPlan(board);
  await board.alice.login(page);
  await openFirst(page, board);
  await expect(pane(page)).toContainText(
    "This Workspace is read-only now. You can only decline.",
  );
  await expect(readiness(page)).toHaveText(
    "You can only decline this Approval.",
  );
  await expect(approve(page)).toHaveCount(0);
  await press(page.getByRole("button", { name: "Decline", exact: true }));
  await expect(homeNotice(page)).toContainText("Declined deploy.production.");
  expect(await statusOf(board, approval.id)).toBe("declined");
});

test("[control:b05-e2e-back-to-list] on a phone a lost answer shows in the list, and the page keeps its place", async ({
  page,
  board,
}) => {
  await requestApproval(board, INVOICE);
  await requestApproval(board, DEPLOY);
  await page.setViewportSize({ width: 390, height: 844 });
  await board.alice.login(page);
  await openHome(page, board);
  await row(page, DEPLOY.consequences).click();
  let release = () => {};
  const isReleased = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/decide", async (route) => {
    await isReleased;
    await route.abort();
  });
  await press(approve(page));
  await expect(readiness(page)).toHaveText("Your decision is on its way.");
  await page.goBack();
  await expect(pane(page)).toHaveCount(0);
  release();
  await expect(homeNotice(page)).toHaveText(
    `The result is unknown. Open it, and send again. (${DEPLOY.consequences})`,
  );
  await expect(homeNotice(page)).toBeInViewport();
  await expect(row(page, DEPLOY.consequences)).toContainText(
    "The result is unknown.",
  );
});

test("[control:b05-e2e-removed-person] a person who loses the Workspace sees no item any more, and the page stops to read", async ({
  page,
  board,
}) => {
  const request = await board.alice.write("requests", {
    conversationId: board.general,
    assigneeParticipantId: board.bob.id,
    title: "Order new chairs",
    body: "Six chairs",
  });
  await board.bob.login(page);
  await openFirst(page, board);
  await expect(pane(page)).toContainText("Six chairs");
  await page.waitForTimeout(10_500);
  await board.sql`update public.participants set revoked_at = clock_timestamp() where id = ${board.bob.id}`;
  await expect(page.getByTestId("realtime-revoked-alert")).toBeVisible({
    timeout: 15_000,
  });
  await expect(pane(page)).toHaveCount(0);
  await expect(row(page, "Order new chairs")).toHaveCount(0);
  await expect(navCount(page)).toHaveCount(0);
  await expect(
    page.getByText("You cannot read this Workspace any more."),
  ).toBeVisible();
  const late: string[] = [];
  page.on("request", (sent) => {
    if (sent.url().includes("/reports?")) late.push(sent.url());
  });
  await board.alice.write("requests/cancel", {
    requestId: field(request.request),
  });
  await page.waitForTimeout(11_000);
  expect(late).toEqual([]);
});

test("[control:b05-e2e-unknown] after a lost answer the row stays, and a second send stores one decision", async ({
  page,
  board,
}) => {
  const approval = await requestApproval(board, DEPLOY);
  await requestApproval(board, INVOICE);
  await board.alice.login(page);
  await openHome(page, board);
  await row(page, DEPLOY.consequences).click();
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
  await press(approve(page));
  await expect(pane(page)).toContainText("The result is unknown.");
  await expect(row(page, DEPLOY.consequences)).toHaveCount(1);
  await expect(approve(page)).toBeDisabled();
  await row(page, INVOICE.consequences).click();
  await expect(approve(page, "send.invoice")).toBeEnabled();
  await row(page, DEPLOY.consequences).click();
  await expect(pane(page)).toContainText("The result is unknown.");
  await expect(page.getByLabel(/^Note or question/)).toHaveValue("Ship it");
  await page.unroute("**/decide");
  await press(page.getByRole("button", { name: "Send again", exact: true }));
  await expect(homeNotice(page)).toContainText("Approved deploy.production.");
  await expect(paneTitle(page)).toHaveText(INVOICE.consequences);
  await expect(paneTitle(page)).toBeFocused();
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
  await openFirst(page, board);
  await expect(approve(page)).toBeEnabled();
  await page.route("**/decide", (route) =>
    route.fulfill({
      status: 402,
      json: { error: { code: "QUOTA_EXCEEDED", message: "read only" } },
    }),
  );
  await press(approve(page));
  await expect(pane(page)).toContainText("The Workspace is read-only now");
  await expect(
    page.getByText("The Workspace is read-only now", { exact: false }),
  ).toBeInViewport();
  await expect(row(page, DEPLOY.consequences)).toHaveCount(1);
  await page.unroute("**/decide");
  let release = () => {};
  const isReleased = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/decide", async (route) => {
    await isReleased;
    await route.continue();
  });
  await press(approve(page));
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
  await openFirst(page, board);
  await press(page.getByRole("button", { name: "Ask a question" }));
  await expect(page.getByTestId("question-readiness")).toHaveText(
    "Write your question first.",
  );
  const note = page.getByLabel(/^Note or question/);
  await expect(note).toBeFocused();
  await note.fill("Is the backup ready?");
  await press(page.getByRole("button", { name: "Ask a question" }));
  await expect(homeNotice(page)).toContainText(
    "Question about deploy.production sent.",
  );
  await expect(page.getByTestId("home-summary")).toHaveText(
    "Nothing needs you",
  );
  await page.goto(`${board.url}work?approvalId=${approval.id}`);
  await expect(pane(page)).toContainText(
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
  await expect(row(page, DEPLOY.consequences)).toContainText(
    "Your question has an answer",
    {
      timeout: 25_000,
    },
  );
  await row(page, DEPLOY.consequences).click();
  await expect(pane(page)).toContainText("Alpha Bot answered your question.");
  await expect(pane(page)).toContainText("Question: Is the backup ready?");
  await expect(pane(page)).toContainText("Answer: Yes, from 09:00");
  await page.evaluate(() => Reflect.set(window, "__nechSamePage", true));
  await pane(page).getByRole("link", { name: "Open the Thread" }).click();
  await page.waitForURL((url) => url.searchParams.get("thread") === origin?.id);
  expect(await page.evaluate(() => Reflect.get(window, "__nechSamePage"))).toBe(
    true,
  );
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
  await openFirst(page, board);
  await expect(pane(page)).toContainText("Is the total right?");
  await press(page.getByRole("button", { name: "Decline", exact: true }));
  await page.getByLabel("Reason, if you want to give one").fill("No time");
  await press(page.getByRole("button", { name: "Decline", exact: true }));
  await expect(homeNotice(page)).toHaveText("Declined. Check the invoice text");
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
  await openFirst(page, board);
  await expect(pane(page)).toContainText("A live page");
  await press(page.getByRole("button", { name: "Ask a question" }));
  await expect(page.getByLabel("Your question")).toBeFocused();
  await page.getByLabel("Your question").fill("Which address?");
  await press(page.getByRole("button", { name: "Ask a question" }));
  await expect(homeNotice(page)).toHaveText(
    "Question sent. Finish the launch page",
  );
  await board.bob.write("knowledge/requests", {
    conversationId: board.general,
    recipientParticipantId: board.alice.id,
    question: "Which bank do we use?",
    purpose: "Pay the supplier",
  });
  await openFirst(page, board);
  await expect(pane(page)).toContainText("Pay the supplier");
  await page.getByLabel("Answer", { exact: true }).fill("The blue one");
  await press(page.getByRole("button", { name: "Send answer" }));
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
    await row(page, DEPLOY.consequences).click();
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
  await press(page.getByRole("button", { name: "Send answer" }));
  await expect(pane(page)).toContainText("The result is unknown.");
  await lookAway();
  await page.unroute(`**/knowledge/${id}`);
  await press(page.getByRole("button", { name: "Send again", exact: true }));
  await expect(homeNotice(page)).toHaveText(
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
  await openFirst(page, board);
  const choose = (name: string) =>
    press(page.getByRole("button", { name, exact: true }));
  const decided = homeNotice(page);
  await expect(pane(page)).toContainText("Which month?");
  await expect(pane(page).getByTestId("parameters")).toHaveText("year2026");
  await page.getByLabel("Your answer").fill("December");
  await choose("Send answer");
  await expect(decided).toHaveText(`Answer sent. ${title}`);
  for (const [text, action, field, done] of [
    ["Seven", "Send back", "Add the total", "Sent back"],
    ["Seven, 900 pounds", "Accept result", "", "Result accepted"],
  ] as const) {
    await board.bob.write("requests/respond", {
      requestId,
      leaseToken,
      text,
      data: { open: 7 },
    });
    await openFirst(page, board);
    await expect(pane(page)).toContainText(text);
    await expect(pane(page)).toContainText("Data of the result");
    await choose(action);
    if (field !== "") {
      await page.getByLabel("Say what must change").fill(field);
      await choose(action);
    }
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
  await expect(page.getByTestId("home-summary")).toHaveText("1 needs you");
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
    select ${board.id}, ${board.general}, ${board.bot}, ${board.alice.id}, 'step.' || g, '{}'::jsonb, repeat('0', 64), 'Reason', 'Mail ' || g || ' goes out', 'pending',
      now() + interval '1 day', 'many-' || g, repeat('0', 64), now() - g * interval '1 minute' from generate_series(1, 60) g`;
  await board.alice.login(page);
  await openHome(page, board);
  await expect(page.getByTestId("home-summary")).toHaveText("60 need you");
  await expect(navCount(page)).toHaveText("60");
  await expect(needsYou(page).getByTestId("report-row")).toHaveCount(50);
  await page.getByRole("button", { name: "Show more (10 left)" }).click();
  await expect(needsYou(page).getByTestId("report-row")).toHaveCount(60);
  await row(page, "Mail 55 goes out").click();
  await requestApproval(board, DEPLOY);
  await expect(homeNotice(page)).toHaveText("1 more needs you.", {
    timeout: 25_000,
  });
  await expect(needsYou(page).getByRole("heading", { level: 2 })).toHaveText(
    "Needs you 61",
  );
  await expect(navCount(page)).toHaveText("61");
  await expect(paneTitle(page)).toHaveText("Mail 55 goes out");
  await page.getByRole("button", { name: "Show new order" }).click();
  await expect(needsYou(page).getByTestId("report-row").first()).toContainText(
    DEPLOY.consequences,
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
  await requestApproval(board, INVOICE);
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible({
    timeout: 25_000,
  });
  await expect(navCount(page)).toHaveText("1");
  await expect(row(page, DEPLOY.consequences)).toHaveCount(1);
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
      await row(page, DEPLOY.consequences).click();
      await expect(page.getByTestId("approval-readiness")).toHaveText(
        "Show all of the text before you approve.",
      );
      await assertZeroAxeViolations(page, `Approval, ${theme}, ${width}`);
      await page.getByRole("button", { name: "Show all of the text" }).click();
      await assertZeroAxeViolations(page, `More text, ${theme}, ${width}`);
      await page.getByRole("button", { name: "Show the rest" }).click();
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
      await row(page, DEPLOY.consequences).click();
      await page.getByRole("button", { name: "Show all of the text" }).click();
      await page.getByRole("button", { name: "Show the rest" }).click();
      await press(approve(page));
      await expect(homeNotice(page)).toContainText(
        "Approved deploy.production.",
      );
      await expect(page.getByTestId("home-summary")).toHaveText(
        "Nothing needs you",
      );
      await assertZeroAxeViolations(page, `Decided, ${theme}, ${width}`);
    });
  }
}

test("[control:b05-e2e-long-name] a long name with no space never makes a decision wider than a phone", async ({
  page,
  board,
}) => {
  await board.sql`update public.participants set display_name = ${"Buchhaltung".repeat(10)} where id in (${board.bot}, ${board.bob.id})`;
  const approval = await requestApproval(board, DEPLOY);
  await board.bob.write("requests", {
    conversationId: board.general,
    assigneeParticipantId: board.alice.id,
    title: "Check the invoice text",
    body: "Is the total right?",
  });
  await board.alice.login(page);
  const findExtraWidth = () =>
    page.evaluate(
      () =>
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
    );
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 900 });
    for (const title of [DEPLOY.consequences, "Check the invoice text"]) {
      await openHome(page, board);
      expect(await findExtraWidth()).toBe(0);
      await row(page, title).click();
      if (title !== DEPLOY.consequences)
        await press(page.getByRole("button", { name: "Decline", exact: true }));
      await expect(pane(page).locator("textarea")).toBeVisible();
      expect(await findExtraWidth()).toBe(0);
      const field = await pane(page).locator("textarea").boundingBox();
      expect((field?.x ?? 0) + (field?.width ?? Infinity)).toBeLessThanOrEqual(
        width,
      );
    }
    await page.goto(`${board.url}approvals?approvalId=${approval.id}`);
    await expect(approve(page)).toBeVisible();
    expect(await findExtraWidth()).toBe(0);
  }
});
