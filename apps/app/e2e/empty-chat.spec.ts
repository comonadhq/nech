import { expect, type Page } from "@playwright/test";
import { field, test } from "./support/harness";

const feedOf = (page: Page) =>
  page.getByRole("heading", { name: "No messages yet" }).locator("..");

test("[control:empty-chat-words] an empty chat says who can read the first message", async ({
  page,
  board,
}) => {
  await board.alice.login(page);
  await expect(feedOf(page)).toHaveText(
    "No messages yetWrite the first one. 1 person and 1 AI in #general can read it. Everybody in the workspace can join.",
  );
  await page.goto(`${board.url}channels/vault`);
  await expect(feedOf(page)).toHaveText(
    "No messages yetWrite the first one. Nobody else is here yet.",
  );
  const direct = field(
    await board.alice.api("direct-messages", {
      participantIds: [board.bob.id],
    }),
    "conversationId",
  );
  await page.goto(`${board.url}dm/${direct}`);
  await expect(feedOf(page)).toHaveText(
    "No messages yetWrite the first one. 1 person can read it.",
  );
  await board.sql`update public.conversations set archived_at = now() where id = ${board.vault}`;
  await page.goto(`${board.url}channels/vault`);
  await expect(feedOf(page)).toHaveText("No messages yet");
});
