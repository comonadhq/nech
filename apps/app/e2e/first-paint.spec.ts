import { randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import { test, type Board } from "./support/harness";

async function seedMessages(
  { sql, id, general, alice, bob }: Board,
  texts: readonly string[],
  isUnread: boolean,
): Promise<readonly string[]> {
  const ids = texts.map(() => randomUUID());
  await sql.begin(async (tx) => {
    for (const [index, text] of texts.entries()) {
      const message = ids[index] ?? "";
      await tx`
        with place as (
          update public.conversations set last_sequence = last_sequence + 1
          where id = ${general} returning last_sequence
        )
        insert into public.messages
          (id, workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, blocks, created_at)
        select ${message}, ${id}, ${general}, ${alice.id}, last_sequence, ${message}, ${"0".repeat(64)},
          ${tx.json([{ type: "text", text }])}, now() - make_interval(mins => ${20 * (texts.length - index)})
        from place`;
      if (isUnread)
        await tx`insert into public.inbox_items (workspace_id, conversation_id, message_id, recipient_participant_id)
          values (${id}, ${general}, ${message}, ${bob.id})`;
    }
    if (!isUnread)
      await tx`update public.conversation_members set last_read_sequence =
        (select last_sequence from public.conversations where id = ${general})
        where conversation_id = ${general} and participant_id = ${bob.id}`;
  });
  return ids;
}

const places = (page: Page) =>
  page.getByTestId("message-feed").evaluate((feed) => {
    const viewport = feed.closest('[data-slot="scroll-area-viewport"]');
    if (viewport === null) throw new Error("The feed has no scroller");
    const frame = viewport.getBoundingClientRect();
    return Object.fromEntries(
      [...feed.querySelectorAll<HTMLElement>("[data-message-id]")].flatMap(
        (item) => {
          const { top, bottom } = item.getBoundingClientRect();
          return bottom > frame.top && top < frame.bottom
            ? [[item.dataset.messageId ?? "", Math.round(top)]]
            : [];
        },
      ),
    );
  });

const notes = (count: number) =>
  Array.from({ length: count }, (_, index) => `Note ${index + 1} of the day`);

for (const width of [1440, 390]) {
  for (const opensAt of ["the newest message", "the first unread one"]) {
    test(`[control:first-paint-place] at ${width} px, a long chat paints at ${opensAt}, and no text moves after the load`, async ({
      board,
      page,
    }) => {
      const isUnread = opensAt === "the first unread one";
      const old = await seedMessages(board, notes(30), false);
      const fresh = isUnread
        ? await seedMessages(board, notes(15), true)
        : old.slice(-1);
      await board.bob.login(page);
      await page.setViewportSize({ width, height: 844 });
      if (isUnread)
        await board.sql`update public.conversation_members set last_read_sequence = 30
          where conversation_id = ${board.general} and participant_id = ${board.bob.id}`;
      const scripts = Promise.withResolvers<void>();
      await page.route("**/_next/static/**/*.js*", async (route) => {
        await scripts.promise;
        await route.continue();
      });
      await page.reload({ waitUntil: "commit" });
      await expect(page.getByTestId("composer-area")).toBeVisible();
      await expect(page.getByTestId("message-feed")).toHaveAttribute(
        "data-place",
        "seeking",
      );
      const painted = await places(page);
      expect(Object.keys(painted)).toContain(fresh[0]);
      scripts.resolve();
      await expect(page.getByTestId("realtime-status")).toHaveText("Live");
      await page.waitForTimeout(1_000);
      expect(await places(page)).toEqual(painted);
    });
  }
}
