import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  authenticateHumanJwt,
  parseConversationId,
  parseIdempotencyKey,
  parseParticipantId,
  parseWorkspaceId,
  type MessageId,
  type ParticipantPrincipal,
} from "@nech/auth";
import {
  appendMessage,
  createPgCredentialLookupStore,
  createRlsDb,
  deleteMessage,
  loadWorkspaceShell,
  markConversationRead,
  type RlsDb,
} from "@nech/db";
import postgres from "postgres";
import {
  ADMIN_URL,
  createTestHumanJwtVerifier,
  RUNTIME_URL,
  signHumanTestJwt,
} from "./test-env";

function must<T>(
  result:
    | { readonly ok: true; readonly value: T }
    | { readonly ok: false; readonly error: unknown },
): T {
  if (!result.ok) throw new Error(JSON.stringify(result.error));
  return result.value;
}

describe("unread Messages of the open Conversation", () => {
  const admin = postgres(ADMIN_URL, {
    max: 2,
    prepare: false,
    onnotice: () => {},
  });
  const person = () => must(parseParticipantId(randomUUID()));
  const conversation = () => must(parseConversationId(randomUUID()));
  const ws = must(parseWorkspaceId(randomUUID()));
  const alice = person();
  const bob = person();
  const carol = person();
  const users = new Map(
    [alice, bob, carol].map((participant) => [participant, randomUUID()]),
  );
  const general = conversation();
  const vault = conversation();
  const long = conversation();
  let db: RlsDb;
  let asAlice: ParticipantPrincipal;
  let asBob: ParticipantPrincipal;
  let asCarol: ParticipantPrincipal;

  async function say(
    principal: ParticipantPrincipal,
    conversationId: typeof general,
    text: string,
    over: {
      readonly threadRootMessageId?: MessageId;
      readonly broadcastToChannel?: boolean;
      readonly mentionParticipantIds?: readonly (typeof alice)[];
    } = {},
  ) {
    return must(
      await appendMessage(db, principal, {
        conversationId,
        idempotencyKey: must(parseIdempotencyKey(randomUUID())),
        blocks: [{ type: "text", text }],
        ...over,
      }),
    );
  }

  async function unreadOf(
    principal: ParticipantPrincipal,
    conversationId: typeof general,
  ) {
    const shell = must(
      await loadWorkspaceShell(db, principal, {
        conversationId,
        messageLimit: 1,
        includeUnread: true,
      }),
    );
    if (shell.unread === undefined) throw new Error("Expected unread Messages");
    return shell.unread;
  }

  beforeAll(async () => {
    db = createRlsDb({ connectionString: RUNTIME_URL, max: 3 });
    await admin`insert into public.workspaces (id, slug, name) values (${ws}, ${`b04-${ws.slice(0, 8)}`}, 'B04')`;
    for (const [id, name] of [
      [alice, "alice"],
      [bob, "bob"],
      [carol, "carol"],
    ] as const)
      await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name, handle)
        values (${id}, ${ws}, 'human', 'member', ${users.get(id) ?? null}, ${name}, ${name})`;
    for (const [id, slug, members] of [
      [general, "general", [alice, bob, carol]],
      [vault, "vault", [alice, carol]],
      [long, "long", [alice, bob]],
    ] as const) {
      await admin`insert into public.conversations (id, workspace_id, kind) values (${id}, ${ws}, 'private_channel')`;
      await admin`insert into public.channels (conversation_id, workspace_id, slug, name) values (${id}, ${ws}, ${slug}, ${slug})`;
      for (const member of members)
        await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values (${ws}, ${id}, ${member}, 'member')`;
    }
    const lookup = createPgCredentialLookupStore(db);
    const human = async (id: typeof alice) =>
      must(
        await authenticateHumanJwt(
          createTestHumanJwtVerifier(),
          lookup,
          await signHumanTestJwt(users.get(id) ?? ""),
          ws,
        ),
      );
    asAlice = await human(alice);
    asBob = await human(bob);
    asCarol = await human(carol);
  }, 60_000);

  afterAll(async () => {
    await db.close();
    await admin.end({ timeout: 5 });
  });

  test("[control:b04-unread-list] a person gets the Messages of others in order, with the Thread and the Mention, and not their own or deleted ones", async () => {
    const root = await say(asAlice, general, "Root");
    const reply = await say(asAlice, general, "Reply", {
      threadRootMessageId: root.id,
    });
    await say(asBob, general, "Own reply", { threadRootMessageId: root.id });
    const mention = await say(asCarol, general, "Look here", {
      mentionParticipantIds: [bob],
    });
    const broadcast = await say(asAlice, general, "For all", {
      threadRootMessageId: root.id,
      broadcastToChannel: true,
    });
    const removed = await say(asAlice, general, "Gone");
    must(
      await deleteMessage(db, asAlice, {
        conversationId: general,
        messageId: removed.id,
      }),
    );

    const facts = (
      message: typeof root,
      over: {
        readonly threadRootMessageId?: MessageId;
        readonly broadcastToChannel?: boolean;
        readonly mentionsViewer?: boolean;
      } = {},
    ) => ({
      messageId: message.id,
      sequence: message.sequence,
      threadRootMessageId: null,
      broadcastToChannel: false,
      mentionsViewer: false,
      ...over,
    });
    expect(await unreadOf(asBob, general)).toEqual({
      hasMore: false,
      firstInFeed: facts(root),
      messages: [
        facts(root),
        facts(reply, { threadRootMessageId: root.id }),
        facts(mention, { mentionsViewer: true }),
        facts(broadcast, {
          threadRootMessageId: root.id,
          broadcastToChannel: true,
        }),
      ],
    });

    must(
      await markConversationRead(db, asBob, {
        conversationId: general,
        lastReadSequence: reply.sequence,
      }),
    );
    expect(
      (await unreadOf(asBob, general)).messages.map((item) => item.messageId),
    ).toEqual([mention.id, broadcast.id]);
    expect(
      (await unreadOf(asCarol, general)).messages.map(
        (item) => item.mentionsViewer,
      ),
    ).toEqual([false, false, false, false]);
  });

  test("[control:b04-unread-access] the default shell has no unread list, and a person who is not a member gets no row", async () => {
    await say(asAlice, vault, "Private");
    const plain = must(
      await loadWorkspaceShell(db, asCarol, {
        conversationId: vault,
        messageLimit: 1,
      }),
    );
    expect("unread" in plain).toBe(false);
    expect((await unreadOf(asCarol, vault)).messages).toHaveLength(1);
    expect(
      await loadWorkspaceShell(db, asBob, {
        conversationId: vault,
        messageLimit: 1,
        includeUnread: true,
      }),
    ).toEqual({
      ok: false,
      error: {
        _tag: "ConversationUnavailable",
        reason: "conversation not found",
      },
    });
  });

  test("[control:b04-unread-limit] 201 unread replies give the oldest 200, and the first unread Message of the feed behind them", async () => {
    const root = await say(asBob, long, "Root of Bob");
    await admin`insert into public.messages
      (id, workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, blocks, thread_root_message_id)
      select gen_random_uuid(), ${ws}, ${long}, ${alice}, n, 'long-' || n, ${"0".repeat(64)}, ${admin.json([{ type: "text", text: "Long" }])},
        case when n < 203 then ${root.id}::uuid end
      from generate_series(2, 204) n`;
    await admin`insert into public.inbox_items (workspace_id, conversation_id, message_id, recipient_participant_id)
      select workspace_id, conversation_id, id, ${bob}::uuid from public.messages where conversation_id = ${long} and sequence > 1`;
    await admin`analyze public.messages, public.inbox_items`;
    const unread = await unreadOf(asBob, long);
    expect(unread.hasMore).toBe(true);
    expect(unread.messages.map((message) => message.sequence)).toEqual(
      Array.from({ length: 200 }, (_, index) => BigInt(index + 2)),
    );
    expect(unread.firstInFeed?.sequence).toBe(203n);
  });
});
