import { expect, type Page } from "@playwright/test";
import {
  addAi,
  answer,
  ask,
  guestAi,
  joinGeneral,
  openDm,
  say,
  sendOnlyFiles,
  type Ai,
} from "./support/ai";
import {
  assertZeroAxeViolations,
  leaveBeforeSessionEnds,
  openWorkspacePage,
  press,
  test,
  webOrigin,
  type Board,
} from "./support/harness";
import {
  homeGroup,
  homeNotice,
  homeRow,
  homeRowLink,
  paneTitle,
} from "./support/home";

const CHAIRS = "When do the 40 chairs arrive?";
const PRICE = "What does one chair cost?";
const TABLES = "And when do the tables arrive?";
const DECIDE = "**/knowledge/pending-answers";

const pane = (page: Page) => page.locator("[data-slot=side-pane]");
const button = (page: Page, name: string) =>
  pane(page).getByRole("button", { name, exact: true });
const openInChat = (page: Page) =>
  pane(page).getByRole("link", { name: "Open in chat" });
const ownText = (page: Page) =>
  page.getByLabel("Your text in place of the text of Claude");
const navCount = (page: Page) => page.getByTestId("needs-you-count");

async function claudeOfAlice(board: Board): Promise<Ai> {
  const claude = await addAi(board, "Claude", board.alice.id);
  await joinGeneral(board, claude);
  return claude;
}

async function holdAnswer(
  board: Board,
  [asker, asked]: readonly [Ai, Ai],
  question: string,
  text: string,
): Promise<string> {
  const id = await ask(asker, asked, board.general, question);
  await answer(asked, id, { outcome: "answered", answer: text, sources: [] });
  return id;
}

async function openHome(page: Page, board: Board): Promise<void> {
  await page.goto(`${webOrigin}/w/${board.slug}`);
  await expect(page.getByTestId("home-summary")).toBeVisible();
}

const answerOf = (reader: Ai, id: string) =>
  reader.read(`knowledge/requests/detail?knowledgeRequestId=${id}`);

test("[control:held-home-journey] a held answer comes to Needs you by itself, and the person changes and sends it there", async ({
  page,
  board,
}) => {
  const claude = await claudeOfAlice(board);
  await board.alice.login(page);
  const dana = await guestAi(board, "Dana Reed");
  await openHome(page, board);
  await expect(navCount(page)).toHaveCount(0);

  const id = await holdAnswer(board, [dana, claude], CHAIRS, "On 6 February.");
  const needsYou = homeGroup(page, "needs_you");
  await expect(needsYou).toContainText(CHAIRS, { timeout: 20_000 });
  await expect(needsYou).toContainText(
    "The answer to Dana Reed (Guest) waits for your yes",
  );
  await expect(navCount(page)).toContainText("1");

  await homeRowLink(page, CHAIRS).click();
  await expect(paneTitle(page)).toHaveText(CHAIRS);
  await expect(pane(page)).toContainText("Dana Reed (guest) asks Claude");
  await expect(pane(page)).toContainText("On 6 February.");
  await button(page, "Change it").click();
  await expect(ownText(page)).toBeFocused();
  await ownText(page).fill("In the first week of February.");
  await page.keyboard.press("Tab");
  await button(page, "Close").click();
  await expect(pane(page)).toHaveCount(0);
  await homeRowLink(page, CHAIRS).click();
  await expect(ownText(page)).toHaveValue("In the first week of February.");
  await button(page, "Close").click();
  await guestAi(board, "Eli Hall", { historyMode: "authorised" });
  await homeRowLink(page, CHAIRS).click();
  await expect(pane(page)).toContainText("Eli Hall (guest)");
  await expect(button(page, "Send answer")).toBeDisabled();
  await press(button(page, "These readers are right"));

  await press(button(page, "Send answer"));
  await expect(homeNotice(page)).toHaveText(
    "You sent your own text to Dana Reed (guest).",
  );
  await expect(pane(page)).toHaveCount(0);
  await expect(homeRow(page, CHAIRS)).toHaveCount(0);
  await expect(navCount(page)).toHaveCount(0);
  expect(await answerOf(dana, id)).toMatchObject({
    response: {
      answer: "In the first week of February.",
      personDecision: { decision: "changed" },
    },
  });
});

