import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  authenticateBearerToken,
  authenticateHumanJwt,
  hashBearerToken,
  parseConversationId,
  parseIdempotencyKey,
  parseParticipantId,
  parseWorkspaceId,
  type ConversationId,
  type ExternalContactPrincipal,
  type HumanPrincipal,
  type MachinePrincipal,
  type WorkspaceId,
} from "@nech/auth";
import postgres from "postgres";
import {
  addConversationMemberInTx,
  appendMessage,
  archiveChannelInTx,
  createChannelInTx,
  createDirectMessageInTx,
  createPgCredentialLookupStore,
  createRlsDb,
  deleteMessage,
  editMessage,
  hashMessagePayload,
  listMessageRevisions,
  listThreadMessages,
  loadWorkspaceShell,
  markConversationRead,
  searchMessages,
  withRlsTransaction,
  type RlsDb,
} from "../src";
import {
  ADMIN_URL,
  REPO_ROOT,
  RUNTIME_URL,
  createTestHumanJwtVerifier,
  signHumanTestJwt,
} from "./test-env";

const jwtVerifier = createTestHumanJwtVerifier();

function must<T>(
  result:
    | { readonly ok: true; readonly value: T }
    | { readonly ok: false; readonly error: string },
): T {
  if (!result.ok) {
    throw new Error(result.error);
  }
  return result.value;
}

