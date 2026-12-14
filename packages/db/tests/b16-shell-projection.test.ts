import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHash, randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import {
  authenticateBearerToken,
  authenticateHumanJwt,
  hashBearerToken,
  parseConversationId,
  parseIdempotencyKey,
  parseParticipantId,
  parseWorkspaceId,
  type HumanPrincipal,
  type MachinePrincipal,
  type MessageId,
} from "@nech/auth";
import {
  appendMessage,
  createPgCredentialLookupStore,
  createRlsDb,
  deleteMessage,
  getParticipant,
  listChannelFeedInTx,
  listConversationMessages,
  loadWorkspaceShell,
  MESSAGE_READ_SNAPSHOT,
  withRlsTransaction,
  type ConversationMessageRecord,
  type RlsDb,
} from "@nech/db";
import { is } from "drizzle-orm";
import { PgTable } from "drizzle-orm/pg-core";
import postgres from "postgres";
import * as drizzleSchema from "../src/schema/workspaces";
import {
  ADMIN_URL,
  createTestHumanJwtVerifier,
  REPO_ROOT,
  RUNTIME_URL,
  signHumanTestJwt,
} from "./test-env";
import supabasePins from "./fixtures/b16-supabase-pins.json";

function must<T>(
  result:
    | { readonly ok: true; readonly value: T }
    | { readonly ok: false; readonly error: unknown },
): T {
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
}

function listSupabaseFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name.startsWith(".")) {
        continue;
      }
      files.push(...listSupabaseFiles(join(dir, entry.name)));
    } else if (entry.isFile()) {
      files.push(join(dir, entry.name));
    }
  }
  return files;
}

function rootInvariantHolds(message: ConversationMessageRecord): boolean {
  if (message.threadRootMessageId !== null) {
    return message.replyCount === 0 && message.latestReply === null;
  }
  return (message.latestReply === null) === (message.replyCount === 0);
}

