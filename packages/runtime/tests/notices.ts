import type postgres from "postgres";

export function noticeQueue<Notice extends object | string>(limitMs = 2_000) {
  const arrived: Notice[] = [];
  const waiting: ((notice: Notice) => void)[] = [];
  const next = () =>
    new Promise<Notice>((resolve, reject) => {
      const notice = arrived.shift();
      if (notice !== undefined) {
        resolve(notice);
        return;
      }
      const take = (late: Notice) => {
        clearTimeout(timer);
        resolve(late);
      };
      const timer = setTimeout(() => {
        waiting.splice(waiting.indexOf(take), 1);
        reject(new Error(`no notice came in ${limitMs} ms`));
      }, limitMs);
      waiting.push(take);
    });
  return {
    push(notice: Notice) {
      const take = waiting.shift();
      if (take === undefined) arrived.push(notice);
      else take(notice);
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
