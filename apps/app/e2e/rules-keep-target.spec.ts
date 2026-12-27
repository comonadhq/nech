import { randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import {
  assertZeroAxeViolations,
  choose,
  field,
  holdLateClickGuard,
  test,
  type Board,
} from "./support/harness";
import { addAi } from "./support/ai";
import { seedPerson } from "./support/people";

const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const chain = (page: Page) => page.getByLabel("maxHopDepth");
const messages = (page: Page) => page.getByLabel("maxWorkflowMessages");
const tab = (page: Page, name: string) =>
  page.getByRole("tab", { name, exact: true });

async function save(page: Page, status: number): Promise<unknown> {
  const receipt = page.waitForResponse(
    (response) =>
      response.url().endsWith("/policies") &&
      response.request().method() === "POST",
  );
  await button(page, "Save").click();
  const response = await receipt;
  expect(response.status()).toBe(status);
  return response.request().postDataJSON();
}

const writeRules = (
  board: Board,
  target: Readonly<Record<string, string>>,
  expectedVersion: number,
  rules: Readonly<Record<string, unknown>>,
) => board.alice.api("policies", { target, expectedVersion, rules });

const WORKSPACE = { scope: "workspace" } as const;
const result = (page: Page) =>
  page.locator("dl div").filter({ hasText: "maxHopDepth" }).locator("dd");

async function holdRefreshes(page: Page): Promise<() => void> {
  const isReleased = Promise.withResolvers<void>();
  await page.route(/_rsc=/u, async (route) => {
    const response = await route.fetch();
    await isReleased.promise;
    await route.fulfill({ response });
  });
  return isReleased.resolve;
}

test("[control:rules-target] with no target the page asks for one, and a draft stays with its AI when a new name comes first", async ({
  page,
  board,
}) => {
  await addAi(board, "Alpha Bot", board.alice.id);
  await board.alice.login(page, "governance");
  await tab(page, "participant").click();
  await expect(page.getByText("Choose a person or an AI first.")).toBeVisible();
  await expect(button(page, "Edit policy")).toHaveCount(0);
  await tab(page, "channel").click();
  await expect(page.getByText("Choose a channel first.")).toBeVisible();
  await expect(button(page, "Edit policy")).toHaveCount(0);
  await assertZeroAxeViolations(page, "rules with no target");
  await tab(page, "participant").click();
  await choose(page, "Participant", "@alpha-bot · Alpha Bot");
  await expect(
    page.getByRole("heading", {
      name: "Policy for @alpha-bot · Alpha Bot · Version 0",
    }),
  ).toBeVisible();
  await button(page, "Edit policy").click();
  await chain(page).fill("2");
  await seedPerson(board, "Aaron First");
  await board.alice.message("A new name comes first");
  await writeRules(board, WORKSPACE, 0, { maxHopDepth: 4 });
  await expect(result(page)).toHaveText("4");
  await expect(chain(page)).toHaveValue("2");
  expect(await save(page, 200)).toMatchObject({
    target: { scope: "participant", participantId: board.bot },
    rules: { maxHopDepth: 2 },
  });
});

test("[control:rules-reload] a reload takes the newest rules, keeps the own change, and asks when both changed the same rule", async ({
  page,
  board,
}) => {
  await writeRules(board, WORKSPACE, 0, {
    maxHopDepth: 5,
    maxWorkflowMessages: 40,
    burstPerMinute: 9,
  });
  await board.alice.login(page, "governance");
  await button(page, "Edit policy").click();
  await chain(page).fill("4");
  await writeRules(board, WORKSPACE, 1, {
    maxHopDepth: 5,
    maxWorkflowMessages: 10,
  });
  expect(await save(page, 409)).toMatchObject({ expectedVersion: 1 });
  await button(page, "Reload").press("Enter");
  await expect(chain(page)).toHaveValue("4");
  await expect(messages(page)).toHaveValue("10");
  await expect(page.getByLabel("burstPerMinute")).toHaveValue("");

  await writeRules(board, WORKSPACE, 2, {
    maxHopDepth: 1,
    maxWorkflowMessages: 10,
  });
  expect(await save(page, 409)).toMatchObject({
    expectedVersion: 2,
    rules: { maxHopDepth: 4, maxWorkflowMessages: 10 },
  });
  const apply = button(page, "Apply choices");
  await expect(apply).toBeDisabled();
  await expect(button(page, "Keep 1")).toBeVisible();
  await assertZeroAxeViolations(page, "two values for one rule");
  await button(page, "Use 4").press("Enter");
  await expect(button(page, "Save")).toBeDisabled();
  await writeRules(board, WORKSPACE, 3, {
    maxHopDepth: 0,
    maxWorkflowMessages: 8,
  });
  await expect(result(page)).toHaveText("0");
  await expect(button(page, "Use 4")).toHaveAttribute("aria-pressed", "true");
  await expect(button(page, "Keep 1")).toBeVisible();
  await apply.press("Enter");
  expect(await save(page, 409)).toMatchObject({
    expectedVersion: 3,
    rules: { maxHopDepth: 4, maxWorkflowMessages: 10 },
  });
  await expect(apply).toBeDisabled();
  await button(page, "Keep 0").press("Space");
  await apply.press("Enter");
  await expect(chain(page)).toHaveValue("0");
  expect(await save(page, 200)).toMatchObject({
    expectedVersion: 4,
    rules: { maxHopDepth: 0, maxWorkflowMessages: 8 },
  });
});

test("[control:rules-after-save] an edit directly after a save starts with the saved rules, before the page read them again", async ({
  page,
  board,
}) => {
  await board.alice.login(page, "governance");
  await button(page, "Edit policy").click();
  await chain(page).fill("2");
  const release = await holdRefreshes(page);
  await save(page, 200);
  await button(page, "Edit policy").click();
  await expect(chain(page)).toHaveValue("2");
  await messages(page).fill("9");
  expect(await save(page, 200)).toMatchObject({
    expectedVersion: 1,
    rules: { maxHopDepth: 2, maxWorkflowMessages: 9 },
  });
  release();
  await expect(result(page)).toHaveText("2");
  await expect(
    page.getByRole("heading", { name: "Policy for the workspace · Version 2" }),
  ).toBeVisible();
});

test("[control:rules-old-link] an old link says what it cannot read, and the page and its tabs stay", async ({
  page,
  board,
}) => {
  await board.sql`
    update public.participants set role = 'admin' where id = ${board.bob.id}`;
  await board.bob.login(
    page,
    `governance?scope=request&requestId=${randomUUID()}`,
  );
  await expect(
    page.getByText("Nech cannot find this request, or you cannot read it."),
  ).toBeVisible();
  await expect(button(page, "Edit policy")).toHaveCount(0);
  await assertZeroAxeViolations(page, "an old link");
  await tab(page, "workspace").click();
  await expect(button(page, "Edit policy")).toBeVisible();
  await page.goto(
    `${board.url}governance?scope=participant&participantId=${randomUUID()}`,
  );
  await expect(
    page.getByText("Nech cannot find this person or AI."),
  ).toBeVisible();
  await expect(button(page, "Edit policy")).toHaveCount(0);
  await page.goto(
    `${board.url}governance?scope=channel&conversationId=${randomUUID()}`,
  );
  await expect(
    page.getByText("Nech cannot find this channel, or you cannot read it."),
  ).toBeVisible();
  await expect(button(page, "Edit policy")).toHaveCount(0);
  await page.goto(
    `${board.url}governance?scope=workspace&conversationId=${board.vault}`,
  );
  await expect(
    page.getByText("You cannot read the result for this chat."),
  ).toBeVisible();
  await expect(button(page, "Edit policy")).toBeVisible();
});

for (const width of [1280, 390]) {
  test.describe(`[control:rules-one-press] at ${width} px`, () => {
    test.use({ viewport: { width, height: 844 } });
    test("a double press changes only the selected rule, and applying choices sends nothing", async ({
      page,
      board,
    }) => {
      const burst = page.getByLabel("burstPerMinute");
      await writeRules(board, WORKSPACE, 0, {
        maxHopDepth: 5,
        burstPerMinute: 9,
      });
      await board.alice.login(page, "governance");
      await button(page, "Edit policy").click();
      await chain(page).fill("8");
      await burst.fill("90");
      await writeRules(board, WORKSPACE, 1, {
        maxHopDepth: 1,
        burstPerMinute: 3,
      });
      await save(page, 409);
      let writes = 0;
      page.on("request", (r) => {
        if (r.method() === "POST" && r.url().endsWith("/policies")) writes++;
      });
      const apply = button(page, "Apply choices");
      const use = button(page, "Use 8");
      const other = button(page, "Use 90");
      await expect(
        page.getByText(
          "Somebody saved version 2 of these rules. For each rule, select “Keep” for the saved value or “Use” for yours. Apply your choices to review the draft before saving.",
          { exact: true },
        ),
      ).toBeInViewport();
      await expect(use).toBeInViewport();
      const place = await other.boundingBox();
      await use.dblclick();
      await expect(use).toHaveAttribute("aria-pressed", "true");
      await expect(other).toHaveAttribute("aria-pressed", "false");
      expect(await other.boundingBox()).toEqual(place);
      await expect(apply).toBeDisabled();
      await expect(button(page, "Save")).toBeDisabled();
      await button(page, "Keep 3").click();
      await apply.dblclick();
      await expect(chain(page)).toHaveValue("8");
      await expect(burst).toHaveValue("3");
      await expect(button(page, "Save")).toBeEnabled();
      expect(writes).toBe(0);
      expect(await save(page, 200)).toMatchObject({
        expectedVersion: 2,
        rules: { maxHopDepth: 8, burstPerMinute: 3 },
      });
    });
  });
}

async function revokeOnSave(page: Page, board: Board) {
  const setRole = (role: "owner" | "member") => board.sql`
    update public.conversation_members set role = ${role}
    where conversation_id = ${board.general} and participant_id = ${board.bob.id}`;
  await setRole("owner");
  await board.bob.login(
    page,
    `governance?scope=channel&conversationId=${board.general}`,
  );
  await button(page, "Edit policy").click();
  await chain(page).fill("2");
  await page.route(
    /\/policies$/u,
    async (route) => {
      await setRole("member");
      await route.continue();
    },
    { times: 1 },
  );
  return () => setRole("owner");
}

test("[control:rules-right-ends] when the right ends during an edit, the text stays, the page says why, and the form opens again with the right", async ({
  page,
  board,
}) => {
  const target = { scope: "channel", conversationId: board.general } as const;
  const restore = await revokeOnSave(page, board);
  const release = await holdRefreshes(page);
  const why = page.getByText(
    "Only a person who manages this Channel can change this Policy.",
  );
  try {
    expect(await save(page, 403)).toMatchObject({ target });
    await expect(why).toBeVisible();
    await expect(button(page, "Save")).toBeDisabled();
  } finally {
    release();
  }
  await writeRules(board, target, 0, { maxHopDepth: 1 });
  await expect(result(page)).toHaveText("1");
  await expect(chain(page)).toBeDisabled();
  await expect(chain(page)).toHaveValue("2");
  await expect(why).toBeVisible();
  await assertZeroAxeViolations(page, "a right that ended");
  await restore();
  await writeRules(board, target, 1, { maxHopDepth: 0 });
  await expect(result(page)).toHaveText("0");
  await expect(chain(page)).toBeEnabled();
  await expect(chain(page)).toHaveValue("2");
  await expect(why).toHaveCount(0);
});

for (const role of ["member", "admin"] as const) {
  test.describe(`[control:rules-chat-ends] as ${role}`, () => {
    test("when the person loses the chat of a request during an edit, the text stays with the reason, and Discard leads out", async ({
      page,
      board,
    }) => {
      const conversationId = role === "admin" ? board.vault : board.general;
      await board.sql`
        update public.participants set role = ${role} where id = ${board.bob.id}`;
      await board.sql`
        insert into public.conversation_members
          (workspace_id, conversation_id, participant_id, role)
        values (${board.id}, ${conversationId}, ${board.bob.id}, 'owner'),
          (${board.id}, ${conversationId}, ${board.bot}, 'member')
        on conflict (workspace_id, conversation_id, participant_id)
          do update set role = excluded.role`;
      const sent = await board.alice.write("requests", {
        conversationId,
        assigneeParticipantId: board.bot,
        title: "Review",
        body: "Check draft",
      });
      await board.bob.login(
        page,
        `governance?scope=request&requestId=${field(sent.request)}`,
      );
      await button(page, "Edit policy").click();
      await chain(page).fill("2");
      await board.sql`
        update public.conversation_members set revoked_at = clock_timestamp()
        where conversation_id = ${conversationId} and participant_id = ${board.bob.id}`;
      await writeRules(board, WORKSPACE, 0, { maxHopDepth: 4 });
      const why = page.getByText(
        "Nech cannot find this request, or you cannot read it.",
      );
      await expect(why).toBeVisible();
      await expect(chain(page)).toBeDisabled();
      await expect(chain(page)).toHaveValue("2");
      await button(page, "Discard").click();
      await expect(button(page, "Edit policy")).toHaveCount(0);
      await expect(why).toBeVisible();
      await tab(page, "workspace").click();
      await expect(tab(page, "workspace")).toHaveAttribute(
        "aria-selected",
        "true",
      );
    });
  });
}

for (const other of ["valid", "missing"]) {
  test(`[control:rules-mixed-link] an unrelated ${other} request cannot change the channel or its rules`, async ({
    page,
    board,
  }) => {
    const target = { scope: "channel", conversationId: board.vault };
    const request = await board.alice.write("requests", {
      conversationId: board.general,
      assigneeParticipantId: board.bot,
      title: "Invoice",
      body: "Check the amount",
    });
    await writeRules(board, target, 0, { maxHopDepth: 2 });
    const requestId = other === "valid" ? field(request.request) : randomUUID();
    await board.alice.login(
      page,
      `governance?scope=channel&conversationId=${board.vault}&requestId=${requestId}`,
    );
    await expect(
      page.getByRole("heading", { name: /^Policy for Vault/u }),
    ).toBeVisible();
    await expect(
      page.getByRole("combobox", { name: "Conversation" }),
    ).toHaveText("Vault");
    await expect(result(page)).toHaveText("2");
    await button(page, "Edit policy").click();
    await chain(page).fill("1");
    expect(await save(page, 200)).toMatchObject({
      target,
      expectedVersion: 1,
      rules: { maxHopDepth: 1 },
    });
    await expect(result(page)).toHaveText("1");
  });
}

test("[control:rules-save-twice] a second press on Save cannot choose a value that appears there", async ({
  page,
  board,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await holdLateClickGuard(page);
  await board.alice.login(page, "governance");
  const use = button(page, "Use 10:00 to 11:00 UTC");
  const saveButton = button(page, "Save");
  const edit = async (version: number) => {
    await button(page, "Edit policy").click();
    await page.getByLabel(/Quiet start/u).fill("10:00");
    await page.getByLabel(/Quiet end/u).fill("11:00");
    await writeRules(board, WORKSPACE, version, {
      quietWindow: { startMinute: 720 + version, endMinute: 900 },
    });
  };
  await edit(0);
  await save(page, 409);
  await expect(use).toBeInViewport();
  const place = await use.boundingBox();
  if (!place) throw new Error("Expected a choice");
  await button(page, "Discard").press("Enter");
  await edit(1);
  const y = place.y + place.height / 2;
  const x = await saveButton.evaluate((node, y) => {
    node.scrollIntoView({ block: "center" });
    let scroller = node.parentElement;
    while (scroller && scroller.scrollHeight <= scroller.clientHeight)
      scroller = scroller.parentElement;
    if (!scroller) throw new Error("Expected the page");
    const box = node.getBoundingClientRect();
    scroller.scrollBy(0, box.y + box.height / 2 - y);
    return box.x + box.width / 2;
  }, y);
  await expect(saveButton).toBeInViewport();
  await page.mouse.click(x, y);
  await expect(use).toBeInViewport();
  expect(
    await use.evaluate(
      (node, { x, y }) => node.contains(document.elementFromPoint(x, y)),
      { x, y },
    ),
  ).toBe(true);
  await page.mouse.click(x, y);
  await expect(use).toHaveAttribute("aria-pressed", "false");
  await expect(button(page, "Apply choices")).toBeDisabled();
});

test("[control:rules-right-restored] after a refused save the draft waits for a fresh read even when the right returns at once", async ({
  page,
  board,
}) => {
  const restore = await revokeOnSave(page, board);
  const older = Promise.withResolvers<void>();
  const deliverOlder = Promise.withResolvers<void>();
  const fresh = Promise.withResolvers<void>();
  const startFresh = Promise.withResolvers<void>();
  let first = true;
  await page.route(
    (url) =>
      url.searchParams.has("_rsc") &&
      url.searchParams.get("conversationId") === board.general,
    async (route) => {
      if (first) {
        first = false;
        const response = await route.fetch();
        older.resolve();
        await deliverOlder.promise;
        await route.fulfill({ response });
        return;
      }
      fresh.resolve();
      await startFresh.promise;
      await route.continue();
    },
  );
  const why = page.getByText(
    "Only a person who manages this Channel can change this Policy.",
  );
  try {
    await writeRules(board, WORKSPACE, 0, { maxHopDepth: 3 });
    await older.promise;
    await save(page, 403);
    await expect(why).toBeVisible();
    await restore();
    await writeRules(board, WORKSPACE, 1, { maxHopDepth: 1 });
    deliverOlder.resolve();
    await fresh.promise;
    await expect(button(page, "Save")).toBeDisabled();
    await expect(chain(page)).toHaveValue("2");
  } finally {
    deliverOlder.resolve();
    startFresh.resolve();
  }
  await expect(result(page)).toHaveText("1");
  await expect(why).toHaveCount(0);
  await expect(button(page, "Save")).toBeEnabled();
  await expect(chain(page)).toHaveValue("2");
});
