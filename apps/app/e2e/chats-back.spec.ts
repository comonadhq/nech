import { expect, type Page } from "@playwright/test";
import { EXPECTED_PERSON_ID_HEADER } from "../src/lib/tab-person";
import { addAi, openDm, say } from "./support/ai";
import {
  addChannel,
  chatRow,
  chatRows,
  openChats,
  openDirect,
} from "./support/chats";
import {
  holdPageData,
  PLACE_IS_STEADY_MS,
  test,
  webOrigin,
  type Board,
} from "./support/harness";
import { homeRowLink } from "./support/home";
import { backToChats, listPlace, PHONE, tab } from "./support/phone";

const addressOf = (board: Board, path = "") =>
  `${webOrigin}/w/${board.slug}${path}`;

const topOf = async (page: Page, name: string) =>
  (await chatRow(page, name).boundingBox())?.y;

const names = (page: Page) =>
  chatRows(page).evaluateAll((rows) =>
    rows.map((row) => row.firstChild?.textContent),
  );

const giveVanForTuesday = (board: Board) =>
  board.bob.write("requests", {
    conversationId: board.general,
    assigneeParticipantId: board.alice.id,
    title: "Van for Tuesday",
    body: "Please do this before Friday.",
  });

test.use({ viewport: PHONE });

test("[control:chats-back] Back shows Chats at the same place and in the same order, and the gesture leads to the page before Chats", async ({
  page,
  board,
}) => {
  const { alice, bob } = board;
  for (let place = 10; place < 30; place += 1)
    await addChannel(board, `room-${place}`);
  const withClaude = await openDirect(
    alice.api,
    (await addAi(board, "Claude", alice.id)).id,
  );
  await bob.message(
    "Do you have the list?",
    await openDirect(bob.api, alice.id),
  );
  await giveVanForTuesday(board);
  await alice.login(page, "work");
  await tab(page, "Chats").click();
  await page.waitForURL(addressOf(board, "/chats"));
  await expect(chatRows(page)).toHaveCount(24);
  const order = await names(page);
  expect(order.slice(-2)).toEqual(["Bob Member", "Claude"]);
  await chatRow(page, "Claude").scrollIntoViewIfNeeded();
  const top = await topOf(page, "Claude");
  await chatRow(page, "Claude").click();
  await page.waitForURL(addressOf(board, `/dm/${withClaude}`));
  const field = page.getByRole("textbox", { name: /^Message /u });
  await field.fill("Please book the van.");
  await page.getByRole("button", { name: "Send message" }).click();
  await expect(
    page.getByTestId("message-item").getByText("Please book the van."),
  ).toBeVisible();

  await backToChats(page).click();
  await page.waitForURL(addressOf(board, "/chats"));
  await expect(chatRow(page, "Claude")).toBeInViewport({ ratio: 1 });
  expect(await names(page)).toEqual(order);
  expect(
    Math.abs(((await topOf(page, "Claude")) ?? 0) - (top ?? 0)),
  ).toBeLessThanOrEqual(1);
  await page.goBack();
  await expect(page).toHaveURL(addressOf(board, "/work"));

  await tab(page, "Home").click();
  await homeRowLink(page, "Van for Tuesday").click();
  await page.getByRole("button", { name: "Back", exact: true }).click();
  await expect(tab(page, "Chats")).toBeVisible();
  await tab(page, "Chats").click();
  await expect(chatRow(page, "Claude")).toBeAttached();
  expect(await listPlace(page)).toBe(0);
  expect((await names(page)).slice(-2)).toEqual(["Claude", "Bob Member"]);
});

test("[control:chats-back-other] from a chat that a task on Home opened, Back shows Chats, and the gesture leads to the task", async ({
  page,
  board,
}) => {
  await giveVanForTuesday(board);
  await board.alice.login(page, "work");
  await tab(page, "Home").click();
  await homeRowLink(page, "Van for Tuesday").click();
  await expect(page).toHaveURL(/report=/u);
  const task = page.url();
  await page.getByRole("link", { name: "Open in chat" }).click();
  await page.waitForURL(/\/channels\/general/u);
  const closeThread = page.getByRole("button", { name: "Close thread" });
  await expect(backToChats(page).or(closeThread).first()).toBeVisible();
  if (await closeThread.isVisible()) await closeThread.click();
  await backToChats(page).click();
  await page.waitForURL(addressOf(board, "/chats"));
  await expect(chatRow(page, "general")).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(task);
  await expect(page.locator("[data-slot=side-pane]")).toBeVisible();
});

