import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  authenticateBearerToken,
  authenticateHumanJwt,
  createSecretCipher,
  generateParticipantToken,
  parseConversationId,
  parseIdempotencyKey,
  parseParticipantId,
  parseWorkspaceId,
} from "@nech/auth";
import postgres, { type Sql, type TransactionSql } from "postgres";
import {
  adminUpdateParticipantInTx,
  appendMessage,
  createPgCredentialLookupStore,
  createRlsDb,
  upsertMcpEventSubscriptionInTx,
  withRlsTransaction,
  type RlsDb,
} from "../src";
import {
  ADMIN_URL,
  RUNTIME_URL,
  createTestHumanJwtVerifier,
  signHumanTestJwt,
} from "./test-env";

function must<T, E>(
  result:
    | { readonly ok: true; readonly value: T }
    | { readonly ok: false; readonly error: E },
): T {
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
}

describe("a change of the Agent Owner beside other work", () => {
  let admin: Sql;
  let db: RlsDb;
  beforeAll(() => {
    admin = postgres(ADMIN_URL, { max: 6 });
    db = createRlsDb({ connectionString: RUNTIME_URL, max: 6 });
  });
  afterAll(async () => {
    await db.close();
    await admin.end({ timeout: 5 });
  });

  async function team() {
    const lookup = createPgCredentialLookupStore(db);
    const ws = must(parseWorkspaceId(randomUUID()));
    await admin`insert into public.workspaces (id, slug, name) values (${ws}, ${`race-${ws.slice(0, 8)}`}, 'Race')`;
    async function person(role: "admin" | "member") {
      const id = randomUUID();
      const user = randomUUID();
      await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values (${id}, ${ws}, 'human', ${role}, ${user}, ${`The ${role}`})`;
      const principal = must(
        await authenticateHumanJwt(
          createTestHumanJwtVerifier(),
          lookup,
          signHumanTestJwt(user),
          ws,
        ),
      );
      return { id, principal };
    }
    const manager = await person("admin");
    const first = await person("member");
    const second = await person("member");
    const agent = randomUUID();
    const connection = randomUUID();
    const credential = randomUUID();
    const token = generateParticipantToken();
    await admin`insert into public.participants (id, workspace_id, kind, role, display_name, owner_participant_id) values (${agent}, ${ws}, 'agent', 'member', 'Codex', ${first.id})`;
    await admin`insert into public.connections (id, workspace_id, participant_id, transport, provider) values (${connection}, ${ws}, ${agent}, 'mcp', 'codex')`;
    await admin`insert into private.credentials (id, workspace_id, participant_id, connection_id, principal_kind, token_prefix, token_hash, scopes, created_by_participant_id) values (${credential}, ${ws}, ${agent}, ${connection}, 'machine', 'nech_pat_', ${token.tokenHash}, ${["messages:read", "messages:send"]}, ${first.id})`;

    async function conversation(
      kind: "dm" | "private_channel",
      ...members: string[]
    ) {
      const id = randomUUID();
      await admin`insert into public.conversations (id, workspace_id, kind, dm_pair_key) values (${id}, ${ws}, ${kind}, ${kind === "dm" ? [...members].sort().join(":") : null})`;
      if (kind === "private_channel") {
        await admin`insert into public.channels (conversation_id, workspace_id, slug, name, purpose) values (${id}, ${ws}, ${`c-${id.slice(0, 8)}`}, 'Channel', '')`;
      }
      for (const member of members) {
        await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values (${ws}, ${id}, ${member}, 'member')`;
      }
      return id;
    }

    const changeOwner = () =>
      withRlsTransaction(db, manager.principal, (tx) =>
        adminUpdateParticipantInTx(tx, manager.principal, {
          participantId: must(parseParticipantId(agent)),
          setHandle: false,
          handle: null,
          setDescription: false,
          description: null,
          setCapabilities: false,
          capabilities: null,
          setKnowledgeDomains: false,
          knowledgeDomains: null,
          expectedRevision: null,
          setOwnerParticipantId: true,
          ownerParticipantId: must(parseParticipantId(second.id)),
        }),
      );
    const machine = must(
      await authenticateBearerToken(lookup, token.rawToken, ws),
    );
    return {
      ws,
      manager,
      first,
      second,
      agent,
      connection,
      credential,
      machine,
      conversation,
      changeOwner,
    };
  }
  type Team = Awaited<ReturnType<typeof team>>;

  async function waitUntilBlocked(tx: TransactionSql) {
    const deadline = performance.now() + 1500;
    while (performance.now() < deadline) {
      const [row] =
        await tx`select exists (select 1 from pg_stat_activity a where pg_backend_pid() = any (pg_blocking_pids(a.pid))) as blocked`;
      if (row?.blocked === true) return;
    }
    throw new Error("nothing waits for this session");
  }

  const cipher = createSecretCipher({
    activeKeyId: "race1",
    keys: new Map([["race1", randomBytes(32)]]),
  });
  const subscribe = (t: Team, hold: () => Promise<void> = async () => {}) =>
    withRlsTransaction(db, t.machine, async (tx) => {
      const secretBytes = randomBytes(32);
      const now = Date.now();
      const result = await upsertMcpEventSubscriptionInTx(
        tx,
        t.machine,
        cipher,
        {
          id: `sub_${randomBytes(16).toString("hex")}`,
          eventName: "message.created",
          conversationId: null,
          canonicalArgumentsJson: "{}",
          callbackUrl: "https://events.partner-company.com/in",
          callbackHost: "events.partner-company.com",
          secretBytes,
          secretSha256: createHash("sha256").update(secretBytes).digest("hex"),
          boundScopes: ["messages:read"],
          refreshBefore: new Date(now + 300_000),
          expiresAt: new Date(now + 3_600_000),
          nowMs: now,
        },
      );
      await hold();
      return result;
    });
  const liveSubscriptions = async (t: Team) => {
    const [row] =
      await admin`select count(*)::int as live from private.mcp_event_subscriptions where workspace_id = ${t.ws} and revoked_at is null`;
    return row?.live;
  };

  test("[control:owner-change-late-subscribe] a client of the earlier owner cannot subscribe after the change", async () => {
    const t = await team();
    expect(must(await subscribe(t)).kind).toBe("ok");
    must(await t.changeOwner());
    expect(must(await subscribe(t)).kind).toBe("forbidden");
    expect(await liveSubscriptions(t)).toBe(0);
  });

  test("[control:owner-change-open-subscribe] a change waits for a subscribe that is not saved yet, and then ends it", async () => {
    const t = await team();
    const saved = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const subscribed = subscribe(t, async () => {
      saved.resolve();
      await release.promise;
    });
    await saved.promise;
    const changed = t.changeOwner();
    await Bun.sleep(150);
    release.resolve();
    expect(must(await subscribed).kind).toBe("ok");
    must(await changed);
    expect(await liveSubscriptions(t)).toBe(0);
  });

  test("[control:owner-change-expiring-subscribe] a change on any path waits for a subscribe whose token expires before it is saved", async () => {
    const t = await team();
    await admin`update private.credentials set expires_at = clock_timestamp() + interval '1 second' where id = ${t.credential}`;
    const saved = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const subscribed = subscribe(t, async () => {
      saved.resolve();
      await release.promise;
    });
    await saved.promise;
    for (let live = true; live;) {
      const [row] =
        await admin`select expires_at > clock_timestamp() as live from private.credentials where id = ${t.credential}`;
      live = row?.live === true;
    }
    const changed =
      admin`update public.participants set owner_participant_id = ${t.second.id} where id = ${t.agent}`.execute();
    await Bun.sleep(150);
    release.resolve();
    expect(must(await subscribed).kind).toBe("ok");
    await changed;
    expect(await liveSubscriptions(t)).toBe(0);
  });

  test("[control:owner-change-beside-message] a Message in a Channel of the agent passes while the change waits for a direct Message", async () => {
    const t = await team();
    const channel = await t.conversation(
      "private_channel",
      t.agent,
      t.second.id,
    );
    const dm = await t.conversation("dm", t.manager.id, t.first.id);
    const changed = await admin.begin(async (tx) => {
      await tx`select 1 from public.conversations where id = ${dm} for no key update`;
      const pending = t.changeOwner();
      await waitUntilBlocked(tx);
      must(
        await appendMessage(db, t.second.principal, {
          conversationId: must(parseConversationId(channel)),
          idempotencyKey: must(parseIdempotencyKey(randomUUID())),
          blocks: [{ type: "text", text: "hello" }],
        }),
      );
      return { pending };
    });
    expect(must(await changed.pending)).toMatchObject({
      ownerParticipantId: t.second.id,
    });
  });

  test("[control:owner-change-two-messages] the change holds both direct Messages before it counts the first Message", async () => {
    const t = await team();
    await t.conversation("dm", t.manager.id, t.first.id);
    const dms = [await t.conversation("dm", t.manager.id, t.second.id)];
    const changed = await admin.begin(async (tx) => {
      await tx`select 1 from public.conversations where id = any (${dms}) for no key update`;
      const pending = t.changeOwner();
      await waitUntilBlocked(tx);
      await tx`insert into public.usage_counters (workspace_id, period_start, messages_count) values (${t.ws}, private.billing_period_of(now()), 1) on conflict (workspace_id, period_start) do update set messages_count = public.usage_counters.messages_count + 1`;
      return { pending };
    });
    expect(
      must(await changed.pending).ownerChange?.messages.map(({ sent }) => sent),
    ).toEqual([true, true]);
  });

  test("[control:owner-change-beside-secret] a new secret that needs the inbound binding passes while the change waits for the Connection", async () => {
    const t = await team();
    const changed = await admin.begin(async (tx) => {
      await tx`select 1 from public.connections where id = ${t.connection} for no key update`;
      const pending = t.changeOwner();
      await waitUntilBlocked(tx);
      await tx`select 1 from private.credentials where id = ${t.credential} for key share`;
      return { pending };
    });
    must(await changed.pending);
  });
});
