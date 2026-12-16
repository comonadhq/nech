import { test, expect } from "bun:test";
import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { sql } from "drizzle-orm";
import {
  type Result,
  parseAdapterDeliveryId,
  parseWorkspaceId,
  parseAdapterBindingId,
  parseAdapterId,
  authenticateAdapterSender,
  authorizeWorkerAdapterDelivery,
  toRlsBinding,
} from "@nech/auth";
import {
  createRlsDb,
  createPgAdapterLookupStore,
  withRlsTransaction,
  inspectIdleConnection,
} from "../src/rls";
import { ADMIN_URL, RUNTIME_URL, WORKER_RUNTIME_URL } from "./test-env";
function unwrap<T, E>(result: Result<T, E>): T {
  if (!result.ok) throw Error(JSON.stringify(result.error));
  return result.value;
}
test("[control:b20-adapter-guc] resolves bound senders and deliveries and resets all 16 settings", async () => {
  const admin = postgres(ADMIN_URL, { max: 1 });
  const tenant = createRlsDb({ connectionString: RUNTIME_URL, max: 1 }),
    worker = createRlsDb({ connectionString: WORKER_RUNTIME_URL, max: 1 });
  const ws = unwrap(parseWorkspaceId(randomUUID())),
    adapter = unwrap(parseAdapterId(randomUUID())),
    delivery = unwrap(parseAdapterDeliveryId(randomUUID()));
  const participant = randomUUID(),
    user = randomUUID(),
    binding = unwrap(parseAdapterBindingId(randomUUID())),
    conversation = randomUUID(),
    message = randomUUID(),
    outbox = randomUUID();
  try {
    await admin.begin(async (tx) => {
      await tx`insert into auth.users(id,email,email_confirmed_at,confirmation_sent_at) values(${user},'ada@example.org',now(),now())`;
      await tx`insert into public.workspaces(id,slug,name) values (${ws},${"w2-" + ws.slice(0, 8)},'W2')`;
      await tx`insert into public.participants(id,workspace_id,kind,role,user_id,display_name) values (${participant},${ws},'human','owner',${user},'Ada')`;
      await tx`insert into public.adapters(id,workspace_id,kind,display_name,email_from,email_reply_domain,created_by_participant_id,updated_by_participant_id) values (${adapter},${ws},'email','Inbox','notify@example.org','example.org',${participant},${participant})`;
      await tx`insert into public.adapter_bindings(id,workspace_id,adapter_id,participant_id,kind,email_address,verified_at) values (${binding},${ws},${adapter},${participant},'email','ada@example.org',now())`;
      await tx`insert into public.conversations(id,workspace_id,kind) values (${conversation},${ws},'public_channel')`;
      await tx`insert into public.messages(id,workspace_id,conversation_id,sender_participant_id,sequence,idempotency_key,payload_hash,blocks) values (${message},${ws},${conversation},${participant},1,'adapter-seed',${"3".repeat(64)},'[{"type":"text","text":"hello"}]')`;
      await tx`insert into public.outbox_events(id,workspace_id,event_type,conversation_id,message_id,status) values (${outbox},${ws},'message.appended',${conversation},${message},'dead_letter')`;
      await tx`insert into public.adapter_deliveries(id,workspace_id,adapter_id,binding_id,participant_id,conversation_id,message_id,outbox_id,purpose,next_attempt_at,expires_at) values (${delivery},${ws},${adapter},${binding},${participant},${conversation},${message},${outbox},'message',now(),now()+interval '1 hour')`;
    });
    const human = unwrap(
      await authenticateAdapterSender(
        createPgAdapterLookupStore(tenant),
        adapter,
        { kind: "email", email: "ADA@example.org" },
      ),
    );
    expect(human.bindingId).toBe(binding);
    const task = unwrap(
      await authorizeWorkerAdapterDelivery(
        createPgAdapterLookupStore(worker),
        ws,
        delivery,
      ),
    );
    for (const [db, principal] of [
      [tenant, human],
      [worker, task],
    ] as const) {
      const { role, ...settings } = toRlsBinding(principal);
      const entries = Object.entries(settings);
      expect(entries).toHaveLength(16);
      const bound = unwrap(
        await withRlsTransaction(db, principal, async (tx) => {
          const fields = entries.map(
            ([key]) =>
              sql`current_setting(${"nech." + key.replace(/[A-Z]/g, (c) => "_" + c.toLowerCase())})`,
          );
          const [row] = await tx.execute(
            sql`select current_user as role, array[${sql.join(fields, sql`, `)}] as settings, pg_backend_pid() as pid`,
          );
          return { ok: true, value: row };
        }),
      );
      expect(bound?.role).toBe(role);
      expect(bound?.settings).toEqual(Object.values(settings));
      const idle = unwrap(await inspectIdleConnection(db));
      expect(bound?.pid).toBe(idle.backendPid);
      expect(Object.values(idle.claims)).toEqual(Array(16).fill(null));
    }
  } finally {
    await admin`delete from auth.users where id=${user}`;
    await Promise.all([tenant.close(), worker.close(), admin.end()]);
  }
});
