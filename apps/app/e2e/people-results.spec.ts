import { randomUUID } from "node:crypto";
import { expect, type Locator, type Page } from "@playwright/test";
import { addAi, joinGeneral } from "./support/ai";
import {
  PLACE_IS_STEADY_MS,
  press,
  test,
  webOrigin,
  type Board,
} from "./support/harness";
import {
  openPeople,
  peopleRow,
  peopleRowLink,
  postAs,
  seedAi,
  seedGuest,
  seenIn,
  waitForProfileForm,
} from "./support/people";
import { pane, paneButton } from "./support/work";

test.use({ viewport: { width: 1440, height: 900 } });

const field = (page: Page, name: string): Locator =>
  page.getByRole("textbox", { name: `Ask ${name} a question` });
const askDialog = (page: Page): Locator =>
  page.getByRole("dialog", { name: "Ask question" });
const anyNews = (page: Page): Locator =>
  page.locator("[data-slot=list-notice], [data-slot=toast]");

const countQuestions = async (board: Board): Promise<number> =>
  (
    await board.sql`
      select id from public.knowledge_requests where workspace_id = ${board.id}`
  ).length;

const giveTo = (board: Board, aiId: string, personId: string | null) =>
  board.sql`
    update public.participants set owner_participant_id = ${personId}
     where id = ${aiId}`;

async function holdAnswer(
  page: Page,
  path: string,
  method: string,
): Promise<(ends: "is lost" | "is refused") => void> {
  const answer = Promise.withResolvers<"is lost" | "is refused">();
  await page.route(path, async (route) => {
    if (route.request().method() !== method) return route.continue();
    return (await answer.promise) === "is lost"
      ? route.abort()
      : route.fulfill({
          status: 403,
          json: { error: { code: "FORBIDDEN", message: "refused" } },
        });
  });
  return answer.resolve;
}

for (const [whose, ownerOf] of [
  ["the own AI", (board: Board) => board.bob.id],
  ["the AI of somebody else", (board: Board) => board.alice.id],
] as const)
  for (const from of ["the field", "the dialog"] as const)
    test(`[control:people-e2e-reader-changed] a question to ${whose} from ${from} stops when the AI has a person whom the page did not name`, async ({
      page,
      board,
    }) => {
      const ada = await seedAi(board, "Ada", {
        personId: ownerOf(board),
        app: "claude",
      });
      const dana = randomUUID();
      await board.sql`
        insert into public.participants (id, workspace_id, kind, role, user_id, display_name, handle)
        values (${dana}, ${board.id}, 'human', 'member', ${randomUUID()}, 'Dana Weiss', 'dana')`;
      await board.bob.login(page);
      await openPeople(page, board, `?participantId=${ada}`);
      const isField = from === "the field";
      if (isField) await field(page, "Ada").fill("What did we pay last year?");
      else {
        await paneButton(page, "More options").click();
        await askDialog(page)
          .getByLabel("Question", { exact: true })
          .fill("What did we pay last year?");
        await askDialog(page).getByLabel("Purpose").fill("The new offer");
      }
      const place = isField ? pane(page) : askDialog(page);
      const send = place.getByRole("button", {
        name: /^Send (the )?question$/u,
      });
      await page.waitForTimeout(PLACE_IS_STEADY_MS);
      await page.route(`**${board.base}shell**`, (route) => route.abort());
      await giveTo(board, ada, dana);
      await send.click();
      await expect(place).toContainText("Nech did not send it.");
      await expect(place).toContainText("Dana Weiss");
      expect(await countQuestions(board)).toBe(0);
      await press(send);
      await expect.poll(() => countQuestions(board)).toBe(1);
    });

test("[control:people-e2e-refused-again] a refusal after a lost answer keeps the same question, so it is there one time", async ({
  page,
  board,
}) => {
  await board.alice.login(page);
  await openPeople(page, board, `?participantId=${board.bob.id}`);
  let isLost = true;
  await page.route(`**${board.base}knowledge`, async (route) => {
    if (route.request().method() !== "POST" || !isLost) return route.continue();
    isLost = false;
    await route.fetch();
    await route.abort();
  });
  await field(page, "Bob Member").fill("Which van is free?");
  await press(paneButton(page, "Send the question"));
  await expect(pane(page)).toContainText("The result is unknown.");
  const chats = `**${board.base}direct-messages`;
  await page.route(chats, (route) =>
    route.fulfill({
      status: 403,
      json: { error: { code: "FORBIDDEN", message: "refused" } },
    }),
  );
  const refused = page.waitForResponse((answer) => answer.status() === 403);
  await press(paneButton(page, "Send again"));
  await refused;
  await page.unroute(chats);
  const again = pane(page).getByRole("button", {
    name: /^Send (again|the question)$/u,
  });
  await press(again.last());
  await expect(field(page, "Bob Member")).toHaveValue("");
  expect(await countQuestions(board)).toBe(1);
});

