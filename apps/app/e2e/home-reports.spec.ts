import { randomUUID } from "node:crypto";
import { expect, type Locator, type Page } from "@playwright/test";
import {
  assertZeroAxeViolations,
  test,
  webOrigin,
  type Board,
} from "./support/harness";
import {
  chooseHomeAudience,
  clearHomeFilters,
  filterHome,
  homeGroup as group,
  homeNotice,
  homeRow as row,
  homeRowLink as rowLink,
  paneTitle,
} from "./support/home";

interface Post {
  readonly text: string;
  readonly hoursAgo?: number;
  readonly from?: string;
  readonly root?: string;
  readonly mention?: string;
  readonly conversationId?: string;
}

async function post(board: Board, ai: string, message: Post): Promise<string> {
  const id = randomUUID();
  const conversationId = message.conversationId ?? board.general;
  await board.sql.begin(async (tx) => {
    const [row] =
      await tx`update public.conversations set last_sequence = last_sequence + 1
      where id = ${conversationId} returning last_sequence`;
    await tx`insert into public.messages
      (id, workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, blocks, posted_at, thread_root_message_id)
      values (${id}, ${board.id}, ${conversationId}, ${message.from ?? ai}, ${row?.last_sequence}, ${id}, ${"0".repeat(64)},
        ${tx.json([{ type: "text", text: message.text }])}, ${new Date(Date.now() - (message.hoursAgo ?? 0) * 3_600_000)}, ${message.root ?? null})`;
    if (message.mention !== undefined)
      await tx`insert into public.message_mentions (workspace_id, conversation_id, message_id, mentioned_participant_id)
        values (${board.id}, ${conversationId}, ${id}, ${message.mention})`;
  });
  return id;
}

async function addAi(
  board: Board,
  name: string,
  owner: string,
  conversationIds: readonly string[] = [board.general],
): Promise<string> {
  const id = randomUUID();
  await board.sql`insert into public.participants (id, workspace_id, kind, role, display_name, handle, owner_participant_id)
    values (${id}, ${board.id}, 'agent', 'member', ${name}, ${"ai-" + id.slice(0, 8)}, ${owner})`;
  for (const conversationId of conversationIds)
    await board.sql`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
      values (${board.id}, ${conversationId}, ${id}, 'member')`;
  return id;
}

async function seedTasks(board: Board) {
  const codex = await addAi(board, "Codex", board.alice.id, [
    board.general,
    board.vault,
  ]);
  const claude = await addAi(board, "Claude", board.bob.id);
  const search = await post(board, codex, {
    text: "[START] Make search fast\nPR: https://github.com/acme/shop/pull/7",
    hoursAgo: 5,
  });
  await post(board, codex, {
    text: "[REVIEW] First round",
    hoursAgo: 4,
    root: search,
  });
  await post(board, codex, {
    text: "[REVIEW] Second round\nEvidence: 12 tests pass\nRisk: low\nNext action: wait for the last check",
    hoursAgo: 3,
    root: search,
  });
  const index = await post(board, codex, {
    text: "[START] Choose an index",
    hoursAgo: 2,
  });
  await post(board, codex, {
    text: "[QUESTION] Which index do you want?",
    hoursAgo: 1,
    root: index,
  });
  await post(board, codex, { text: "[START] Translate help", hoursAgo: 30 });
  await post(board, codex, { text: "[DONE] Old export", hoursAgo: 40 });
  await post(board, codex, {
    text: "[START] Secret vault work",
    conversationId: board.vault,
  });
  await post(board, claude, { text: "[START] Bob private plan" });
  const ask = await post(board, claude, { text: "[START] Bob needs Alice" });
  await post(board, claude, {
    text: "[PR] @alice please approve the copy",
    root: ask,
    mention: board.alice.id,
  });
  return { codex, claude, search, index };
}

async function openHome(page: Page, board: Board, query = ""): Promise<void> {
  await page.goto(`/w/${board.slug}${query}`);
  await expect(
    page.getByRole("heading", { name: "Home", exact: true, level: 1 }),
  ).toBeVisible();
  await expect(page.getByTestId("reports-loading")).toHaveCount(0);
}

