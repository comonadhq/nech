import { randomUUID } from "node:crypto";
import { expect, type Page } from "@playwright/test";
import { closeContext, test, type Board } from "./support/harness";

async function seedMessages(
  { sql, id, general, alice, bob }: Board,
  texts: readonly string[],
  isUnread: boolean,
  minutesApart: number,
  lastHour = 12,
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
          (id, workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, blocks, posted_at)
        select ${message}, ${id}, ${general}, ${alice.id}, last_sequence, ${message}, ${"0".repeat(64)},
          ${tx.json([{ type: "text", text }])}, date_trunc('day', now() - make_interval(hours => ${lastHour}), 'UTC')
            + make_interval(hours => ${lastHour}) - make_interval(mins => ${minutesApart * (texts.length - index)})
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
const LONG = Array.from(
  { length: 40 },
  (_, index) => `Line ${index + 1} of the offer`,
).join("\n\n");

const WIDE = Array.from(
  { length: 24 },
  () => "The offer needs a second look.",
).join(" ");

const CASES: readonly {
  readonly opensAt: string;
  readonly unreadCount: number;
  readonly last: readonly string[];
  readonly timeZone: string;
  readonly hasThread?: boolean;
  readonly minutesApart?: number;
  readonly lastHour?: number;
  readonly isNewDayInView?: boolean;
}[] = [
  {
    opensAt: "the newest of a quick series",
    unreadCount: 0,
    last: [],
    timeZone: "UTC",
    minutesApart: 1,
  },
  {
    opensAt: "the first unread one of a quick series",
    unreadCount: 20,
    last: [],
    timeZone: "UTC",
    minutesApart: 1,
  },
  { opensAt: "the newest message", unreadCount: 0, last: [], timeZone: "UTC" },
  {
    opensAt: "the newest message beside an open thread",
    unreadCount: 0,
    last: [WIDE, "And this one is short"],
    timeZone: "UTC",
    hasThread: true,
  },
  {
    opensAt: "the first unread one",
    unreadCount: 15,
    last: [],
    timeZone: "UTC",
  },
  {
    opensAt: "the newest message below a long one",
    unreadCount: 0,
    last: [LONG, "Is this offer right?"],
    timeZone: "UTC",
  },
  {
    opensAt: "the newest message in Tokyo",
    unreadCount: 0,
    last: [],
    timeZone: "Asia/Tokyo",
  },
  {
    opensAt: "the newest message in Tokyo when a day ends in the view",
    unreadCount: 0,
    last: [],
    timeZone: "Asia/Tokyo",
    lastHour: 1,
    isNewDayInView: true,
  },
];

for (const width of [1440, 390]) {
  for (const {
    opensAt,
    unreadCount,
    last,
    timeZone,
    hasThread,
    minutesApart = 20,
    lastHour = 12,
    isNewDayInView = false,
  } of CASES) {
    test(`[control:first-paint-place] at ${width} px, a long chat paints at ${opensAt}, and no text moves after the load`, async ({
      board,
      browser,
    }) => {
      const context = await browser.newContext({
        viewport: { width, height: 844 },
        timezoneId: timeZone,
      });
      const page = await context.newPage();
      await board.bob.login(page);
      const address = page.url();
      await page.goto("about:blank");
      const old = await seedMessages(
        board,
        [...notes(30), ...last],
        false,
        minutesApart,
        lastHour,
      );
      const fresh = await seedMessages(
        board,
        notes(unreadCount),
        true,
        minutesApart,
        lastHour,
      );
      const scripts = Promise.withResolvers<void>();
      await page.route("**/_next/static/**/*.js*", async (route) => {
        await scripts.promise;
        await route.continue();
      });
      const thread = hasThread === true ? `?thread=${old.at(-1)}` : "";
      await page.goto(address + thread, { waitUntil: "commit" });
      await expect(page.getByTestId("composer-area")).toBeVisible();
      await expect(page.getByTestId("message-feed")).toHaveAttribute(
        "data-place",
        "seeking",
      );
      const painted = await places(page);
      expect(Object.keys(painted)).toContain(fresh[0] ?? old.at(-1));
      scripts.resolve();
      await expect(page.getByTestId("realtime-status")).toHaveText("Live");
      await page.waitForTimeout(1_000);
      const newest = fresh.at(-1) ?? old.at(-1) ?? "";
      const loaded = await places(page);
      if (isNewDayInView) expect(loaded[newest]).toBe(painted[newest]);
      else expect(loaded).toEqual(painted);
      await closeContext(context);
    });
  }
}

test("[control:first-paint-scrolled] a long text that a person scrolled before the app is ready opens in full, and Show less starts at its first line", async ({
  board,
  page,
}) => {
  const [long = ""] = await seedMessages(board, [LONG], false, 1);
  await board.bob.login(page);
  const scripts = Promise.withResolvers<void>();
  await page.route("**/_next/static/**/*.js*", async (route) => {
    await scripts.promise;
    await route.continue();
  });
  await page.reload({ waitUntil: "commit" });
  const card = page.locator(`[data-message-id="${long}"]`);
  const text = card.locator("[data-clipped]");
  await expect(text).toBeVisible();
  await expect
    .poll(() =>
      text.evaluate((region) => {
        region.scrollTop = 300;
        return region.scrollTop;
      }),
    )
    .toBe(300);
  scripts.resolve();
  const toggle = card.getByTestId("message-collapse-toggle");
  await expect(toggle).toHaveText("Show less");
  await toggle.click();
  await expect(toggle).toHaveText("Show more");
  expect(await text.evaluate((region) => region.scrollTop)).toBe(0);
});
