import { expect, type Request } from "@playwright/test";
import { test } from "./support/harness";
import { seedPerson } from "./support/people";

const TEXT = "The offer for the fair";
const LONGER_THAN_THE_WAIT_FOR_MORE_EVENTS_MS = 900;

const isRefresh = (request: Request): boolean => {
  const { rsc, "next-router-prefetch": prefetch } = request.headers();
  return rsc === "1" && prefetch === undefined;
};

test("[control:page-refresh-text] a typed text stays when somebody else changes the members two times while the page still loads the first change", async ({
  page,
  board,
}) => {
  await board.alice.message("The van comes on Tuesday.");
  const people = [
    await seedPerson(board, "Dana Reed"),
    await seedPerson(board, "Lee Park"),
  ];
  await board.bob.login(page, "channels/general");
  await page.getByRole("button", { name: "Reply in thread" }).click();
  await expect(page.getByTestId("thread-drawer")).toBeVisible();
  await expect(page.getByTestId("realtime-status")).toHaveText("Live");
  const composer = page.getByRole("textbox", { name: "Message #general" });
  await composer.fill(TEXT);

  let documents = 0;
  let refreshes = 0;
  const mayAnswer = Promise.withResolvers<void>();
  page.on("request", (request) => {
    if (request.isNavigationRequest()) documents += 1;
  });
  await page.route("**/channels/general?**", async (route) => {
    if (isRefresh(route.request())) {
      refreshes += 1;
      await mayAnswer.promise;
    }
    await route.continue();
  });
  for (const participantId of people) {
    await board.alice.api("channel-members", {
      conversationId: board.general,
      participantId,
      role: "member",
    });
    await expect.poll(() => refreshes).toBeGreaterThanOrEqual(1);
    await page.waitForTimeout(LONGER_THAN_THE_WAIT_FOR_MORE_EVENTS_MS);
  }
  expect(refreshes).toBe(1);
  mayAnswer.resolve();
  await expect.poll(() => refreshes).toBeGreaterThanOrEqual(2);
  await page.waitForTimeout(LONGER_THAN_THE_WAIT_FOR_MORE_EVENTS_MS);
  expect(documents).toBe(0);
  await expect(composer).toHaveValue(TEXT);
});
