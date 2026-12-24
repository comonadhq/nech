import { expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import postgres, { type Sql } from "postgres";
import { databaseUrl, withMigrationDatabase } from "./support/temp-db";
import { ADMIN_URL } from "./test-env";

const MIGRATION = "20270103000100_agent_owner_change.sql";
const RESOURCE = "https://api.nech.example/mcp";
const SCOPES = ["messages:read"];
const hash = () => randomBytes(32).toString("hex");

async function oldRows(db: Sql) {
  const ws = randomUUID();
  const client = randomUUID();
  const owner = randomUUID();
  const other = randomUUID();
  await db`insert into public.workspaces (id, slug, name) values (${ws}, ${`old-${ws.slice(0, 8)}`}, 'Old')`;
  await db`insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
    (${owner}, ${ws}, 'human', 'member', ${randomUUID()}, 'Owner'),
    (${other}, ${ws}, 'human', 'admin', ${randomUUID()}, 'Other')`;
  await db`insert into private.oauth_clients (id, client_name, redirect_uris, scopes) values (${client}, 'Codex', ${["http://127.0.0.1:4111/callback"]}, ${SCOPES})`;

  async function ai(
    ownerId: string | null,
    kind: "agent" | "service" = "agent",
    transport: "mcp" | "webhook" = "mcp",
  ) {
    const participant = randomUUID();
    const connection = randomUUID();
    await db`insert into public.participants (id, workspace_id, kind, role, display_name, owner_participant_id) values (${participant}, ${ws}, ${kind}, 'member', 'Codex', ${ownerId})`;
    await db`insert into public.connections (id, workspace_id, participant_id, transport, provider, destination_url) values (${connection}, ${ws}, ${participant}, ${transport}, 'codex', ${transport === "webhook" ? "https://hooks.partner-company.com/in" : null})`;
    return { participant, connection };
  }
  type Target = Awaited<ReturnType<typeof ai>>;

  async function token(
    { participant, connection }: Target,
    maker: string | null,
    expired = false,
  ) {
    const id = randomUUID();
    await db`insert into private.credentials (id, workspace_id, participant_id, connection_id, principal_kind, token_prefix, token_hash, scopes, created_by_participant_id, expires_at) values (${id}, ${ws}, ${participant}, ${connection}, 'machine', 'nech_pat_', ${hash()}, ${SCOPES}, ${maker}, ${expired ? db`now() - interval '1 day'` : null})`;
    return id;
  }

  async function signIn({ participant, connection }: Target, maker: string) {
    const family = randomUUID();
    const first = randomUUID();
    const second = randomUUID();
    await db`insert into private.credentials (id, workspace_id, participant_id, connection_id, principal_kind, token_prefix, oauth_resource, token_hash, token_hint, scopes, created_by_participant_id, expires_at) values
      (${first}, ${ws}, ${participant}, ${connection}, 'machine', 'nech_mcp_', ${RESOURCE}, ${hash()}, 'hint', ${SCOPES}, ${maker}, now() - interval '1 minute'),
      (${second}, ${ws}, ${participant}, ${connection}, 'machine', 'nech_mcp_', ${RESOURCE}, ${hash()}, 'hint', ${SCOPES}, null, now() + interval '1 hour')`;
    await db`insert into private.oauth_refresh_tokens (token_hash, family_id, client_id, workspace_id, connection_id, access_credential_id, resource, scopes, created_at, expires_at, consumed_at) values
      (${hash()}, ${family}, ${client}, ${ws}, ${connection}, ${first}, ${RESOURCE}, ${SCOPES}, now() - interval '1 hour', now() + interval '1 day', now()),
      (${hash()}, ${family}, ${client}, ${ws}, ${connection}, ${second}, ${RESOURCE}, ${SCOPES}, now(), now() + interval '30 days', null)`;
    await db`insert into private.oauth_authorization_codes (code_hash, client_id, workspace_id, connection_id, approved_by_participant_id, redirect_uri, resource, code_challenge, scopes, created_at, expires_at, consumed_at, exchanged_family_id) values (${hash()}, ${client}, ${ws}, ${connection}, ${maker}, 'http://127.0.0.1:4111/callback', ${RESOURCE}, ${"A".repeat(43)}, ${SCOPES}, now() - interval '1 hour', now() - interval '59 minutes', now() - interval '59 minutes', ${family})`;
    return family;
  }

  async function live() {
    const rows = await db<{ readonly id: string }[]>`
      select id::text from private.credentials where workspace_id = ${ws} and token_prefix = 'nech_pat_' and revoked_at is null
      union all
      select distinct family_id::text from private.oauth_refresh_tokens where workspace_id = ${ws} and revoked_at is null and consumed_at is null
      union all
      select id::text from public.connections where workspace_id = ${ws} and destination_url is not null`;
    return new Set(rows.map(({ id }) => id));
  }
  async function events() {
    const rows = await db<{ readonly event_type: string }[]>`
      select event_type from public.audit_events where workspace_id = ${ws} and actor_kind = 'system_worker' and metadata ->> 'reason' = 'made_by_different_person'`;
    return rows.map(({ event_type }) => event_type).sort();
  }
  return { ws, owner, other, ai, token, signIn, live, events };
}

test(
  "[control:foreign-access-migration] the migration ends only the access of an owned agent that a different person made, one time",
  () =>
    withMigrationDatabase(async (db, _name, files, apply) => {
      for (const file of files.filter((name) => name < MIGRATION)) {
        await apply(file);
      }
      const old = await oldRows(db);
      const { owner, other } = old;
      const shared = await old.ai(owner);
      const own = await old.ai(owner);
      const nobody = await old.ai(null);
      const service = await old.ai(owner, "service");
      const webhook = await old.ai(owner, "agent", "webhook");
      const unknownWebhook = await old.ai(owner, "agent", "webhook");
      await db`insert into public.audit_events (workspace_id, actor_participant_id, event_type, entity_type, entity_id, metadata) values (${old.ws}, ${other}, 'connection.destination_updated', 'connection', ${webhook.connection}, '{"cleared":false,"destinationHost":"hooks.partner-company.com"}')`;

      const foreign = new Set([
        await old.token(shared, other),
        await old.token(shared, other),
        await old.signIn(shared, other),
        webhook.connection,
      ]);
      const kept = new Set([
        await old.token(shared, owner),
        await old.signIn(shared, owner),
        await old.token(own, owner),
        await old.signIn(own, owner),
        await old.token(own, null),
        await old.token(own, other, true),
        await old.token(nobody, other),
        await old.signIn(nobody, other),
        await old.token(service, other),
        unknownWebhook.connection,
      ]);
      expect(await old.live()).toEqual(new Set([...foreign, ...kept]));

      await apply(MIGRATION);
      expect(await old.live()).toEqual(kept);
      const once = [
        "connection.destination_updated",
        "credential.revoked",
        "credential.revoked",
        "oauth.token_revoked",
      ];
      expect(await old.events()).toEqual(once);

      await apply(MIGRATION);
      expect(await old.live()).toEqual(kept);
      expect(await old.events()).toEqual(once);
    }),
  60_000,
);

test(
  "[control:foreign-access-migration-locked] a migration that cannot lock an access changes nothing, and the next run completes it",
  () =>
    withMigrationDatabase(async (db, name, files, apply) => {
      for (const file of files.filter((candidate) => candidate < MIGRATION)) {
        await apply(file);
      }
      const old = await oldRows(db);
      const token = await old.token(await old.ai(old.owner), old.other);
      const blocker = postgres(databaseUrl(ADMIN_URL, name), { max: 1 });
      try {
        await blocker.begin(async (tx) => {
          await tx`select 1 from private.credentials where id = ${token} for update`;
          await expect(apply(MIGRATION)).rejects.toMatchObject({
            code: "55P03",
          });
        });
        expect(await old.live()).toEqual(new Set([token]));
        const [state] =
          await db`select to_regprocedure('private.end_agent_access(uuid, uuid, uuid, text, boolean)') is null as absent, current_setting('lock_timeout') as lock_timeout`;
        expect(state?.absent).toBe(true);
      } finally {
        await blocker.end();
      }
      await apply(MIGRATION);
      expect(await old.live()).toEqual(new Set());
      expect(await old.events()).toEqual(["credential.revoked"]);
    }),
  60_000,
);

test(
  "[control:foreign-access-migration-order] a call that changes the agent or its Connection passes while the migration waits for its access",
  () =>
    withMigrationDatabase(async (db, name, files, apply) => {
      for (const file of files.filter((candidate) => candidate < MIGRATION)) {
        await apply(file);
      }
      const old = await oldRows(db);
      const agent = await old.ai(old.owner);
      const token = await old.token(agent, old.other);
      const client = postgres(databaseUrl(ADMIN_URL, name), { max: 1 });
      try {
        const { pending } = await client.begin(async (tx) => {
          await tx`select 1 from private.credentials where id = ${token} for share`;
          const migration = apply(MIGRATION);
          for (let waits = false; !waits;) {
            const [row] =
              await tx`select exists (select 1 from pg_stat_activity a where pg_backend_pid() = any (pg_blocking_pids(a.pid))) as waits`;
            waits = row?.waits === true;
          }
          await tx`update public.participants set description = 'Writes the reports' where id = ${agent.participant}`;
          await tx`update public.connections set destination_url = 'https://hooks.partner-company.com/new' where id = ${agent.connection}`;
          return { pending: migration };
        });
        await pending;
      } finally {
        await client.end();
      }
      expect(await old.live()).toEqual(new Set([agent.connection]));
      expect(await old.events()).toEqual(["credential.revoked"]);
    }),
  60_000,
);
