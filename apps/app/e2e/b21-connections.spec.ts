import { randomUUID } from "node:crypto";
import { expect } from "@playwright/test";
import {
  test,
  pauseChannel,
  assertZeroAxeViolations as scan,
} from "./support/harness";
test("[control:b21-e2e-held-wakes] release removes a held mention even after a late refresh", async ({
  board,
  page,
}) => {
  const { sql, id, bot, general, alice } = board,
    connection = randomUUID();
  await sql`update public.participants set owner_participant_id = ${alice.id} where id = ${bot}`;
  await sql`insert into public.connections(id,workspace_id,participant_id,transport,provider,destination_url) values (${connection},${id},${bot},'webhook','custom','https://example.org/hooks')`;
  await alice.api("connection-signing-secrets", {
    connectionId: connection,
    purpose: "outbound_sign",
  });
  await pauseChannel(board, general);
  await alice.write("messages", {
    conversationId: general,
    blocks: [{ type: "text", text: "Review draft" }],
    mentionParticipantIds: [bot],
  });
  await expect
    .poll(async () => (await alice.api("deliveries/held")).items)
    .toMatchObject([
      { connectionId: connection, conversationId: general, heldCount: 1 },
    ]);
  await alice.login(page, "connections?tab=held");
  const row = page.getByText(
    "Connection " + connection + " · Conversation " + general,
  );
  await expect(row).toBeVisible();
  await scan(page, "held mention");
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await page.route(
    "**/deliveries/held?*",
    async (route) => {
      const response = await route.fetch();
      const body: unknown = await response.json();
      await route.fulfill({
        response,
        json:
          typeof body === "object" && body !== null
            ? { ...body, nextCursor: "cursor-2" }
            : body,
      });
    },
    { times: 1 },
  );
  await click("Refresh held wakes");
  const loadMore = page.getByRole("button", {
    name: "Load more held wakes",
    exact: true,
  });
  await expect(loadMore).toBeEnabled();
  await page.route(
    "**/deliveries/held?*",
    async (route) => {
      await route.fulfill({
        status: 500,
        json: { error: { code: "INTERNAL", message: "boom" } },
      });
    },
    { times: 1 },
  );
  await click("Refresh held wakes");
  await expect(page.getByText("Could not load held wakes.")).toBeVisible();
  await expect(loadMore).toBeDisabled();
  await page.route(
    "**/deliveries/held/release",
    async (route) => {
      await route.fulfill({
        status: 500,
        json: { error: { code: "INTERNAL", message: "boom" } },
      });
    },
    { times: 1 },
  );
  await click("Release");
  await click("Confirm release");
  await expect(page.getByText("Release failed.")).toBeVisible();
  const captured = Promise.withResolvers<void>(),
    resume = Promise.withResolvers<void>(),
    finished = Promise.withResolvers<void>();
  await page.route(
    "**/deliveries/held?*",
    async (route) => {
      const response = await route.fetch();
      captured.resolve();
      await resume.promise;
      await route.fulfill({ response });
      finished.resolve();
    },
    { times: 1 },
  );
  await click("Refresh held wakes");
  await captured.promise;
  await click("Release");
  await scan(page, "confirm release");
  await click("Confirm release");
  await expect(page.getByText("Release result: released")).toBeVisible();
  await expect(row).toHaveCount(0);
  await scan(page, "released");
  resume.resolve();
  await finished.promise;
  await expect(page.getByText("No held wakes.")).toBeVisible();
  await expect(row).toHaveCount(0);
  await scan(page, "late response");
});