test("[control:held-home-lost] a lost decision stays in its row, goes again with the same key, and the next text opens", async ({
  page,
  board,
}) => {
  const claude = await claudeOfAlice(board);
  await board.alice.login(page);
  const dana = await guestAi(board, "Dana Reed");
  const gemini = await addAi(board, "Gemini", board.bob.id);
  const direct = await openDm(gemini, claude);
  await answer(claude, await ask(gemini, claude, direct, PRICE), {
    outcome: "answered",
    answer: "38 pounds.",
    sources: [],
  });
  await say(dana, board.general, TABLES);
  await say(claude, board.general, "On 9 February.");
  const id = await holdAnswer(board, [dana, claude], CHAIRS, "On 6 February.");
  await openHome(page, board);
  await homeRowLink(page, CHAIRS).click();
  await expect(openInChat(page)).toHaveCount(1);

  const keys: unknown[] = [];
  await page.route(DECIDE, async (route) => {
    if (route.request().method() !== "POST") return await route.fallback();
    const body: unknown = route.request().postDataJSON();
    keys.push(body);
    return keys.length === 1
      ? await route.fulfill({ status: 503, json: {} })
      : await route.fallback();
  });
  await press(button(page, "Do not send"));
  await expect(button(page, "Do not send, try again")).toBeVisible();
  await button(page, "Close").click();
  await expect(homeRow(page, CHAIRS)).toContainText("The result is unknown");
  await homeRowLink(page, CHAIRS).click();
  await press(button(page, "Do not send, try again"));
  await expect(homeNotice(page)).toHaveText(
    "You did not send the answer. Dana Reed (guest) can read that.",
  );
  expect(keys).toHaveLength(2);
  expect(keys[1]).toEqual(keys[0]);
  expect(await answerOf(dana, id)).toMatchObject({
    response: { outcome: "restricted", answer: null },
  });

  await expect(paneTitle(page)).toHaveText(TABLES);
  await expect(paneTitle(page)).toBeFocused();
  await expect(pane(page)).toContainText(
    "Dana Reed (guest) wrote this. Claude wants to send the text below.",
  );
  await press(button(page, "Send, and do not ask me again here"));
  await expect(homeNotice(page)).toHaveText(
    "You sent the message of Claude to Dana Reed (guest).",
  );
  await say(claude, board.general, "And the lamps on 10 February.");
  const readByDana = JSON.stringify(
    await dana.read(`messages?conversationId=${board.general}`),
  );
  for (const text of ["On 9 February.", "And the lamps on 10 February."])
    expect(readByDana).toContain(text);

  await expect(paneTitle(page)).toHaveText(PRICE);
  await expect(pane(page)).toContainText("38 pounds.");
  await expect(openInChat(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Filter", exact: true }).click();
  await page.getByRole("combobox", { name: "Channel" }).click();
  await expect(page.getByRole("option")).toHaveText(["Every chat"]);
});

test("[control:held-home-late] a result that comes on a different page reaches the open card there, with the own text", async ({
  page,
  board,
}) => {
  const claude = await claudeOfAlice(board);
  await board.alice.login(page);
  const dana = await guestAi(board, "Dana Reed");
  await holdAnswer(board, [dana, claude], CHAIRS, "On 6 February.");
  await openHome(page, board);
  await homeRowLink(page, CHAIRS).click();
  await button(page, "Change it").click();
  await ownText(page).fill("On 7 February.");
  const isReleased = Promise.withResolvers<void>();
  await page.route(DECIDE, async (route) => {
    if (route.request().method() === "POST") await isReleased.promise;
    await route.fallback();
  });
  await press(button(page, "Send answer"));
  await expect(pane(page)).toContainText("Your decision is on its way.");
  await openWorkspacePage(page, "Library", "Knowledge");
  const card = page.getByTestId("pending-answer");
  await expect(card).toContainText("Your decision is on its way.");
  isReleased.resolve();
  await expect(card.getByRole("status")).toHaveText(
    "You sent your own text to Dana Reed (guest).",
  );
  await expect(ownText(page)).toHaveValue("On 7 February.");
  await expect(card.getByRole("button", { name: "Send answer" })).toHaveCount(
    0,
  );
});

test("[control:held-home-lost-elsewhere] a decision that got lost goes again from the Knowledge page, and its notice goes away", async ({
  page,
  board,
}) => {
  const claude = await claudeOfAlice(board);
  await board.alice.login(page);
  const dana = await guestAi(board, "Dana Reed");
  await holdAnswer(board, [dana, claude], CHAIRS, "On 6 February.");
  await openHome(page, board);
  await homeRowLink(page, CHAIRS).click();
  const isReleased = Promise.withResolvers<void>();
  await page.route(DECIDE, async (route) => {
    if (route.request().method() !== "POST") return await route.fallback();
    await isReleased.promise;
    await route.fulfill({ status: 503, json: {} });
  });
  await press(button(page, "Send answer"));
  await openWorkspacePage(page, "Library", "Knowledge");
  isReleased.resolve();
  const notice = page.getByText(
    `The result is unknown. Open it, and try again. (${CHAIRS})`,
  );
  await expect(notice).toBeVisible();
  await page.unroute(DECIDE);
  const card = page.getByTestId("pending-answer");
  await press(card.getByRole("button", { name: "Send answer, try again" }));
  await expect(card.getByRole("status")).toHaveText(
    "You sent the answer to Dana Reed (guest).",
  );
  await expect(notice).toHaveCount(0);
});

test("[control:held-home-left-text] when the question ends before the press arrives, the person still finds the own text", async ({
  page,
  board,
}) => {
  const claude = await claudeOfAlice(board);
  await board.alice.login(page);
  const dana = await guestAi(board, "Dana Reed");
  const id = await holdAnswer(board, [dana, claude], CHAIRS, "On 6 February.");
  await openHome(page, board);
  await homeRowLink(page, CHAIRS).click();
  await button(page, "Change it").click();
  await ownText(page).fill("On 7 February.");
  const isReleased = Promise.withResolvers<void>();
  await page.route(DECIDE, async (route) => {
    if (route.request().method() === "POST") await isReleased.promise;
    await route.fallback();
  });
  await press(button(page, "Send answer"));
  await button(page, "Close").click();
  await dana.write("knowledge/requests/cancel", { knowledgeRequestId: id });
  isReleased.resolve();
  await expect(homeNotice(page)).toContainText("so your press sent nothing");
  await expect(homeRow(page, CHAIRS)).toHaveCount(0);
  await page.getByRole("button", { name: "Open", exact: true }).click();
  await expect(page.getByLabel("Your text, to copy")).toHaveValue(
    "On 7 February.",
  );
});

test("[control:held-home-rest] Send works only after the end of a long text was on the screen", async ({
  page,
  board,
}) => {
  const claude = await claudeOfAlice(board);
  await board.alice.login(page);
  const dana = await guestAi(board, "Dana Reed");
  const lines = Array.from(
    { length: 60 },
    (_, n) => `Chair ${n + 1} is ready.`,
  );
  await holdAnswer(
    board,
    [dana, claude],
    CHAIRS,
    [...lines, "The code of the door is 4711."].join("\n"),
  );
  await openHome(page, board);
  await homeRowLink(page, CHAIRS).click();
  await expect(pane(page)).toContainText("There is more below.");
  await expect(button(page, "Do not send")).toBeEnabled();
  await expect(button(page, "Send answer")).toBeDisabled();
  await button(page, "Change it").click();
  await expect(ownText(page)).toBeVisible();
  await expect(pane(page)).toContainText("There is more below.");
  await expect(button(page, "Send answer")).toBeDisabled();
  await button(page, "Undo the change").click();
  await expect(pane(page)).toContainText("There is more below.");
  await expect(button(page, "Send answer")).toBeDisabled();
  await button(page, "Show the rest").click();
  await expect(
    pane(page).getByText("The code of the door is 4711."),
  ).toBeInViewport();
  await expect(
    pane(page).getByText("Everybody who joins #General"),
  ).toBeInViewport();
  await expect(button(page, "Send answer")).toBeEnabled();
});

test("[control:held-home-elsewhere] a text that the person decides on the Knowledge page leaves Home, and an own text goes with the person", async ({
  page,
  board,
}) => {
  const claude = await claudeOfAlice(board);
  await board.alice.login(page);
  const dana = await guestAi(board, "Dana Reed");
  await holdAnswer(board, [dana, claude], CHAIRS, "On 6 February.");
  await openHome(page, board);
  await homeRowLink(page, CHAIRS).click();
  await button(page, "Change it").click();
  await ownText(page).fill("On 7 February.");
  await openWorkspacePage(page, "Library", "Knowledge");
  const card = page.getByTestId("pending-answer");
  await expect(ownText(page)).toHaveValue("On 7 February.");
  await press(card.getByRole("button", { name: "Send answer" }));
  await expect(card.getByRole("status")).toHaveText(
    "You sent your own text to Dana Reed (guest).",
  );
  await expect(navCount(page)).toHaveCount(0, { timeout: 2_000 });
});

test("[control:held-home-axe] the row and the pane of a held text have no accessibility finding and no sideways scroll", async ({
  page,
  board,
}) => {
  const claude = await claudeOfAlice(board);
  await board.alice.login(page);
  const dana = await guestAi(board, "Dana Reed");
  await say(dana, board.general, "And who can change the offer rules?");
  await say(claude, board.general, `Tom, see ${"offer-rules".repeat(12)}`);
  await holdAnswer(board, [dana, claude], CHAIRS, "On 6 February.");
  for (const colorScheme of ["light", "dark"] as const)
    for (const width of [1440, 390]) {
      await page.emulateMedia({ colorScheme });
      await page.setViewportSize({ width, height: 844 });
      await openHome(page, board);
      const place = `${colorScheme}-${width}`;
      await expect(homeRow(page, CHAIRS)).toHaveCount(1);
      await assertZeroAxeViolations(page, `held rows ${place}`);
      await picture(page, `rows-${place}`);
      for (const title of [CHAIRS, "And who can change the offer rules?"]) {
        await homeRowLink(page, title).click();
        await expect(paneTitle(page)).toHaveText(title);
        await expect(button(page, "Do not send")).toBeEnabled();
        await assertZeroAxeViolations(page, `held pane ${place}`);
        await picture(
          page,
          `${title === CHAIRS ? "answer" : "message"}-${place}`,
        );
        expect(
          await page.evaluate(
            () =>
              document.documentElement.scrollWidth -
              document.documentElement.clientWidth,
          ),
        ).toBe(0);
        await openHome(page, board);
      }
    }
  await leaveBeforeSessionEnds(page);
});

async function picture(page: Page, name: string): Promise<void> {
  const folder = process.env.NECH_HELD_PICTURES;
  if (folder !== undefined)
    await page.screenshot({ path: `${folder}/${name}.png` });
}

test("[control:message-files-e2e-held-home] Send works only after the person saw each file and each reader of a message with only files", async ({
  page,
  board,
}) => {
  const claude = await claudeOfAlice(board);
  await page.setViewportSize({ width: 390, height: 700 });
  await board.alice.login(page);
  const dana = await guestAi(board, "Dana Reed");
  await say(dana, board.general, "Can you send me the offers?");
  const names = Array.from(
    { length: 10 },
    (_, n) => `offer-${n + 1}-for-the-forty-chairs-of-the-large-room.csv`,
  );
  await sendOnlyFiles(board, claude, names, [dana.id]);
  await openHome(page, board);
  await homeGroup(page, "needs_you").getByRole("link").first().click();
  const files = page.getByTestId("held-files").getByTestId("artefact-card");
  await expect(files).toHaveCount(10);
  await expect(pane(page)).toContainText("There is more below.");
  await expect(button(page, "Send message")).toBeDisabled();
  await assertZeroAxeViolations(page, "a held message with ten files");
  await button(page, "Show the rest").click();
  const lastName = page
    .getByTestId("held-file-names")
    .getByRole("listitem")
    .last();
  await expect(lastName).toHaveText(names.at(-1) ?? "");
  await expect(lastName).toBeInViewport();
  await expect(button(page, "Send message")).toBeEnabled();
  await press(button(page, "Send message"));
  await expect(homeNotice(page)).toHaveText(
    "You sent the message of Claude to Dana Reed (guest).",
  );
});
