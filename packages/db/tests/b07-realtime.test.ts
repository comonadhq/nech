import { dropTempDatabase } from "./support/temp-db";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createConnection, createServer, type Socket } from "node:net";
import { join } from "node:path";
import {
  PARTICIPANT_SCOPES,
  authenticateBearerToken,
  authenticateHumanJwt,
  generateStreamTicket,
  hashBearerToken,
  parseConversationId,
  parseIdempotencyKey,
  parseMessageId,
  parseParticipantId,
  parseWorkspaceId,
  type ConversationId,
  type ExternalContactPrincipal,
  type HumanPrincipal,
  type MachinePrincipal,
} from "@nech/auth";
import { sql } from "drizzle-orm";
import postgres from "postgres";
import {
  addConversationMemberInTx,
  appendMessage,
  archiveChannelInTx,
  consumeStreamTicket,
  createChannelInTx,
  createDirectMessageInTx,
  createPgCredentialLookupStore,
  createRealtimeListener,
  createRlsDb,
  deleteMessage,
  editMessage,
  issueStreamTicketInTx,
  markConversationRead,
  parseRealtimeNotification,
  publishChannelInstructionsInTx,
  readNotificationQueueUsage,
  removeConversationMemberInTx,
  updateChannelInTx,
  updateChannelMemberRoleInTx,
  validateRealtimeDirectUrl,
  verifyRealtimeAccess,
  withRlsTransaction,
  type RealtimeNotification,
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

async function waitForNotification(
  events: readonly RealtimeNotification[],
  predicate: (event: RealtimeNotification) => boolean,
  timeoutMs = 5000,
): Promise<RealtimeNotification> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const found = events.find(predicate);
    if (found !== undefined) return found;
    await Bun.sleep(25);
  }
  throw new Error(
    `Timed out waiting for realtime notification (saw ${events.length} events: ${events.map((e) => e.t).join(", ")})`,
  );
}

