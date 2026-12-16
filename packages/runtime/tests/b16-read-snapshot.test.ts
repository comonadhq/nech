import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  authenticateBearerToken,
  hashBearerToken,
  parseConversationId,
  parseIdempotencyKey,
  parseParticipantId,
  parseWorkspaceId,
  toRlsBinding,
  type MachinePrincipal,
  type MessageId,
} from "@nech/auth";
import {
  appendMessage,
  createPgCredentialLookupStore,
  createRlsDb,
  deleteMessage,
  hashMessagePayload,
  listConversationMessagesInTx,
  withRlsTransaction,
  type RlsDb,
} from "@nech/db";
import postgres from "postgres";
import {
  createProcessRuntime,
  createRlsProcessLayer,
  type NechProcessRuntime,
} from "../src";

const ADMIN_URL =
  process.env.NECH_TEST_ADMIN_DB_URL ??
  "postgresql://postgres:postgres@127.0.0.1:55322/postgres";
const RUNTIME_URL =
  process.env.NECH_TEST_RUNTIME_DB_URL ??
  "postgresql://nech_runtime:nech_local_runtime@127.0.0.1:55322/postgres";

function must<T>(
  result:
    | { readonly ok: true; readonly value: T }
    | { readonly ok: false; readonly error: unknown },
): T {
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
}

interface RaceSeed {
  readonly freshRoot: MessageId;
  readonly repliedRoot: MessageId;
  readonly onlyReply: MessageId;
  readonly editedRoot: MessageId;
  readonly deletedRootReply: MessageId;
  readonly broadcastRoot: MessageId;
  readonly token: string;
}

type DoorCall = (seed: RaceSeed) => Promise<unknown>;

