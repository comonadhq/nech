import { expect } from "@playwright/test";
import { test } from "./support/harness";
import { seedPerson } from "./support/people";

const TEXT = "The offer for the fair";
const TRIES = 8;

test("[control:page-refresh-text] a typed text stays when somebody else adds two members at once, and the page never loads itself again", async ({
  page,
  board,
}) => {
  test.setTimeout(120_000);
  await board.alice.message("The van comes on Tuesday.");
  await board.bob.login(page, "channels/general");
  const composer = page.getByRole("textbox", { name: "Message #general" });
  let documents = 0;
  for (let turn = 0; turn < TRIES; turn += 1) {
    const people = [
      await seedPerson(board, `Dana ${turn}`),
      await seedPerson(board, `Lee ${turn}`),
    ];
    await page.goto(`${board.url}channels/general`);
    await page
      .getByTestId("message-item")
      .filter({ hasText: "The van comes" })
      .getByRole("button", { name: "Reply in thread" })
      .click();
    await expect(page.getByTestId("thread-drawer")).toBeVisible();
    await composer.fill(TEXT);
    const countDocuments = (request: {
      readonly isNavigationRequest: () => boolean;
    }) => {
      if (request.isNavigationRequest()) documents += 1;
    };
    page.on("request", countDocuments);
    for (const participantId of people)
      await board.alice.api("channel-members", {
        conversationId: board.general,
        participantId,
        role: "member",
      });
    await page.waitForTimeout(1_500);
    page.off("request", countDocuments);
    await expect(composer).toHaveValue(TEXT);
  }
  expect(documents).toBe(0);
});