test("[control:chats-back-twice] a quick second press on Back stays on Chats, also while Chats still loads", async ({
  page,
  board,
}) => {
  await board.alice.login(page, "work");
  const openGeneral = async () => {
    await page.goto(addressOf(board, "/work"));
    await tab(page, "Chats").click();
    await page.waitForURL(addressOf(board, "/chats"));
    await chatRow(page, "general").click();
    await page.waitForURL(addressOf(board, "/channels/general"));
    await expect(backToChats(page)).toBeVisible();
  };
  const presses = [
    () => backToChats(page).dblclick(),
    () =>
      backToChats(page).evaluate((link) => {
        if (!(link instanceof HTMLElement)) return;
        link.click();
        link.click();
      }),
    async () => {
      const chats = await holdPageData(page, `/w/${board.slug}/chats`);
      await backToChats(page).press("Enter");
      await page.waitForTimeout(100);
      if ((await backToChats(page).count()) > 0)
        await backToChats(page).press("Enter");
      await Promise.race([chats.letGo(), page.waitForTimeout(3_000)]);
    },
  ];
  for (const press of presses) {
    await openGeneral();
    await press();
    await page.waitForTimeout(PLACE_IS_STEADY_MS);
    await expect(page).toHaveURL(addressOf(board, "/chats"));
    await expect(chatRow(page, "general")).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(addressOf(board, "/work"));
  }
});

test("[control:chats-back-next] Back from the second chat goes over both chats, and a talk of two AIs has the same Back", async ({
  page,
  board,
}) => {
  const claude = await addAi(board, "Claude", board.alice.id);
  const codex = await addAi(board, "Codex", board.bob.id);
  const talk = await openDm(claude, codex);
  await say(claude, talk, "Which chairs are blue?");
  await board.alice.login(page, "work");
  await tab(page, "Chats").click();
  await chatRow(page, "general").click();
  await page.waitForURL(addressOf(board, "/channels/general"));
  await page.keyboard.press("ControlOrMeta+k");
  await page
    .getByRole("dialog")
    .getByRole("option", { name: /vault/u })
    .click();
  await page.waitForURL(addressOf(board, "/channels/vault"));
  await backToChats(page).click();
  await page.waitForURL(addressOf(board, "/chats"));

  await chatRow(page, "Claude (your AI) and Codex (Bob Member)").click();
  await page.waitForURL(addressOf(board, `/communications/${talk}`));
  await expect(
    page.getByRole("link", { name: "Back to AI to AI" }),
  ).toBeHidden();
  await backToChats(page).click();
  await page.waitForURL(addressOf(board, "/chats"));
  await page.goBack();
  await expect(page).toHaveURL(addressOf(board, "/work"));
});

test("[control:chats-back-old-browser] a browser with no list of its steps goes back too, and adds no step for each chat", async ({
  page,
  board,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "navigation", { value: undefined });
  });
  await board.alice.login(page, "work");
  await tab(page, "Chats").click();
  for (const name of ["general", "vault", "general"]) {
    await chatRow(page, name).click();
    await page.waitForURL(addressOf(board, `/channels/${name}`));
    await backToChats(page).click();
    await page.waitForURL(addressOf(board, "/chats"));
  }
  await page.goBack();
  await expect(page).toHaveURL(addressOf(board, "/work"));

  await page.goto(addressOf(board, "/channels/general"));
  await backToChats(page).click();
  await page.waitForURL(addressOf(board, "/chats"));
  await page.goBack();
  await expect(page).toHaveURL(addressOf(board, "/work"));
});