describe("B16 one REPEATABLE READ READ ONLY snapshot per message read door", () => {
  const admin = postgres(ADMIN_URL, {
    max: 4,
    prepare: false,
    onnotice: () => {},
  });
  const wsId = must(parseWorkspaceId(randomUUID()));
  const writerId = must(parseParticipantId(randomUUID()));
  const readerId = must(parseParticipantId(randomUUID()));
  const writerConnId = randomUUID();
  const readerConnId = randomUUID();
  const writerToken = `nech_b16_snapshot_writer_${randomUUID()}`;
  const readerToken = `nech_b16_snapshot_reader_${randomUUID()}`;
  const channelId = must(parseConversationId(randomUUID()));

  let rlsDb: RlsDb;
  let runtime: NechProcessRuntime;
  let writer: MachinePrincipal;
  let reader: MachinePrincipal;

  async function post(
    text: string,
    reply?: {
      readonly root: MessageId;
      readonly broadcast?: boolean;
    },
  ): Promise<MessageId> {
    const posted = await appendMessage(rlsDb, writer, {
      conversationId: channelId,
      idempotencyKey: must(parseIdempotencyKey(`b16-race-${randomUUID()}`)),
      blocks: [{ type: "text", text }],
      mentionParticipantIds: [readerId],
      ...(reply === undefined
        ? {}
        : {
            threadRootMessageId: reply.root,
            broadcastToChannel: reply.broadcast ?? false,
          }),
    });
    return must(posted).id;
  }

  async function seedRace(): Promise<RaceSeed> {
    const token = `zeta${randomUUID().replaceAll("-", "").slice(0, 10)}`;
    const freshRoot = await post(`fresh root ${token}`);
    const repliedRoot = await post(`replied root ${token}`);
    const onlyReply = await post(`only reply ${token}`, { root: repliedRoot });
    const editedRoot = await post(`edited root ${token}`);
    const deletedRoot = await post(`deleted root ${token}`);
    const deletedRootReply = await post(`reply under deleted root ${token}`, {
      root: deletedRoot,
    });
    must(
      await deleteMessage(rlsDb, writer, {
        conversationId: channelId,
        messageId: deletedRoot,
      }),
    );
    const broadcastRoot = await post(`broadcast root ${token}`);
    return {
      freshRoot,
      repliedRoot,
      onlyReply,
      editedRoot,
      deletedRootReply,
      broadcastRoot,
      token,
    };
  }

  async function appendAsWriterSql(
    tx: postgres.TransactionSql,
    text: string,
    root: MessageId,
    broadcast: boolean,
  ): Promise<void> {
    const blocks = [{ type: "text" as const, text }];
    const payloadHash = hashMessagePayload(blocks, {
      threadRootMessageId: root,
      broadcastToChannel: broadcast,
      mentionParticipantIds: [readerId],
    });
    const [row] = await tx<{ outcome: string }[]>`
      select outcome from private.append_message_in_tx(
        ${channelId}::uuid,
        ${`b16-race-commit-${randomUUID()}`}::text,
        ${payloadHash}::text,
        ${tx.json(blocks)}::jsonb,
        ${root}::uuid,
        ${broadcast}::boolean,
        ${`{${readerId}}`}::uuid[],
        null::text,
        null::uuid,
        null::text
      )`;
    expect(row?.outcome).toBe("ok");
  }

  async function deleteAsWriterSql(
    tx: postgres.TransactionSql,
    messageId: MessageId,
  ): Promise<void> {
    const [row] = await tx<{ outcome: string }[]>`
      select outcome from private.delete_message_in_tx(
        ${channelId}::uuid, ${messageId}::uuid)`;
    expect(row?.outcome).toBe("ok");
  }

  async function raceAgainstCommit<T>(
    seed: RaceSeed,
    read: () => Promise<T>,
  ): Promise<T> {
    let blockedRead: Promise<T> | undefined;
    await admin.begin(async (tx) => {
      await tx`lock table public.messages in access exclusive mode`;
      const [lockOwner] = await tx<{ pid: number }[]>`
        select pg_catalog.pg_backend_pid() as pid`;
      const lockPid = lockOwner?.pid ?? -1;
      blockedRead = read();
      for (let attempt = 0; attempt < 400; attempt += 1) {
        const [waiting] = await admin<{ count: number }[]>`
          select count(*)::int as count
            from pg_catalog.pg_stat_activity
           where ${lockPid}::int = any(pg_catalog.pg_blocking_pids(pid))`;
        if ((waiting?.count ?? 0) > 0) break;
        await Bun.sleep(5);
      }
      const [waiting] = await admin<{ count: number }[]>`
        select count(*)::int as count
          from pg_catalog.pg_stat_activity
         where ${lockPid}::int = any(pg_catalog.pg_blocking_pids(pid))`;
      expect(waiting?.count).toBe(1);

      const binding = toRlsBinding(writer);
      await tx`select
        set_config('nech.workspace_id', ${binding.workspaceId}, true),
        set_config('nech.principal_kind', ${binding.principalKind}, true),
        set_config('nech.participant_id', ${binding.participantId}, true),
        set_config('nech.user_id', ${binding.userId}, true),
        set_config('nech.credential_id', ${binding.credentialId}, true),
        set_config('nech.connection_id', ${binding.connectionId}, true),
        set_config('nech.contact_id', ${binding.contactId}, true),
        set_config('nech.outbox_id', ${binding.outboxId}, true),
        set_config('nech.request_id', ${binding.requestId}, true),
        set_config('nech.artefact_version_id', ${binding.artefactVersionId}, true),
        set_config('nech.handoff_export_id', ${binding.handoffExportId}, true),
        set_config('nech.held_wake_id', ${binding.heldWakeId}, true),
        set_config('nech.approval_id', ${binding.approvalId}, true),
        set_config('nech.knowledge_request_id', ${binding.knowledgeRequestId}, true),
        set_config('nech.adapter_delivery_id', ${binding.adapterDeliveryId}, true),
        set_config('nech.auth_mode', ${binding.authMode}, true)`;
      await tx`set local role nech_tenant`;

      await appendAsWriterSql(
        tx,
        `first reply ${seed.token}`,
        seed.freshRoot,
        false,
      );
      await deleteAsWriterSql(tx, seed.onlyReply);
      const editedBlocks = [
        {
          type: "text",
          text: `edited root ${seed.token} omega @b16-race-reader`,
        },
      ];
      const [edited] = await tx<{ outcome: string }[]>`
        select outcome from private.edit_message_in_tx(
          ${channelId}::uuid,
          ${seed.editedRoot}::uuid,
          ${tx.json(editedBlocks)}::jsonb,
          false,
          ${"{}"}::uuid[],
          null::integer
        )`;
      expect(edited?.outcome).toBe("ok");
      await deleteAsWriterSql(tx, seed.deletedRootReply);
      await appendAsWriterSql(
        tx,
        `broadcast reply ${seed.token}`,
        seed.broadcastRoot,
        true,
      );
    });
    if (blockedRead === undefined) {
      throw new Error("the racing read never started");
    }
    return blockedRead;
  }

  const doors: readonly (readonly [string, DoorCall])[] = [
    [
      "workspaces.shell",
      () =>
        runtime.runLoadWorkspaceShell(reader, {
          channelSlug: "general",
          messageLimit: 100,
        }),
    ],
    [
      "messages.list",
      () =>
        runtime.runListMessages(reader, {
          conversationId: channelId,
          limit: 100,
        }),
    ],
    [
      "messages.listThread",
      (seed) =>
        runtime.runListThreadMessages(reader, {
          conversationId: channelId,
          threadRootMessageId: seed.freshRoot,
        }),
    ],
    [
      "inbox.poll",
      () => runtime.runPollInbox(reader, { unreadOnly: false, limit: 100 }),
    ],
    [
      "messages.search",
      (seed) =>
        runtime.runSearchMessages(reader, {
          query: `${seed.token} omega`,
          conversationId: channelId,
        }),
    ],
  ];

  beforeAll(async () => {
    rlsDb = createRlsDb({ connectionString: RUNTIME_URL, max: 6 });
    runtime = createProcessRuntime(createRlsProcessLayer(rlsDb));
    const lookup = createPgCredentialLookupStore(rlsDb);

    await admin`insert into public.workspaces (id, slug, name)
      values (${wsId}::uuid, ${`b16-race-${wsId.slice(0, 8)}`}, 'B16 Race')`;
    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name, handle) values
      (${writerId}::uuid, ${wsId}::uuid, 'agent', 'member', null, 'Race Writer', 'b16-race-writer'),
      (${readerId}::uuid, ${wsId}::uuid, 'agent', 'member', null, 'Race Reader', 'b16-race-reader')`;
    await admin`insert into public.connections (id, workspace_id, participant_id, transport, provider) values
      (${writerConnId}::uuid, ${wsId}::uuid, ${writerId}::uuid, 'mcp', 'chatgpt'),
      (${readerConnId}::uuid, ${wsId}::uuid, ${readerId}::uuid, 'mcp', 'chatgpt')`;
    await admin`insert into private.credentials (id, workspace_id, participant_id, connection_id, principal_kind, token_hash, scopes) values
      (${randomUUID()}::uuid, ${wsId}::uuid, ${writerId}::uuid, ${writerConnId}::uuid, 'machine', ${hashBearerToken(writerToken)}, array['messages:read', 'messages:send']::text[]),
      (${randomUUID()}::uuid, ${wsId}::uuid, ${readerId}::uuid, ${readerConnId}::uuid, 'machine', ${hashBearerToken(readerToken)}, array['messages:read']::text[])`;
    await admin`insert into public.conversations (id, workspace_id, kind)
      values (${channelId}::uuid, ${wsId}::uuid, 'public_channel')`;
    await admin`insert into public.channels (conversation_id, workspace_id, slug, name)
      values (${channelId}::uuid, ${wsId}::uuid, 'general', 'General')`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
      (${wsId}::uuid, ${channelId}::uuid, ${writerId}::uuid, 'owner'),
      (${wsId}::uuid, ${channelId}::uuid, ${readerId}::uuid, 'member')`;
    await admin`insert into public.policies (workspace_id, scope, burst_per_minute, updated_by_participant_id)
      values (${wsId}::uuid, 'workspace', 60, ${writerId}::uuid)`;

    const writerAuth = await authenticateBearerToken(lookup, writerToken, wsId);
    const readerAuth = await authenticateBearerToken(lookup, readerToken, wsId);
    if (
      !writerAuth.ok ||
      writerAuth.value.kind !== "machine" ||
      !readerAuth.ok ||
      readerAuth.value.kind !== "machine"
    ) {
      throw new Error("failed to authenticate B16 snapshot fixtures");
    }
    writer = writerAuth.value;
    reader = readerAuth.value;
  }, 60_000);

  afterAll(async () => {
    await runtime.dispose();
    await rlsDb.close();
    await admin`delete from public.outbox_events where workspace_id = ${wsId}::uuid`;
    await admin.end({ timeout: 5 });
  });

  test.each(doors)(
    "[control:b16-snapshot-race] %s answers from the snapshot taken before a concurrent commit",
    async (_name, door) => {
      const seed = await seedRace();
      const before = await door(seed);
      expect(before).toMatchObject({ ok: true });

      const during = await raceAgainstCommit(seed, () => door(seed));
      expect(during).toEqual(before);

      const after = await door(seed);
      expect(after).toMatchObject({ ok: true });
      expect(after).not.toEqual(before);
    },
    30_000,
  );

  test("positive control: the same race against READ COMMITTED returns the concurrent writes", async () => {
    const seed = await seedRace();
    const readCommitted = () =>
      withRlsTransaction(rlsDb, reader, (tx) =>
        listConversationMessagesInTx(tx, reader, {
          conversationId: channelId,
          limit: 100,
        }),
      );
    const before = must(await readCommitted());
    const during = must(await raceAgainstCommit(seed, readCommitted));
    expect(during.messages.length).toBe(before.messages.length + 1);
    expect(during.messages.at(-1)?.threadRootMessageId).toBe(
      seed.broadcastRoot,
    );
    expect(
      during.messages.find((message) => message.id === seed.freshRoot)
        ?.replyCount,
    ).toBe(1);
  }, 30_000);
});