describe("B06 threads, mentions, revisions, soft deletes, search, and unread cursors", () => {
  let admin: postgres.Sql;
  let rlsDb: RlsDb;
  let lookupStore: ReturnType<typeof createPgCredentialLookupStore>;

  const wsAId = must(parseWorkspaceId(randomUUID()));
  const wsBId = must(parseWorkspaceId(randomUUID()));
  const generalAId = must(parseConversationId(randomUUID()));
  const privateAId = must(parseConversationId(randomUUID()));
  const generalBId = must(parseConversationId(randomUUID()));

  const aliceUserId = randomUUID();
  const bobUserId = randomUUID();
  const carolUserId = randomUUID();
  const daveUserId = randomUUID();
  const outsiderUserId = randomUUID();

  const alicePartId = must(parseParticipantId(randomUUID()));
  const bobPartId = must(parseParticipantId(randomUUID()));
  const carolPartId = must(parseParticipantId(randomUUID()));
  const davePartId = must(parseParticipantId(randomUUID()));
  const guestPartId = must(parseParticipantId(randomUUID()));
  const guestContactId = randomUUID();
  const guestCredId = randomUUID();
  const guestToken = `nech_b06_guest_${randomUUID()}`;
  const sendOnlyPartId = must(parseParticipantId(randomUUID()));
  const sendOnlyConnId = randomUUID();
  const sendOnlyCredId = randomUUID();
  const sendOnlyToken = `nech_b06_send_${randomUUID()}`;
  const readOnlyPartId = must(parseParticipantId(randomUUID()));
  const readOnlyConnId = randomUUID();
  const readOnlyCredId = randomUUID();
  const readOnlyToken = `nech_b06_read_${randomUUID()}`;
  const outsiderPartId = must(parseParticipantId(randomUUID()));

  let alice: HumanPrincipal;
  let bob: HumanPrincipal;
  let carol: HumanPrincipal;
  let dave: HumanPrincipal;
  let guest: ExternalContactPrincipal;
  let sendOnlyAgent: MachinePrincipal;
  let readOnlyAgent: MachinePrincipal;
  let outsider: HumanPrincipal;

  beforeAll(async () => {
    admin = postgres(ADMIN_URL, { max: 4 });
    rlsDb = createRlsDb({ connectionString: RUNTIME_URL, max: 12 });
    lookupStore = createPgCredentialLookupStore(rlsDb);

    await admin`
      insert into public.workspaces (id, slug, name) values
        (${wsAId}::uuid, ${`b06-a-${wsAId.slice(0, 8)}`}, 'B06 Workspace A'),
        (${wsBId}::uuid, ${`b06-b-${wsBId.slice(0, 8)}`}, 'B06 Workspace B')
    `;

    await admin`
      insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
        (${alicePartId}::uuid, ${wsAId}::uuid, 'human', 'owner', ${aliceUserId}::uuid, 'Alice Owner'),
        (${bobPartId}::uuid, ${wsAId}::uuid, 'human', 'member', ${bobUserId}::uuid, 'Bob Member'),
        (${carolPartId}::uuid, ${wsAId}::uuid, 'human', 'member', ${carolUserId}::uuid, 'Carol Member'),
        (${davePartId}::uuid, ${wsAId}::uuid, 'human', 'admin', ${daveUserId}::uuid, 'Dave Admin'),
        (${guestPartId}::uuid, ${wsAId}::uuid, 'external_contact', 'contact', null, 'External Guest'),
        (${sendOnlyPartId}::uuid, ${wsAId}::uuid, 'agent', 'member', null, 'SendOnly Bot'),
        (${readOnlyPartId}::uuid, ${wsAId}::uuid, 'agent', 'member', null, 'ReadOnly Bot'),
        (${outsiderPartId}::uuid, ${wsBId}::uuid, 'human', 'owner', ${outsiderUserId}::uuid, 'Outsider B')
    `;

    await admin`
      insert into public.contacts (id, workspace_id, participant_id, external_identifier, scopes) values
        (${guestContactId}::uuid, ${wsAId}::uuid, ${guestPartId}::uuid, 'guest-b06@partner.test', array['messages:read', 'messages:send']::text[])
    `;

    await admin`
      insert into public.connections (id, workspace_id, participant_id, transport, provider, status) values
        (${sendOnlyConnId}::uuid, ${wsAId}::uuid, ${sendOnlyPartId}::uuid, 'rest', 'custom', 'active'),
        (${readOnlyConnId}::uuid, ${wsAId}::uuid, ${readOnlyPartId}::uuid, 'rest', 'custom', 'active')
    `;

    await admin`
      insert into private.credentials (id, workspace_id, participant_id, connection_id, contact_id, principal_kind, token_hash, scopes) values
        (${guestCredId}::uuid, ${wsAId}::uuid, ${guestPartId}::uuid, null, ${guestContactId}::uuid, 'external-contact', ${hashBearerToken(guestToken)}, array['messages:read', 'messages:send']::text[]),
        (${sendOnlyCredId}::uuid, ${wsAId}::uuid, ${sendOnlyPartId}::uuid, ${sendOnlyConnId}::uuid, null, 'machine', ${hashBearerToken(sendOnlyToken)}, array['messages:send']::text[]),
        (${readOnlyCredId}::uuid, ${wsAId}::uuid, ${readOnlyPartId}::uuid, ${readOnlyConnId}::uuid, null, 'machine', ${hashBearerToken(readOnlyToken)}, array['messages:read']::text[])
    `;

    await admin`
      insert into public.conversations (id, workspace_id, kind, last_sequence, created_by_participant_id) values
        (${generalAId}::uuid, ${wsAId}::uuid, 'public_channel', 0, ${alicePartId}::uuid),
        (${privateAId}::uuid, ${wsAId}::uuid, 'private_channel', 0, ${bobPartId}::uuid),
        (${generalBId}::uuid, ${wsBId}::uuid, 'public_channel', 0, ${outsiderPartId}::uuid)
    `;

    await admin`
      insert into public.channels (conversation_id, workspace_id, slug, name, purpose) values
        (${generalAId}::uuid, ${wsAId}::uuid, 'general', 'General', 'Main workspace channel'),
        (${privateAId}::uuid, ${wsAId}::uuid, 'secret-ops', 'Secret Ops', 'Private channel'),
        (${generalBId}::uuid, ${wsBId}::uuid, 'general', 'General B', 'Foreign workspace')
    `;

    await admin`
      insert into public.conversation_members (workspace_id, conversation_id, participant_id, role, history_mode, history_floor_sequence) values
        (${wsAId}::uuid, ${generalAId}::uuid, ${alicePartId}::uuid, 'owner', 'authorised', 0),
        (${wsAId}::uuid, ${generalAId}::uuid, ${bobPartId}::uuid, 'member', 'authorised', 0),
        (${wsAId}::uuid, ${generalAId}::uuid, ${guestPartId}::uuid, 'guest', 'authorised', 0),
        (${wsAId}::uuid, ${generalAId}::uuid, ${sendOnlyPartId}::uuid, 'member', 'authorised', 0),
        (${wsAId}::uuid, ${generalAId}::uuid, ${readOnlyPartId}::uuid, 'member', 'authorised', 0),
        (${wsAId}::uuid, ${privateAId}::uuid, ${bobPartId}::uuid, 'owner', 'authorised', 0),
        (${wsAId}::uuid, ${privateAId}::uuid, ${carolPartId}::uuid, 'member', 'authorised', 0),
        (${wsBId}::uuid, ${generalBId}::uuid, ${outsiderPartId}::uuid, 'owner', 'authorised', 0)
    `;

    const authHuman = async (userId: string, wsId: WorkspaceId) => {
      const token = signHumanTestJwt(userId);
      const res = await authenticateHumanJwt(
        jwtVerifier,
        lookupStore,
        token,
        wsId,
      );
      if (!res.ok) throw new Error(res.error.reason);
      return res.value;
    };

    alice = await authHuman(aliceUserId, wsAId);
    bob = await authHuman(bobUserId, wsAId);
    carol = await authHuman(carolUserId, wsAId);
    dave = await authHuman(daveUserId, wsAId);
    outsider = await authHuman(outsiderUserId, wsBId);

    const guestAuth = await authenticateBearerToken(
      lookupStore,
      guestToken,
      wsAId,
    );
    if (!guestAuth.ok || guestAuth.value.kind !== "external-contact") {
      throw new Error("failed to authenticate external contact");
    }
    guest = guestAuth.value;

    const sendAuth = await authenticateBearerToken(
      lookupStore,
      sendOnlyToken,
      wsAId,
    );
    if (!sendAuth.ok || sendAuth.value.kind !== "machine") {
      throw new Error("failed to authenticate sendOnlyAgent");
    }
    sendOnlyAgent = sendAuth.value;

    const readAuth = await authenticateBearerToken(
      lookupStore,
      readOnlyToken,
      wsAId,
    );
    if (!readAuth.ok || readAuth.value.kind !== "machine") {
      throw new Error("failed to authenticate readOnlyAgent");
    }
    readOnlyAgent = readAuth.value;
  });

  afterAll(async () => {
    await rlsDb.close();
    await admin.end({ timeout: 5 });
  });

  test("[control:b06-threads-and-broadcast] [control:message-send-replay] single-level threads, channel-only broadcast, main-feed limit before filtering, and replay hashes", async () => {
    const keyRoot = must(parseIdempotencyKey(`root-${randomUUID()}`));
    const rootRes = await appendMessage(rlsDb, alice, {
      conversationId: generalAId,
      idempotencyKey: keyRoot,
      blocks: [{ type: "text", text: "Root discussion about launch" }],
      mentionParticipantIds: [bobPartId, bobPartId],
    });
    expect(rootRes.ok).toBe(true);
    if (!rootRes.ok) return;
    expect(rootRes.value.threadRootMessageId).toBeNull();
    expect(rootRes.value.broadcastToChannel).toBe(false);
    expect(rootRes.value.mentionParticipantIds).toEqual([bobPartId]);

    const legacyHash = hashMessagePayload([
      { type: "text", text: "Plain legacy" },
    ]);
    const sameLegacyHash = hashMessagePayload(
      [{ type: "text", text: "Plain legacy" }],
      { broadcastToChannel: false, mentionParticipantIds: [] },
    );
    expect(sameLegacyHash).toBe(legacyHash);

    const replaySame = await appendMessage(rlsDb, alice, {
      conversationId: generalAId,
      idempotencyKey: keyRoot,
      blocks: [{ type: "text", text: "Root discussion about launch" }],
      mentionParticipantIds: [bobPartId],
    });
    expect(replaySame.ok).toBe(true);
    if (replaySame.ok) {
      expect(replaySame.value.replayed).toBe(true);
      expect(replaySame.value.id).toBe(rootRes.value.id);
      expect(replaySame.value.sequence).toBe(rootRes.value.sequence);
    }

    const replayDifferentMentions = await appendMessage(rlsDb, alice, {
      conversationId: generalAId,
      idempotencyKey: keyRoot,
      blocks: [{ type: "text", text: "Root discussion about launch" }],
      mentionParticipantIds: [],
    });
    expect(replayDifferentMentions.ok).toBe(false);
    if (!replayDifferentMentions.ok) {
      expect(replayDifferentMentions.error._tag).toBe("IdempotencyConflict");
    }

    const broadcastTopLevel = await appendMessage(rlsDb, alice, {
      conversationId: generalAId,
      idempotencyKey: must(parseIdempotencyKey(`bad-bc-${randomUUID()}`)),
      blocks: [{ type: "text", text: "Bad top-level broadcast" }],
      broadcastToChannel: true,
    });
    expect(broadcastTopLevel.ok).toBe(false);
    if (!broadcastTopLevel.ok) {
      expect(broadcastTopLevel.error._tag).toBe("InvalidInput");
    }

    const broadcastReply = await appendMessage(rlsDb, bob, {
      conversationId: generalAId,
      idempotencyKey: must(parseIdempotencyKey(`bc-reply-${randomUUID()}`)),
      blocks: [{ type: "text", text: "Broadcast reply visible in channel" }],
      threadRootMessageId: rootRes.value.id,
      broadcastToChannel: true,
    });
    expect(broadcastReply.ok).toBe(true);
    if (!broadcastReply.ok) return;
    expect(broadcastReply.value.broadcastToChannel).toBe(true);

    const hiddenReply1 = await appendMessage(rlsDb, alice, {
      conversationId: generalAId,
      idempotencyKey: must(parseIdempotencyKey(`h-reply-1-${randomUUID()}`)),
      blocks: [{ type: "text", text: "Thread-only reply one" }],
      threadRootMessageId: rootRes.value.id,
    });
    const hiddenReply2 = await appendMessage(rlsDb, bob, {
      conversationId: generalAId,
      idempotencyKey: must(parseIdempotencyKey(`h-reply-2-${randomUUID()}`)),
      blocks: [{ type: "text", text: "Thread-only reply two" }],
      threadRootMessageId: rootRes.value.id,
    });
    expect(hiddenReply1.ok && hiddenReply2.ok).toBe(true);
    if (!hiddenReply1.ok || !hiddenReply2.ok) return;

    const nestedReply = await appendMessage(rlsDb, alice, {
      conversationId: generalAId,
      idempotencyKey: must(parseIdempotencyKey(`nested-${randomUUID()}`)),
      blocks: [{ type: "text", text: "Nested forbidden" }],
      threadRootMessageId: broadcastReply.value.id,
    });
    expect(nestedReply.ok).toBe(false);
    if (!nestedReply.ok) {
      expect(nestedReply.error._tag).toBe("InvalidInput");
    }

    const shellLimited = await loadWorkspaceShell(rlsDb, alice, {
      conversationId: generalAId,
      messageLimit: 2,
    });
    expect(shellLimited.ok).toBe(true);
    if (!shellLimited.ok) return;
    expect(shellLimited.value.messages.map((m) => m.id)).toEqual([
      rootRes.value.id,
      broadcastReply.value.id,
    ]);
    expect(shellLimited.value.messages[0]?.replyCount).toBe(3);

    const thread = await listThreadMessages(
      rlsDb,
      alice,
      generalAId,
      rootRes.value.id,
      2,
    );
    expect(thread.ok).toBe(true);
    if (!thread.ok) return;
    expect(thread.value.root.id).toBe(rootRes.value.id);
    expect(thread.value.replies.map((m) => m.id)).toEqual([
      broadcastReply.value.id,
      hiddenReply1.value.id,
    ]);
    expect(thread.value.hasMore).toBe(true);
    expect(thread.value.nextAfterSequence).toBe(hiddenReply1.value.sequence);

    const threadPage2 = await listThreadMessages(
      rlsDb,
      alice,
      generalAId,
      rootRes.value.id,
      2,
      thread.value.nextAfterSequence ?? undefined,
    );
    expect(threadPage2.ok).toBe(true);
    if (!threadPage2.ok) return;
    expect(threadPage2.value.replies.map((m) => m.id)).toEqual([
      hiddenReply2.value.id,
    ]);
    expect(threadPage2.value.hasMore).toBe(false);
    expect(threadPage2.value.nextAfterSequence).toBeNull();

    const longCh = await withRlsTransaction(rlsDb, alice, (tx) =>
      createChannelInTx(tx, alice, {
        slug: `long-thread-${randomUUID().slice(0, 6)}`,
        name: "Long Thread",
        purpose: "Pagination past 100 replies",
        kind: "public_channel",
      }),
    );
    expect(longCh.ok).toBe(true);
    if (!longCh.ok) return;
    const longRoot = await appendMessage(rlsDb, alice, {
      conversationId: longCh.value.conversationId,
      idempotencyKey: must(parseIdempotencyKey(`lt-root-${randomUUID()}`)),
      blocks: [{ type: "text", text: "Root with 101 replies" }],
    });
    expect(longRoot.ok).toBe(true);
    if (!longRoot.ok) return;

    let lastReplyId: typeof longRoot.value.id | undefined;
    let lastReplySeq: bigint | undefined;
    for (let i = 1; i <= 101; i += 1) {
      const r = await appendMessage(rlsDb, alice, {
        conversationId: longCh.value.conversationId,
        idempotencyKey: must(parseIdempotencyKey(`lt-${i}-${randomUUID()}`)),
        blocks: [{ type: "text", text: `Reply #${i}` }],
        threadRootMessageId: longRoot.value.id,
      });
      expect(r.ok).toBe(true);
      if (r.ok) {
        lastReplyId = r.value.id;
        lastReplySeq = r.value.sequence;
      }
    }
    const page1 = await listThreadMessages(
      rlsDb,
      alice,
      longCh.value.conversationId,
      longRoot.value.id,
      100,
    );
    expect(page1.ok).toBe(true);
    if (!page1.ok) return;
    expect(page1.value.root.replyCount).toBe(101);
    expect(page1.value.replies).toHaveLength(100);
    expect(page1.value.hasMore).toBe(true);
    expect(page1.value.nextAfterSequence).not.toBeNull();

    const page2 = await listThreadMessages(
      rlsDb,
      alice,
      longCh.value.conversationId,
      longRoot.value.id,
      100,
      page1.value.nextAfterSequence ?? undefined,
    );
    expect(page2.ok).toBe(true);
    if (!page2.ok) return;
    expect(page2.value.replies).toHaveLength(1);
    expect(page2.value.replies[0]?.id).toBe(lastReplyId);
    expect(page2.value.replies[0]?.sequence).toBe(lastReplySeq);
    expect(page2.value.hasMore).toBe(false);
    expect(page2.value.nextAfterSequence).toBeNull();

    const dmRes = await withRlsTransaction(rlsDb, alice, (tx) =>
      createDirectMessageInTx(tx, alice, {
        participantIds: [bobPartId],
      }),
    );
    expect(dmRes.ok).toBe(true);
    if (!dmRes.ok) return;
    const dmRoot = await appendMessage(rlsDb, alice, {
      conversationId: dmRes.value.conversationId,
      idempotencyKey: must(parseIdempotencyKey(`dm-root-${randomUUID()}`)),
      blocks: [{ type: "text", text: "DM root" }],
    });
    expect(dmRoot.ok).toBe(true);
    if (!dmRoot.ok) return;
    const dmBroadcast = await appendMessage(rlsDb, bob, {
      conversationId: dmRes.value.conversationId,
      idempotencyKey: must(parseIdempotencyKey(`dm-bc-${randomUUID()}`)),
      blocks: [{ type: "text", text: "DM broadcast rejected" }],
      threadRootMessageId: dmRoot.value.id,
      broadcastToChannel: true,
    });
    expect(dmBroadcast.ok).toBe(false);
    if (!dmBroadcast.ok) {
      expect(dmBroadcast.error._tag).toBe("InvalidInput");
    }
  });

  test("[control:b06-mentions-validation] mentions reject non-members/foreign/revoked/over-cap, sync diffs on edit, and hide directory oracles from external contacts", async () => {
    const nonMemberMention = await appendMessage(rlsDb, guest, {
      conversationId: generalAId,
      idempotencyKey: must(parseIdempotencyKey(`g-nonmember-${randomUUID()}`)),
      blocks: [{ type: "text", text: "Trying carol who is not in general" }],
      mentionParticipantIds: [carolPartId],
    });
    const foreignMention = await appendMessage(rlsDb, guest, {
      conversationId: generalAId,
      idempotencyKey: must(parseIdempotencyKey(`g-foreign-${randomUUID()}`)),
      blocks: [{ type: "text", text: "Trying foreign outsider" }],
      mentionParticipantIds: [outsiderPartId],
    });
    const missingMention = await appendMessage(rlsDb, guest, {
      conversationId: generalAId,
      idempotencyKey: must(parseIdempotencyKey(`g-missing-${randomUUID()}`)),
      blocks: [{ type: "text", text: "Trying missing uuid" }],
      mentionParticipantIds: [must(parseParticipantId(randomUUID()))],
    });
    expect(nonMemberMention.ok).toBe(false);
    expect(foreignMention.ok).toBe(false);
    expect(missingMention.ok).toBe(false);
    if (!nonMemberMention.ok && !foreignMention.ok && !missingMention.ok) {
      expect(nonMemberMention.error).toEqual(foreignMention.error);
      expect(foreignMention.error).toEqual(missingMention.error);
      expect(nonMemberMention.error._tag).toBe("InvalidInput");
    }

    const overCap = Array.from({ length: 51 }, () =>
      must(parseParticipantId(randomUUID())),
    );
    const overCapRes = await appendMessage(rlsDb, alice, {
      conversationId: generalAId,
      idempotencyKey: must(parseIdempotencyKey(`over-cap-${randomUUID()}`)),
      blocks: [{ type: "text", text: "Too many mentions" }],
      mentionParticipantIds: overCap,
    });
    expect(overCapRes.ok).toBe(false);
    if (!overCapRes.ok) {
      expect(overCapRes.error._tag).toBe("InvalidInput");
    }

    const created = await appendMessage(rlsDb, alice, {
      conversationId: generalAId,
      idempotencyKey: must(parseIdempotencyKey(`mention-edit-${randomUUID()}`)),
      blocks: [{ type: "text", text: "Ping @Bob" }],
      mentionParticipantIds: [bobPartId],
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;

    const editOmitMentions = await editMessage(rlsDb, alice, {
      conversationId: generalAId,
      messageId: created.value.id,
      blocks: [{ type: "text", text: "Ping @Bob updated" }],
      expectedRevision: 0,
    });
    expect(editOmitMentions.ok).toBe(true);
    if (!editOmitMentions.ok) return;
    expect(editOmitMentions.value.revisionCount).toBe(1);
    expect(editOmitMentions.value.mentionParticipantIds).toEqual([bobPartId]);

    const editReplaceMentions = await editMessage(rlsDb, alice, {
      conversationId: generalAId,
      messageId: created.value.id,
      blocks: [{ type: "text", text: "Ping @Guest instead" }],
      mentionParticipantIds: [guestPartId],
      expectedRevision: 1,
    });
    expect(editReplaceMentions.ok).toBe(true);
    if (!editReplaceMentions.ok) return;
    expect(editReplaceMentions.value.mentionParticipantIds).toEqual([
      guestPartId,
    ]);

    const mentionRows = await admin<{ mentioned_participant_id: string }[]>`
      select mentioned_participant_id from public.message_mentions where message_id = ${created.value.id}::uuid
    `;
    expect(mentionRows.map((r) => r.mentioned_participant_id)).toEqual([
      guestPartId,
    ]);

    const clearMentions = await editMessage(rlsDb, alice, {
      conversationId: generalAId,
      messageId: created.value.id,
      blocks: [{ type: "text", text: "Ping @Guest instead" }],
      mentionParticipantIds: [],
      expectedRevision: 2,
    });
    expect(clearMentions.ok).toBe(true);
    if (!clearMentions.ok) return;
    expect(clearMentions.value.revisionCount).toBe(2);
    const afterClear = await admin<{ mentioned_participant_id: string }[]>`
      select mentioned_participant_id from public.message_mentions where message_id = ${created.value.id}::uuid
    `;
    expect(afterClear).toHaveLength(0);
  });

  test("[control:b06-edit-delete-revisions] author-only edits, moderation roles, append-only revisions, soft-delete redaction, and concurrent races", async () => {
    const sentByCarol = await appendMessage(rlsDb, carol, {
      conversationId: privateAId,
      idempotencyKey: must(parseIdempotencyKey(`carol-priv-${randomUUID()}`)),
      blocks: [{ type: "text", text: "Original private text zzzalpha" }],
    });
    expect(sentByCarol.ok).toBe(true);
    if (!sentByCarol.ok) return;

    const bobTriesEdit = await editMessage(rlsDb, bob, {
      conversationId: privateAId,
      messageId: sentByCarol.value.id,
      blocks: [{ type: "text", text: "Channel owner cannot edit others" }],
    });
    expect(bobTriesEdit.ok).toBe(false);
    if (!bobTriesEdit.ok) {
      expect(bobTriesEdit.error._tag).toBe("Forbidden");
    }

    const daveNotMemberDelete = await deleteMessage(rlsDb, dave, {
      conversationId: privateAId,
      messageId: sentByCarol.value.id,
    });
    expect(daveNotMemberDelete.ok).toBe(false);
    if (!daveNotMemberDelete.ok) {
      expect(daveNotMemberDelete.error._tag).toBe("Forbidden");
    }

    const [editA, editB] = await Promise.all([
      editMessage(rlsDb, carol, {
        conversationId: privateAId,
        messageId: sentByCarol.value.id,
        blocks: [{ type: "text", text: "Concurrent edit A zzzbeta" }],
        expectedRevision: 0,
      }),
      editMessage(rlsDb, carol, {
        conversationId: privateAId,
        messageId: sentByCarol.value.id,
        blocks: [{ type: "text", text: "Concurrent edit B zzzgamma" }],
        expectedRevision: 0,
      }),
    ]);
    const succeeded = [editA, editB].filter((res) => res.ok);
    const conflicted = [editA, editB].filter((res) => !res.ok);
    expect(succeeded).toHaveLength(1);
    expect(conflicted).toHaveLength(1);
    if (!conflicted[0]?.ok) {
      expect(conflicted[0]?.error._tag).toBe("Conflict");
    }

    const revsBeforeDelete = await listMessageRevisions(
      rlsDb,
      bob,
      privateAId,
      sentByCarol.value.id,
    );
    expect(revsBeforeDelete.ok).toBe(true);
    if (!revsBeforeDelete.ok) return;
    expect(revsBeforeDelete.value.revisionCount).toBe(1);
    expect(revsBeforeDelete.value.revisions).toHaveLength(1);
    const firstRevBlock =
      revsBeforeDelete.value.revisions[0]?.previousBlocks[0];
    expect(firstRevBlock?.type).toBe("text");
    if (firstRevBlock?.type === "text") {
      expect(firstRevBlock.text).toBe("Original private text zzzalpha");
    }

    const replyToCarol = await appendMessage(rlsDb, bob, {
      conversationId: privateAId,
      idempotencyKey: must(parseIdempotencyKey(`reply-carol-${randomUUID()}`)),
      blocks: [{ type: "text", text: "Reply survives root deletion" }],
      threadRootMessageId: sentByCarol.value.id,
    });
    expect(replyToCarol.ok).toBe(true);

    const bobOwnerDeletes = await deleteMessage(rlsDb, bob, {
      conversationId: privateAId,
      messageId: sentByCarol.value.id,
    });
    expect(bobOwnerDeletes.ok).toBe(true);
    if (!bobOwnerDeletes.ok) return;
    expect(bobOwnerDeletes.value.alreadyDeleted).toBe(false);
    expect(bobOwnerDeletes.value.deletedByParticipantId).toBe(bobPartId);

    const repeatDelete = await deleteMessage(rlsDb, carol, {
      conversationId: privateAId,
      messageId: sentByCarol.value.id,
    });
    expect(repeatDelete.ok).toBe(true);
    if (repeatDelete.ok) {
      expect(repeatDelete.value.alreadyDeleted).toBe(true);
      expect(repeatDelete.value.deletedByParticipantId).toBe(bobPartId);
      expect(repeatDelete.value.deletedAt.toISOString()).toBe(
        bobOwnerDeletes.value.deletedAt.toISOString(),
      );
    }

    const replyAfterDelete = await appendMessage(rlsDb, bob, {
      conversationId: privateAId,
      idempotencyKey: must(parseIdempotencyKey(`reply-dead-${randomUUID()}`)),
      blocks: [{ type: "text", text: "Cannot reply to tombstone" }],
      threadRootMessageId: sentByCarol.value.id,
    });
    expect(replyAfterDelete.ok).toBe(false);
    if (!replyAfterDelete.ok) {
      expect(replyAfterDelete.error._tag).toBe("MessageUnavailable");
    }

    const revsAfterDelete = await listMessageRevisions(
      rlsDb,
      bob,
      privateAId,
      sentByCarol.value.id,
    );
    expect(revsAfterDelete.ok).toBe(false);
    if (!revsAfterDelete.ok) {
      expect(revsAfterDelete.error._tag).toBe("MessageUnavailable");
    }

    const threadAfterDelete = await listThreadMessages(
      rlsDb,
      bob,
      privateAId,
      sentByCarol.value.id,
      50,
    );
    expect(threadAfterDelete.ok).toBe(true);
    if (threadAfterDelete.ok) {
      expect(threadAfterDelete.value.root.status).toBe("deleted");
      expect(threadAfterDelete.value.root.blocks).toEqual([]);
      expect(threadAfterDelete.value.replies).toHaveLength(1);
    }

    const searchDeletedOld = await searchMessages(rlsDb, bob, {
      query: "zzzalpha",
      limit: 20,
    });
    const searchDeletedNew = await searchMessages(rlsDb, bob, {
      query: "zzzbeta OR zzzgamma",
      limit: 20,
    });
    expect(searchDeletedOld.ok && searchDeletedNew.ok).toBe(true);
    if (searchDeletedOld.ok && searchDeletedNew.ok) {
      expect(searchDeletedOld.value.hits).toHaveLength(0);
      expect(searchDeletedNew.value.hits).toHaveLength(0);
    }
  });

  test("[control:b06-search-scoped] scoped search enforces RLS, updates on edit, handles punctuation/negation-only queries, and blocks external contact leaks", async () => {
    const sentinel = `quartztoken${randomUUID().slice(0, 8)}`;
    const updatedSentinel = `ambertoken${randomUUID().slice(0, 8)}`;

    const pubMsg = await appendMessage(rlsDb, alice, {
      conversationId: generalAId,
      idempotencyKey: must(parseIdempotencyKey(`search-pub-${randomUUID()}`)),
      blocks: [{ type: "text", text: `Public update ${sentinel}` }],
    });
    const privMsg = await appendMessage(rlsDb, bob, {
      conversationId: privateAId,
      idempotencyKey: must(parseIdempotencyKey(`search-priv-${randomUUID()}`)),
      blocks: [{ type: "text", text: `Private secret ${sentinel}` }],
    });
    const foreignMsg = await appendMessage(rlsDb, outsider, {
      conversationId: generalBId,
      idempotencyKey: must(parseIdempotencyKey(`search-for-${randomUUID()}`)),
      blocks: [{ type: "text", text: `Foreign secret ${sentinel}` }],
    });
    expect(pubMsg.ok && privMsg.ok && foreignMsg.ok).toBe(true);
    if (!pubMsg.ok || !privMsg.ok || !foreignMsg.ok) return;

    const guestSearch = await searchMessages(rlsDb, guest, {
      query: sentinel,
      limit: 20,
    });
    expect(guestSearch.ok).toBe(true);
    if (guestSearch.ok) {
      expect(guestSearch.value.hits.map((h) => h.messageId)).toEqual([
        pubMsg.value.id,
      ]);
    }

    const guestScopedPriv = await searchMessages(rlsDb, guest, {
      query: sentinel,
      conversationId: privateAId,
      limit: 20,
    });
    const guestScopedMissing = await searchMessages(rlsDb, guest, {
      query: sentinel,
      conversationId: must(parseConversationId(randomUUID())),
      limit: 20,
    });
    expect(guestScopedPriv.ok).toBe(false);
    expect(guestScopedMissing.ok).toBe(false);
    if (!guestScopedPriv.ok && !guestScopedMissing.ok) {
      expect(guestScopedPriv.error).toEqual(guestScopedMissing.error);
      expect(guestScopedPriv.error._tag).toBe("ConversationUnavailable");
    }

    const editPub = await editMessage(rlsDb, alice, {
      conversationId: generalAId,
      messageId: pubMsg.value.id,
      blocks: [{ type: "text", text: `Edited update ${updatedSentinel}` }],
    });
    expect(editPub.ok).toBe(true);

    const searchOldAfterEdit = await searchMessages(rlsDb, guest, {
      query: sentinel,
      limit: 20,
    });
    const searchNewAfterEdit = await searchMessages(rlsDb, guest, {
      query: updatedSentinel,
      limit: 20,
    });
    expect(searchOldAfterEdit.ok && searchNewAfterEdit.ok).toBe(true);
    if (searchOldAfterEdit.ok && searchNewAfterEdit.ok) {
      expect(searchOldAfterEdit.value.hits).toHaveLength(0);
      expect(searchNewAfterEdit.value.hits.map((h) => h.messageId)).toEqual([
        pubMsg.value.id,
      ]);
    }

    const searchByAlice = await searchMessages(rlsDb, guest, {
      query: updatedSentinel,
      senderParticipantId: alicePartId,
      limit: 20,
    });
    const searchByBob = await searchMessages(rlsDb, guest, {
      query: updatedSentinel,
      senderParticipantId: bobPartId,
      limit: 20,
    });
    const searchByOutsider = await searchMessages(rlsDb, guest, {
      query: updatedSentinel,
      senderParticipantId: outsiderPartId,
      limit: 20,
    });
    expect(searchByAlice.ok && searchByBob.ok && searchByOutsider.ok).toBe(
      true,
    );
    if (searchByAlice.ok && searchByBob.ok && searchByOutsider.ok) {
      expect(searchByAlice.value.hits.map((h) => h.messageId)).toEqual([
        pubMsg.value.id,
      ]);
      expect(searchByBob.value.hits).toEqual([]);
      expect(searchByOutsider.value.hits).toEqual([]);
    }

    const exact256Query = `${"🚀".repeat(10)}${"a".repeat(246)}`;
    expect(Array.from(exact256Query).length).toBe(256);
    const search256 = await searchMessages(rlsDb, alice, {
      query: exact256Query,
      limit: 20,
    });
    expect(search256.ok).toBe(true);

    const over257Query = `${"🚀".repeat(10)}${"a".repeat(247)}`;
    expect(Array.from(over257Query).length).toBe(257);
    const search257 = await searchMessages(rlsDb, alice, {
      query: over257Query,
      limit: 20,
    });
    expect(search257.ok).toBe(false);
    if (!search257.ok) {
      expect(search257.error._tag).toBe("InvalidInput");
    }

    const punctSearch = await searchMessages(rlsDb, alice, {
      query: "!!! ??? ---",
      limit: 20,
    });
    const negOnlySearch = await searchMessages(rlsDb, alice, {
      query: "-quartztoken",
      limit: 20,
    });
    expect(punctSearch.ok && negOnlySearch.ok).toBe(true);
    if (punctSearch.ok && negOnlySearch.ok) {
      expect(punctSearch.value.hits).toEqual([]);
      expect(negOnlySearch.value.hits).toEqual([]);
    }

    const sendOnlySearch = await searchMessages(rlsDb, sendOnlyAgent, {
      query: updatedSentinel,
      limit: 20,
    });
    expect(sendOnlySearch.ok).toBe(false);
    if (!sendOnlySearch.ok) {
      expect(sendOnlySearch.error._tag).toBe("Forbidden");
    }

    const makeUniqueHugeBlock = (idx: number, prefix: string): string => {
      const tokens: string[] = [];
      if (prefix !== "") tokens.push(prefix);
      let len = prefix === "" ? 0 : prefix.length;
      for (let j = 0; ; j += 1) {
        const tok = `tok${idx}x${j}`;
        const nextLen = len === 0 ? tok.length : len + 1 + tok.length;
        if (nextLen > 15971) break;
        tokens.push(tok);
        len = nextLen;
      }
      return tokens.join(" ");
    };
    const hugeSentinel = `hugeblk${randomUUID().replace(/-/g, "").slice(0, 8)}`;
    const hugeTailSentinel = `hugetail${randomUUID().replace(/-/g, "").slice(0, 8)}`;
    const hugeBlocks = Array.from({ length: 64 }, (_, idx) => ({
      type: "text" as const,
      text: makeUniqueHugeBlock(
        idx,
        idx === 0 ? hugeSentinel : idx === 63 ? hugeTailSentinel : "",
      ),
    }));
    const [firstHugeBlock, ...restHugeBlocks] = hugeBlocks;
    expect(firstHugeBlock).toBeDefined();
    if (firstHugeBlock === undefined) return;
    const hugeAppend = await appendMessage(rlsDb, alice, {
      conversationId: generalAId,
      idempotencyKey: must(parseIdempotencyKey(`huge-fts-${randomUUID()}`)),
      blocks: [firstHugeBlock, ...restHugeBlocks],
    });
    expect(hugeAppend.ok).toBe(true);
    if (hugeAppend.ok) {
      const hugeSearch = await searchMessages(rlsDb, alice, {
        query: hugeSentinel,
        conversationId: generalAId,
        limit: 10,
      });
      expect(hugeSearch.ok).toBe(true);
      if (hugeSearch.ok) {
        expect(hugeSearch.value.hits.map((h) => h.messageId)).toContain(
          hugeAppend.value.id,
        );
      }
      const hugeTailSearch = await searchMessages(rlsDb, alice, {
        query: hugeTailSentinel,
        conversationId: generalAId,
        limit: 10,
      });
      expect(hugeTailSearch.ok).toBe(true);
      if (hugeTailSearch.ok) {
        expect(hugeTailSearch.value.hits.map((h) => h.messageId)).toContain(
          hugeAppend.value.id,
        );
      }
    }

    const prefixBeacon = `prefixbeacon${randomUUID().replace(/-/g, "").slice(0, 8)}`;
    const tailBeacon = `tailbeacon${randomUUID().replace(/-/g, "").slice(0, 8)}`;
    const waterBlock = "water ".repeat(2666);
    const repeatAppend = await appendMessage(rlsDb, alice, {
      conversationId: generalAId,
      idempotencyKey: must(parseIdempotencyKey(`repeat-fts-${randomUUID()}`)),
      blocks: [
        { type: "text", text: prefixBeacon },
        ...Array.from({ length: 13 }, () => ({
          type: "text" as const,
          text: waterBlock,
        })),
        { type: "text", text: tailBeacon },
      ],
    });
    expect(repeatAppend.ok).toBe(true);
    if (repeatAppend.ok) {
      const prefixSearch = await searchMessages(rlsDb, alice, {
        query: prefixBeacon,
        conversationId: generalAId,
        limit: 10,
      });
      const tailSearch = await searchMessages(rlsDb, alice, {
        query: tailBeacon,
        conversationId: generalAId,
        limit: 10,
      });
      expect(prefixSearch.ok && tailSearch.ok).toBe(true);
      if (prefixSearch.ok && tailSearch.ok) {
        expect(prefixSearch.value.hits.map((h) => h.messageId)).toContain(
          repeatAppend.value.id,
        );
        expect(tailSearch.value.hits.map((h) => h.messageId)).toContain(
          repeatAppend.value.id,
        );
      }
    }

    const stopWordToken = `stopphr${randomUUID().replace(/-/g, "").slice(0, 8)}`;
    const stopSepMsg = await appendMessage(rlsDb, alice, {
      conversationId: generalAId,
      idempotencyKey: must(parseIdempotencyKey(`stop-sep-${randomUUID()}`)),
      blocks: [
        { type: "text", text: `${stopWordToken}red the` },
        { type: "text", text: `${stopWordToken}blue` },
      ],
    });
    const adjacentMsg = await appendMessage(rlsDb, alice, {
      conversationId: generalAId,
      idempotencyKey: must(parseIdempotencyKey(`stop-adj-${randomUUID()}`)),
      blocks: [
        { type: "text", text: `${stopWordToken}red` },
        { type: "text", text: `${stopWordToken}blue` },
      ],
    });
    expect(stopSepMsg.ok && adjacentMsg.ok).toBe(true);
    if (stopSepMsg.ok && adjacentMsg.ok) {
      const phraseSearch = await searchMessages(rlsDb, alice, {
        query: `"${stopWordToken}red ${stopWordToken}blue"`,
        conversationId: generalAId,
        limit: 10,
      });
      expect(phraseSearch.ok).toBe(true);
      if (phraseSearch.ok) {
        const hitIds = phraseSearch.value.hits.map((h) => h.messageId);
        expect(hitIds).toContain(adjacentMsg.value.id);
        expect(hitIds).not.toContain(stopSepMsg.value.id);
      }
    }

    const hanFirstBeacon = `hanfirst${randomUUID().replace(/-/g, "").slice(0, 8)}`;
    const hanLastBeacon = `hanlast${randomUUID().replace(/-/g, "").slice(0, 8)}`;
    const makeHanBlock = (
      blockIdx: number,
      prefix: string,
      suffix: string,
    ): string => {
      const words: string[] = [];
      if (prefix !== "") words.push(prefix);
      for (let t = 0; t < 2655; t += 1) {
        const n = blockIdx * 2655 + t;
        const c1 = String.fromCodePoint(0x4e00 + Math.floor(n / 200));
        const c2 = String.fromCodePoint(0x5600 + (n % 200));
        words.push(`${c1}${c2}xyz`);
      }
      if (suffix !== "") words.push(suffix);
      return words.join(" ");
    };
    const hanBlocks = Array.from({ length: 64 }, (_, idx) => ({
      type: "text" as const,
      text: makeHanBlock(
        idx,
        idx === 0 ? hanFirstBeacon : "",
        idx === 63 ? hanLastBeacon : "",
      ),
    }));
    const [firstHanBlock, ...restHanBlocks] = hanBlocks;
    expect(firstHanBlock).toBeDefined();
    if (firstHanBlock === undefined) return;
    const hanAppend = await appendMessage(rlsDb, alice, {
      conversationId: generalAId,
      idempotencyKey: must(parseIdempotencyKey(`han-fts-${randomUUID()}`)),
      blocks: [firstHanBlock, ...restHanBlocks],
    });
    expect(hanAppend.ok).toBe(true);
    if (hanAppend.ok) {
      const hanFirstRes = await searchMessages(rlsDb, alice, {
        query: hanFirstBeacon,
        conversationId: generalAId,
        limit: 10,
      });
      const hanLastRes = await searchMessages(rlsDb, alice, {
        query: hanLastBeacon,
        conversationId: generalAId,
        limit: 10,
      });
      const hanBothRes = await searchMessages(rlsDb, alice, {
        query: `${hanFirstBeacon} ${hanLastBeacon}`,
        conversationId: generalAId,
        limit: 10,
      });
      const hanNegRes = await searchMessages(rlsDb, alice, {
        query: `${hanFirstBeacon} -${hanLastBeacon}`,
        conversationId: generalAId,
        limit: 10,
      });
      expect(
        hanFirstRes.ok && hanLastRes.ok && hanBothRes.ok && hanNegRes.ok,
      ).toBe(true);
      if (hanFirstRes.ok && hanLastRes.ok && hanBothRes.ok && hanNegRes.ok) {
        expect(hanFirstRes.value.hits.map((h) => h.messageId)).toContain(
          hanAppend.value.id,
        );
        expect(hanLastRes.value.hits.map((h) => h.messageId)).toContain(
          hanAppend.value.id,
        );
        expect(hanBothRes.value.hits.map((h) => h.messageId)).toContain(
          hanAppend.value.id,
        );
        expect(hanNegRes.value.hits.map((h) => h.messageId)).not.toContain(
          hanAppend.value.id,
        );
      }
    }

    const emojiSentinel = `emojifts${randomUUID().replace(/-/g, "").slice(0, 8)}`;
    const emojiEditSentinel = `emojiedit${randomUUID().replace(/-/g, "").slice(0, 8)}`;
    const emojiTail = "🙂".repeat(16000);
    const makeEmojiBlock = (prefix: string): string =>
      `${prefix} ${"🙂".repeat(16000 - prefix.length - 1)}`;
    const emojiAppend = await appendMessage(rlsDb, alice, {
      conversationId: generalAId,
      idempotencyKey: must(parseIdempotencyKey(`emoji-fts-${randomUUID()}`)),
      blocks: [
        { type: "text", text: makeEmojiBlock(emojiSentinel) },
        { type: "text", text: emojiTail },
        { type: "text", text: emojiTail },
        { type: "text", text: emojiTail },
      ],
    });
    expect(emojiAppend.ok).toBe(true);
    if (emojiAppend.ok) {
      const emojiEdit = await editMessage(rlsDb, alice, {
        conversationId: generalAId,
        messageId: emojiAppend.value.id,
        blocks: [
          { type: "text", text: makeEmojiBlock(emojiEditSentinel) },
          { type: "text", text: emojiTail },
          { type: "text", text: emojiTail },
          { type: "text", text: emojiTail },
        ],
        expectedRevision: 0,
      });
      expect(emojiEdit.ok).toBe(true);
      const emojiSearch = await searchMessages(rlsDb, alice, {
        query: emojiEditSentinel,
        conversationId: generalAId,
        limit: 10,
      });
      expect(emojiSearch.ok).toBe(true);
      if (emojiSearch.ok) {
        expect(emojiSearch.value.hits.map((h) => h.messageId)).toContain(
          emojiAppend.value.id,
        );
      }
    }
  });

  test("[control:b06-unread-cursors] [control:inbox-recipient-fanout] monotonic unread cursors, sender non-advancement, inbox sync, delete accuracy, archived read, and concurrent markRead", async () => {
    const chRes = await withRlsTransaction(rlsDb, alice, (tx) =>
      createChannelInTx(tx, alice, {
        slug: `unread-${randomUUID().slice(0, 6)}`,
        name: "Unread Room",
        purpose: "Testing unread cursor sync",
        kind: "private_channel",
      }),
    );
    expect(chRes.ok).toBe(true);
    if (!chRes.ok) return;
    const roomId: ConversationId = chRes.value.conversationId;

    const addBob = await withRlsTransaction(rlsDb, alice, (tx) =>
      addConversationMemberInTx(tx, alice, {
        conversationId: roomId,
        participantId: bobPartId,
        role: "member",
      }),
    );
    const addReadOnly = await withRlsTransaction(rlsDb, alice, (tx) =>
      addConversationMemberInTx(tx, alice, {
        conversationId: roomId,
        participantId: readOnlyPartId,
        role: "member",
      }),
    );
    expect(addBob.ok && addReadOnly.ok).toBe(true);

    const m1 = await appendMessage(rlsDb, alice, {
      conversationId: roomId,
      idempotencyKey: must(parseIdempotencyKey(`u1-${randomUUID()}`)),
      blocks: [{ type: "text", text: "First message @Bob" }],
      mentionParticipantIds: [bobPartId],
    });
    const m2 = await appendMessage(rlsDb, alice, {
      conversationId: roomId,
      idempotencyKey: must(parseIdempotencyKey(`u2-${randomUUID()}`)),
      blocks: [{ type: "text", text: "Second message to delete" }],
    });
    const m3 = await appendMessage(rlsDb, bob, {
      conversationId: roomId,
      idempotencyKey: must(parseIdempotencyKey(`u3-${randomUUID()}`)),
      blocks: [{ type: "text", text: "Bob replies while unread" }],
    });
    expect(m1.ok && m2.ok && m3.ok).toBe(true);
    if (!m1.ok || !m2.ok || !m3.ok) return;
    expect(m3.value.inboxCount).toBe(2);

    const bobShellBefore = await loadWorkspaceShell(rlsDb, bob, {
      conversationId: roomId,
      messageLimit: 20,
    });
    expect(bobShellBefore.ok).toBe(true);
    if (!bobShellBefore.ok) return;
    const bobChBefore = bobShellBefore.value.channels.find(
      (c) => c.conversationId === roomId,
    );
    expect(bobChBefore?.lastReadSequence).toBe(0n);
    expect(bobChBefore?.unreadCount).toBe(2);
    expect(bobChBefore?.unreadMentionCount).toBe(1);

    const delM2 = await deleteMessage(rlsDb, alice, {
      conversationId: roomId,
      messageId: m2.value.id,
    });
    expect(delM2.ok).toBe(true);

    const bobShellAfterDel = await loadWorkspaceShell(rlsDb, bob, {
      conversationId: roomId,
      messageLimit: 20,
    });
    expect(bobShellAfterDel.ok).toBe(true);
    if (bobShellAfterDel.ok) {
      const ch = bobShellAfterDel.value.channels.find(
        (c) => c.conversationId === roomId,
      );
      expect(ch?.lastReadSequence).toBe(0n);
      expect(ch?.unreadCount).toBe(1);
      expect(ch?.unreadMentionCount).toBe(1);
    }

    const overshoot = await markConversationRead(rlsDb, bob, {
      conversationId: roomId,
      lastReadSequence: m3.value.sequence + 1n,
    });
    expect(overshoot.ok).toBe(false);
    if (!overshoot.ok) {
      expect(overshoot.error._tag).toBe("InvalidInput");
    }

    const [mrHigh, mrLow] = await Promise.all([
      markConversationRead(rlsDb, bob, {
        conversationId: roomId,
        lastReadSequence: m3.value.sequence,
      }),
      markConversationRead(rlsDb, bob, {
        conversationId: roomId,
        lastReadSequence: m1.value.sequence,
      }),
    ]);
    expect(mrHigh.ok && mrLow.ok).toBe(true);

    const bobShellAfterRead = await loadWorkspaceShell(rlsDb, bob, {
      conversationId: roomId,
      messageLimit: 20,
    });
    expect(bobShellAfterRead.ok).toBe(true);
    if (bobShellAfterRead.ok) {
      const ch = bobShellAfterRead.value.channels.find(
        (c) => c.conversationId === roomId,
      );
      expect(ch?.lastReadSequence).toBe(m3.value.sequence);
      expect(ch?.unreadCount).toBe(0);
      expect(ch?.unreadMentionCount).toBe(0);
    }

    const bobInboxUnread = await admin<{ cnt: number }[]>`
      select count(*)::integer as cnt
        from public.inbox_items
       where workspace_id = ${wsAId}::uuid
         and conversation_id = ${roomId}::uuid
         and recipient_participant_id = ${bobPartId}::uuid
         and read_at is null
    `;
    expect(bobInboxUnread[0]?.cnt).toBe(0);

    const archiveRes = await withRlsTransaction(rlsDb, alice, (tx) =>
      archiveChannelInTx(tx, alice, roomId),
    );
    expect(archiveRes.ok).toBe(true);

    const readOnlyMarkArchived = await markConversationRead(
      rlsDb,
      readOnlyAgent,
      { conversationId: roomId },
    );
    expect(readOnlyMarkArchived.ok).toBe(true);
    if (readOnlyMarkArchived.ok) {
      expect(readOnlyMarkArchived.value.lastReadSequence).toBe(
        m3.value.sequence,
      );
      expect(readOnlyMarkArchived.value.unreadCount).toBe(0);
    }
  });

  test("[control:b06-write-revocation] [control:b06-upgrade] barrier-serializes revoke against edit/delete/markRead, reply against root delete, and backfills search_vector on upgrade", async () => {
    const chRes = await withRlsTransaction(rlsDb, alice, (tx) =>
      createChannelInTx(tx, alice, {
        slug: `b06-race-${randomUUID().slice(0, 8)}`,
        name: "B06 Race",
        purpose: "Barrier races",
        kind: "public_channel",
      }),
    );
    expect(chRes.ok).toBe(true);
    if (!chRes.ok) return;
    const raceRoomId = chRes.value.conversationId;

    const addBob = await withRlsTransaction(rlsDb, alice, (tx) =>
      addConversationMemberInTx(tx, alice, {
        conversationId: raceRoomId,
        participantId: bobPartId,
        role: "member",
      }),
    );
    expect(addBob.ok).toBe(true);

    const rootRes = await appendMessage(rlsDb, alice, {
      conversationId: raceRoomId,
      idempotencyKey: must(parseIdempotencyKey(`race-root-${randomUUID()}`)),
      blocks: [{ type: "text", text: "Root slated for concurrent delete" }],
    });
    expect(rootRes.ok).toBe(true);
    if (!rootRes.ok) return;

    const waitLock = async (pattern: string): Promise<boolean> => {
      const deadline = Date.now() + 3000;
      while (Date.now() < deadline) {
        const rows = await admin<{ pid: number }[]>`
          select pid
            from pg_stat_activity
           where datname = current_database()
             and wait_event_type = 'Lock'
             and query ilike ${`%${pattern}%`}
        `;
        if (rows.length > 0) return true;
        await Bun.sleep(15);
      }
      return false;
    };

    let releaseRootDel: (() => void) | undefined;
    let rootLocked: (() => void) | undefined;
    const rootLockedReady = new Promise<void>((r) => {
      rootLocked = r;
    });
    const rootDelTask = admin.begin(async (tx) => {
      await tx`
        update public.messages
           set blocks = '[]'::jsonb,
               deleted_at = now(),
               deleted_by_participant_id = ${alicePartId}::uuid
         where workspace_id = ${wsAId}::uuid
           and conversation_id = ${raceRoomId}::uuid
           and id = ${rootRes.value.id}::uuid
      `;
      rootLocked?.();
      await new Promise<void>((r) => {
        releaseRootDel = r;
      });
    });
    await rootLockedReady;

    const replyRace = appendMessage(rlsDb, bob, {
      conversationId: raceRoomId,
      idempotencyKey: must(parseIdempotencyKey(`race-reply-${randomUUID()}`)),
      blocks: [{ type: "text", text: "Reply racing root deletion" }],
      threadRootMessageId: rootRes.value.id,
    });
    expect(await waitLock("append_message_in_tx")).toBe(true);
    releaseRootDel?.();
    await rootDelTask;
    const replyRaceRes = await replyRace;
    expect(replyRaceRes.ok).toBe(false);
    if (!replyRaceRes.ok) {
      expect(replyRaceRes.error._tag).toBe("MessageUnavailable");
    }

    const raceAgentPartId = must(parseParticipantId(randomUUID()));
    const raceConnId = randomUUID();
    const raceCredEditId = randomUUID();
    const raceCredDelId = randomUUID();
    const raceCredReadId = randomUUID();
    const raceTokEdit = `nech_b06_re_${randomUUID()}`;
    const raceTokDel = `nech_b06_rd_${randomUUID()}`;
    const raceTokRead = `nech_b06_rr_${randomUUID()}`;

    await admin`
      insert into public.participants (id, workspace_id, kind, role, display_name)
      values (${raceAgentPartId}::uuid, ${wsAId}::uuid, 'agent', 'member', 'Race Agent')
    `;
    await admin`
      insert into public.connections (id, workspace_id, participant_id, transport, provider, status)
      values (${raceConnId}::uuid, ${wsAId}::uuid, ${raceAgentPartId}::uuid, 'rest', 'custom', 'active')
    `;
    await admin`
      insert into private.credentials (id, workspace_id, participant_id, connection_id, contact_id, principal_kind, token_hash, scopes) values
        (${raceCredEditId}::uuid, ${wsAId}::uuid, ${raceAgentPartId}::uuid, ${raceConnId}::uuid, null, 'machine', ${hashBearerToken(raceTokEdit)}, array['messages:send','messages:read']::text[]),
        (${raceCredDelId}::uuid, ${wsAId}::uuid, ${raceAgentPartId}::uuid, ${raceConnId}::uuid, null, 'machine', ${hashBearerToken(raceTokDel)}, array['messages:send','messages:read']::text[]),
        (${raceCredReadId}::uuid, ${wsAId}::uuid, ${raceAgentPartId}::uuid, ${raceConnId}::uuid, null, 'machine', ${hashBearerToken(raceTokRead)}, array['messages:read']::text[])
    `;
    await admin`
      insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
      values (${wsAId}::uuid, ${raceRoomId}::uuid, ${raceAgentPartId}::uuid, 'member')
    `;

    const authMachine = async (tok: string): Promise<MachinePrincipal> => {
      const res = await authenticateBearerToken(lookupStore, tok, wsAId);
      if (!res.ok || res.value.kind !== "machine") {
        throw new Error("failed to authenticate machine");
      }
      return res.value;
    };
    const agentEdit = await authMachine(raceTokEdit);
    const agentDel = await authMachine(raceTokDel);
    const agentRead = await authMachine(raceTokRead);

    const agentMsg = await appendMessage(rlsDb, agentEdit, {
      conversationId: raceRoomId,
      idempotencyKey: must(parseIdempotencyKey(`race-am-${randomUUID()}`)),
      blocks: [{ type: "text", text: "Message owned by race agent" }],
    });
    expect(agentMsg.ok).toBe(true);
    if (!agentMsg.ok) return;

    const assertCredRevokeBlocks = async (
      credId: string,
      fnName: string,
      op: () => Promise<{
        readonly ok: boolean;
        readonly error?: { readonly _tag: string };
      }>,
    ) => {
      let release: (() => void) | undefined;
      let locked: (() => void) | undefined;
      const ready = new Promise<void>((r) => {
        locked = r;
      });
      const revokeTask = admin.begin(async (tx) => {
        await tx`update private.credentials set revoked_at = now() where id = ${credId}::uuid`;
        locked?.();
        await new Promise<void>((r) => {
          release = r;
        });
      });
      await ready;
      const pending = op();
      expect(await waitLock(fnName)).toBe(true);
      release?.();
      await revokeTask;
      const outcome = await pending;
      expect(outcome.ok).toBe(false);
      expect(outcome.error?._tag).toBe("Forbidden");
    };

    await assertCredRevokeBlocks(raceCredEditId, "edit_message_in_tx", () =>
      editMessage(rlsDb, agentEdit, {
        conversationId: raceRoomId,
        messageId: agentMsg.value.id,
        blocks: [{ type: "text", text: "Should fail after cred revoke" }],
      }),
    );

    await assertCredRevokeBlocks(
      raceCredDelId,
      "delete_message_with_files_in_tx",
      () =>
        deleteMessage(rlsDb, agentDel, {
          conversationId: raceRoomId,
          messageId: agentMsg.value.id,
        }),
    );

    await assertCredRevokeBlocks(
      raceCredReadId,
      "mark_conversation_read_in_tx",
      () =>
        markConversationRead(rlsDb, agentRead, {
          conversationId: raceRoomId,
        }),
    );

    const raceContactPartId = must(parseParticipantId(randomUUID()));
    const raceContactId = randomUUID();
    await admin`
      insert into public.participants (id, workspace_id, kind, role, display_name)
      values (${raceContactPartId}::uuid, ${wsAId}::uuid, 'external_contact', 'contact', 'Race Contact')
    `;
    await admin`
      insert into public.contacts (id, workspace_id, participant_id, external_identifier, scopes)
      values (${raceContactId}::uuid, ${wsAId}::uuid, ${raceContactPartId}::uuid, ${`race-contact-${randomUUID().slice(0, 8)}@example.test`}, array['messages:read']::text[])
    `;
    await admin`
      insert into public.conversation_members (workspace_id, conversation_id, participant_id, role, history_mode, history_floor_sequence)
      values (${wsAId}::uuid, ${raceRoomId}::uuid, ${raceContactPartId}::uuid, 'guest', 'authorised', 0)
    `;

    let releaseContactRevoke: (() => void) | undefined;
    let contactLocked: (() => void) | undefined;
    const contactLockedReady = new Promise<void>((r) => {
      contactLocked = r;
    });
    const contactRevokeTask = admin.begin(async (tx) => {
      await tx`update public.contacts set revoked_at = now() where id = ${raceContactId}::uuid`;
      contactLocked?.();
      await new Promise<void>((r) => {
        releaseContactRevoke = r;
      });
    });
    await contactLockedReady;

    const mentionRace = appendMessage(rlsDb, alice, {
      conversationId: raceRoomId,
      idempotencyKey: must(parseIdempotencyKey(`race-cm-${randomUUID()}`)),
      blocks: [{ type: "text", text: "Mentioning contact during revoke" }],
      mentionParticipantIds: [raceContactPartId],
    });
    const sawMentionWait = await waitLock("append_message_in_tx");
    releaseContactRevoke?.();
    await contactRevokeTask;
    const mentionRaceRes = await mentionRace;
    expect(sawMentionWait).toBe(true);
    expect(mentionRaceRes.ok).toBe(false);
    if (!mentionRaceRes.ok) {
      expect(mentionRaceRes.error._tag).toBe("InvalidInput");
    }

    const raceEditMsg = await appendMessage(rlsDb, alice, {
      conversationId: raceRoomId,
      idempotencyKey: must(
        parseIdempotencyKey(`race-cm-edit-base-${randomUUID()}`),
      ),
      blocks: [
        { type: "text", text: "Message before edit-mention contact revoke" },
      ],
    });
    expect(raceEditMsg.ok).toBe(true);
    if (!raceEditMsg.ok) return;

    const raceEditContactPartId = must(parseParticipantId(randomUUID()));
    const raceEditContactId = randomUUID();
    await admin`
      insert into public.participants (id, workspace_id, kind, role, display_name)
      values (${raceEditContactPartId}::uuid, ${wsAId}::uuid, 'external_contact', 'contact', 'Race Edit Contact')
    `;
    await admin`
      insert into public.contacts (id, workspace_id, participant_id, external_identifier, scopes)
      values (${raceEditContactId}::uuid, ${wsAId}::uuid, ${raceEditContactPartId}::uuid, ${`race-edit-contact-${randomUUID().slice(0, 8)}@example.test`}, array['messages:read']::text[])
    `;
    await admin`
      insert into public.conversation_members (workspace_id, conversation_id, participant_id, role, history_mode, history_floor_sequence)
      values (${wsAId}::uuid, ${raceRoomId}::uuid, ${raceEditContactPartId}::uuid, 'guest', 'authorised', 0)
    `;

    let releaseEditContactRevoke: (() => void) | undefined;
    let editContactLocked: (() => void) | undefined;
    const editContactLockedReady = new Promise<void>((r) => {
      editContactLocked = r;
    });
    const editContactRevokeTask = admin.begin(async (tx) => {
      await tx`update public.contacts set revoked_at = now() where id = ${raceEditContactId}::uuid`;
      editContactLocked?.();
      await new Promise<void>((r) => {
        releaseEditContactRevoke = r;
      });
    });
    await editContactLockedReady;

    const editMentionRace = editMessage(rlsDb, alice, {
      conversationId: raceRoomId,
      messageId: raceEditMsg.value.id,
      blocks: [
        { type: "text", text: "Edited mentioning contact during revoke" },
      ],
      mentionParticipantIds: [raceEditContactPartId],
    });
    const sawEditMentionWait = await waitLock("edit_message_in_tx");
    releaseEditContactRevoke?.();
    await editContactRevokeTask;
    const editMentionRaceRes = await editMentionRace;
    expect(sawEditMentionWait).toBe(true);
    expect(editMentionRaceRes.ok).toBe(false);
    if (!editMentionRaceRes.ok) {
      expect(editMentionRaceRes.error._tag).toBe("InvalidInput");
    }

    const upgradeDbName = `nech_b06_upg_${randomUUID().replace(/-/g, "").slice(0, 10)}`;
    await admin.unsafe(`create database ${upgradeDbName}`);
    const upgUrl = ADMIN_URL.replace(/\/postgres$/, `/${upgradeDbName}`);
    const upgSql = postgres(upgUrl, { max: 2, onnotice: () => {} });
    try {
      await upgSql.unsafe("create schema if not exists extensions");
      const migrationsDir = join(
        REPO_ROOT,
        "packages",
        "supabase",
        "supabase",
        "migrations",
      );
      const preB06Migrations = [
        "20261202000100_m1_foundation.sql",
        "20261203000100_b03_webhook_replays.sql",
        "20261206000100_b04_human_workspace_lookup.sql",
        "20261206000200_b05_workspaces_channels_dms.sql",
      ];
      for (const file of preB06Migrations) {
        await upgSql.unsafe(readFileSync(join(migrationsDir, file), "utf8"));
      }
      const uWsId = randomUUID();
      const uPartId = randomUUID();
      const uConvId = randomUUID();
      const uMsgId = randomUUID();
      const uHugeMsgId = randomUUID();
      const uEmojiMsgId = randomUUID();
      const uHanMsgId = randomUUID();
      const uHanBlocks = JSON.stringify(
        Array.from({ length: 64 }, (_, idx) => {
          const words: string[] = idx === 0 ? ["upghanfirst"] : [];
          for (let t = 0; t < 2655; t += 1) {
            const n = idx * 2655 + t;
            words.push(
              `${String.fromCodePoint(0x4e00 + Math.floor(n / 200))}${String.fromCodePoint(0x5600 + (n % 200))}xyz`,
            );
          }
          if (idx === 63) words.push("upghanlast");
          return { type: "text", text: words.join(" ") };
        }),
      );
      const uEmojiBlocks = JSON.stringify([
        {
          type: "text",
          text: `upgradeemojiidx ${"🙂".repeat(16000 - "upgradeemojiidx ".length)}`,
        },
        { type: "text", text: "🙂".repeat(16000) },
        { type: "text", text: "🙂".repeat(16000) },
        { type: "text", text: "🙂".repeat(16000) },
      ]);
      const uHugeBlocks = JSON.stringify(
        Array.from({ length: 64 }, (_, idx) => {
          const tokens: string[] = idx === 0 ? ["upgradehugeidx"] : [];
          let len = idx === 0 ? "upgradehugeidx".length : 0;
          for (let j = 0; ; j += 1) {
            const tok = `upgtok${idx}x${j}`;
            const nextLen = len === 0 ? tok.length : len + 1 + tok.length;
            if (nextLen > 15971) break;
            tokens.push(tok);
            len = nextLen;
          }
          return { type: "text", text: tokens.join(" ") };
        }),
      );
      await upgSql`insert into public.workspaces (id, slug, name) values (${uWsId}::uuid, 'upg-ws', 'Upgrade WS')`;
      await upgSql`insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values (${uPartId}::uuid, ${uWsId}::uuid, 'human', 'owner', ${randomUUID()}::uuid, 'Upg Owner')`;
      await upgSql`insert into public.conversations (id, workspace_id, kind, last_sequence) values (${uConvId}::uuid, ${uWsId}::uuid, 'public_channel', 4)`;
      await upgSql`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values (${uWsId}::uuid, ${uConvId}::uuid, ${uPartId}::uuid, 'owner')`;
      await upgSql`
        insert into public.messages (id, workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, blocks) values
          (${uMsgId}::uuid, ${uWsId}::uuid, ${uConvId}::uuid, ${uPartId}::uuid, 1, 'pre-b06-1', 'hash-pre-b06', '[{"type":"text","text":"Legacy pre-B06 searchability verification"}]'::jsonb),
          (${uHugeMsgId}::uuid, ${uWsId}::uuid, ${uConvId}::uuid, ${uPartId}::uuid, 2, 'pre-b06-huge', 'hash-pre-b06-huge', ${uHugeBlocks}::text::jsonb),
          (${uEmojiMsgId}::uuid, ${uWsId}::uuid, ${uConvId}::uuid, ${uPartId}::uuid, 3, 'pre-b06-emoji', 'hash-pre-b06-emoji', ${uEmojiBlocks}::text::jsonb),
          (${uHanMsgId}::uuid, ${uWsId}::uuid, ${uConvId}::uuid, ${uPartId}::uuid, 4, 'pre-b06-han', 'hash-pre-b06-han', ${uHanBlocks}::text::jsonb)
      `;

      await upgSql.unsafe(
        readFileSync(
          join(
            migrationsDir,
            "20261207000100_b06_threads_mentions_revisions_search_unread.sql",
          ),
          "utf8",
        ),
      );

      const backfilled = await upgSql<{ matched: boolean }[]>`
        select (search_vector @@ websearch_to_tsquery('english', 'searchability')) as matched
          from public.messages
         where id = ${uMsgId}::uuid
      `;
      expect(backfilled[0]?.matched).toBe(true);

      const backfilledHuge = await upgSql<{ matched: boolean }[]>`
        select (search_vector @@ websearch_to_tsquery('english', 'upgradehugeidx')) as matched
          from public.messages
         where id = ${uHugeMsgId}::uuid
      `;
      expect(backfilledHuge[0]?.matched).toBe(true);

      const backfilledEmoji = await upgSql<{ matched: boolean }[]>`
        select (search_vector @@ websearch_to_tsquery('english', 'upgradeemojiidx')) as matched
          from public.messages
         where id = ${uEmojiMsgId}::uuid
      `;
      expect(backfilledEmoji[0]?.matched).toBe(true);

      const backfilledHan = await upgSql<
        { first_ok: boolean; last_ok: boolean }[]
      >`
        select
          (util.project_message_search_overflow(search_vector, search_vector_overflow, websearch_to_tsquery('english', 'upghanfirst'))
             @@ websearch_to_tsquery('english', 'upghanfirst')) as first_ok,
          (util.project_message_search_overflow(search_vector, search_vector_overflow, websearch_to_tsquery('english', 'upghanlast'))
             @@ websearch_to_tsquery('english', 'upghanlast')) as last_ok
          from public.messages
         where id = ${uHanMsgId}::uuid
      `;
      expect(backfilledHan[0]?.first_ok).toBe(true);
      expect(backfilledHan[0]?.last_ok).toBe(true);
    } finally {
      await upgSql.end({ timeout: 5 });
      await admin.unsafe(
        `drop database if exists ${upgradeDbName} with (force)`,
      );
    }
  });
});