test("[control:people-e2e-text-without-access] a half-written question stays in view when its AI loses the access", async ({
  page,
  board,
}) => {
  const ada = await seedAi(board, "Ada", {
    personId: board.alice.id,
    app: "claude",
  });
  await page.clock.install();
  await board.bob.login(page);
  await openPeople(page, board, `?participantId=${ada}`);
  await field(page, "Ada").fill("What did we pay last year?");
  await board.sql`
    update public.connections set status = 'revoked', revoked_at = now()
     where participant_id = ${ada}`;
  await page.clock.fastForward(61_000);
  await expect(pane(page)).toContainText("It has no access now");
  await expect(
    pane(page).getByRole("textbox", { name: /question/iu }),
  ).toHaveValue("What did we pay last year?");
  await expect(paneButton(page, "Send the question")).toBeDisabled();
  await paneButton(page, "Discard").click();
  await expect(pane(page).getByRole("textbox")).toHaveCount(0);
});

test("[control:people-e2e-sign-out] Sign out asks before it deletes a question that nobody sent", async ({
  page,
  board,
}) => {
  await board.alice.login(page);
  await openPeople(page, board, `?participantId=${board.bob.id}`);
  await field(page, "Bob Member").fill("Which van is free?");
  await page.getByRole("button", { name: /Alice Owner/u }).click();
  await page.getByRole("menuitem", { name: "Sign out" }).click();
  const question = page.getByTestId("sign-out-question");
  await expect(question).toBeVisible();
  await question.getByRole("button", { name: "Stay here" }).click();
  await expect(field(page, "Bob Member")).toHaveValue("Which van is free?");
});

test("[control:home-e2e-question-lost] a question from Home whose answer is lost says so, and Open shows its text again", async ({
  page,
  board,
}) => {
  await board.alice.login(page);
  await page.goto(board.url);
  const end = await holdAnswer(page, `**${board.base}knowledge`, "POST");
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  await askDialog(page)
    .getByRole("combobox", { name: "Recipient" })
    .fill("Bob");
  await page.getByRole("option", { name: /Bob Member/u }).click();
  await askDialog(page)
    .getByLabel("Question", { exact: true })
    .fill("Which bank?");
  await askDialog(page).getByLabel("Purpose").fill("The invoice");
  await askDialog(page).getByRole("button", { name: "Send question" }).click();
  await page.keyboard.press("Escape");
  await expect(askDialog(page)).toHaveCount(0);
  end("is lost");
  await expect(anyNews(page)).toContainText(["The result is unknown."]);
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await expect(
    askDialog(page).getByLabel("Question", { exact: true }),
  ).toHaveValue("Which bank?");
});

test("[control:people-e2e-guest-result] a refused stop of a guest reaches the person also after the pane closed", async ({
  page,
  board,
}) => {
  await seedGuest(board, "Northwind Bot");
  await board.alice.login(page);
  await openPeople(page, board);
  const end = await holdAnswer(page, `**${board.base}contacts?*`, "DELETE");
  await peopleRowLink(page, "Northwind Bot").click();
  await paneButton(page, "Stop its access").click();
  await press(
    page.getByRole("alertdialog").getByRole("button", { name: /^Stop/u }),
  );
  await page.keyboard.press("Escape");
  await expect(pane(page)).toHaveCount(0);
  end("is refused");
  await expect(
    anyNews(page).filter({ hasText: "Northwind Bot" }),
  ).toBeVisible();
});

test("[control:people-e2e-stop-result] a refused stop of an own AI reaches the person also after the Back button", async ({
  page,
  board,
}) => {
  const claude = await addAi(board, "Claude", board.bob.id);
  await joinGeneral(board, claude);
  await board.bob.login(page);
  await openPeople(page, board);
  const end = await holdAnswer(page, `**${board.base}connections/**`, "DELETE");
  await peopleRowLink(page, "Claude").click();
  await paneButton(page, "Stop its access").click();
  await press(
    page.getByRole("alertdialog").getByRole("button", { name: "Stop access" }),
  );
  await page.goBack();
  await expect(pane(page)).toHaveCount(0);
  end("is refused");
  await expect(anyNews(page).filter({ hasText: "Claude" })).toBeVisible();
});

test("[control:people-e2e-guests-unread] a person who manages a guest reads that Nech could not read it, and tries again", async ({
  page,
  board,
}) => {
  await seedGuest(board, "Northwind Bot");
  await board.alice.login(page);
  const guests = `**${board.base}contacts`;
  await page.route(guests, async (route) =>
    (await page.locator("body[data-pressed]").count()) > 0
      ? route.continue()
      : route.fulfill({ status: 503, json: {} }),
  );
  await openPeople(page, board);
  await peopleRowLink(page, "Northwind Bot").click();
  await expect(paneButton(page, "Try again")).toBeVisible();
  await expect(pane(page)).not.toContainText("The person who manages");
  await page.evaluate(() =>
    document.addEventListener(
      "click",
      () => document.body.setAttribute("data-pressed", ""),
      { capture: true, once: true },
    ),
  );
  await paneButton(page, "Try again").click();
  await expect(paneButton(page, "Stop its access")).toBeVisible();
});