describe("B16 shell projection, discovery boundary, and zero migrations", () => {
  const admin = postgres(ADMIN_URL, {
    max: 4,
    prepare: false,
    onnotice: () => {},
  });
  const jwtVerifier = createTestHumanJwtVerifier();

  const wsId = must(parseWorkspaceId(randomUUID()));
  const ownerUserId = randomUUID();
  const ownerId = must(parseParticipantId(randomUUID()));
  const agentId = must(parseParticipantId(randomUUID()));
  const readerId = must(parseParticipantId(randomUUID()));
  const goneId = must(parseParticipantId(randomUUID()));
  const agentConnId = randomUUID();
  const readerConnId = randomUUID();
  const agentToken = `nech_pat_${randomUUID().replaceAll("-", "")}b16a`;
  const readerToken = `nech_pat_${randomUUID().replaceAll("-", "")}b16r`;
  const channelId = must(parseConversationId(randomUUID()));
  const privateId = must(parseConversationId(randomUUID()));
  const dmId = must(parseConversationId(randomUUID()));

  let rlsDb: RlsDb;
  let owner: HumanPrincipal;
  let agent: MachinePrincipal;
  let reader: MachinePrincipal;
  let ownerProfileRevision = -1;
  let oneReplyPostedAt = new Date(0);
  const lateReplyPostedAt = new Date("2099-01-01T00:00:00.000Z");

  const ids = new Map<string, MessageId>();

  function idOf(label: string): MessageId {
    const id = ids.get(label);
    if (id === undefined) throw new Error(`missing seeded message ${label}`);
    return id;
  }

  async function post(
    label: string,
    principal: HumanPrincipal | MachinePrincipal,
    text: string,
    root?: string,
    broadcastToChannel?: boolean,
  ): Promise<void> {
    const posted = await appendMessage(rlsDb, principal, {
      conversationId: channelId,
      idempotencyKey: must(parseIdempotencyKey(`b16-${label}-${randomUUID()}`)),
      blocks: [{ type: "text", text }],
      ...(root === undefined
        ? {}
        : {
            threadRootMessageId: idOf(root),
            broadcastToChannel: broadcastToChannel ?? false,
          }),
    });
    ids.set(label, must(posted).id);
  }

  beforeAll(async () => {
    rlsDb = createRlsDb({ connectionString: RUNTIME_URL, max: 6 });
    const lookup = createPgCredentialLookupStore(rlsDb);

    await admin`insert into public.workspaces (id, slug, name)
      values (${wsId}::uuid, ${`b16-shell-${wsId.slice(0, 8)}`}, 'B16 Shell')`;
    await admin`insert into public.participants
      (id, workspace_id, kind, role, user_id, display_name, handle, description, capabilities, knowledge_domains, revoked_at) values
      (${ownerId}::uuid, ${wsId}::uuid, 'human', 'owner', ${ownerUserId}::uuid, 'Olive Owner', 'b16-owner', 'Owner bio', array['triage']::text[], array['ops']::text[], null),
      (${agentId}::uuid, ${wsId}::uuid, 'agent', 'member', null, 'Ada Agent', 'b16-agent', 'Secret agent bio', array['deploy', 'sql']::text[], array['billing']::text[], null),
      (${readerId}::uuid, ${wsId}::uuid, 'agent', 'member', null, 'Rex Reader', 'b16-reader', 'Reader bio', array['reading']::text[], array['docs']::text[], null),
      (${goneId}::uuid, ${wsId}::uuid, 'human', 'member', ${randomUUID()}::uuid, 'Gone Member', 'b16-gone', 'Gone bio', array['legacy']::text[], array['history']::text[], now())`;
    await admin`insert into public.connections (id, workspace_id, participant_id, transport, provider) values
      (${agentConnId}::uuid, ${wsId}::uuid, ${agentId}::uuid, 'mcp', 'chatgpt'),
      (${readerConnId}::uuid, ${wsId}::uuid, ${readerId}::uuid, 'mcp', 'chatgpt')`;
    await admin`insert into private.credentials (id, workspace_id, participant_id, connection_id, principal_kind, token_hash, scopes) values
      (${randomUUID()}::uuid, ${wsId}::uuid, ${agentId}::uuid, ${agentConnId}::uuid, 'machine', ${hashBearerToken(agentToken)}, array['messages:read', 'messages:send', 'knowledge:read']::text[]),
      (${randomUUID()}::uuid, ${wsId}::uuid, ${readerId}::uuid, ${readerConnId}::uuid, 'machine', ${hashBearerToken(readerToken)}, array['messages:read']::text[])`;
    const dmPairKey = [ownerId, agentId].sort().join(":");
    await admin`insert into public.conversations (id, workspace_id, kind, dm_pair_key) values
      (${channelId}::uuid, ${wsId}::uuid, 'public_channel', null),
      (${privateId}::uuid, ${wsId}::uuid, 'private_channel', null),
      (${dmId}::uuid, ${wsId}::uuid, 'dm', ${dmPairKey})`;
    await admin`insert into public.channels (conversation_id, workspace_id, slug, name) values
      (${channelId}::uuid, ${wsId}::uuid, 'general', 'General'),
      (${privateId}::uuid, ${wsId}::uuid, 'vault', 'Vault')`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
      (${wsId}::uuid, ${channelId}::uuid, ${ownerId}::uuid, 'owner'),
      (${wsId}::uuid, ${channelId}::uuid, ${agentId}::uuid, 'member'),
      (${wsId}::uuid, ${channelId}::uuid, ${readerId}::uuid, 'member'),
      (${wsId}::uuid, ${privateId}::uuid, ${ownerId}::uuid, 'owner'),
      (${wsId}::uuid, ${dmId}::uuid, ${ownerId}::uuid, 'member'),
      (${wsId}::uuid, ${dmId}::uuid, ${agentId}::uuid, 'member')`;

    const ownerAuth = await authenticateHumanJwt(
      jwtVerifier,
      lookup,
      await signHumanTestJwt(ownerUserId),
      wsId,
    );
    const agentAuth = await authenticateBearerToken(lookup, agentToken, wsId);
    const readerAuth = await authenticateBearerToken(lookup, readerToken, wsId);
    if (
      !ownerAuth.ok ||
      !agentAuth.ok ||
      agentAuth.value.kind !== "machine" ||
      !readerAuth.ok ||
      readerAuth.value.kind !== "machine"
    ) {
      throw new Error("failed to authenticate B16 shell fixtures");
    }
    owner = ownerAuth.value;
    agent = agentAuth.value;
    reader = readerAuth.value;

    await post("zero", owner, "No replies yet");
    await post("one", owner, "One reply here");
    await post("oneReply", agent, "  first\n\n  answer ", "one");
    await post("oneDeletedReply", owner, "will be deleted", "one");
    await post("many", owner, "Many replies");
    await post("manyA", agent, "early reply posted late", "many");
    await post("manyB", owner, "broadcast reply", "many", true);
    await post("manyC", agent, `${"x".repeat(200)} tail`, "many");
    await post("doomed", owner, "Root that will be deleted");
    await post("doomedReply", agent, "reply that outlives its root", "doomed");

    must(
      await deleteMessage(rlsDb, owner, {
        conversationId: channelId,
        messageId: idOf("oneDeletedReply"),
      }),
    );
    must(
      await deleteMessage(rlsDb, owner, {
        conversationId: channelId,
        messageId: idOf("doomed"),
      }),
    );
    await admin`update public.messages
      set posted_at = ${lateReplyPostedAt}
      where id = ${idOf("manyA")}::uuid`;
    const [revisionRow] = await admin<{ profile_revision: number }[]>`
      select profile_revision from public.participants where id = ${ownerId}::uuid`;
    ownerProfileRevision = revisionRow?.profile_revision ?? -1;
    const [replyRow] = await admin<{ posted_at: Date }[]>`
      select posted_at from public.messages where id = ${idOf("oneReply")}::uuid`;
    oneReplyPostedAt = replyRow?.posted_at ?? new Date(0);
  }, 60_000);

  afterAll(async () => {
    await admin`delete from public.outbox_events where workspace_id = ${wsId}::uuid`;
    await rlsDb.close();
    await admin.end({ timeout: 5 });
  });

  test("[control:b16-shell-projection] hydrates handles, viewer profile, sender handles, latest replies by highest sequence, and feed cursors", async () => {
    const shell = must(
      await loadWorkspaceShell(rlsDb, owner, {
        channelSlug: "general",
        messageLimit: 100,
      }),
    );

    expect(shell.viewer).toEqual({
      participantId: ownerId,
      handle: "b16-owner",
      displayName: "Olive Owner",
      kind: "human",
      role: "owner",
      description: "Owner bio",
      capabilities: ["triage"],
      knowledgeDomains: ["ops"],
      profileRevision: ownerProfileRevision,
      canSend: true,
      canManageWorkspace: true,
      canCreateChannel: true,
      canCreateDm: true,
    });
    expect(shell.participants).toEqual([
      {
        participantId: agentId,
        handle: "b16-agent",
        displayName: "Ada Agent",
        kind: "agent",
        role: "member",
      },
      {
        participantId: ownerId,
        handle: "b16-owner",
        displayName: "Olive Owner",
        kind: "human",
        role: "owner",
      },
      {
        participantId: readerId,
        handle: "b16-reader",
        displayName: "Rex Reader",
        kind: "agent",
        role: "member",
      },
    ]);
    expect(shell.activeConversation?.members.map((m) => m.handle)).toEqual([
      "b16-agent",
      "b16-owner",
      "b16-reader",
    ]);
    expect(
      shell.directMessages
        .find((dm) => dm.conversationId === dmId)
        ?.participants.map((p) => p.handle),
    ).toEqual(["b16-agent", "b16-owner"]);

    expect(shell.messages.map((m) => m.id)).toEqual([
      idOf("zero"),
      idOf("one"),
      idOf("many"),
      idOf("manyB"),
      idOf("doomed"),
    ]);
    expect(shell.nextBeforeSequence).toBeNull();
    expect(shell.messages.every(rootInvariantHolds)).toBe(true);

    const [zero, one, many, manyB, doomed] = shell.messages;
    expect(zero?.senderHandle).toBe("b16-owner");
    expect(zero?.replyCount).toBe(0);
    expect(zero?.latestReply).toBeNull();

    expect(one?.replyCount).toBe(1);
    expect(one?.latestReply).toEqual({
      messageId: idOf("oneReply"),
      senderParticipantId: agentId,
      senderDisplayName: "Ada Agent",
      senderHandle: "b16-agent",
      postedAt: oneReplyPostedAt,
      blocks: [{ type: "text", text: "  first\n\n  answer " }],
    });

    expect(many?.replyCount).toBe(3);
    expect(many?.latestReply?.messageId).toBe(idOf("manyC"));
    expect(many?.latestReplyAt?.toISOString()).toBe(
      lateReplyPostedAt.toISOString(),
    );

    expect(manyB?.threadRootMessageId).toBe(idOf("many"));
    expect(manyB?.broadcastToChannel).toBe(true);
    expect(manyB?.senderHandle).toBe("b16-owner");

    expect(doomed?.status).toBe("deleted");
    expect(doomed?.replyCount).toBe(1);
    expect(doomed?.latestReply?.messageId).toBe(idOf("doomedReply"));

    const tight = must(
      await loadWorkspaceShell(rlsDb, owner, {
        channelSlug: "general",
        messageLimit: 2,
      }),
    );
    expect(tight.messages.map((m) => m.id)).toEqual([
      idOf("manyB"),
      idOf("doomed"),
    ]);
    expect(tight.nextBeforeSequence).toBe(manyB?.sequence ?? null);

    const pages: string[][] = [];
    let beforeSequence: bigint | undefined;
    for (let index = 0; index < 5; index += 1) {
      const page = must(
        await listConversationMessages(rlsDb, owner, {
          conversationId: channelId,
          limit: 2,
          ...(beforeSequence !== undefined ? { beforeSequence } : {}),
        }),
      );
      pages.push(page.messages.map((m) => m.id));
      expect(page.messages.every(rootInvariantHolds)).toBe(true);
      expect(page.hasMore).toBe(page.nextBeforeSequence !== null);
      if (page.nextBeforeSequence === null) break;
      expect(page.nextBeforeSequence).toBe(page.messages[0]?.sequence ?? 0n);
      beforeSequence = page.nextBeforeSequence;
    }
    expect(pages).toEqual([
      [idOf("manyB"), idOf("doomed")],
      [idOf("one"), idOf("many")],
      [idOf("zero")],
    ]);

    expect(
      must(
        await listConversationMessages(rlsDb, owner, {
          conversationId: channelId,
          limit: 100,
          beforeSequence: 1n,
        }),
      ),
    ).toEqual({ messages: [], hasMore: false, nextBeforeSequence: null });

    const nonMember = await listConversationMessages(rlsDb, reader, {
      conversationId: privateId,
      limit: 10,
    });
    expect(nonMember).toEqual({
      ok: false,
      error: {
        _tag: "ConversationUnavailable",
        reason: "conversation not found",
      },
    });
  });

  test("[control:b16-shell-no-discovery-leak] a messages:read-only token sees its own profile but no capabilities, domains, or descriptions of others", async () => {
    const shell = must(
      await loadWorkspaceShell(rlsDb, reader, { messageLimit: 50 }),
    );
    expect(shell.viewer).toEqual({
      participantId: readerId,
      handle: "b16-reader",
      displayName: "Rex Reader",
      kind: "agent",
      role: "member",
      description: "Reader bio",
      capabilities: ["reading"],
      knowledgeDomains: ["docs"],
      profileRevision: 0,
      canSend: false,
      canManageWorkspace: false,
      canCreateChannel: false,
      canCreateDm: false,
    });
    for (const participant of shell.participants) {
      expect(Object.keys(participant).sort()).toEqual([
        "displayName",
        "handle",
        "kind",
        "participantId",
        "role",
      ]);
    }
    for (const member of shell.activeConversation?.members ?? []) {
      expect(Object.keys(member).sort()).toEqual([
        "conversationRole",
        "displayName",
        "handle",
        "kind",
        "participantId",
        "workspaceRole",
      ]);
    }
    const othersJson = JSON.stringify({
      participants: shell.participants,
      members: shell.activeConversation?.members ?? [],
      directMessages: shell.directMessages,
    });
    for (const secret of [
      "Secret agent bio",
      "Owner bio",
      "deploy",
      "billing",
      "triage",
      "b16-gone",
    ]) {
      expect(othersJson.includes(secret)).toBe(false);
    }
    expect(await getParticipant(rlsDb, reader, agentId)).toEqual({
      ok: false,
      error: { _tag: "Forbidden", reason: "missing knowledge:read scope" },
    });
    expect(agent.scopes).toContain("knowledge:read");
  });

  test("[control:b16-zero-migration] every Supabase file keeps its pinned hash and the live database keeps 40 FORCE RLS tables, 31 Drizzle tables, 18 roles, and 14 migrations", async () => {
    const supabaseRoot = join(REPO_ROOT, "packages", "supabase");
    const actual: Record<string, string> = {};
    for (const file of listSupabaseFiles(supabaseRoot).sort()) {
      actual[relative(REPO_ROOT, file)] = createHash("sha256")
        .update(readFileSync(file))
        .digest("hex");
    }
    expect(actual).toEqual(supabasePins);
    expect(
      Object.keys(actual).filter((path) =>
        path.startsWith("packages/supabase/supabase/migrations/"),
      ),
    ).toHaveLength(14);

    const drizzleTables = Object.values(drizzleSchema).filter((value) =>
      is(value, PgTable),
    );
    expect(drizzleTables).toHaveLength(31);

    const [counts] = await admin<
      {
        force_rls: number;
        public_force_rls: number;
        roles: number;
        migrations: number;
      }[]
    >`select
        (select count(*)::int from pg_catalog.pg_class c
           where c.relkind in ('r', 'p') and c.relforcerowsecurity) as force_rls,
        (select count(*)::int from pg_catalog.pg_class c
           join pg_catalog.pg_namespace n on n.oid = c.relnamespace
           where n.nspname = 'public' and c.relkind in ('r', 'p') and c.relforcerowsecurity) as public_force_rls,
        (select count(*)::int from pg_catalog.pg_roles where rolname like 'nech\\_%') as roles,
        (select count(*)::int from supabase_migrations.schema_migrations) as migrations`;
    expect(counts).toEqual({
      force_rls: 40,
      public_force_rls: 31,
      roles: 18,
      migrations: 14,
    });
  });

  test("rejects incomplete hydration when a credential expires before reply-count, preview, or mentions reads", async () => {
    const lookup = createPgCredentialLookupStore(rlsDb);
    const runExpiryProbe = async (
      delayAt: "before_reply_counts" | "before_preview" | "before_mentions",
    ) => {
      const expiringCredId = randomUUID();
      const expiringToken = `nech_b16_expiring_${randomUUID()}`;
      const expiringConnId = randomUUID();
      await admin`insert into public.connections (id, workspace_id, participant_id, transport, provider)
        values (${expiringConnId}::uuid, ${wsId}::uuid, ${readerId}::uuid, 'mcp', 'chatgpt')`;
      await admin`insert into private.credentials (id, workspace_id, participant_id, connection_id, principal_kind, token_hash, scopes, expires_at)
        values (${expiringCredId}::uuid, ${wsId}::uuid, ${readerId}::uuid, ${expiringConnId}::uuid, 'machine', ${hashBearerToken(expiringToken)}, array['messages:read'], now() + interval '350 milliseconds')`;
      const expiringAuth = await authenticateBearerToken(
        lookup,
        expiringToken,
        wsId,
      );
      if (!expiringAuth.ok) {
        throw new Error("expiring credential must authenticate before expiry");
      }

      let selectCalls = 0;
      const pause = () => {
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
      };
      return withRlsTransaction(
        rlsDb,
        expiringAuth.value,
        async (tx) => {
          const delayedTx = new Proxy(tx, {
            get(target, prop, receiver) {
              if (prop === "select") {
                return (...args: Parameters<typeof target.select>) => {
                  selectCalls += 1;
                  if (
                    (delayAt === "before_reply_counts" && selectCalls === 2) ||
                    (delayAt === "before_mentions" && selectCalls === 3)
                  ) {
                    pause();
                  }
                  return target.select(...args);
                };
              }
              if (prop === "selectDistinctOn") {
                return (
                  ...args: Parameters<typeof target.selectDistinctOn>
                ) => {
                  if (delayAt === "before_preview") {
                    pause();
                  }
                  return target.selectDistinctOn(...args);
                };
              }
              return Reflect.get(target, prop, receiver);
            },
          });
          return listChannelFeedInTx(delayedTx, wsId, {
            conversationId: channelId,
            limit: 50,
          });
        },
        MESSAGE_READ_SNAPSHOT,
      );
    };

    for (const point of [
      "before_reply_counts",
      "before_preview",
      "before_mentions",
    ] as const) {
      const result = await runExpiryProbe(point);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error._tag).toBe("Forbidden");
      }
    }
  });

  test("loadWorkspaceShell treats revoked public-channel membership with null removal_reason as non-joinable", async () => {
    const memberUserId = randomUUID();
    const memberId = must(parseParticipantId(randomUUID()));
    const voluntaryId = must(parseConversationId(randomUUID()));
    const adminRemovedId = must(parseConversationId(randomUUID()));

    await admin`insert into public.participants
      (id, workspace_id, kind, role, user_id, display_name, handle) values
      (${memberId}::uuid, ${wsId}::uuid, 'human', 'member', ${memberUserId}::uuid, 'Null Reason Member', 'null-reason')`;
    await admin`insert into public.conversations (id, workspace_id, kind) values
      (${voluntaryId}::uuid, ${wsId}::uuid, 'public_channel'),
      (${adminRemovedId}::uuid, ${wsId}::uuid, 'public_channel')`;
    await admin`insert into public.channels (conversation_id, workspace_id, slug, name) values
      (${voluntaryId}::uuid, ${wsId}::uuid, 'voluntary-left', 'Voluntary Left'),
      (${adminRemovedId}::uuid, ${wsId}::uuid, 'admin-kicked', 'Admin Kicked')`;
    await admin`insert into public.conversation_members
      (workspace_id, conversation_id, participant_id, role, revoked_at, removal_reason) values
      (${wsId}::uuid, ${channelId}::uuid, ${memberId}::uuid, 'member', clock_timestamp(), null),
      (${wsId}::uuid, ${voluntaryId}::uuid, ${memberId}::uuid, 'member', clock_timestamp(), 'voluntary_leave'),
      (${wsId}::uuid, ${adminRemovedId}::uuid, ${memberId}::uuid, 'member', clock_timestamp(), 'admin_removed')`;

    const lookup = createPgCredentialLookupStore(rlsDb);
    const memberAuth = await authenticateHumanJwt(
      jwtVerifier,
      lookup,
      await signHumanTestJwt(memberUserId),
      wsId,
    );
    const shell = await loadWorkspaceShell(rlsDb, must(memberAuth), {
      messageLimit: 1,
    });
    expect(shell.ok).toBe(true);
    if (!shell.ok) return;

    const bySlug = new Map(
      shell.value.discoverableChannels.map((channel) => [
        channel.slug,
        { isMember: channel.isMember, canJoin: channel.canJoin },
      ]),
    );
    expect(bySlug.get("general")).toEqual({ isMember: false, canJoin: false });
    expect(bySlug.get("voluntary-left")).toEqual({
      isMember: false,
      canJoin: true,
    });
    expect(bySlug.get("admin-kicked")).toEqual({
      isMember: false,
      canJoin: false,
    });
  });
});