test("[control:b02-home-groups] Home is the first screen, with one row for each task in its group", async ({
  page,
  board,
}) => {
  await seedTasks(board);
  await board.alice.login(page);
  await page.goto("/");
  await expect(page).toHaveURL(`${webOrigin}/w/${board.slug}`);
  await expect(page.getByTestId("home-summary")).toHaveText("2 need you");
  await expect(group(page, "needs_you").getByTestId("report-row")).toHaveCount(
    2,
  );
  await expect(group(page, "needs_you")).toContainText("Bob needs Alice");
  await expect(group(page, "needs_you")).toContainText("Choose an index");
  await expect(group(page, "in_progress")).toContainText("Make search fast");
  await expect(group(page, "in_progress")).toContainText("Codex");
  await expect(group(page, "in_progress")).not.toContainText("Alice Owner");
  await expect(group(page, "needs_you")).toContainText("Claude, Bob Member");
  await expect(group(page, "in_progress")).toContainText(
    "wait for the last check",
  );
  await expect(group(page, "quiet")).toContainText("Translate help");
  await expect(group(page, "finished")).toContainText("Old export");
  await expect(row(page, "Bob private plan")).toHaveCount(0);
  await page.getByRole("button", { name: "More" }).click();
  await expect(
    page.getByRole("menuitem", { name: "All approvals" }),
  ).toHaveAttribute("href", `/w/${board.slug}/work?view=approvals`);
});

test("[control:b02-home-access] a member never sees a task of a Channel that the member is not in", async ({
  page,
  board,
}) => {
  await seedTasks(board);
  await board.bob.login(page);
  await openHome(page, board, "?whose=all");
  await expect(row(page, "Make search fast")).toHaveCount(1);
  await expect(row(page, "Bob private plan")).toHaveCount(1);
  await expect(page.getByText("Secret vault work")).toHaveCount(0);
  const reports = await page.request.get(
    `${webOrigin}${board.base}reports?audience=all`,
  );
  expect(reports.status()).toBe(200);
  expect(await reports.text()).not.toContain("vault");
});

test("[control:b22-e2e-all-ai-needs] in All AI, a question for a different person never says that it needs you", async ({
  page,
  board,
}) => {
  const { claude } = await seedTasks(board);
  const root = await post(board, claude, { text: "[START] Bob chooses" });
  await post(board, claude, { text: "[QUESTION] Red or blue?", root });
  await board.alice.login(page);
  await openHome(page, board);
  await chooseHomeAudience(page, "All AI");
  await expect(row(page, "Bob chooses")).toBeVisible();
  await expect(page.getByTestId("home-summary")).toHaveText("2 need you");
  const waiting = page.locator("[data-slot=list-group]").first();
  await expect(waiting.getByRole("heading")).toHaveText(/^Waits for a person/u);
  await expect(waiting.getByTestId("report-row")).toHaveCount(3);
  await expect(waiting.getByTestId("report-row")).toHaveText([
    "Bob chooses, waits for a person",
    "Bob needs Alice, needs you",
    "Choose an index, needs you",
  ]);
});

test("[control:b02-home-filters] filters by AI, Channel and stage stay in the URL after a reload", async ({
  page,
  board,
}) => {
  const { claude } = await seedTasks(board);
  await board.alice.login(page);
  await openHome(page, board);
  await chooseHomeAudience(page, "All AI");
  await filterHome(page, "AI", "Claude, Bob Member");
  await expect(page.getByTestId("report-row")).toHaveCount(2);
  await filterHome(page, "Stage", "Pull request");
  await expect(page.getByTestId("report-row")).toHaveCount(1);
  await expect(page).toHaveURL(new RegExp(`whose=all.*ai=${claude}.*stage=PR`));
  await page.reload();
  await expect(page.getByTestId("report-row")).toHaveCount(1);
  await expect(row(page, "Bob needs Alice")).toBeVisible();
  await clearHomeFilters(page);
  await filterHome(page, "Channel", "#vault");
  await expect(page.getByTestId("report-row")).toHaveCount(1);
  await expect(row(page, "Secret vault work")).toBeVisible();
});

test("[control:b02-home-detail] a report shows its facts, next action, latest report, trace and reply field in this order", async ({
  page,
  board,
}) => {
  const { search } = await seedTasks(board);
  await board.alice.login(page);
  await openHome(page, board);
  await row(page, "Make search fast").click();
  await expect(page).toHaveURL(new RegExp(`report=${search}`));
  await expect(paneTitle(page)).toHaveText("Make search fast");
  await expect(
    page.locator("[data-slot=side-pane] header").getByText("Review"),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "github.com/acme/shop#7" }),
  ).toHaveAttribute("href", "https://github.com/acme/shop/pull/7");
  await expect(page.getByTestId("report-next-action")).toContainText(
    "wait for the last check",
  );
  const latest = page.getByTestId("report-latest");
  await expect(latest.getByRole("term")).toHaveText(["Evidence", "Risk"]);
  await expect(page.getByTestId("report-trace").getByRole("link")).toHaveText([
    "Started",
    "Review, 2 times",
  ]);
  const tops = await Promise.all(
    [
      paneTitle(page),
      page.getByTestId("report-next-action"),
      latest,
      page.getByTestId("report-trace"),
      page.getByLabel("Reply to Codex"),
    ].map(async (part) => (await part.boundingBox())?.y ?? -1),
  );
  expect(tops).toEqual(tops.toSorted((a, b) => a - b));
  await page.getByRole("link", { name: "Open in chat" }).click();
  await expect(page).toHaveURL(
    new RegExp(`/channels/general\\?thread=${search}`),
  );
});