describe("B07 realtime tickets, LISTEN/NOTIFY triggers, reconnect, access verification, and upgrade", () => {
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
  const outsiderUserId = randomUUID();

  const alicePartId = must(parseParticipantId(randomUUID()));
  const bobPartId = must(parseParticipantId(randomUUID()));
  const outsiderPartId = must(parseParticipantId(randomUUID()));
  const guestPartId = must(parseParticipantId(randomUUID()));
  const guestContactId = randomUUID();
  const guestCredId = randomUUID();
  const guestToken = `nech_b07_guest_${randomUUID()}`;
  const sendOnlyPartId = must(parseParticipantId(randomUUID()));
  const sendOnlyConnId = randomUUID();
  const sendOnlyCredId = randomUUID();
  const sendOnlyToken = `nech_b07_send_${randomUUID()}`;
  const readAgentPartId = must(parseParticipantId(randomUUID()));
  const readAgentConnId = randomUUID();
  const readAgentCredId = randomUUID();
  const readAgentToken = `nech_b07_read_${randomUUID()}`;

  let alice: HumanPrincipal;
  let bob: HumanPrincipal;
  let guest: ExternalContactPrincipal;
  let sendOnlyAgent: MachinePrincipal;
  let readAgent: MachinePrincipal;

  beforeAll(async () => {
    admin = postgres(ADMIN_URL, { max: 4 });
    rlsDb = createRlsDb({ connectionString: RUNTIME_URL, max: 12 });
    lookupStore = createPgCredentialLookupStore(rlsDb);

    await admin`
      insert into public.workspaces (id, slug, name) values
        (${wsAId}::uuid, ${`b07-a-${wsAId.slice(0, 8)}`}, 'B07 Alpha'),
        (${wsBId}::uuid, ${`b07-b-${wsBId.slice(0, 8)}`}, 'B07 Beta')
    `;
    await admin`
      insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
        (${alicePartId}::uuid, ${wsAId}::uuid, 'human', 'owner', ${aliceUserId}::uuid, 'Alice B07'),
        (${bobPartId}::uuid, ${wsAId}::uuid, 'human', 'member', ${bobUserId}::uuid, 'Bob B07'),
        (${guestPartId}::uuid, ${wsAId}::uuid, 'external_contact', 'contact', null, 'Guest B07'),
        (${sendOnlyPartId}::uuid, ${wsAId}::uuid, 'agent', 'member', null, 'SendOnly B07'),
        (${readAgentPartId}::uuid, ${wsAId}::uuid, 'agent', 'member', null, 'ReadAgent B07'),
        (${outsiderPartId}::uuid, ${wsBId}::uuid, 'human', 'owner', ${outsiderUserId}::uuid, 'Outsider B07')
    `;
    await admin`
      insert into public.connections (id, workspace_id, participant_id, provider, transport, status) values
        (${sendOnlyConnId}::uuid, ${wsAId}::uuid, ${sendOnlyPartId}::uuid, 'chatgpt', 'mcp', 'active'),
        (${readAgentConnId}::uuid, ${wsAId}::uuid, ${readAgentPartId}::uuid, 'grok', 'webhook', 'active')
    `;
    await admin`
      insert into public.contacts (id, workspace_id, participant_id, external_identifier, scopes) values
        (${guestContactId}::uuid, ${wsAId}::uuid, ${guestPartId}::uuid, ${`guest-b07-${guestContactId.slice(0, 8)}@example.test`}, array['messages:read']::text[])
    `;
    await admin`
      insert into private.credentials (id, workspace_id, participant_id, connection_id, contact_id, principal_kind, token_hash, scopes) values
        (${sendOnlyCredId}::uuid, ${wsAId}::uuid, ${sendOnlyPartId}::uuid, ${sendOnlyConnId}::uuid, null, 'machine', ${hashBearerToken(sendOnlyToken)}, array['messages:send']::text[]),
        (${readAgentCredId}::uuid, ${wsAId}::uuid, ${readAgentPartId}::uuid, ${readAgentConnId}::uuid, null, 'machine', ${hashBearerToken(readAgentToken)}, array['messages:read', 'messages:send']::text[]),
        (${guestCredId}::uuid, ${wsAId}::uuid, ${guestPartId}::uuid, null, ${guestContactId}::uuid, 'external-contact', ${hashBearerToken(guestToken)}, array['messages:read']::text[])
    `;
    await admin`
      insert into public.conversations (id, workspace_id, kind, last_sequence) values
        (${generalAId}::uuid, ${wsAId}::uuid, 'public_channel', 0),
        (${privateAId}::uuid, ${wsAId}::uuid, 'private_channel', 0),
        (${generalBId}::uuid, ${wsBId}::uuid, 'public_channel', 0)
    `;
    await admin`
      insert into public.channels (conversation_id, workspace_id, slug, name, purpose) values
        (${generalAId}::uuid, ${wsAId}::uuid, 'general', 'General', 'Main'),
        (${privateAId}::uuid, ${wsAId}::uuid, 'secret-room', 'Secret', 'Private'),
        (${generalBId}::uuid, ${wsBId}::uuid, 'general', 'General B', 'Other')
    `;
    await admin`
      insert into public.conversation_members (workspace_id, conversation_id, participant_id, role, history_mode, history_floor_sequence) values
        (${wsAId}::uuid, ${generalAId}::uuid, ${alicePartId}::uuid, 'owner', 'authorised', 0),
        (${wsAId}::uuid, ${generalAId}::uuid, ${bobPartId}::uuid, 'member', 'authorised', 0),
        (${wsAId}::uuid, ${generalAId}::uuid, ${guestPartId}::uuid, 'guest', 'authorised', 0),
        (${wsAId}::uuid, ${generalAId}::uuid, ${sendOnlyPartId}::uuid, 'member', 'authorised', 0),
        (${wsAId}::uuid, ${generalAId}::uuid, ${readAgentPartId}::uuid, 'member', 'authorised', 0),
        (${wsAId}::uuid, ${privateAId}::uuid, ${alicePartId}::uuid, 'owner', 'authorised', 0),
        (${wsBId}::uuid, ${generalBId}::uuid, ${outsiderPartId}::uuid, 'owner', 'authorised', 0)
    `;

    const aliceAuth = await authenticateHumanJwt(
      jwtVerifier,
      lookupStore,
      signHumanTestJwt(aliceUserId),
      wsAId,
    );
    const bobAuth = await authenticateHumanJwt(
      jwtVerifier,
      lookupStore,
      signHumanTestJwt(bobUserId),
      wsAId,
    );
    const guestAuth = await authenticateBearerToken(
      lookupStore,
      guestToken,
      wsAId,
    );
    const sendOnlyAuth = await authenticateBearerToken(
      lookupStore,
      sendOnlyToken,
      wsAId,
    );
    const readAgentAuth = await authenticateBearerToken(
      lookupStore,
      readAgentToken,
      wsAId,
    );
    if (
      !aliceAuth.ok ||
      !bobAuth.ok ||
      !guestAuth.ok ||
      guestAuth.value.kind !== "external-contact" ||
      !sendOnlyAuth.ok ||
      sendOnlyAuth.value.kind !== "machine" ||
      !readAgentAuth.ok ||
      readAgentAuth.value.kind !== "machine"
    ) {
      throw new Error("failed to authenticate B07 test principals");
    }
    alice = aliceAuth.value;
    bob = bobAuth.value;
    guest = guestAuth.value;
    sendOnlyAgent = sendOnlyAuth.value;
    readAgent = readAgentAuth.value;
  });

  afterAll(async () => {
    await rlsDb.close();
    await admin.end({ timeout: 5 });
  });

  test("[control:realtime-pooler-guard] rejects missing direct URL in production, port 6543 pooler URLs, and non-nech_runtime listeners", async () => {
    expect(
      validateRealtimeDirectUrl({
        pooledUrl: "postgresql://nech_runtime:pw@db.example:5432/postgres",
        nodeEnv: "production",
      }).ok,
    ).toBe(false);
    expect(
      validateRealtimeDirectUrl({
        directUrl: "postgresql://nech_runtime:pw@pooler.example:6543/postgres",
        nodeEnv: "production",
      }).ok,
    ).toBe(false);
    expect(
      validateRealtimeDirectUrl({
        directUrl: "postgresql://nech_runtime:pw@pooler.example:6543/postgres",
        nodeEnv: "development",
      }).ok,
    ).toBe(false);
    expect(
      validateRealtimeDirectUrl({
        directUrl: "https://example.com/postgres",
        nodeEnv: "production",
      }).ok,
    ).toBe(false);
    expect(
      validateRealtimeDirectUrl({
        directUrl: "postgresql://nech_runtime:pw@db.example:5432/postgres",
        nodeEnv: "production",
      }).ok,
    ).toBe(true);
    expect(
      validateRealtimeDirectUrl({
        pooledUrl: RUNTIME_URL,
        nodeEnv: "development",
      }).ok,
    ).toBe(true);

    const adminListener = await createRealtimeListener({
      connectionString: ADMIN_URL,
      onNotification: () => undefined,
    });
    expect(adminListener.ok).toBe(false);
    if (!adminListener.ok) {
      expect(adminListener.error.reason).toContain("nech_runtime");
    }
  });

  test("[control:realtime-notify-validation] parseRealtimeNotification rejects malformed, oversized, unknown-field, and invalid-UUID payloads without throwing", () => {
    const valid = parseRealtimeNotification(
      JSON.stringify({
        t: "message.created",
        w: wsAId,
        c: generalAId,
        m: randomUUID(),
        s: "42",
      }),
    );
    expect(valid.ok).toBe(true);

    const invalidInputs = [
      "{not json",
      "null",
      "[]",
      '{"t":"unknown.event"}',
      JSON.stringify({ t: "revoke_all", extra: 1 }),
      JSON.stringify({
        t: "read_cursor.updated",
        w: wsAId,
        c: generalAId,
        p: alicePartId,
        s: "5",
      }),
      JSON.stringify({
        t: "message.created",
        w: "bad-uuid",
        c: generalAId,
        m: randomUUID(),
        s: "1",
      }),
      JSON.stringify({
        t: "message.created",
        w: wsAId,
        c: generalAId,
        m: randomUUID(),
        s: "9223372036854775808",
      }),
      JSON.stringify({
        t: "message.created",
        w: wsAId,
        c: generalAId,
        m: randomUUID(),
        s: "1",
        body: "x".repeat(310),
      }),
    ];
    for (const raw of invalidInputs) {
      expect(parseRealtimeNotification(raw).ok).toBe(false);
    }
  });

  test.each(["message.updated", "message.deleted"] as const)(
    "parseRealtimeNotification reads %s frames with and without an optional sequence",
    (kind) => {
      const messageId = must(parseMessageId(randomUUID()));
      const rootId = must(parseMessageId(randomUUID()));
      expect(
        parseRealtimeNotification(
          JSON.stringify({ t: kind, w: wsAId, c: generalAId, m: messageId }),
        ),
      ).toEqual({
        ok: true,
        value: { t: kind, w: wsAId, c: generalAId, m: messageId },
      });
      expect(
        parseRealtimeNotification(
          JSON.stringify({
            t: kind,
            w: wsAId,
            c: generalAId,
            m: messageId,
            r: rootId,
            s: "42",
          }),
        ),
      ).toEqual({
        ok: true,
        value: {
          t: kind,
          w: wsAId,
          c: generalAId,
          m: messageId,
          r: rootId,
          s: "42",
        },
      });
      for (const s of [0, "0", "9223372036854775808", "-1", "x"]) {
        expect(
          parseRealtimeNotification(
            JSON.stringify({
              t: kind,
              w: wsAId,
              c: generalAId,
              m: messageId,
              s,
            }),
          ).ok,
        ).toBe(false);
      }
    },
  );

  test("[control:realtime-ticket-lifecycle] enforces atomic single-use consume under concurrency, expiry, cleanup, and post-issue revocation", async () => {
    const generated = generateStreamTicket();
    const shortJwtExp = new Date(Date.now() + 5 * 60_000);
    const issued = await withRlsTransaction(rlsDb, alice, (tx) =>
      issueStreamTicketInTx(tx, {
        tokenHash: generated.tokenHash,
        conversationId: generalAId,
        streamExpiresAt: shortJwtExp,
      }),
    );
    expect(issued.ok).toBe(true);
    if (!issued.ok) return;
    expect(issued.value.streamExpiresAt.getTime()).toBeLessThanOrEqual(
      shortJwtExp.getTime() + 1000,
    );

    const wrongWs = await consumeStreamTicket(
      lookupStore,
      generated.rawToken,
      wsBId,
    );
    expect(wrongWs.ok).toBe(false);

    const raceResults = await Promise.all(
      Array.from({ length: 5 }, () =>
        consumeStreamTicket(lookupStore, generated.rawToken, wsAId),
      ),
    );
    const wins = raceResults.filter((r) => r.ok);
    expect(wins).toHaveLength(1);
    const win = wins[0];
    if (win !== undefined && win.ok) {
      expect(win.value.principal.participantId).toBe(alicePartId);
      expect(win.value.conversationId).toBe(generalAId);
      expect(win.value.principal.scopes).toEqual([...PARTICIPANT_SCOPES]);
    }

    const oldHash = generateStreamTicket().tokenHash;
    await admin`
      insert into private.stream_tickets (
        token_hash, workspace_id, participant_id, user_id, conversation_id, created_at, expires_at, stream_expires_at
      ) values (
        ${oldHash},
        ${wsAId}::uuid,
        ${alicePartId}::uuid,
        ${aliceUserId}::uuid,
        null,
        clock_timestamp() - interval '10 minutes',
        clock_timestamp() - interval '9 minutes',
        clock_timestamp() - interval '1 minute'
      )
    `;

    const freshTicket = generateStreamTicket();
    const issuedAfterCleanup = await withRlsTransaction(rlsDb, alice, (tx) =>
      issueStreamTicketInTx(tx, {
        tokenHash: freshTicket.tokenHash,
        conversationId: null,
        streamExpiresAt: null,
      }),
    );
    expect(issuedAfterCleanup.ok).toBe(true);
    const cleanedRows = await admin`
      select token_hash from private.stream_tickets where token_hash = ${oldHash}
    `;
    expect(cleanedRows).toHaveLength(0);

    await admin`
      update private.stream_tickets
         set expires_at = clock_timestamp() - interval '1 second',
             created_at = clock_timestamp() - interval '61 seconds',
             stream_expires_at = clock_timestamp() + interval '10 minutes'
       where token_hash = ${freshTicket.tokenHash}
    `;
    const expiredConsume = await consumeStreamTicket(
      lookupStore,
      freshTicket.rawToken,
      wsAId,
    );
    expect(expiredConsume.ok).toBe(false);

    const subMinuteExp = new Date(Date.now() + 20_000);
    const shortLived = await withRlsTransaction(rlsDb, alice, (tx) =>
      issueStreamTicketInTx(tx, {
        tokenHash: generateStreamTicket().tokenHash,
        conversationId: null,
        streamExpiresAt: subMinuteExp,
      }),
    );
    expect(shortLived.ok).toBe(true);
    if (shortLived.ok) {
      expect(shortLived.value.expiresAt.getTime()).toBeLessThanOrEqual(
        shortLived.value.streamExpiresAt.getTime(),
      );
    }

    const alreadyExpired = await withRlsTransaction(rlsDb, alice, (tx) =>
      issueStreamTicketInTx(tx, {
        tokenHash: generateStreamTicket().tokenHash,
        conversationId: null,
        streamExpiresAt: new Date(Date.now() - 1_000),
      }),
    );
    expect(alreadyExpired.ok).toBe(false);
    if (!alreadyExpired.ok) {
      expect(alreadyExpired.error._tag).toBe("Unauthenticated");
    }

    const lockedOldHash = generateStreamTicket().tokenHash;
    await admin`
      insert into private.stream_tickets (
        token_hash, workspace_id, participant_id, user_id, conversation_id, created_at, expires_at, stream_expires_at
      ) values (
        ${lockedOldHash},
        ${wsAId}::uuid,
        ${alicePartId}::uuid,
        ${aliceUserId}::uuid,
        null,
        clock_timestamp() - interval '15 minutes',
        clock_timestamp() - interval '14 minutes',
        clock_timestamp() - interval '1 minute'
      )
    `;
    const lockAcquired = Promise.withResolvers<void>();
    const releaseLock = Promise.withResolvers<void>();
    const lockerPromise = admin.begin(async (sqlTx) => {
      await sqlTx`
        select token_hash
          from private.stream_tickets
         where token_hash = ${lockedOldHash}
           for update
      `;
      lockAcquired.resolve();
      await releaseLock.promise;
    });
    await lockAcquired.promise;
    try {
      const concurrentIssue = await withRlsTransaction(
        rlsDb,
        alice,
        async (tx) => {
          await tx.execute(sql`set local lock_timeout = '300ms'`);
          return issueStreamTicketInTx(tx, {
            tokenHash: generateStreamTicket().tokenHash,
            conversationId: null,
            streamExpiresAt: null,
          });
        },
      );
      expect(concurrentIssue.ok).toBe(true);
    } finally {
      releaseLock.resolve();
      await lockerPromise;
      await admin`delete from private.stream_tickets where token_hash = ${lockedOldHash}`;
    }
  });

  test("[control:realtime-notify-matrix] [control:realtime-payload-bounds] live LISTEN receives IDs-only <=300B notifications across every message, conversation, instruction, membership, and auth mutation", async () => {
    const rawPayloads: string[] = [];
    const parsedEvents: RealtimeNotification[] = [];
    let listenCalls = 0;

    const listener = await createRealtimeListener({
      connectionString: RUNTIME_URL,
      onNotification: (raw) => {
        rawPayloads.push(raw);
        const parsed = parseRealtimeNotification(raw);
        expect(parsed.ok, `invalid trigger payload: ${raw}`).toBe(true);
        if (parsed.ok) {
          parsedEvents.push(parsed.value);
        }
      },
      onListen: () => {
        listenCalls += 1;
      },
    });
    expect(listener.ok).toBe(true);
    if (!listener.ok) return;

    try {
      expect(listenCalls).toBe(1);

      const secretBody = `TOP_SECRET_BODY_${randomUUID()}`;
      const sent = await appendMessage(rlsDb, alice, {
        conversationId: generalAId,
        idempotencyKey: must(parseIdempotencyKey(`b07-msg-${randomUUID()}`)),
        blocks: [{ type: "text", text: secretBody }],
      });
      expect(sent.ok).toBe(true);
      if (!sent.ok) return;

      const createdEvt = await waitForNotification(
        parsedEvents,
        (e) => e.t === "message.created" && e.m === sent.value.id,
      );
      expect(createdEvt.t).toBe("message.created");

      const editedBody = `TOP_SECRET_EDIT_${randomUUID()}`;
      const edited = await editMessage(rlsDb, alice, {
        conversationId: generalAId,
        messageId: sent.value.id,
        blocks: [{ type: "text", text: editedBody }],
        expectedRevision: 0,
      });
      expect(edited.ok).toBe(true);
      await waitForNotification(
        parsedEvents,
        (e) => e.t === "message.updated" && e.m === sent.value.id,
      );

      parsedEvents.length = 0;
      const mentionAdded = await editMessage(rlsDb, alice, {
        conversationId: generalAId,
        messageId: sent.value.id,
        blocks: [{ type: "text", text: editedBody }],
        mentionParticipantIds: [bobPartId],
        expectedRevision: 1,
      });
      expect(mentionAdded.ok).toBe(true);
      await waitForNotification(
        parsedEvents,
        (e) => e.t === "message.updated" && e.m === sent.value.id,
        1000,
      );

      parsedEvents.length = 0;
      const mentionRemoved = await editMessage(rlsDb, alice, {
        conversationId: generalAId,
        messageId: sent.value.id,
        blocks: [{ type: "text", text: editedBody }],
        mentionParticipantIds: [],
        expectedRevision: 1,
      });
      expect(mentionRemoved.ok).toBe(true);
      await waitForNotification(
        parsedEvents,
        (e) => e.t === "message.updated" && e.m === sent.value.id,
        1000,
      );

      const marked = await markConversationRead(rlsDb, bob, {
        conversationId: generalAId,
        lastReadSequence: sent.value.sequence,
      });
      expect(marked.ok).toBe(true);
      await waitForNotification(
        parsedEvents,
        (e) =>
          e.t === "read_cursor.updated" &&
          e.c === generalAId &&
          e.p === bobPartId,
      );

      const deleted = await deleteMessage(rlsDb, alice, {
        conversationId: generalAId,
        messageId: sent.value.id,
      });
      expect(deleted.ok).toBe(true);
      await waitForNotification(
        parsedEvents,
        (e) => e.t === "message.deleted" && e.m === sent.value.id,
      );

      const dmRes = await withRlsTransaction(rlsDb, alice, (tx) =>
        createDirectMessageInTx(tx, alice, {
          participantIds: [bobPartId],
        }),
      );
      expect(dmRes.ok).toBe(true);
      if (!dmRes.ok) return;
      await waitForNotification(
        parsedEvents,
        (e) =>
          e.t === "membership.changed" &&
          e.c === dmRes.value.conversationId &&
          e.p === bobPartId,
      );

      const chRes = await withRlsTransaction(rlsDb, alice, (tx) =>
        createChannelInTx(tx, alice, {
          slug: `rt-chan-${randomUUID().slice(0, 6)}`,
          name: "RT Channel",
          purpose: "Realtime verification",
          kind: "private_channel",
        }),
      );
      expect(chRes.ok).toBe(true);
      if (!chRes.ok) return;
      const rtConvId = chRes.value.conversationId;
      await waitForNotification(
        parsedEvents,
        (e) => e.t === "channel.updated" && e.c === rtConvId,
      );

      const added = await withRlsTransaction(rlsDb, alice, (tx) =>
        addConversationMemberInTx(tx, alice, {
          conversationId: rtConvId,
          participantId: bobPartId,
        }),
      );
      expect(added.ok).toBe(true);
      await waitForNotification(
        parsedEvents,
        (e) =>
          e.t === "membership.changed" && e.c === rtConvId && e.p === bobPartId,
      );

      parsedEvents.length = 0;
      const promoted = await withRlsTransaction(rlsDb, alice, (tx) =>
        updateChannelMemberRoleInTx(tx, alice, {
          conversationId: rtConvId,
          participantId: bobPartId,
          role: "owner",
        }),
      );
      expect(promoted.ok).toBe(true);
      await waitForNotification(
        parsedEvents,
        (e) =>
          e.t === "membership.changed" && e.c === rtConvId && e.p === bobPartId,
      );

      parsedEvents.length = 0;
      const instrRes = await withRlsTransaction(rlsDb, alice, (tx) =>
        publishChannelInstructionsInTx(tx, alice, {
          conversationId: rtConvId,
          body: "Stay concise",
        }),
      );
      expect(instrRes.ok).toBe(true);
      await waitForNotification(
        parsedEvents,
        (e) => e.t === "channel.updated" && e.c === rtConvId,
      );

      parsedEvents.length = 0;
      const renamed = await withRlsTransaction(rlsDb, alice, (tx) =>
        updateChannelInTx(tx, alice, {
          conversationId: rtConvId,
          name: "RT Channel Renamed",
        }),
      );
      expect(renamed.ok).toBe(true);
      await waitForNotification(
        parsedEvents,
        (e) => e.t === "channel.updated" && e.c === rtConvId,
      );

      for (const groupPath of ["ops", "ops/billing", null]) {
        parsedEvents.length = 0;
        await admin`update public.channels set group_path = ${groupPath}
          where workspace_id = ${wsAId}::uuid and conversation_id = ${rtConvId}::uuid`;
        await waitForNotification(
          parsedEvents,
          (e) => e.t === "channel.updated" && e.c === rtConvId,
          1500,
        );
      }

      parsedEvents.length = 0;
      const removed = await withRlsTransaction(rlsDb, alice, (tx) =>
        removeConversationMemberInTx(tx, alice, {
          conversationId: rtConvId,
          participantId: bobPartId,
        }),
      );
      expect(removed.ok).toBe(true);
      await waitForNotification(
        parsedEvents,
        (e) =>
          e.t === "membership.changed" && e.c === rtConvId && e.p === bobPartId,
      );

      parsedEvents.length = 0;
      const archived = await withRlsTransaction(rlsDb, alice, (tx) =>
        archiveChannelInTx(tx, alice, rtConvId),
      );
      expect(archived.ok).toBe(true);
      await waitForNotification(
        parsedEvents,
        (e) => e.t === "conversation.updated" && e.c === rtConvId,
      );

      const tempPartId = must(parseParticipantId(randomUUID()));
      const tempConnId = randomUUID();
      const tempContactPartId = must(parseParticipantId(randomUUID()));
      const tempContactId = randomUUID();
      const tempCredId = randomUUID();
      await admin`
        insert into public.participants (id, workspace_id, kind, role, display_name) values
          (${tempPartId}::uuid, ${wsAId}::uuid, 'agent', 'member', 'Temp Agent'),
          (${tempContactPartId}::uuid, ${wsAId}::uuid, 'external_contact', 'contact', 'Temp Contact')
      `;
      await admin`
        insert into public.connections (id, workspace_id, participant_id, provider, transport, status)
        values (${tempConnId}::uuid, ${wsAId}::uuid, ${tempPartId}::uuid, 'chatgpt', 'mcp', 'active')
      `;
      await admin`
        insert into public.contacts (id, workspace_id, participant_id, external_identifier, scopes)
        values (${tempContactId}::uuid, ${wsAId}::uuid, ${tempContactPartId}::uuid, ${`temp-${tempContactId.slice(0, 8)}@example.test`}, array['messages:read']::text[])
      `;
      await admin`
        insert into private.credentials (id, workspace_id, participant_id, connection_id, principal_kind, token_hash, scopes)
        values (${tempCredId}::uuid, ${wsAId}::uuid, ${tempPartId}::uuid, ${tempConnId}::uuid, 'machine', ${hashBearerToken(`nech_temp_${randomUUID()}`)}, array['messages:read']::text[])
      `;

      parsedEvents.length = 0;
      await admin`update private.credentials set scopes = array['messages:send']::text[] where id = ${tempCredId}::uuid`;
      await waitForNotification(
        parsedEvents,
        (e) => e.t === "auth.credential" && e.k === tempCredId,
      );
      parsedEvents.length = 0;
      await admin`update private.credentials set expires_at = clock_timestamp() + interval '5 minutes' where id = ${tempCredId}::uuid`;
      await waitForNotification(
        parsedEvents,
        (e) => e.t === "auth.credential" && e.k === tempCredId,
      );
      parsedEvents.length = 0;
      await admin`update private.credentials set revoked_at = clock_timestamp() where id = ${tempCredId}::uuid`;
      await waitForNotification(
        parsedEvents,
        (e) => e.t === "auth.credential" && e.k === tempCredId,
      );
      parsedEvents.length = 0;
      await admin`delete from private.credentials where id = ${tempCredId}::uuid`;
      await waitForNotification(
        parsedEvents,
        (e) => e.t === "auth.credential" && e.k === tempCredId,
      );

      parsedEvents.length = 0;
      await admin`update public.connections set status = 'revoked', revoked_at = clock_timestamp() where id = ${tempConnId}::uuid`;
      await waitForNotification(
        parsedEvents,
        (e) => e.t === "auth.connection" && e.k === tempConnId,
      );
      parsedEvents.length = 0;
      await admin`delete from public.connections where id = ${tempConnId}::uuid`;
      await waitForNotification(
        parsedEvents,
        (e) => e.t === "auth.connection" && e.k === tempConnId,
      );

      parsedEvents.length = 0;
      await admin`update public.contacts set scopes = array[]::text[] where id = ${tempContactId}::uuid`;
      await waitForNotification(
        parsedEvents,
        (e) => e.t === "auth.contact" && e.k === tempContactId,
      );
      parsedEvents.length = 0;
      await admin`update public.contacts set revoked_at = clock_timestamp() where id = ${tempContactId}::uuid`;
      await waitForNotification(
        parsedEvents,
        (e) => e.t === "auth.contact" && e.k === tempContactId,
      );
      parsedEvents.length = 0;
      await admin`delete from public.contacts where id = ${tempContactId}::uuid`;
      await waitForNotification(
        parsedEvents,
        (e) => e.t === "auth.contact" && e.k === tempContactId,
      );

      parsedEvents.length = 0;
      await admin`update public.participants set role = 'admin' where id = ${tempPartId}::uuid`;
      await waitForNotification(
        parsedEvents,
        (e) => e.t === "auth.participant" && e.p === tempPartId,
      );
      parsedEvents.length = 0;
      await admin`update public.participants set revoked_at = clock_timestamp() where id = ${tempPartId}::uuid`;
      await waitForNotification(
        parsedEvents,
        (e) => e.t === "auth.participant" && e.p === tempPartId,
      );
      parsedEvents.length = 0;
      await admin`delete from public.participants where id = ${tempPartId}::uuid`;
      await waitForNotification(
        parsedEvents,
        (e) => e.t === "auth.participant" && e.p === tempPartId,
      );

      parsedEvents.length = 0;
      await admin`
        delete from public.conversation_members
         where workspace_id = ${wsAId}::uuid
           and conversation_id = ${rtConvId}::uuid
           and participant_id = ${bobPartId}::uuid
      `;
      await waitForNotification(
        parsedEvents,
        (e) =>
          e.t === "membership.changed" && e.c === rtConvId && e.p === bobPartId,
      );

      const delChanRes = await withRlsTransaction(rlsDb, alice, (tx) =>
        createChannelInTx(tx, alice, {
          slug: `rt-del-${randomUUID().slice(0, 6)}`,
          name: "RT Delete Channel",
          purpose: "Delete trigger verification",
          kind: "private_channel",
        }),
      );
      expect(delChanRes.ok).toBe(true);
      if (!delChanRes.ok) return;
      const delConvId = delChanRes.value.conversationId;

      parsedEvents.length = 0;
      await admin`delete from public.channels where workspace_id = ${wsAId}::uuid and conversation_id = ${delConvId}::uuid`;
      await waitForNotification(
        parsedEvents,
        (e) => e.t === "channel.updated" && e.c === delConvId,
      );

      parsedEvents.length = 0;
      await admin`delete from public.conversations where workspace_id = ${wsAId}::uuid and id = ${delConvId}::uuid`;
      await waitForNotification(
        parsedEvents,
        (e) => e.t === "conversation.updated" && e.c === delConvId,
      );

      for (const raw of rawPayloads) {
        expect(Buffer.byteLength(raw, "utf8")).toBeLessThanOrEqual(300);
        expect(raw).not.toContain(secretBody);
        expect(raw).not.toContain(editedBody);
        expect(raw).not.toContain("Stay concise");
      }

      const queueUsage = await readNotificationQueueUsage(rlsDb);
      expect(queueUsage.ok).toBe(true);
      if (queueUsage.ok) {
        expect(queueUsage.value).toBeLessThan(0.25);
      }
    } finally {
      await listener.value.close();
    }
  });

  test("[control:realtime-listen-reconnect-db] listener fires onClose and automatically reconnects after backend termination", async () => {
    const events: RealtimeNotification[] = [];
    let closeCount = 0;
    let reconnectCount = 0;

    const listener = await createRealtimeListener({
      connectionString: RUNTIME_URL,
      onNotification: (raw) => {
        const parsed = parseRealtimeNotification(raw);
        if (parsed.ok) events.push(parsed.value);
      },
      onListen: ({ reconnect }) => {
        if (reconnect) reconnectCount += 1;
      },
      onClose: () => {
        closeCount += 1;
      },
    });
    expect(listener.ok).toBe(true);
    if (!listener.ok) return;

    try {
      const pids = await admin<{ pid: number }[]>`
        select pid
          from pg_stat_activity
         where usename = 'nech_runtime'
           and datname = current_database()
           and query ilike '%listen%nech_realtime%'
      `;
      expect(pids.length).toBeGreaterThanOrEqual(1);
      for (const row of pids) {
        await admin`select pg_terminate_backend(${row.pid})`;
      }

      const deadline = Date.now() + 8000;
      while (Date.now() < deadline && (closeCount < 1 || reconnectCount < 1)) {
        await Bun.sleep(50);
      }
      expect(closeCount).toBeGreaterThanOrEqual(1);
      expect(reconnectCount).toBeGreaterThanOrEqual(1);

      const postReconnect = await appendMessage(rlsDb, alice, {
        conversationId: generalAId,
        idempotencyKey: must(parseIdempotencyKey(`b07-rec-${randomUUID()}`)),
        blocks: [{ type: "text", text: "After listener reconnect" }],
      });
      expect(postReconnect.ok).toBe(true);
      if (postReconnect.ok) {
        await waitForNotification(
          events,
          (e) => e.t === "message.created" && e.m === postReconnect.value.id,
        );
      }
    } finally {
      await listener.value.close();
    }

    const parsedPg = new URL(RUNTIME_URL);
    const pgHost = parsedPg.hostname;
    const pgPort = Number(parsedPg.port || "5432");
    let dropSecondOnListen = true;
    let listensAfterDrop = false;
    let proxyConnCount = 0;
    const proxySockets = new Set<Socket>();
    const proxy = createServer((clientSocket) => {
      proxyConnCount += 1;
      const connNo = proxyConnCount;
      const upstream = createConnection({ host: pgHost, port: pgPort });
      proxySockets.add(clientSocket);
      proxySockets.add(upstream);
      const cleanup = (): void => {
        proxySockets.delete(clientSocket);
        proxySockets.delete(upstream);
      };
      clientSocket.on("close", cleanup);
      upstream.on("close", cleanup);
      clientSocket.on("error", () => upstream.destroy());
      upstream.on("error", () => clientSocket.destroy());
      let sawListen = false;
      clientSocket.on("data", (chunk) => {
        if (chunk.toString("utf8").includes("nech_realtime")) sawListen = true;
        upstream.write(chunk);
      });
      upstream.on("data", (chunk) => {
        clientSocket.write(chunk);
        if (!sawListen) return;
        if (connNo === 2 && dropSecondOnListen) {
          dropSecondOnListen = false;
          clientSocket.end();
          upstream.end();
        } else if (connNo > 2) {
          listensAfterDrop = true;
        }
      });
    });
    await new Promise<void>((resolve) => proxy.listen(0, "127.0.0.1", resolve));
    const addr = proxy.address();
    if (addr === null || typeof addr === "string") {
      proxy.close();
      throw new Error("proxy failed to bind");
    }
    const proxiedUrl = new URL(RUNTIME_URL);
    proxiedUrl.hostname = "127.0.0.1";
    proxiedUrl.port = String(addr.port);

    const proxyEvents: RealtimeNotification[] = [];
    let proxyReconnects = 0;
    let proxyCloses = 0;
    const proxiedListener = await createRealtimeListener({
      connectionString: proxiedUrl.toString(),
      onNotification: (raw) => {
        const parsed = parseRealtimeNotification(raw);
        if (parsed.ok) proxyEvents.push(parsed.value);
      },
      onListen: ({ reconnect }) => {
        if (reconnect) proxyReconnects += 1;
      },
      onClose: () => {
        proxyCloses += 1;
      },
    });
    expect(proxiedListener.ok).toBe(true);
    try {
      for (const s of proxySockets) {
        s.destroy();
      }
      const proxyDeadline = Date.now() + 4000;
      while (Date.now() < proxyDeadline && proxyConnCount < 3) {
        await Bun.sleep(25);
      }
      expect(dropSecondOnListen).toBe(false);
      expect(proxyConnCount).toBeGreaterThanOrEqual(3);
      while (
        Date.now() < proxyDeadline &&
        (!listensAfterDrop || proxyReconnects < 1)
      ) {
        await Bun.sleep(25);
      }
      expect(listensAfterDrop).toBe(true);
      expect(proxyReconnects).toBeGreaterThanOrEqual(1);
      expect(proxyCloses).toBeGreaterThanOrEqual(1);
      const afterProxyReconnect = await appendMessage(rlsDb, alice, {
        conversationId: generalAId,
        idempotencyKey: must(
          parseIdempotencyKey(`b07-proxy-rec-${randomUUID()}`),
        ),
        blocks: [{ type: "text", text: "After mid-reconnect drop" }],
      });
      expect(afterProxyReconnect.ok).toBe(true);
      if (afterProxyReconnect.ok) {
        await waitForNotification(
          proxyEvents,
          (e) =>
            e.t === "message.created" && e.m === afterProxyReconnect.value.id,
          2000,
        );
      }
    } finally {
      if (proxiedListener.ok) {
        await proxiedListener.value.close();
      }
      for (const s of proxySockets) {
        s.destroy();
      }
      await new Promise<void>((resolve) => proxy.close(() => resolve()));
    }
  });

  test("[control:realtime-verify-access] verifyRealtimeAccess enforces active principal, messages:read scope, and conversation membership under FORCE RLS", async () => {
    const allConvs: readonly ConversationId[] = [
      generalAId,
      privateAId,
      generalBId,
    ];

    const aliceAccess = await verifyRealtimeAccess(rlsDb, alice, allConvs);
    expect(aliceAccess.ok).toBe(true);
    if (aliceAccess.ok) {
      expect(aliceAccess.value.active).toBe(true);
      expect(aliceAccess.value.allowed.has(generalAId)).toBe(true);
      expect(aliceAccess.value.allowed.has(privateAId)).toBe(true);
      expect(aliceAccess.value.allowed.has(generalBId)).toBe(false);
    }

    const bobAccess = await verifyRealtimeAccess(rlsDb, bob, allConvs);
    expect(bobAccess.ok).toBe(true);
    if (bobAccess.ok) {
      expect(bobAccess.value.active).toBe(true);
      expect(bobAccess.value.allowed.has(generalAId)).toBe(true);
      expect(bobAccess.value.allowed.has(privateAId)).toBe(false);
      expect(bobAccess.value.allowed.has(generalBId)).toBe(false);
    }

    const guestAccess = await verifyRealtimeAccess(rlsDb, guest, allConvs);
    expect(guestAccess.ok).toBe(true);
    if (guestAccess.ok) {
      expect(guestAccess.value.active).toBe(true);
      expect(guestAccess.value.allowed.has(generalAId)).toBe(true);
      expect(guestAccess.value.allowed.has(privateAId)).toBe(false);
    }

    const sendOnlyAccess = await verifyRealtimeAccess(
      rlsDb,
      sendOnlyAgent,
      allConvs,
    );
    expect(sendOnlyAccess.ok).toBe(true);
    if (sendOnlyAccess.ok) {
      expect(sendOnlyAccess.value.active).toBe(false);
      expect(sendOnlyAccess.value.allowed.size).toBe(0);
    }

    const readAgentAccess = await verifyRealtimeAccess(
      rlsDb,
      readAgent,
      allConvs,
    );
    expect(readAgentAccess.ok).toBe(true);
    if (readAgentAccess.ok) {
      expect(readAgentAccess.value.active).toBe(true);
      expect(readAgentAccess.value.allowed.has(generalAId)).toBe(true);
      expect(readAgentAccess.value.allowed.has(privateAId)).toBe(false);
    }

    const hugeBatch: ConversationId[] = [generalAId, privateAId];
    for (let i = 0; i < 66_000; i += 1) {
      hugeBatch.push(
        must(
          parseConversationId(
            `00000000-0000-4000-8000-${i.toString(16).padStart(12, "0")}`,
          ),
        ),
      );
    }
    const hugeAccess = await verifyRealtimeAccess(rlsDb, alice, hugeBatch);
    expect(hugeAccess.ok).toBe(true);
    if (hugeAccess.ok) {
      expect(hugeAccess.value.active).toBe(true);
      expect(hugeAccess.value.allowed.size).toBe(2);
      expect(hugeAccess.value.allowed.has(generalAId)).toBe(true);
      expect(hugeAccess.value.allowed.has(privateAId)).toBe(true);
    }
  });

  test("[control:b07-upgrade] forward migration upgrades a live B06 database cleanly with 19 FORCE RLS tables and TRUNCATE revoke_all trigger", async () => {
    const upgradeDbName = `nech_b07_upg_${randomUUID().replace(/-/g, "").slice(0, 10)}`;
    await admin.unsafe(`create database ${upgradeDbName}`);
    const upgAdminUrl = ADMIN_URL.replace(/\/postgres$/, `/${upgradeDbName}`);
    const upgRuntimeUrl = RUNTIME_URL.replace(
      /\/postgres$/,
      `/${upgradeDbName}`,
    );
    const upgAdmin = postgres(upgAdminUrl, { max: 2, onnotice: () => {} });
    try {
      await upgAdmin.unsafe("create schema if not exists extensions");
      const migrationsDir = join(
        REPO_ROOT,
        "packages",
        "supabase",
        "supabase",
        "migrations",
      );
      const preB07Migrations = [
        "20261202000100_m1_foundation.sql",
        "20261203000100_b03_webhook_replays.sql",
        "20261206000100_b04_human_workspace_lookup.sql",
        "20261206000200_b05_workspaces_channels_dms.sql",
        "20261207000100_b06_threads_mentions_revisions_search_unread.sql",
      ];
      for (const file of preB07Migrations) {
        await upgAdmin.unsafe(readFileSync(join(migrationsDir, file), "utf8"));
      }

      const uWsId = randomUUID();
      const uPartId = randomUUID();
      const uUserId = randomUUID();
      const uConvId = randomUUID();
      await upgAdmin`
        insert into public.workspaces (id, slug, name)
        values (${uWsId}::uuid, 'upg-b07', 'Upgrade B07')
      `;
      await upgAdmin`
        insert into public.participants (id, workspace_id, kind, role, user_id, display_name)
        values (${uPartId}::uuid, ${uWsId}::uuid, 'human', 'owner', ${uUserId}::uuid, 'Upg Alice')
      `;
      await upgAdmin`
        insert into public.conversations (id, workspace_id, kind, last_sequence)
        values (${uConvId}::uuid, ${uWsId}::uuid, 'public_channel', 0)
      `;
      await upgAdmin`
        insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
        values (${uWsId}::uuid, ${uConvId}::uuid, ${uPartId}::uuid, 'owner')
      `;

      await upgAdmin.unsafe(
        readFileSync(
          join(
            migrationsDir,
            "20261207000200_b07_realtime_tickets_and_notifications.sql",
          ),
          "utf8",
        ),
      );

      const rlsCountRows = await upgAdmin<{ count: number }[]>`
        select count(*)::integer as count
          from pg_class c
          join pg_namespace n on n.oid = c.relnamespace
         where n.nspname in ('public', 'private')
           and c.relkind = 'r'
           and c.relrowsecurity = true
           and c.relforcerowsecurity = true
      `;
      expect(rlsCountRows[0]?.count).toBe(19);

      const upgEvents: RealtimeNotification[] = [];
      const upgListener = await createRealtimeListener({
        connectionString: upgRuntimeUrl,
        onNotification: (raw) => {
          const parsed = parseRealtimeNotification(raw);
          if (parsed.ok) upgEvents.push(parsed.value);
        },
      });
      expect(upgListener.ok).toBe(true);
      if (upgListener.ok) {
        try {
          for (const stmt of [
            "truncate table private.credentials",
            "truncate table public.contacts cascade",
            "truncate table public.connections cascade",
            "truncate table public.conversation_members cascade",
            "truncate table public.participants cascade",
          ]) {
            upgEvents.length = 0;
            await upgAdmin.unsafe(stmt);
            await waitForNotification(upgEvents, (e) => e.t === "revoke_all");
          }
        } finally {
          await upgListener.value.close();
        }
      }
    } finally {
      await upgAdmin.end({ timeout: 5 });
      await dropTempDatabase(admin, upgradeDbName);
    }
  });
});