test("[control:people-e2e-links-no-right] a member who opens the invite links reads that they manage none", async ({
  page,
  board,
}) => {
  await board.bob.login(page);
  await openPeople(page, board, "?panel=links");
  await expect(pane(page)).toBeVisible();
  await expect(pane(page)).toContainText(/manage/u);
  await expect(pane(page)).not.toContainText("Loading the links");
});

test("[control:people-e2e-smaller-role] a person who still owns one channel keeps no fact about the guests of other channels", async ({
  page,
  board,
}) => {
  const own = randomUUID();
  await board.sql`
    update public.participants set role = 'admin' where id = ${board.bob.id}`;
  await board.sql`
    insert into public.conversations (id, workspace_id, kind)
    values (${own}, ${board.id}, 'public_channel')`;
  await board.sql`
    insert into public.channels (conversation_id, workspace_id, slug, name)
    values (${own}, ${board.id}, 'vans', 'Vans')`;
  await board.sql`
    insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
    values (${board.id}, ${own}, ${board.bob.id}, 'owner')`;
  await seedGuest(board, "Northwind Bot");
  await board.bob.login(page);
  await openPeople(page, board);
  const place = seenIn(peopleRow(page, "Northwind Bot"), "#general");
  await expect(place).toBeVisible();
  await page.route(`**${board.base}contacts`, (route) =>
    route.fulfill({ status: 503, json: {} }),
  );
  await board.sql`
    update public.participants set role = 'member' where id = ${board.bob.id}`;
  await postAs(board, board.bot, "The roles are new.", 0);
  await board.alice.message("The roles are new.");
  await expect(place).toHaveCount(0);
});

test("[control:people-e2e-saved-topics] Discard after a lost answer knows that the server has the new topic, in each order", async ({
  page,
  board,
}) => {
  await board.sql`
    update public.participants set knowledge_domains = ${["offers"]}::text[]
     where id = ${board.alice.id}`;
  await board.alice.login(page);
  await openPeople(page, board, `?participantId=${board.alice.id}`);
  await paneButton(page, "Edit what others can ask you").click();
  await waitForProfileForm(page);
  await page.getByRole("combobox", { name: "Topics" }).fill("customer success");
  let isLost = true;
  await page.route(`**${board.base}participants/**`, async (route) => {
    if (route.request().method() !== "PATCH" || !isLost)
      return route.continue();
    isLost = false;
    await route.fetch();
    await route.abort();
  });
  await paneButton(page, "Save").click();
  await expect(pane(page)).toContainText("The result is unknown.");
  await paneButton(page, "Discard").click();
  await expect(anyNews(page).first()).toContainText(
    "Nech saved your changes already",
  );
});

test("[control:people-e2e-trouble-widths] an AI that needs its person says it at each width, and a waiting guest says Decide", async ({
  page,
  board,
}) => {
  await seedAi(board, "Fay", {
    personId: board.alice.id,
    app: "claude",
    access: "ended_with_owner",
  });
  await seedGuest(board, "Northwind Bot", { waits: true });
  await board.alice.login(page);
  await openPeople(page, board);
  for (const width of [360, 390, 640, 820, 1024, 1280, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect
      .soft(
        seenIn(peopleRow(page, "Fay"), "connect it again"),
        `the trouble at ${width} px`,
      )
      .toHaveCount(1, { timeout: 2_000 });
    await expect
      .soft(
        seenIn(peopleRow(page, "Northwind Bot"), "Decide"),
        `the decision at ${width} px`,
      )
      .toHaveCount(1, { timeout: 2_000 });
  }
});

test("[control:memory-e2e-filter-keeps-editor] a word in a filter of Memory never closes an open memory with a changed text", async ({
  page,
  board,
}) => {
  await board.alice.write("memories", {
    scope: "personal",
    kind: "fact",
    title: "The van is insured",
    body: "Until May",
    summary: null,
    tags: [],
    knowledgeDomains: [],
    sources: [],
  });
  await board.alice.login(page);
  await page.goto(`${webOrigin}/w/${board.slug}/memory`);
  await page.getByTestId("memory-row").click();
  await page.getByRole("button", { name: "Update", exact: true }).click();
  const editor = page.getByTestId("memory-editor");
  await editor.getByLabel("Body").fill("Until June, then ask Lind");
  await page.getByRole("combobox", { name: "Filter tags" }).fill("vans");
  await editor.getByLabel("Body").click();
  await page.waitForTimeout(500);
  await expect(editor.getByLabel("Body")).toHaveValue(
    "Until June, then ask Lind",
  );
});