test("[control:b02-home-reply] a reply that failed goes to the Thread once, also after a second send", async ({
  page,
  board,
}) => {
  const { index } = await seedTasks(board);
  await board.alice.login(page);
  await openHome(page, board);
  await row(page, "Choose an index").click();
  await expect(page.getByTestId("report-next-action")).toContainText(
    "Which index do you want?",
  );
  await page.route("**/messages", async (route) => {
    await route.fetch();
    await route.abort();
  });
  await page.getByLabel("Reply to Codex").fill("Use the small one");
  await page.getByRole("button", { name: "Send reply" }).click();
  await expect(page.getByText("Your text is still here.")).toBeVisible();
  await page.unroute("**/messages");
  let release = () => {};
  const isReleased = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/messages", async (route) => {
    await isReleased;
    await route.continue();
  });
  await page.getByRole("button", { name: "Send again" }).click();
  await expect(page.getByRole("button", { name: "Sending" })).toBeDisabled();
  release();
  await expect(page.getByText("Reply sent.")).toBeVisible();
  await expect(page.getByTestId("report-trace")).toContainText(
    "Reply from Alice Owner",
  );
  const stored = await board.sql`select id from public.messages
    where thread_root_message_id = ${index} and sender_participant_id = ${board.alice.id}`;
  expect(stored).toHaveLength(1);
});

test("[control:b22-e2e-reply-edited] after a failed reply, the newest text comes back when the person opens the task again", async ({
  page,
  board,
}) => {
  await seedTasks(board);
  await board.alice.login(page);
  await openHome(page, board);
  await row(page, "Choose an index").click();
  await page.route("**/messages", (route) => route.abort());
  const field = page.getByLabel("Reply to Codex");
  await field.fill("Use the small one");
  await page.getByRole("button", { name: "Send reply" }).click();
  await expect(page.getByText("Your text is still here.")).toBeVisible();
  await field.fill("Use the small one, and call Bob first");
  await row(page, "Make search fast").click();
  await expect(field).toHaveValue("");
  await row(page, "Choose an index").click();
  await expect(paneTitle(page)).toHaveText("Choose an index");
  await expect(field).toHaveValue("Use the small one, and call Bob first");
});

test("[control:b02-home-live] live data changes an open row in its place, and a button shows the new order", async ({
  page,
  board,
}) => {
  const { codex, search } = await seedTasks(board);
  await board.alice.login(page);
  await openHome(page, board);
  await row(page, "Make search fast").click();
  await expect(page.getByTestId("report-trace")).toBeVisible();
  const titles = () =>
    page
      .getByTestId("report-row")
      .evaluateAll((rows) =>
        rows.map((item) => item.getAttribute("data-report-row")),
      );
  const before = await titles();
  await post(board, codex, {
    text: "[QUESTION] Can I merge?",
    root: search,
  });
  await expect(
    row(page, "Make search fast").getByTestId("report-next"),
  ).toHaveText("Can I merge?", { timeout: 25_000 });
  expect(await titles()).toEqual(before);
  await page.getByRole("button", { name: "Show new order" }).click();
  await expect(group(page, "needs_you")).toContainText("Make search fast");
  await expect(paneTitle(page)).toHaveText("Make search fast");
});

test("[control:b02-home-answered] a reply to the AI of another person keeps the task open, and the next text stays in the new order", async ({
  page,
  board,
}) => {
  await seedTasks(board);
  await board.alice.login(page);
  await openHome(page, board);
  await row(page, "Bob needs Alice").click();
  await expect(page.getByTestId("report-next-action")).toContainText(
    "Needs you",
  );
  const field = page.getByLabel("Reply to Claude");
  await field.fill("I approve the copy");
  await page.getByRole("button", { name: "Send reply" }).click();
  await expect(page.getByText("Reply sent.")).toBeVisible();
  await expect(page.getByTestId("report-next-action")).not.toContainText(
    "Needs you",
  );
  await field.fill("One more thing");
  await page.getByRole("button", { name: "Show new order" }).click();
  await expect(row(page, "Bob needs Alice")).toHaveCount(0);
  await expect(paneTitle(page)).toHaveText("Bob needs Alice");
  await expect(field).toHaveValue("One more thing");
});