test("[control:chats-back-edit] a text that a person changes in a chat is there again after Back", async ({
  page,
  board,
}) => {
  await board.alice.message("The van comes on Tuesday.");
  await board.alice.login(page, "chats");
  const openGeneral = async () => {
    await openChats(page, board);
    await chatRow(page, "general").click();
    await page.waitForURL(addressOf(board, "/channels/general"));
  };
  await openGeneral();
  const message = page
    .getByTestId("message-item")
    .filter({ hasText: "The van comes on Tuesday." });
  await message.getByRole("button", { name: "Edit" }).click();
  const field = page.getByLabel("Edit message");
  await field.fill("The van comes on Wednesday.");
  await backToChats(page).click();
  await page.waitForURL(addressOf(board, "/chats"));
  await chatRow(page, "general").click();
  await expect(field).toHaveValue("The van comes on Wednesday.");
  await page.getByRole("button", { name: "Save changes" }).click();
  await expect(field).toHaveCount(0);
  await expect(
    page.getByTestId("message-item").getByText("The van comes on Wednesday."),
  ).toBeVisible();

  await page.getByRole("tab", { name: "Instructions" }).click();
  const body = page.getByLabel("Instruction body");
  await body.fill("Ask Bob before you order.");
  await backToChats(page).click();
  await page.waitForURL(addressOf(board, "/chats"));
  await chatRow(page, "general").click();
  await page.getByRole("tab", { name: "Instructions" }).click();
  await expect(body).toHaveValue("Ask Bob before you order.");
});

test("[control:chats-back-behind] a kept text says when somebody changed the message or the instructions, and waits for the person", async ({
  page,
  board,
}) => {
  const { alice } = board;
  const messageId = await alice.message("The van comes on Tuesday.");
  const editElsewhere = async (text: string, expectedRevision: number) => {
    const answer = await page.request.patch(
      `${webOrigin}${board.base}messages`,
      {
        headers: { origin: webOrigin, [EXPECTED_PERSON_ID_HEADER]: alice.user },
        data: {
          conversationId: board.general,
          messageId,
          blocks: [{ type: "text", text }],
          expectedRevision,
        },
      },
    );
    expect(answer.status()).toBe(200);
  };
  await alice.login(page, "channels/general");
  const message = page.locator(`[data-message-id="${messageId}"]`);
  const field = page.getByLabel("Edit message");
  await message.getByRole("button", { name: "Edit" }).click();
  await field.fill("The van comes on Wednesday.");
  await backToChats(page).click();
  await page.waitForURL(addressOf(board, "/chats"));
  await editElsewhere("The van comes on Monday.", 0);
  await chatRow(page, "general").click();
  await expect(message).toContainText("The van comes on Monday.");
  await expect(message).toContainText(
    "This message changed after you started. You see its new text above.",
  );
  await expect(field).toHaveValue("The van comes on Wednesday.");
  const save = message.getByRole("button", { name: "Save changes" });
  await expect(save).toBeDisabled();
  await message.getByRole("button", { name: "Keep my text" }).press("Enter");
  await expect(field).toBeFocused();
  await save.click();
  await expect(field).toHaveCount(0);
  await expect(message).toContainText("The van comes on Wednesday.");

  await message.getByRole("button", { name: "Edit" }).click();
  await expect(field).toBeVisible();
  await editElsewhere("The van comes on Friday.", 2);
  await expect(field).toHaveValue("The van comes on Friday.");
  await expect(save).toBeEnabled();
  await message.getByRole("button", { name: "Cancel" }).click();
  await expect(message).toContainText("The van comes on Friday.");

  const publish = (body: string) =>
    alice.api("channel-instructions", {
      conversationId: board.general,
      body,
    });
  await publish("Ask Bob first.");
  await page.reload();
  const body = page.getByLabel("Instruction body");
  await page.getByRole("tab", { name: "Instructions" }).click();
  await expect(body).toHaveValue("Ask Bob first.");
  await body.fill("Ask Bob or Maya first.");
  await backToChats(page).click();
  await page.waitForURL(addressOf(board, "/chats"));
  await publish("Ask Bob first. Never order on Sunday.");
  await chatRow(page, "general").click();
  await page.getByRole("tab", { name: "Instructions" }).click();
  await expect(
    page.getByText("A newer version came after you started."),
  ).toBeVisible();
  await expect(body).toHaveValue("Ask Bob or Maya first.");
  const send = page.getByRole("button", { name: "Publish v3" });
  await expect(send).toBeDisabled();
  await page.getByRole("button", { name: "Keep my text" }).press("Enter");
  await expect(body).toBeFocused();
  await send.click();
  await expect(page.getByRole("button", { name: "Publish v4" })).toBeDisabled();
  await expect(body).toBeEnabled();
  await expect(body).toHaveValue("Ask Bob or Maya first.");
});
