import type postgres from "postgres";

export function noticeQueue<Notice extends object | string>() {
  const arrived: Notice[] = [];
  const waiting: ((notice: Notice) => void)[] = [];
  const next = () =>
    new Promise<Notice>((resolve) => {
      const notice = arrived.shift();
      if (notice === undefined) waiting.push(resolve);
      else resolve(notice);
    });
  return {
    push(notice: Notice) {
      const resolve = waiting.shift();
      if (resolve === undefined) arrived.push(notice);
      else resolve(notice);
    },
    next,
    async take(count: number) {
      const taken: Notice[] = [];
      while (taken.length < count) taken.push(await next());
      return taken;
    },
  };
}

export async function newestNoticeOf(admin: postgres.Sql, messageId: unknown) {
  const [event] = await admin<{ workspaceId: string; outboxId: string }[]>`
    select workspace_id as "workspaceId", id as "outboxId"
    from public.outbox_events
    where message_id = ${String(messageId)}::uuid
    order by created_at desc
    limit 1`;
  if (event === undefined) throw new Error("the message has no outbox event");
  return { ...event, idempotencyKey: `outbox:${event.outboxId}` };
}