test("[control:b02-home-link] a link opens a task that is not on the first page", async ({
  page,
  board,
}) => {
  const { codex } = await seedTasks(board);
  const old = await post(board, codex, {
    text: "[DONE] The oldest task",
    hoursAgo: 900,
  });
  await board.sql`insert into public.messages (id, workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, blocks, posted_at)
    select gen_random_uuid(), ${board.id}, ${board.vault}, ${codex}, 100 + g, 'many-' || g, repeat('0', 64),
      jsonb_build_array(jsonb_build_object('type', 'text', 'text', '[DONE] Small task ' || g)), now() - g * interval '1 hour'
    from generate_series(1, 60) g`;
  await board.alice.login(page);
  await openHome(page, board, `?report=${old}`);
  await expect(paneTitle(page)).toHaveText("The oldest task");
  await expect(rowLink(page, "The oldest task")).toHaveAttribute(
    "aria-current",
    "true",
  );
});

test("[control:b02-home-phone] on a phone a task opens over the list, and Back and Escape return to its row", async ({
  page,
  board,
}) => {
  await seedTasks(board);
  await board.alice.login(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await openHome(page, board);
  await expect(paneTitle(page)).toBeHidden();
  await row(page, "Make search fast").click();
  await expect(paneTitle(page)).toBeFocused();
  await expect(row(page, "Make search fast")).toBeHidden();
  await page.getByRole("button", { name: "Back" }).click();
  await expect(rowLink(page, "Make search fast")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(paneTitle(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(rowLink(page, "Make search fast")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(paneTitle(page)).toBeFocused();
  const entries = await page.evaluate(() => window.history.length);
  await page.goBack();
  await expect(rowLink(page, "Make search fast")).toBeFocused();
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Back" }).click();
  await expect(rowLink(page, "Make search fast")).toBeFocused();
  expect(await page.evaluate(() => window.history.length)).toBe(entries);
});

test("[control:b02-home-back-at-once] Back returns to the filtered list when the browser writes addresses slowly", async ({
  page,
  board,
}) => {
  await seedTasks(board);
  await page.addInitScript(() => {
    Object.defineProperty(window, "GestureEvent", { value: class {} });
  });
  await board.alice.login(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await openHome(page, board);
  await filterHome(page, "Stage", "Review");
  await row(page, "Make search fast").click();
  await expect(paneTitle(page)).toBeFocused();
  await page.goBack();
  await expect(rowLink(page, "Make search fast")).toBeFocused();
  await expect(page).toHaveURL(`${webOrigin}/w/${board.slug}?stage=REVIEW`);
  await page.keyboard.press("Enter");
  await expect(paneTitle(page)).toBeFocused();
  await page.goBack();
  await expect(rowLink(page, "Make search fast")).toBeFocused();
  await expect(page).toHaveURL(`${webOrigin}/w/${board.slug}?stage=REVIEW`);
});

test("[control:b02-home-keyboard] J, K and Enter open a task, and the keys stay text in the reply field", async ({
  page,
  board,
}) => {
  await seedTasks(board);
  await board.alice.login(page);
  await openHome(page, board);
  await expect(page.getByTestId("report-row").first()).toBeVisible();
  await page.keyboard.press("j");
  await expect(page.getByTestId("report-row").nth(0)).toBeFocused();
  await page.keyboard.press("j");
  await page.keyboard.press("j");
  await page.keyboard.press("k");
  await expect(page.getByTestId("report-row").nth(1)).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/report=/);
  const field = page.getByRole("textbox", { name: /^Reply to/ });
  await field.fill("");
  await field.pressSequentially("jk");
  await expect(field).toHaveValue("jk");
});

test("[control:b02-home-empty] a Workspace without reports says what makes a task show", async ({
  page,
  board,
}) => {
  await board.alice.login(page);
  await openHome(page, board);
  await expect(page.getByTestId("reports-empty")).toContainText(
    "Nothing needs you now",
  );
  await page.getByRole("button", { name: "Add your AI" }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
});

for (const { width, opener } of [
  { width: 1280, opener: "Ask" },
  { width: 390, opener: "More" },
])
  test(`[control:b22-e2e-ask] at ${width} px a person asks a question from Home, and the focus comes back`, async ({
    page,
    board,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await board.alice.login(page);
    await openHome(page, board);
    const button = page.getByRole("button", { name: opener, exact: true });
    const openDialog = async () => {
      await button.click();
      if (opener === "More")
        await page.getByRole("menuitem", { name: "Ask a question" }).click();
    };
    const dialog = page.getByRole("dialog", { name: "Ask question" });
    await openDialog();
    await expect(dialog).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(button).toBeFocused();
    await openDialog();
    await dialog.getByRole("combobox", { name: "Recipient" }).fill("Bob");
    await page.getByRole("option", { name: /Bob Member/ }).click();
    await dialog.getByLabel("Question", { exact: true }).fill("Which bank?");
    await dialog.getByLabel("Purpose").fill("The invoice");
    await page.mouse.click(3, 3);
    await expect(dialog.getByLabel("Question", { exact: true })).toHaveValue(
      "Which bank?",
    );
    await dialog.getByRole("button", { name: "Send question" }).click();
    await expect(dialog).toHaveCount(0);
    await expect(homeNotice(page)).toHaveText(
      "Question sent. The answer comes to All questions.",
    );
    await page.getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("menuitem", { name: "All questions" }).click();
    await expect(page.getByText("Which bank?").first()).toBeVisible();
  });

test("[control:b22-e2e-one-home] on a phone the word Home stands one time, and the bar above has the Workspace", async ({
  page,
  board,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await board.alice.login(page);
  await openHome(page, board);
  await expect(page.getByTestId("mobile-shell-bar")).toHaveText("Board");
  await expect(
    page.getByText("Home", { exact: true }).filter({ visible: true }),
  ).toHaveCount(1);
});

for (const theme of ["light", "dark"] as const) {
  for (const width of [1440, 390]) {
    test(`[control:b02-home-axe] Home has no accessibility finding in the ${theme} theme at ${width} px`, async ({
      page,
      board,
    }) => {
      await seedTasks(board);
      await page.emulateMedia({ colorScheme: theme });
      await page.setViewportSize({ width, height: 900 });
      await board.alice.login(page, "agents");
      await openHome(page, board);
      await expect(row(page, "Make search fast")).toBeVisible();
      await assertZeroAxeViolations(page, `Home, ${theme}, ${width}`);
      await row(page, "Choose an index").click();
      await expect(page.getByTestId("report-trace")).toBeVisible();
      await page.mouse.move(0, 0);
      await page.evaluate(() =>
        Promise.allSettled(
          document.getAnimations().map((animation) => animation.finished),
        ),
      );
      await assertZeroAxeViolations(page, `Home task, ${theme}, ${width}`);
      expect(
        await page.evaluate(
          () =>
            document.documentElement.scrollWidth -
            document.documentElement.clientWidth,
        ),
      ).toBeLessThanOrEqual(0);
    });
  }
}

async function seedManyTasks(board: Board): Promise<string> {
  const { claude } = await seedTasks(board);
  const target = await post(board, claude, {
    text: "[START] The task far below",
    hoursAgo: 20,
  });
  for (let n = 0; n < 55; n += 1)
    await post(board, claude, {
      text: `[START] Bob task ${n}`,
      hoursAgo: 1 + n / 10,
    });
  return target;
}

const chooseAudience = async (page: Page, name: "For you" | "All AI") => {
  await chooseHomeAudience(page, name);
  await expect(page.getByTestId("reports-loading")).toHaveCount(0);
};

test("[control:b22-e2e-search-in-cached-list] a link finds its task on a later page, also when that list was open before", async ({
  page,
  board,
}) => {
  const target = await seedManyTasks(board);
  await board.alice.login(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await openHome(page, board);
  await chooseAudience(page, "All AI");
  await expect(row(page, "Bob task 0")).toBeVisible();
  await chooseAudience(page, "For you");
  await expect(row(page, "Bob task 0")).toHaveCount(0);
  await page.evaluate((id) => {
    window.history.pushState(null, "", `?report=${id}`);
  }, target);
  await page.getByRole("button", { name: "Look in all AI" }).click();
  await expect(paneTitle(page)).toHaveText("The task far below");
});

test("[control:b22-e2e-filter-keeps-row] a new filter keeps the open task and the text of the person as long as the new list has the task", async ({
  page,
  board,
}) => {
  await seedTasks(board);
  await board.alice.login(page);
  await openHome(page, board);
  await chooseAudience(page, "All AI");
  await expect(row(page, "Bob private plan")).toBeVisible();
  await chooseAudience(page, "For you");
  await expect(row(page, "Bob private plan")).toHaveCount(0);
  await row(page, "Translate help").click();
  const title = paneTitle(page);
  await expect(title).toHaveText("Translate help");
  const steer = page.getByLabel("Reply to Codex");
  await steer.fill("Use the second plan");
  await chooseAudience(page, "All AI");
  await expect(row(page, "Bob private plan")).toBeVisible();
  await expect(title).toHaveText("Translate help");
  await expect(steer).toHaveValue("Use the second plan");
  await filterHome(page, "Stage", "Started");
  await expect(row(page, "Make search fast")).toHaveCount(0);
  await expect(steer).toHaveValue("Use the second plan");
  await filterHome(page, "Stage", "Done");
  await expect(row(page, "Old export")).toBeVisible();
  await expect(title).toHaveCount(0);
  await expect(page).not.toHaveURL(/report=/);
});

test("[control:b22-e2e-more-is-busy] a screen reader hears that more rows load", async ({
  page,
  board,
}) => {
  await seedManyTasks(board);
  await board.alice.login(page);
  await openHome(page, board, "?whose=all");
  let release = () => {};
  const isReleased = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(/\/reports\?.*cursor=/, async (route) => {
    await isReleased;
    await route.continue();
  });
  await page.getByRole("button", { name: /^Show more/ }).click();
  await expect(
    page.getByRole("button", { name: "Loading more" }),
  ).toHaveAttribute("aria-busy", "true");
  release();
  await expect(row(page, "The task far below")).toBeVisible();
});

test("[control:b22-e2e-rows-in-view] a person with 20 tasks sees 13 of them at 1440 x 900, and on a phone the first one starts at the top", async ({
  page,
  board,
}) => {
  const codex = await addAi(board, "Codex", board.alice.id);
  for (let n = 0; n < 20; n += 1) {
    const root = await post(board, codex, {
      text: `[START] Task number ${n}`,
      hoursAgo: 6 + n / 10,
    });
    await post(board, codex, {
      text: n < 3 ? "[QUESTION] Which one?" : "[PLAN] The next step",
      hoursAgo: 1 + n / 10,
      root,
    });
  }
  await board.alice.login(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openHome(page, board);
  const rows = page.locator("[data-slot=list-row]");
  await expect(rows).toHaveCount(20);
  expect(
    await rows.evaluateAll((elements) => {
      return elements.filter((element) => {
        const { top, bottom } = element.getBoundingClientRect();
        return top >= 0 && bottom <= window.innerHeight;
      }).length;
    }),
  ).toBeGreaterThanOrEqual(13);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect
    .poll(async () => (await rows.first().boundingBox())?.y)
    .toBeLessThanOrEqual(112);
});

test("[control:b22-e2e-band] a silence of 6 hours is a dashed line, and a screen reader hears it in words", async ({
  page,
  board,
}) => {
  const claude = await addAi(board, "Claude", board.alice.id);
  const root = await post(board, claude, {
    text: "[START] Insurance for the workshop",
    hoursAgo: 20,
  });
  for (const [text, hoursAgo] of [
    ["[STEP] Offers: the first one", 19],
    ["[STEP] Offers: two came in", 17.5],
    ["[QUESTION] Which offer do you want?", 2],
  ] as const)
    await post(board, claude, { text, hoursAgo, root });
  await board.alice.login(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  await openHome(page, board);
  const band = row(page, "Insurance for the workshop").getByTestId("time-band");
  await expect(band.locator("line")).toHaveCount(3);
  expect(
    await band
      .locator("line")
      .evaluateAll((lines) =>
        lines.map((line) => line.getAttribute("data-line")),
      ),
  ).toEqual(["solid", "dashed", "solid"]);
  await expect(band.locator("text")).toHaveText([
    "Question",
    "Offers ×2",
    "Started",
  ]);
  const place = await band.boundingBox();
  if (place === null) throw new Error("Expected the band");
  await page.mouse.click(place.x + place.width / 2, place.y + 10);
  await expect(paneTitle(page)).toHaveText("Insurance for the workshop");
  await expect(
    rowLink(page, "Insurance for the workshop"),
  ).toHaveAccessibleDescription(
    "Which offer do you want? Claude. #general. Started 20 h ago. Offers, 2 times, 17 h ago. Then the AI was silent for 15 h. Question 2 h ago. Waits for you.",
  );
});

test("[control:b22-e2e-filter-later-page] an open task and its text stay when the new list has the task on a later page", async ({
  page,
  board,
}) => {
  await seedManyTasks(board);
  await board.alice.login(page);
  await openHome(page, board);
  await row(page, "Old export").click();
  const field = page.getByLabel("Reply to Codex");
  await field.fill("Keep this text");
  await chooseHomeAudience(page, "All AI");
  await expect(row(page, "Bob task 0")).toBeVisible();
  await expect(row(page, "Old export")).toHaveCount(1);
  await expect(paneTitle(page)).toHaveText("Old export");
  await expect(field).toHaveValue("Keep this text");
});

test("[control:b22-e2e-reply-is-kept] a reply that nobody sent is still there after the person closes the task and opens it again", async ({
  page,
  board,
}) => {
  await seedTasks(board);
  await board.alice.login(page);
  await openHome(page, board);
  await row(page, "Make search fast").click();
  const field = page.getByLabel("Reply to Codex");
  await field.fill("Look at the index first");
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await expect(field).toHaveCount(0);
  await row(page, "Make search fast").click();
  await expect(field).toHaveValue("Look at the index first");
  await page.getByRole("button", { name: "Send reply" }).click();
  await expect(page.getByText("Reply sent.")).toBeVisible();
  await page.getByRole("button", { name: "Close", exact: true }).click();
  await row(page, "Make search fast").click();
  await expect(field).toHaveValue("");
});

test("[control:b22-e2e-hidden-menu] without the menu, the reply field stays inside the window", async ({
  page,
  board,
}) => {
  await seedTasks(board);
  await board.alice.login(page);
  await page.setViewportSize({ width: 1280, height: 720 });
  await openHome(page, board);
  await row(page, "Make search fast").click();
  await page.keyboard.press("Control+b");
  await expect(
    page.getByRole("complementary", { name: "Workspace navigation" }),
  ).toHaveCount(0);
  const send = page.getByRole("button", { name: "Send reply" });
  await expect(send).toBeInViewport({ ratio: 1 });
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollHeight -
        document.documentElement.clientHeight,
    ),
  ).toBe(0);
});

test("[control:b22-e2e-moved-row] the focus stays on a row that moves to a different group, and goes to its neighbour only when the row is gone", async ({
  page,
  board,
}) => {
  const { codex, search } = await seedTasks(board);
  await board.alice.login(page);
  await openHome(page, board);
  await rowLink(page, "Make search fast").focus();
  await post(board, codex, { text: "[QUESTION] Can I merge?", root: search });
  await expect(group(page, "needs_you")).toContainText("Make search fast", {
    timeout: 25_000,
  });
  await expect(rowLink(page, "Make search fast")).toBeFocused();
  await board.sql`update public.messages set deleted_at = now(), deleted_by_participant_id = ${codex}, blocks = '[]'::jsonb where id = ${search}`;
  await expect(row(page, "Make search fast")).toHaveCount(0, {
    timeout: 45_000,
  });
  expect(
    await page.evaluate(() =>
      document.activeElement?.hasAttribute("data-report-row"),
    ),
  ).toBe(true);
});

async function centerOf(target: Locator) {
  const box = await target.boundingBox();
  if (box === null) throw new Error("Expected a place on the screen");
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

const listPlace = (page: Page, title: string) =>
  rowLink(page, title).evaluate((link) => {
    for (let at = link.parentElement; at !== null; at = at.parentElement)
      if (at.scrollHeight > at.clientHeight + 40 && at.clientHeight > 200)
        return at.scrollTop;
    return null;
  });

async function moveRowTo(page: Page, title: string, y: number): Promise<void> {
  await expect(row(page, title)).toBeVisible();
  const { y: now } = await centerOf(row(page, title));
  await rowLink(page, title).evaluate((link, byPx) => {
    for (let at = link.parentElement; at !== null; at = at.parentElement)
      if (at.scrollHeight > at.clientHeight + 40 && at.clientHeight > 200) {
        at.scrollTop += byPx;
        return;
      }
  }, now - y);
}

for (const { width, height } of [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
])
  test(`[control:b22-e2e-second-press] at ${width} px the second press of a double click on a row sends no reply and opens no link`, async ({
    page,
    board,
  }) => {
    const cowork = await addAi(board, "Cowork", board.alice.id);
    for (let n = 0; n < 45; n += 1)
      await post(board, cowork, {
        text:
          n === 20
            ? "[START] The task in the middle\nPR: https://github.com/acme/shop/pull/7"
            : `[START] Task number ${n}`,
        hoursAgo: 1 + n / 10,
      });
    await page.setViewportSize({ width, height });
    await board.alice.login(page);
    await openHome(page, board);
    const title = "The task in the middle";
    await row(page, title).click();
    await page.getByLabel("Reply to Cowork").fill("Draft that is not ready");
    const send = await centerOf(
      page.getByRole("button", { name: "Send reply" }),
    );
    const link = await centerOf(
      page
        .locator("[data-slot=side-pane-facts]")
        .getByRole("link", { name: /#7/ }),
    );
    const close = page.getByRole("button", { name: /^(Close|Back)$/ });
    await close.click();
    for (const { x, y } of width === 390 ? [send, link] : [send]) {
      await expect(paneTitle(page)).toHaveCount(0);
      await moveRowTo(page, title, y);
      await page.mouse.click(x, y);
      await page.waitForTimeout(180);
      await page.mouse.click(x, y);
      await expect(paneTitle(page)).toHaveText(title);
      await page.waitForTimeout(900);
      expect(page.context().pages()).toHaveLength(1);
      await close.click();
    }
    const [sent] =
      await board.sql`select count(*)::int as n from public.messages where workspace_id = ${board.id} and sender_participant_id = ${board.alice.id}`;
    expect(sent?.n).toBe(0);
  });

test("[control:b22-e2e-scroll-stays] a task that moves to a different group leaves the list where the person reads", async ({
  page,
  board,
}) => {
  await seedManyTasks(board);
  const cowork = await addAi(board, "Cowork", board.alice.id);
  const moving = await post(board, cowork, {
    text: "[START] The task that moves",
    hoursAgo: 0.5,
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await board.alice.login(page);
  await openHome(page, board, "?whose=all");
  await row(page, "The task that moves").click();
  await page.keyboard.press("Escape");
  await expect(rowLink(page, "The task that moves")).toBeFocused();
  await moveRowTo(page, "Bob task 30", 400);
  await expect(row(page, "Bob task 30")).toBeInViewport();
  await post(board, cowork, { text: "[QUESTION] Go on?", root: moving });
  await expect(group(page, "needs_you")).toContainText("The task that moves", {
    timeout: 25_000,
  });
  await expect(row(page, "Bob task 30")).toBeInViewport();
  expect(await listPlace(page, "Bob task 30")).toBeGreaterThan(400);
});

test("[control:b22-e2e-filter-focus] after a filter goes away with its chip, the focus is on the title of Home", async ({
  page,
  board,
}) => {
  await seedTasks(board);
  await board.alice.login(page);
  await openHome(page, board, "?stage=REVIEW");
  await page.getByRole("button", { name: "Remove the filter Review" }).click();
  await expect(row(page, "Choose an index")).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Home", exact: true, level: 1 }),
  ).toBeFocused();
});

for (const width of [1440, 390, 320])
  test(`[control:b22-e2e-whose-ai] at ${width} px a long name of an AI does not hide its person, and a phone says that all AI are shown`, async ({
    page,
    board,
  }) => {
    const long = await addAi(
      board,
      "Buchhaltungsassistentin Hamburg Altona",
      board.bob.id,
    );
    await post(board, long, { text: "[START] Read the invoices", hoursAgo: 1 });
    await page.setViewportSize({ width, height: 844 });
    await board.alice.login(page);
    await openHome(page, board, "?whose=all");
    const person = row(page, "Read the invoices")
      .getByText(", Bob Member", { exact: true })
      .filter({ visible: true });
    await expect(person).toBeInViewport({ ratio: 1 });
    expect(
      await person.evaluate((part) => part.scrollWidth - part.clientWidth),
    ).toBe(0);
    const chip = page.getByRole("button", { name: "Remove the filter All AI" });
    if (width === 1440) {
      await expect(chip).toHaveCount(0);
      return;
    }
    await chip.click();
    await expect(page).not.toHaveURL(/whose=all/);
    await expect(row(page, "Read the invoices")).toHaveCount(0);
  });

test("[control:b22-e2e-back-to-place] Back from the chat shows the open task in the list again", async ({
  page,
  board,
}) => {
  await seedManyTasks(board);
  await page.setViewportSize({ width: 1440, height: 900 });
  await board.alice.login(page);
  await openHome(page, board, "?whose=all");
  await moveRowTo(page, "Bob task 40", 400);
  await row(page, "Bob task 40").click();
  await page.getByRole("link", { name: "Open in chat" }).click();
  await page.waitForURL(/channels/);
  await page.goBack();
  await expect(paneTitle(page)).toHaveText("Bob task 40");
  await expect(row(page, "Bob task 40")).toBeInViewport();
});

test("[control:b22-e2e-client] an open task says through which app the AI works", async ({
  page,
  board,
}) => {
  const { index } = await seedTasks(board);
  await board.sql`update public.messages set sender_harness = 'claude-code' where id = ${index}`;
  await board.alice.login(page);
  await openHome(page, board);
  await row(page, "Choose an index").click();
  await expect(page.locator("[data-slot=side-pane-facts]")).toContainText(
    "Codex through Claude Code",
  );
});
