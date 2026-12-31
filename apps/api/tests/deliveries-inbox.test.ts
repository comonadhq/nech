import { randomBytes, randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  createSecretCipher,
  hashBearerToken,
  parseSecretKeyRing,
} from "@nech/auth";
import {
  createPgCredentialLookupStore,
  createRlsDb,
  type RlsDb,
} from "@nech/db";
import {
  createProcessRuntime,
  createRlsProcessLayer,
  isRecord,
  type DeliveryEnqueueNotification,
  type NechProcessRuntime,
} from "@nech/runtime";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import postgres from "postgres";
import {
  newestNoticeOf,
  noticeQueue,
} from "../../../packages/runtime/tests/notices";
import { createApiApp, createJoseJwtVerifier } from "../src";
import { createRealtimeBroker, type RealtimeObserver } from "../src/realtime";
import { runCli } from "../../../packages/sdk/cli/src/cli";
import { stackSetting } from "../../../tooling/stack-settings";

const ADMIN_URL = stackSetting("NECH_TEST_ADMIN_DB_URL");
const RUNTIME_URL = stackSetting("NECH_TEST_RUNTIME_DB_URL");
const TEST_ISSUER = "http://127.0.0.1:55321/auth/v1";
const TEST_AUDIENCE = "authenticated";

async function readJsonObj(res: Response): Promise<Record<string, unknown>> {
  const parsed: unknown = await res.json();
  if (!isRecord(parsed)) {
    throw new Error(`expected JSON object response, got ${typeof parsed}`);
  }
  return parsed;
}

describe("apps/api B09 inbox polling and admin delivery doors", () => {
  const admin = postgres(ADMIN_URL, { max: 4, prepare: false });
  const wsAId = randomUUID();
  const wsBId = randomUUID();
  const ownerAUserId = randomUUID();
  const memberAUserId = randomUUID();
  const formerMemberUserId = randomUUID();
  const ownerBUserId = randomUUID();

  const partOwnerAId = randomUUID();
  const partMemberAId = randomUUID();
  const partFormerAId = randomUUID();
  const partAgentAId = randomUUID();
  const partGuestAId = randomUUID();
  const partOwnerBId = randomUUID();
  const partAgentBId = randomUUID();

  const connAgentAId = randomUUID();
  const connRevokedAId = randomUUID();
  const connAgentBId = randomUUID();
  const contactGuestAId = randomUUID();
  const credAgentAId = randomUUID();
  const credGuestAId = randomUUID();

  const convPublicAId = randomUUID();
  const convPrivateAId = randomUUID();
  const convDmAId = randomUUID();
  const convPublicBId = randomUUID();

  const agentTokenA = `nech_b09_api_agent_${randomUUID()}`;
  const guestTokenA = `nech_b09_api_guest_${randomUUID()}`;
  const keyBase64 = randomBytes(32).toString("base64");

  let runtimeDb: RlsDb;
  let processRuntime: NechProcessRuntime;
  let app: ReturnType<typeof createApiApp>;
  let broker: ReturnType<typeof createRealtimeBroker>;
  const observers = new Set<RealtimeObserver>();
  let afterGroupCheck: ((count: number) => void) | undefined;
  let afterCheck: (() => Promise<void>) | undefined;
  let ownerAJwt: string;
  let memberAJwt: string;
  let ownerBJwt: string;

  const notices = noticeQueue<DeliveryEnqueueNotification>();
  const notifyErrors = noticeQueue<string>();
  let failNextNotifyWith: string | undefined;

  beforeAll(async () => {
    const keyRing = parseSecretKeyRing({
      NECH_SECRET_KEYS: `b09api:${keyBase64}`,
      NECH_SECRET_ACTIVE_KEY_ID: "b09api",
    });
    if (!keyRing.ok) {
      throw new Error(keyRing.error.reason);
    }
    const secretCipher = createSecretCipher(keyRing.value);
    runtimeDb = createRlsDb({ connectionString: RUNTIME_URL, max: 8 });
    processRuntime = createProcessRuntime(
      createRlsProcessLayer(runtimeDb, { secretCipher }),
      {
        deliveryNotifier: async (notification) => {
          if (failNextNotifyWith !== undefined) {
            const msg = failNextNotifyWith;
            failNextNotifyWith = undefined;
            throw new Error(msg);
          }
          notices.push(notification);
        },
        onDeliveryNotifyError: (reason) => {
          notifyErrors.push(reason);
        },
      },
    );

    const { publicKey, privateKey } = await generateKeyPair("ES256");
    const jwk = await exportJWK(publicKey);
    jwk.kid = "b09-api-es256";

    const signJwt = async (userId: string) =>
      new SignJWT({ role: "authenticated" })
        .setProtectedHeader({ alg: "ES256", kid: "b09-api-es256" })
        .setSubject(userId)
        .setIssuer(TEST_ISSUER)
        .setAudience(TEST_AUDIENCE)
        .setExpirationTime("1h")
        .sign(privateKey);

    ownerAJwt = await signJwt(ownerAUserId);
    memberAJwt = await signJwt(memberAUserId);
    ownerBJwt = await signJwt(ownerBUserId);

    await admin`insert into public.workspaces (id, slug, name) values
      (${wsAId}::uuid, ${`b09-api-a-${wsAId.slice(0, 8)}`}, 'B09 API A'),
      (${wsBId}::uuid, ${`b09-api-b-${wsBId.slice(0, 8)}`}, 'B09 API B')`;

    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
      (${partOwnerAId}::uuid, ${wsAId}::uuid, 'human', 'owner', ${ownerAUserId}::uuid, 'Alice Owner'),
      (${partMemberAId}::uuid, ${wsAId}::uuid, 'human', 'member', ${memberAUserId}::uuid, 'Bob Member'),
      (${partFormerAId}::uuid, ${wsAId}::uuid, 'human', 'member', ${formerMemberUserId}::uuid, 'Carol Former'),
      (${partAgentAId}::uuid, ${wsAId}::uuid, 'agent', 'member', null, 'Agent A'),
      (${partGuestAId}::uuid, ${wsAId}::uuid, 'external_contact', 'contact', null, 'Guest A'),
      (${partOwnerBId}::uuid, ${wsBId}::uuid, 'human', 'owner', ${ownerBUserId}::uuid, 'Dana Owner B'),
      (${partAgentBId}::uuid, ${wsBId}::uuid, 'agent', 'member', null, 'Agent B')`;
    await admin`update public.participants set owner_participant_id = ${partOwnerAId}::uuid where workspace_id = ${wsAId}::uuid and id = ${partAgentAId}::uuid`;

    await admin`insert into public.connections (id, workspace_id, participant_id, transport, provider, status, revoked_at, destination_url) values
      (${connAgentAId}::uuid, ${wsAId}::uuid, ${partAgentAId}::uuid, 'webhook', 'custom', 'active', null, 'https://hooks.example.test/agent-a'),
      (${connRevokedAId}::uuid, ${wsAId}::uuid, ${partAgentAId}::uuid, 'webhook', 'custom', 'revoked', now(), 'https://hooks.example.test/revoked-a'),
      (${connAgentBId}::uuid, ${wsBId}::uuid, ${partAgentBId}::uuid, 'webhook', 'custom', 'active', null, 'https://hooks.example.test/agent-b')`;

    await admin`insert into public.contacts (id, workspace_id, participant_id, external_identifier, scopes) values
      (${contactGuestAId}::uuid, ${wsAId}::uuid, ${partGuestAId}::uuid, 'guest-b09@external.test', array['messages:read'])`;

    await admin`insert into private.credentials (id, workspace_id, participant_id, connection_id, contact_id, principal_kind, token_hash, scopes) values
      (${credAgentAId}::uuid, ${wsAId}::uuid, ${partAgentAId}::uuid, ${connAgentAId}::uuid, null, 'machine', ${hashBearerToken(agentTokenA)}, array['messages:send', 'messages:read']),
      (${credGuestAId}::uuid, ${wsAId}::uuid, ${partGuestAId}::uuid, null, ${contactGuestAId}::uuid, 'external-contact', ${hashBearerToken(guestTokenA)}, array['messages:read'])`;

    const dmPairKey = [partOwnerAId, partAgentAId].sort().join(":");
    await admin`insert into public.conversations (id, workspace_id, kind, dm_pair_key) values
      (${convPublicAId}::uuid, ${wsAId}::uuid, 'public_channel', null),
      (${convPrivateAId}::uuid, ${wsAId}::uuid, 'private_channel', null),
      (${convDmAId}::uuid, ${wsAId}::uuid, 'dm', ${dmPairKey}),
      (${convPublicBId}::uuid, ${wsBId}::uuid, 'public_channel', null)`;

    await admin`insert into public.channels (conversation_id, workspace_id, slug, name, purpose) values
      (${convPublicAId}::uuid, ${wsAId}::uuid, 'general', 'General', 'Public channel'),
      (${convPrivateAId}::uuid, ${wsAId}::uuid, 'secret-ops', 'Secret Ops', 'Private channel'),
      (${convPublicBId}::uuid, ${wsBId}::uuid, 'general', 'General B', 'Workspace B channel')`;

    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role, history_mode, history_floor_sequence) values
      (${wsAId}::uuid, ${convPublicAId}::uuid, ${partOwnerAId}::uuid, 'owner', 'authorised', 0),
      (${wsAId}::uuid, ${convPublicAId}::uuid, ${partMemberAId}::uuid, 'member', 'authorised', 0),
      (${wsAId}::uuid, ${convPublicAId}::uuid, ${partFormerAId}::uuid, 'member', 'authorised', 0),
      (${wsAId}::uuid, ${convPublicAId}::uuid, ${partAgentAId}::uuid, 'member', 'authorised', 0),
      (${wsAId}::uuid, ${convPublicAId}::uuid, ${partGuestAId}::uuid, 'guest', 'authorised', 0),
      (${wsAId}::uuid, ${convPrivateAId}::uuid, ${partOwnerAId}::uuid, 'owner', 'authorised', 0),
      (${wsAId}::uuid, ${convPrivateAId}::uuid, ${partAgentAId}::uuid, 'member', 'authorised', 0),
      (${wsAId}::uuid, ${convDmAId}::uuid, ${partOwnerAId}::uuid, 'member', 'authorised', 0),
      (${wsAId}::uuid, ${convDmAId}::uuid, ${partAgentAId}::uuid, 'member', 'authorised', 0),
      (${wsBId}::uuid, ${convPublicBId}::uuid, ${partOwnerBId}::uuid, 'owner', 'authorised', 0),
      (${wsBId}::uuid, ${convPublicBId}::uuid, ${partAgentBId}::uuid, 'member', 'authorised', 0)`;

    const jwtVerifier = createJoseJwtVerifier({
      mode: "jwks",
      jwks: { keys: [jwk] },
      issuer: TEST_ISSUER,
      audience: TEST_AUDIENCE,
    });
    broker = createRealtimeBroker({
      rlsDb: runtimeDb,
      directDatabaseUrl: RUNTIME_URL,
      lookupStore: createPgCredentialLookupStore(runtimeDb),
    });
    broker.setListenerReadyForTest(true);
    app = createApiApp({
      realtimeBroker: {
        ...broker,
        async verifyAccess(...args) {
          const result = await broker.verifyAccess(...args);
          if (args[3]?.groupPrefix) afterGroupCheck?.(args[1].length);
          return result;
        },
        observe(observer) {
          observers.add(observer);
          const unsubscribe = broker.observe(observer);
          return () => {
            observers.delete(observer);
            unsubscribe();
          };
        },
      },
      runtime: {
        ...processRuntime,
        runCheckInboxWait: async (...args) => {
          const result = await processRuntime.runCheckInboxWait(...args);
          await afterCheck?.();
          return result;
        },
      },
      lookupStore: createPgCredentialLookupStore(runtimeDb),
      jwtVerifier,
    });
  });

  afterAll(async () => {
    await broker.shutdown();
    await processRuntime.dispose();
    await runtimeDb.close();
    await admin.end({ timeout: 5 });
  });

  const ownerAHeaders = () => ({
    "content-type": "application/json",
    authorization: `Bearer ${ownerAJwt}`,
    "x-nech-workspace-id": wsAId,
  });

  const memberAHeaders = () => ({
    "content-type": "application/json",
    authorization: `Bearer ${memberAJwt}`,
    "x-nech-workspace-id": wsAId,
  });

  const agentAHeaders = () => ({
    "content-type": "application/json",
    authorization: `Bearer ${agentTokenA}`,
    "x-nech-workspace-id": wsAId,
  });

  const guestAHeaders = () => ({
    "content-type": "application/json",
    authorization: `Bearer ${guestTokenA}`,
    "x-nech-workspace-id": wsAId,
  });

  const ownerBHeaders = () => ({
    "content-type": "application/json",
    authorization: `Bearer ${ownerBJwt}`,
    "x-nech-workspace-id": wsBId,
  });

  test("[control:b09-inbox-door-parity] [control:b09-inbox-privacy-api] [control:b09-inbox-deletions-api] [control:b09-enqueue-api] inbox.poll enforces strict boolean query parsing, tombstones, external-contact privacy, and post-commit enqueue redaction", async () => {
    const leakedSecret = "whsec_c2VjcmV0X25vdGlmeV9sZWFrXzEyMzQ1Njc4OTA=";
    failNextNotifyWith = `trigger sdk error with ${leakedSecret}`;

    const pubSend = await app.fetch(
      new Request("http://localhost/v1/messages", {
        method: "POST",
        headers: ownerAHeaders(),
        body: JSON.stringify({
          conversationId: convPublicAId,
          idempotencyKey: `b09-pub-${randomUUID()}`,
          blocks: [{ type: "text", text: "Hello public channel @carol" }],
          mentionParticipantIds: [partFormerAId],
        }),
      }),
    );
    expect(pubSend.status).toBe(201);
    const pubMsg = await readJsonObj(pubSend);
    expect(typeof pubMsg.id).toBe("string");

    const notifyError = await notifyErrors.next();
    expect(notifyError).not.toContain(leakedSecret);
    expect(notifyError).toContain("[REDACTED]");

    const privSend = await app.fetch(
      new Request("http://localhost/v1/messages", {
        method: "POST",
        headers: ownerAHeaders(),
        body: JSON.stringify({
          conversationId: convPrivateAId,
          idempotencyKey: `b09-priv-${randomUUID()}`,
          blocks: [{ type: "text", text: "Private ops update" }],
        }),
      }),
    );
    expect(privSend.status).toBe(201);
    const privMsg = await readJsonObj(privSend);

    const dmSend = await app.fetch(
      new Request("http://localhost/v1/messages", {
        method: "POST",
        headers: ownerAHeaders(),
        body: JSON.stringify({
          conversationId: convDmAId,
          idempotencyKey: `b09-dm-${randomUUID()}`,
          blocks: [{ type: "text", text: "Direct message to agent" }],
        }),
      }),
    );
    expect(dmSend.status).toBe(201);
    const dmMsg = await readJsonObj(dmSend);

    expect<unknown>(await notices.take(2)).toEqual([
      await newestNoticeOf(admin, privMsg.id),
      await newestNoticeOf(admin, dmMsg.id),
    ]);

    await admin`update public.conversation_members
      set revoked_at = now()
      where workspace_id = ${wsAId}::uuid
        and conversation_id = ${convPublicAId}::uuid
        and participant_id = ${partFormerAId}::uuid`;

    const delRes = await app.fetch(
      new Request(
        `http://localhost/v1/messages?conversationId=${convPrivateAId}&messageId=${String(privMsg.id)}`,
        {
          method: "DELETE",
          headers: {
            authorization: `Bearer ${ownerAJwt}`,
            "x-nech-workspace-id": wsAId,
          },
        },
      ),
    );
    expect(delRes.status).toBe(200);

    for (const badBool of ["1", "0", "TRUE", "FALSE", "yes"]) {
      const badRes = await app.fetch(
        new Request(`http://localhost/v1/inbox?unreadOnly=${badBool}`, {
          method: "GET",
          headers: {
            authorization: `Bearer ${agentTokenA}`,
            "x-nech-workspace-id": wsAId,
          },
        }),
      );
      expect(badRes.status).toBe(400);
      const body = await readJsonObj(badRes);
      expect(body.error).toMatchObject({ code: "INVALID_INPUT" });
    }

    const dupBoolRes = await app.fetch(
      new Request(
        "http://localhost/v1/inbox?unreadOnly=true&unreadOnly=false",
        {
          method: "GET",
          headers: {
            authorization: `Bearer ${agentTokenA}`,
            "x-nech-workspace-id": wsAId,
          },
        },
      ),
    );
    expect(dupBoolRes.status).toBe(400);

    const restAll = await app.fetch(
      new Request("http://localhost/v1/inbox?unreadOnly=false&limit=10", {
        method: "GET",
        headers: {
          authorization: `Bearer ${agentTokenA}`,
          "x-nech-workspace-id": wsAId,
        },
      }),
    );
    expect(restAll.status).toBe(200);
    expect(restAll.headers.get("cache-control")).toBe("no-store");
    const restAllBody = await readJsonObj(restAll);
    const items = Array.isArray(restAllBody.items) ? restAllBody.items : [];
    expect(items.length).toBe(3);
    expect(restAllBody.hasMore).toBe(false);
    expect(typeof restAllBody.nextCursor).toBe("string");

    const first = items[0];
    const second = items[1];
    const third = items[2];
    expect(first).toMatchObject({
      conversationKind: "public_channel",
      channelSlug: "general",
      channelName: "General",
      readAt: null,
      message: { status: "live", conversationId: convPublicAId },
    });
    expect(second).toMatchObject({
      conversationKind: "private_channel",
      channelSlug: "secret-ops",
      channelName: "Secret Ops",
      message: { status: "deleted", blocks: [], mentions: [] },
    });
    expect(third).toMatchObject({
      conversationKind: "dm",
      channelSlug: null,
      channelName: null,
      message: { status: "live", conversationId: convDmAId },
    });

    const emptyAfterRes = await app.fetch(
      new Request(
        `http://localhost/v1/inbox?afterCursor=${String(restAllBody.nextCursor)}&unreadOnly=true`,
        {
          method: "GET",
          headers: {
            authorization: `Bearer ${agentTokenA}`,
            "x-nech-workspace-id": wsAId,
          },
        },
      ),
    );
    expect(emptyAfterRes.status).toBe(200);
    expect(await readJsonObj(emptyAfterRes)).toEqual({
      items: [],
      hasMore: false,
      nextCursor: restAllBody.nextCursor,
    });

    const markReadRes = await app.fetch(
      new Request("http://localhost/v1/conversations/read", {
        method: "POST",
        headers: agentAHeaders(),
        body: JSON.stringify({ conversationId: convPublicAId }),
      }),
    );
    expect(markReadRes.status).toBe(200);

    const unreadOnlyRes = await app.fetch(
      new Request("http://localhost/v1/inbox?unreadOnly=true", {
        method: "GET",
        headers: {
          authorization: `Bearer ${agentTokenA}`,
          "x-nech-workspace-id": wsAId,
        },
      }),
    );
    expect(unreadOnlyRes.status).toBe(200);
    const unreadBody = await readJsonObj(unreadOnlyRes);
    const unreadItems = Array.isArray(unreadBody.items) ? unreadBody.items : [];
    expect(unreadItems.length).toBe(2);

    const guestRes = await app.fetch(
      new Request("http://localhost/v1/inbox?limit=20", {
        method: "GET",
        headers: {
          authorization: `Bearer ${guestTokenA}`,
          "x-nech-workspace-id": wsAId,
        },
      }),
    );
    expect(guestRes.status).toBe(200);
    const guestBody = await readJsonObj(guestRes);
    const guestItems = Array.isArray(guestBody.items) ? guestBody.items : [];
    expect(guestItems.length).toBe(1);
    expect(guestItems[0]).toMatchObject({
      conversationKind: "public_channel",
      channelSlug: "general",
      message: {
        senderDisplayName: "Alice Owner",
        mentions: [
          {
            participantId: partFormerAId,
            displayName: "Former Member",
          },
        ],
      },
    });
    expect(JSON.stringify(guestBody)).not.toContain("Secret Ops");
    expect(JSON.stringify(guestBody)).not.toContain("Carol Former");

    const trpcGuestUrl = new URL("http://localhost/trpc/inbox.poll");
    trpcGuestUrl.searchParams.set("input", JSON.stringify({ limit: 20 }));
    const trpcGuest = await app.fetch(
      new Request(trpcGuestUrl.toString(), {
        method: "GET",
        headers: guestAHeaders(),
      }),
    );
    expect(trpcGuest.status).toBe(200);
    const trpcGuestBody = await readJsonObj(trpcGuest);
    expect(
      isRecord(trpcGuestBody.result) ? trpcGuestBody.result.data : undefined,
    ).toEqual(guestBody);

    for (const badInboxQuery of [
      "afterCursor=-1",
      "afterCursor=abc",
      "limit=0",
      "limit=101",
    ]) {
      const badInboxRes = await app.fetch(
        new Request(`http://localhost/v1/inbox?${badInboxQuery}`, {
          method: "GET",
          headers: {
            authorization: `Bearer ${agentTokenA}`,
            "x-nech-workspace-id": wsAId,
          },
        }),
      );
      expect(badInboxRes.status).toBe(400);
    }

    const highCursorMsgId = randomUUID();
    const highCursorVal = "9007199254740993";
    await admin`insert into public.messages (
      id, workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, blocks
    ) values (
      ${highCursorMsgId}::uuid, ${wsAId}::uuid, ${convPublicAId}::uuid, ${partOwnerAId}::uuid, 9901, ${`hi-cur-${randomUUID()}`}, ${"b".repeat(64)}, '[{"type":"text","text":"bigint cursor probe"}]'::jsonb
    )`;
    await admin`insert into public.inbox_items (
      workspace_id, recipient_participant_id, conversation_id, message_id, inbox_cursor
    ) overriding system value values (
      ${wsAId}::uuid, ${partAgentAId}::uuid, ${convPublicAId}::uuid, ${highCursorMsgId}::uuid, ${highCursorVal}::bigint
    )`;

    const restHigh = await app.fetch(
      new Request(
        "http://localhost/v1/inbox?afterCursor=9007199254740992&limit=5",
        {
          method: "GET",
          headers: {
            authorization: `Bearer ${agentTokenA}`,
            "x-nech-workspace-id": wsAId,
          },
        },
      ),
    );
    expect(restHigh.status).toBe(200);
    const restHighBody = await readJsonObj(restHigh);
    expect(restHighBody.nextCursor).toBe(highCursorVal);
    const restHighItems = Array.isArray(restHighBody.items)
      ? restHighBody.items
      : [];
    expect(restHighItems.length).toBe(1);
    expect(restHighItems[0]).toMatchObject({
      inboxCursor: highCursorVal,
      message: { id: highCursorMsgId },
    });

    const trpcHighUrl = new URL("http://localhost/trpc/inbox.poll");
    trpcHighUrl.searchParams.set(
      "input",
      JSON.stringify({ afterCursor: "9007199254740992", limit: 5 }),
    );
    const trpcHigh = await app.fetch(
      new Request(trpcHighUrl.toString(), {
        method: "GET",
        headers: agentAHeaders(),
      }),
    );
    expect(trpcHigh.status).toBe(200);
    const trpcHighBody = await readJsonObj(trpcHigh);
    expect(
      isRecord(trpcHighBody.result) ? trpcHighBody.result.data : undefined,
    ).toEqual(restHighBody);
  });

  test("[control:b09-delivery-list-cursor] [control:b09-delivery-doors] [control:b09-redrive-selection-api] [control:b09-redrive-audit-api] deliveries.list and deliveries.redrive enforce keyset cursor pagination, concurrent single redrive race, batch redrive, audit, and admin boundaries", async () => {
    const tiedAt = "2026-12-08T12:00:00.000Z";
    const msgAId = randomUUID();
    const msgBId = randomUUID();
    const outboxA1 = randomUUID();
    const outboxA2 = randomUUID();
    const outboxA3 = randomUUID();
    const outboxA4 = randomUUID();
    const outboxB1 = randomUUID();
    const convRevokedMemberId = randomUUID();

    await admin`insert into public.conversations (id, workspace_id, kind) values
      (${convRevokedMemberId}::uuid, ${wsAId}::uuid, 'private_channel')`;
    await admin`insert into public.channels (conversation_id, workspace_id, slug, name, purpose) values
      (${convRevokedMemberId}::uuid, ${wsAId}::uuid, 'revoked-mem', 'Revoked Mem', 'Membership revoked test')`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role, revoked_at) values
      (${wsAId}::uuid, ${convRevokedMemberId}::uuid, ${partOwnerAId}::uuid, 'owner', null),
      (${wsAId}::uuid, ${convRevokedMemberId}::uuid, ${partAgentAId}::uuid, 'member', now())`;

    const msgRevokedId = randomUUID();
    const dummyHash = "a".repeat(64);
    await admin`insert into public.messages (id, workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, blocks) values
      (${msgAId}::uuid, ${wsAId}::uuid, ${convPublicAId}::uuid, ${partOwnerAId}::uuid, 9001, ${`dlv-msg-a-${randomUUID()}`}, ${dummyHash}, '[{"type":"text","text":"Delivery fixture A"}]'::jsonb),
      (${msgRevokedId}::uuid, ${wsAId}::uuid, ${convRevokedMemberId}::uuid, ${partOwnerAId}::uuid, 9002, ${`dlv-msg-rev-${randomUUID()}`}, ${dummyHash}, '[{"type":"text","text":"Delivery fixture revoked"}]'::jsonb),
      (${msgBId}::uuid, ${wsBId}::uuid, ${convPublicBId}::uuid, ${partOwnerBId}::uuid, 9001, ${`dlv-msg-b-${randomUUID()}`}, ${dummyHash}, '[{"type":"text","text":"Delivery fixture B"}]'::jsonb)`;

    await admin`insert into public.outbox_events (id, workspace_id, event_type, conversation_id, message_id, status) values
      (${outboxA1}::uuid, ${wsAId}::uuid, 'message.appended', ${convPublicAId}::uuid, ${msgAId}::uuid, 'dead_letter'),
      (${outboxA2}::uuid, ${wsAId}::uuid, 'message.appended', ${convPublicAId}::uuid, ${msgAId}::uuid, 'dead_letter'),
      (${outboxA3}::uuid, ${wsAId}::uuid, 'message.appended', ${convPublicAId}::uuid, ${msgAId}::uuid, 'processing'),
      (${outboxA4}::uuid, ${wsAId}::uuid, 'message.appended', ${convRevokedMemberId}::uuid, ${msgRevokedId}::uuid, 'dead_letter'),
      (${outboxB1}::uuid, ${wsBId}::uuid, 'message.appended', ${convPublicBId}::uuid, ${msgBId}::uuid, 'dead_letter')`;

    const dlvIds = [
      randomUUID(),
      randomUUID(),
      randomUUID(),
      randomUUID(),
    ].sort();
    const dlv1 = dlvIds[0] ?? randomUUID();
    const dlv2 = dlvIds[1] ?? randomUUID();
    const dlv3 = dlvIds[2] ?? randomUUID();
    const dlv4RevokedMember = dlvIds[3] ?? randomUUID();
    const dlvForeignB = randomUUID();

    await admin`insert into public.deliveries (
      id, workspace_id, outbox_id, message_id, recipient_participant_id, connection_id,
      status, attempt, lease_token, next_attempt_at, expires_at, last_failure_code, dead_letter_reason, created_at, updated_at
    ) values
      (${dlv1}::uuid, ${wsAId}::uuid, ${outboxA1}::uuid, ${msgAId}::uuid, ${partAgentAId}::uuid, ${connAgentAId}::uuid,
       'dead_letter', 3, 3, now(), now() + interval '1 hour', 'HTTP_5XX', 'MAX_ATTEMPTS', ${tiedAt}::timestamptz, ${tiedAt}::timestamptz),
      (${dlv2}::uuid, ${wsAId}::uuid, ${outboxA2}::uuid, ${msgAId}::uuid, ${partAgentAId}::uuid, ${connAgentAId}::uuid,
       'dead_letter', 1, 1, now(), now() + interval '1 hour', 'HTTP_4XX', 'HTTP_4XX', ${tiedAt}::timestamptz, ${tiedAt}::timestamptz),
      (${dlv3}::uuid, ${wsAId}::uuid, ${outboxA3}::uuid, ${msgAId}::uuid, ${partAgentAId}::uuid, ${connAgentAId}::uuid,
       'pending', 0, 0, now(), now() + interval '24 hours', null, null, ${tiedAt}::timestamptz, ${tiedAt}::timestamptz),
      (${dlv4RevokedMember}::uuid, ${wsAId}::uuid, ${outboxA4}::uuid, ${msgRevokedId}::uuid, ${partAgentAId}::uuid, ${connAgentAId}::uuid,
       'dead_letter', 1, 1, now(), now() + interval '1 hour', 'TARGET_REVOKED', 'TARGET_REVOKED', ${tiedAt}::timestamptz, ${tiedAt}::timestamptz),
      (${dlvForeignB}::uuid, ${wsBId}::uuid, ${outboxB1}::uuid, ${msgBId}::uuid, ${partAgentBId}::uuid, ${connAgentBId}::uuid,
       'dead_letter', 1, 1, now(), now() + interval '1 hour', 'HTTP_4XX', 'HTTP_4XX', ${tiedAt}::timestamptz, ${tiedAt}::timestamptz)`;

    await admin`insert into private.delivery_attempts (
      workspace_id, delivery_id, lease_token, attempt_number, redrive_generation, outcome, failure_code, http_status, started_at
    ) values (
      ${wsAId}::uuid, ${dlv1}::uuid, 1, 1, 0, 'dead_letter', 'HTTP_4XX', 400, now()
    )`;

    const page1Res = await app.fetch(
      new Request(
        `http://localhost/v1/deliveries?connectionId=${connAgentAId}&limit=2`,
        {
          method: "GET",
          headers: {
            authorization: `Bearer ${ownerAJwt}`,
            "x-nech-workspace-id": wsAId,
          },
        },
      ),
    );
    expect(page1Res.status).toBe(200);
    expect(page1Res.headers.get("cache-control")).toBe("no-store");
    const page1 = await readJsonObj(page1Res);
    const page1Items = Array.isArray(page1.items) ? page1.items : [];
    expect(page1Items.length).toBe(2);
    expect(page1.hasMore).toBe(true);
    const cursor = page1.nextBeforeDeliveryId;
    expect(typeof cursor).toBe("string");

    await admin`update public.deliveries
      set status = 'sent', updated_at = now()
      where workspace_id = ${wsAId}::uuid and id = ${String(cursor)}::uuid and id = ${dlv3}::uuid`;

    const page2Res = await app.fetch(
      new Request(
        `http://localhost/v1/deliveries?connectionId=${connAgentAId}&beforeDeliveryId=${String(cursor)}&limit=2`,
        {
          method: "GET",
          headers: {
            authorization: `Bearer ${ownerAJwt}`,
            "x-nech-workspace-id": wsAId,
          },
        },
      ),
    );
    expect(page2Res.status).toBe(200);
    const page2 = await readJsonObj(page2Res);
    const page2Items = Array.isArray(page2.items) ? page2.items : [];
    expect(page2Items.length).toBe(2);
    expect(page2.hasMore).toBe(false);
    const allListedIds = [...page1Items, ...page2Items].map((item) =>
      isRecord(item) && typeof item.id === "string" ? item.id : "",
    );
    expect(allListedIds).toEqual([dlv4RevokedMember, dlv3, dlv2, dlv1]);

    for (const badCursor of [randomUUID(), dlvForeignB]) {
      const restMissing = await app.fetch(
        new Request(
          `http://localhost/v1/deliveries?beforeDeliveryId=${badCursor}`,
          {
            method: "GET",
            headers: {
              authorization: `Bearer ${ownerAJwt}`,
              "x-nech-workspace-id": wsAId,
            },
          },
        ),
      );
      expect(restMissing.status).toBe(404);
      expect(await readJsonObj(restMissing)).toEqual({
        error: {
          code: "DELIVERY_UNAVAILABLE",
          message: "delivery cursor anchor was not found",
        },
      });
    }

    const [raceResA, raceResB] = await Promise.all([
      app.fetch(
        new Request("http://localhost/v1/deliveries/redrive", {
          method: "POST",
          headers: ownerAHeaders(),
          body: JSON.stringify({ mode: "single", deliveryId: dlv1 }),
        }),
      ),
      app.fetch(
        new Request("http://localhost/v1/deliveries/redrive", {
          method: "POST",
          headers: ownerAHeaders(),
          body: JSON.stringify({ mode: "single", deliveryId: dlv1 }),
        }),
      ),
    ]);
    const raceStatuses = [raceResA.status, raceResB.status].sort();
    expect(raceStatuses).toEqual([200, 409]);
    const okRaceRes = raceResA.status === 200 ? raceResA : raceResB;
    const errRaceRes = raceResA.status === 409 ? raceResA : raceResB;
    const okRaceBody = await readJsonObj(okRaceRes);
    expect(okRaceBody).toMatchObject({
      connectionId: connAgentAId,
      skippedInactive: 0,
      hasMore: false,
      redriven: [{ deliveryId: dlv1, redriveGeneration: 1 }],
    });
    expect(await readJsonObj(errRaceRes)).toMatchObject({
      error: { code: "CONFLICT" },
    });

    expect<unknown>(await notices.next()).toEqual({
      workspaceId: wsAId,
      outboxId: outboxA1,
      idempotencyKey: `redrive:${dlv1}:1`,
    });

    const preservedAttempts = await admin<readonly { count: string }[]>`
      select count(*)::text as count
      from private.delivery_attempts
      where workspace_id = ${wsAId}::uuid and delivery_id = ${dlv1}::uuid`;
    expect(preservedAttempts[0]?.count).toBe("1");

    const singleAudits = await admin<
      readonly { event_type: string; actor_participant_id: string }[]
    >`select event_type, actor_participant_id
      from public.audit_events
      where workspace_id = ${wsAId}::uuid and entity_id = ${dlv1}::uuid`;
    expect([...singleAudits]).toEqual([
      { event_type: "delivery.redriven", actor_participant_id: partOwnerAId },
    ]);

    const foreignRedrive = await app.fetch(
      new Request("http://localhost/v1/deliveries/redrive", {
        method: "POST",
        headers: ownerAHeaders(),
        body: JSON.stringify({ mode: "single", deliveryId: dlvForeignB }),
      }),
    );
    expect(foreignRedrive.status).toBe(404);
    expect(await readJsonObj(foreignRedrive)).toMatchObject({
      error: { code: "DELIVERY_UNAVAILABLE" },
    });

    const inactiveSingleRedrive = await app.fetch(
      new Request("http://localhost/v1/deliveries/redrive", {
        method: "POST",
        headers: ownerAHeaders(),
        body: JSON.stringify({ mode: "single", deliveryId: dlv4RevokedMember }),
      }),
    );
    expect(inactiveSingleRedrive.status).toBe(409);
    expect(await readJsonObj(inactiveSingleRedrive)).toMatchObject({
      error: { code: "CONFLICT" },
    });

    const batchRes = await app.fetch(
      new Request("http://localhost/v1/deliveries/redrive", {
        method: "POST",
        headers: ownerAHeaders(),
        body: JSON.stringify({
          mode: "batch",
          connectionId: connAgentAId,
          limit: 10,
        }),
      }),
    );
    expect(batchRes.status).toBe(200);
    expect(await readJsonObj(batchRes)).toMatchObject({
      connectionId: connAgentAId,
      skippedInactive: 1,
      hasMore: false,
      redriven: [{ deliveryId: dlv2, redriveGeneration: 1 }],
    });

    expect<unknown>(await notices.next()).toEqual({
      workspaceId: wsAId,
      outboxId: outboxA2,
      idempotencyKey: `redrive:${dlv2}:1`,
    });

    const batchAudits = await admin<
      readonly {
        event_type: string;
        actor_participant_id: string;
        metadata: Record<string, unknown>;
      }[]
    >`select event_type, actor_participant_id, metadata
      from public.audit_events
      where workspace_id = ${wsAId}::uuid
        and entity_type = 'connection'
        and entity_id = ${connAgentAId}::uuid
        and event_type = 'delivery.redriven'`;
    expect(batchAudits.length).toBe(1);
    expect(batchAudits[0]).toMatchObject({
      event_type: "delivery.redriven",
      actor_participant_id: partOwnerAId,
      metadata: {
        mode: "batch",
        deliveryIds: [dlv2],
        skippedInactive: 1,
      },
    });

    const revokedConnBatch = await app.fetch(
      new Request("http://localhost/v1/deliveries/redrive", {
        method: "POST",
        headers: ownerAHeaders(),
        body: JSON.stringify({
          mode: "batch",
          connectionId: connRevokedAId,
        }),
      }),
    );
    expect(revokedConnBatch.status).toBe(409);

    const foreignConnBatch = await app.fetch(
      new Request("http://localhost/v1/deliveries/redrive", {
        method: "POST",
        headers: ownerAHeaders(),
        body: JSON.stringify({
          mode: "batch",
          connectionId: connAgentBId,
        }),
      }),
    );
    expect(foreignConnBatch.status).toBe(404);
    expect(await readJsonObj(foreignConnBatch)).toMatchObject({
      error: { code: "CONNECTION_UNAVAILABLE" },
    });

    const queryParamOnPost = await app.fetch(
      new Request("http://localhost/v1/deliveries/redrive?extra=1", {
        method: "POST",
        headers: ownerAHeaders(),
        body: JSON.stringify({ mode: "single", deliveryId: dlv1 }),
      }),
    );
    expect(queryParamOnPost.status).toBe(400);

    const memberScopedList = await app.fetch(
      new Request("http://localhost/v1/deliveries", {
        method: "GET",
        headers: {
          authorization: memberAHeaders().authorization,
          "x-nech-workspace-id": memberAHeaders()["x-nech-workspace-id"],
        },
      }),
    );
    expect(memberScopedList.status).toBe(200);
    expect(await readJsonObj(memberScopedList)).toEqual({
      items: [],
      nextBeforeDeliveryId: null,
      hasMore: false,
    });

    const memberForeignFilterList = await app.fetch(
      new Request(
        `http://localhost/v1/deliveries?connectionId=${connAgentAId}`,
        {
          method: "GET",
          headers: {
            authorization: memberAHeaders().authorization,
            "x-nech-workspace-id": memberAHeaders()["x-nech-workspace-id"],
          },
        },
      ),
    );
    expect(memberForeignFilterList.status).toBe(403);

    const memberForeignRedrive = await app.fetch(
      new Request("http://localhost/v1/deliveries/redrive", {
        method: "POST",
        headers: memberAHeaders(),
        body: JSON.stringify({ mode: "single", deliveryId: dlv1 }),
      }),
    );
    expect(memberForeignRedrive.status).toBe(403);

    for (const deniedHeaders of [agentAHeaders(), guestAHeaders()]) {
      const deniedList = await app.fetch(
        new Request("http://localhost/v1/deliveries", {
          method: "GET",
          headers: {
            authorization: deniedHeaders.authorization,
            "x-nech-workspace-id": deniedHeaders["x-nech-workspace-id"],
          },
        }),
      );
      expect(deniedList.status).toBe(403);
      const deniedRedrive = await app.fetch(
        new Request("http://localhost/v1/deliveries/redrive", {
          method: "POST",
          headers: deniedHeaders,
          body: JSON.stringify({ mode: "single", deliveryId: dlv1 }),
        }),
      );
      expect(deniedRedrive.status).toBe(403);
    }

    const crossWsOwnerB = await app.fetch(
      new Request("http://localhost/v1/deliveries/redrive", {
        method: "POST",
        headers: ownerBHeaders(),
        body: JSON.stringify({ mode: "single", deliveryId: dlv1 }),
      }),
    );
    expect(crossWsOwnerB.status).toBe(404);
    expect(await readJsonObj(crossWsOwnerB)).toMatchObject({
      error: { code: "DELIVERY_UNAVAILABLE" },
    });

    const statusFilterRes = await app.fetch(
      new Request(
        `http://localhost/v1/deliveries?connectionId=${connAgentAId}&status=dead_letter`,
        {
          method: "GET",
          headers: {
            authorization: `Bearer ${ownerAJwt}`,
            "x-nech-workspace-id": wsAId,
          },
        },
      ),
    );
    expect(statusFilterRes.status).toBe(200);
    expect(statusFilterRes.headers.get("cache-control")).toBe("no-store");
    const statusFilterBody = await readJsonObj(statusFilterRes);
    const filteredItems = Array.isArray(statusFilterBody.items)
      ? statusFilterBody.items
      : [];
    expect(filteredItems.length).toBeGreaterThanOrEqual(1);
    expect(
      filteredItems.every(
        (item) => isRecord(item) && item.status === "dead_letter",
      ),
    ).toBe(true);

    for (const badLimit of [0, 51]) {
      const badBatchLimit = await app.fetch(
        new Request("http://localhost/v1/deliveries/redrive", {
          method: "POST",
          headers: ownerAHeaders(),
          body: JSON.stringify({
            mode: "batch",
            connectionId: connAgentAId,
            limit: badLimit,
          }),
        }),
      );
      expect(badBatchLimit.status).toBe(400);
    }

    const trpcDlvId = randomUUID();
    const trpcOutboxId = randomUUID();
    await admin`insert into public.outbox_events (id, workspace_id, event_type, conversation_id, message_id, status)
      values (${trpcOutboxId}::uuid, ${wsAId}::uuid, 'message.appended', ${convPublicAId}::uuid, ${msgAId}::uuid, 'dead_letter')`;
    await admin`insert into public.deliveries (
      id, workspace_id, outbox_id, message_id, recipient_participant_id, connection_id,
      status, attempt, lease_token, next_attempt_at, expires_at, last_failure_code, dead_letter_reason
    ) values (
      ${trpcDlvId}::uuid, ${wsAId}::uuid, ${trpcOutboxId}::uuid, ${msgAId}::uuid, ${partAgentAId}::uuid, ${connAgentAId}::uuid,
      'dead_letter', 1, 1, now(), now() + interval '1 hour', 'HTTP_5XX', 'MAX_ATTEMPTS'
    )`;

    const trpcRedriveOk = await app.fetch(
      new Request("http://localhost/trpc/deliveries.redrive", {
        method: "POST",
        headers: ownerAHeaders(),
        body: JSON.stringify({ mode: "single", deliveryId: trpcDlvId }),
      }),
    );
    expect(trpcRedriveOk.status).toBe(200);
    expect(trpcRedriveOk.headers.get("cache-control")).toBe("no-store");
    const trpcRedriveOkBody = await readJsonObj(trpcRedriveOk);
    expect(
      isRecord(trpcRedriveOkBody.result)
        ? trpcRedriveOkBody.result.data
        : undefined,
    ).toMatchObject({
      hasMore: false,
      redriven: [{ deliveryId: trpcDlvId, redriveGeneration: 1 }],
    });
    expect<unknown>(await notices.next()).toEqual({
      workspaceId: wsAId,
      outboxId: trpcOutboxId,
      idempotencyKey: `redrive:${trpcDlvId}:1`,
    });

    const trpcRedriveForbidden = await app.fetch(
      new Request("http://localhost/trpc/deliveries.redrive", {
        method: "POST",
        headers: memberAHeaders(),
        body: JSON.stringify({ mode: "single", deliveryId: trpcDlvId }),
      }),
    );
    expect(trpcRedriveForbidden.status).toBe(403);

    const trpcRedriveConflict = await app.fetch(
      new Request("http://localhost/trpc/deliveries.redrive", {
        method: "POST",
        headers: ownerAHeaders(),
        body: JSON.stringify({
          mode: "batch",
          connectionId: connRevokedAId,
        }),
      }),
    );
    expect(trpcRedriveConflict.status).toBe(409);

    const trpcRedriveNotFound = await app.fetch(
      new Request("http://localhost/trpc/deliveries.redrive", {
        method: "POST",
        headers: ownerBHeaders(),
        body: JSON.stringify({ mode: "single", deliveryId: trpcDlvId }),
      }),
    );
    expect(trpcRedriveNotFound.status).toBe(404);
  });
  function wait(
    query: string,
    headers = memberAHeaders(),
    signal?: AbortSignal,
  ) {
    return app.request("/v1/inbox/wait?" + query, {
      headers,
      ...(signal ? { signal } : {}),
    });
  }
  async function send(
    conversationId: string,
    threadRootMessageId?: string,
    headers = ownerAHeaders(),
    mentionParticipantIds?: readonly string[],
  ) {
    const res = await app.request("/v1/messages", {
      method: "POST",
      headers,
      body: JSON.stringify({
        conversationId,
        threadRootMessageId,
        mentionParticipantIds,
        idempotencyKey: randomUUID(),
        blocks: [{ type: "text", text: "Waiting for a reply" }],
      }),
    });
    expect(res.status).toBe(201);
    const msg = await readJsonObj(res);
    if (typeof msg.id !== "string") throw Error("Missing message id");
    return msg.id;
  }
  async function subscribed(count: number) {
    for (let i = 0; i < 200 && observers.size !== count; i++)
      await Bun.sleep(5);
    expect(observers.size).toBe(count);
  }
  test("[control:snooze-transit] a one-minute CLI snooze reaches the inbox after two seconds in transit", async () => {
    const root = await send(convPublicAId);
    const sentAt = Date.now() - 2000;
    let stdout = "",
      stderr = "";
    const exit = await runCli(
      ["inbox", "snooze", "--thread", root, "--until", "1m", "--json"],
      {
        HOME: join(tmpdir(), randomUUID()),
        NECH_TOKEN: agentTokenA,
        NECH_WORKSPACE_ID: wsAId,
        NECH_API_URL: "https://api.example.test",
      },
      {
        stdin: async () => "",
        stdout: (chunk) => {
          stdout += chunk;
        },
        stderr: (chunk) => {
          stderr += chunk;
        },
      },
      {
        now: () => new Date(sentAt),
        fetch: async (url, init) => app.fetch(new Request(url, init)),
      },
    );
    expect({ exit, stderr }).toEqual({ exit: 0, stderr: "" });
    expect(JSON.parse(stdout)).toEqual({
      threadRootMessageId: root,
      following: true,
      snoozedUntil: new Date(sentAt + 60_000).toISOString(),
    });
  });
  test("[control:schedule-rest] schedule a message, list it privately and cancel it", async () => {
    const path = "/v1/messages/scheduled";
    const request = (delay: number, headers = memberAHeaders()) =>
      app.request(path, {
        method: "POST",
        headers,
        body: JSON.stringify({
          conversationId: convPublicAId,
          blocks: [{ type: "text", text: "Check the invoice." }],
          idempotencyKey: crypto.randomUUID(),
          sendAt: new Date(Date.now() + delay).toISOString(),
        }),
      });
    expect((await request(20000)).status).toBe(400);
    expect((await request(60000, ownerBHeaders())).status).toBe(403);
    expect((await request(60000, guestAHeaders())).status).toBe(403);
    const response = await request(60000);
    expect(response.status).toBe(201);
    const { scheduledMessageId } = await readJsonObj(response);
    const read = async () =>
      readJsonObj(
        await app.request(
          path + "?status=pending&limit=1&conversationId=" + convPublicAId,
          { headers: memberAHeaders() },
        ),
      );
    expect(await read()).toMatchObject({
      items: [{ scheduledMessageId, status: "pending" }],
    });
    expect(
      (
        await app.request(path + "/" + scheduledMessageId, {
          method: "DELETE",
          headers: memberAHeaders(),
        })
      ).status,
    ).toBe(200);
    expect(await read()).toEqual({ items: [] });
  });
  test("[control:snooze-inbox] poll and wait share a private snooze and a new reply wakes it", async () => {
    const { nextCursor } = await readJsonObj(await wait("timeoutSeconds=0"));
    const root = await send(convPublicAId);
    const until = new Date(Date.now() + 3600000).toISOString();
    const snooze = (threadRootMessageId: string, headers = memberAHeaders()) =>
      app.request("/v1/inbox/snooze", {
        method: "POST",
        headers,
        body: JSON.stringify({ threadRootMessageId, until }),
      });
    const response = await snooze(root);
    expect(response.status).toBe(200);
    expect(await readJsonObj(response)).toEqual({
      threadRootMessageId: root,
      following: true,
      snoozedUntil: until,
    });
    expect((await snooze(root, ownerBHeaders())).status).toBe(403);
    const cursor = "afterCursor=" + String(nextCursor);
    const poll = async (extra = "") =>
      readJsonObj(
        await app.request("/v1/inbox?" + cursor + extra, {
          headers: memberAHeaders(),
        }),
      );
    expect(await poll()).toMatchObject({ items: [], nextCursor });
    expect(
      await readJsonObj(await wait(cursor + "&timeoutSeconds=0")),
    ).toMatchObject({ changed: false, nextCursor });
    expect(await poll("&snoozedOnly=true")).toMatchObject({
      items: [{ message: { id: root } }],
    });
    const reply = await send(convPublicAId, root);
    expect((await snooze(reply)).status).toBe(400);
    expect(
      await readJsonObj(await wait(cursor + "&timeoutSeconds=0")),
    ).toMatchObject({
      changed: true,
      items: [{ message: { id: root } }, { message: { id: reply } }],
    });
    expect(await poll("&snoozedOnly=true")).toMatchObject({ items: [] });
  });
  test("[control:mute-wait] poll and wait skip muted replies before limiting the page and keep direct mentions", async () => {
    const root = await send(convPublicAId);
    const { nextCursor } = await readJsonObj(await wait("timeoutSeconds=0"));
    const response = await app.request(
      "/v1/inbox/threads/" + root + "/follow",
      { method: "DELETE", headers: memberAHeaders() },
    );
    expect(response.status).toBe(200);
    const cursor = "afterCursor=" + String(nextCursor) + "&limit=1";
    await send(convPublicAId, root);
    expect(
      await readJsonObj(await wait(cursor + "&timeoutSeconds=0")),
    ).toMatchObject({ changed: false, nextCursor });
    const mention = await send(convPublicAId, root, ownerAHeaders(), [
      partMemberAId,
    ]);
    for (const result of [
      await wait(cursor + "&timeoutSeconds=0"),
      await app.request("/v1/inbox?" + cursor, { headers: memberAHeaders() }),
    ]) {
      expect(await readJsonObj(result)).toMatchObject({
        items: [{ message: { id: mention } }],
        hasMore: false,
      });
    }
  });
  test("[control:snooze-expiry] a quiet wait rechecks a snoozed item on expiry", async () => {
    const { nextCursor } = await readJsonObj(await wait("timeoutSeconds=0"));
    const root = await send(convPublicAId);
    const until = new Date(Date.now() + 3600000).toISOString();
    const response = await app.request("/v1/inbox/snooze", {
      method: "POST",
      headers: memberAHeaders(),
      body: JSON.stringify({ threadRootMessageId: root, until }),
    });
    expect(response.status).toBe(200);
    const thread = async (headers: HeadersInit) =>
      readJsonObj(
        await app.request(
          "/v1/messages/thread?conversationId=" +
            convPublicAId +
            "&threadRootMessageId=" +
            root,
          { headers },
        ),
      );
    expect((await thread(memberAHeaders())).threadPreference).toEqual({
      following: true,
      snoozedUntil: until,
    });
    expect((await thread(ownerAHeaders())).threadPreference).toEqual({
      following: true,
      snoozedUntil: null,
    });
    await admin`update public.thread_inbox_preferences set snoozed_until=clock_timestamp()+interval '300 milliseconds'
       where workspace_id=${wsAId} and participant_id=${partMemberAId} and thread_root_message_id=${root}`;
    const result = await readJsonObj(
      await wait("timeoutSeconds=3&afterCursor=" + String(nextCursor)),
    );
    expect(result).toMatchObject({
      changed: true,
      items: [{ message: { id: root } }],
    });
    expect((await thread(memberAHeaders())).threadPreference).toEqual({
      following: true,
      snoozedUntil: null,
    });
  });
  test("[control:wait-isolation] wait snapshots history, preserves filtered cursors and denies inaccessible conversations immediately", async () => {
    const first = await wait("timeoutSeconds=0", guestAHeaders());
    expect(first.status).toBe(200);
    const snapshot = await readJsonObj(first);
    expect(snapshot).toMatchObject({
      changed: false,
      timedOut: true,
      items: [],
      hasMore: false,
    });
    const after = String(snapshot.nextCursor);
    const root = await send(convPublicAId);
    const other = await send(convPublicAId);
    const child = await send(convPublicAId, root);
    await send(convPrivateAId);
    const filter =
      "&conversationId=" +
      convPublicAId.toUpperCase() +
      "&threadRootMessageId=" +
      root.toUpperCase();
    const probe = "timeoutSeconds=0&afterCursor=" + after;
    const page = await readJsonObj(
      await wait(probe + filter + "&limit=1", guestAHeaders()),
    );
    expect(page).toMatchObject({
      changed: true,
      timedOut: false,
      hasMore: true,
      items: [{ message: { id: root } }],
    });
    const reply = await readJsonObj(
      await wait(
        "timeoutSeconds=0&afterCursor=" + String(page.nextCursor) + filter,
        guestAHeaders(),
      ),
    );
    expect(reply).toMatchObject({
      hasMore: false,
      items: [{ message: { id: child } }],
    });
    expect(reply.nextCursor).toBe(
      Array.isArray(reply.items) && reply.items[0].inboxCursor,
    );
    const all = await readJsonObj(await wait(probe, guestAHeaders()));
    expect(all.items).toMatchObject([
      { message: { id: root } },
      { message: { id: other } },
      { message: { id: child } },
    ]);
    expect(
      await readJsonObj(
        await wait(
          probe +
            "&conversationId=" +
            convPublicAId +
            "&threadRootMessageId=" +
            randomUUID(),
          guestAHeaders(),
        ),
      ),
    ).toEqual({
      changed: false,
      timedOut: true,
      items: [],
      hasMore: false,
      nextCursor: after,
    });
    for (const query of [
      "threadRootMessageId=" + root,
      "limit=51",
      "timeoutSeconds=56",
      "timeoutSeconds=-1",
      "timeoutSeconds=1.1",
    ]) {
      expect((await wait(query)).status).toBe(400);
    }
    expect(
      await readJsonObj(
        await wait("conversationId=" + convPrivateAId, guestAHeaders()),
      ),
    ).toMatchObject({ error: { code: "CONVERSATION_UNAVAILABLE" } });
  });
  test("a filtered timeout leaves another visible conversation available", async () => {
    const snapshot = await readJsonObj(
      await wait("timeoutSeconds=0", ownerAHeaders()),
    );
    const probe = "timeoutSeconds=0&afterCursor=" + String(snapshot.nextCursor);
    const id = await send(convPrivateAId, undefined, agentAHeaders());
    expect(
      await readJsonObj(
        await wait(probe + "&conversationId=" + convPublicAId, ownerAHeaders()),
      ),
    ).toEqual(snapshot);
    expect(await readJsonObj(await wait(probe, ownerAHeaders()))).toMatchObject(
      { changed: true, items: [{ message: { id } }] },
    );
  });
  test("[control:reaction-inbox] polls and waits show the viewer's reactions without advancing the cursor", async () => {
    const snapshot = await readJsonObj(await wait("timeoutSeconds=0"));
    const id = await send(convPublicAId);
    const query = "afterCursor=" + String(snapshot.nextCursor);
    const react = await app.request("/v1/messages/" + id + "/reactions", {
      method: "POST",
      headers: memberAHeaders(),
      body: JSON.stringify({ reaction: "👀" }),
    });
    expect(react.status).toBe(200);
    const items = [
      {
        message: {
          id,
          reactions: [{ reaction: "👀", count: 1, reactedByMe: true }],
        },
      },
    ];
    const poll = await readJsonObj(
      await app.request("/v1/inbox?" + query, { headers: memberAHeaders() }),
    );
    expect(poll).toMatchObject({ items });
    expect(
      await readJsonObj(await wait(query + "&timeoutSeconds=0")),
    ).toMatchObject({ items, nextCursor: poll.nextCursor });
    const remove = await app.request(
      "/v1/messages/" + id + "/reactions?reaction=" + encodeURIComponent("👀"),
      { method: "DELETE", headers: memberAHeaders() },
    );
    expect(remove.status).toBe(200);
    expect(
      await readJsonObj(
        await wait(
          "afterCursor=" + String(poll.nextCursor) + "&timeoutSeconds=0",
        ),
      ),
    ).toMatchObject({ items: [], changed: false, nextCursor: poll.nextCursor });
  });
  test("a live label wait ignores self and wakes for another person replying on the matching root", async () => {
    const root = await send(convPublicAId);
    const response = await app.request("/v1/messages/" + root + "/labels", {
      method: "PUT",
      headers: ownerAHeaders(),
      body: JSON.stringify({ key: "invoice", value: "pending" }),
    });
    expect(response.status).toBe(200);
    const { nextCursor } = await readJsonObj(await wait("timeoutSeconds=0"));
    const pending = wait(
      "timeoutSeconds=3&label=invoice%3Dpending&afterCursor=" +
        String(nextCursor),
    );
    await subscribed(1);
    const inject = (m: string) =>
      broker.injectNotification(
        JSON.stringify({
          t: "message.created",
          w: wsAId,
          c: convPublicAId,
          r: root,
          m,
          s: "2",
        }),
      );
    inject(await send(convPublicAId, root, memberAHeaders()));
    const id = await send(convPublicAId, root);
    inject(id);
    expect(await readJsonObj(await pending)).toMatchObject({
      changed: true,
      items: [{ message: { id, labels: [] } }],
    });
  });
  test("[control:group-api] set, keep, move and clear a group without changing the channel address", async () => {
    const write = (body: object, method = "PATCH") =>
      app.request("/v1/channels", {
        headers: ownerAHeaders(),
        method,
        body: JSON.stringify(body),
      });
    const slug = "receipts";
    const created = await write(
      { slug, name: "Receipts", groupPath: " ops/billing " },
      "POST",
    );
    expect(created.status).toBe(201);
    const { conversationId } = await readJsonObj(created);
    for (const [body, groupPath] of [
      [{ name: "Invoices" }, "ops/billing"],
      [{ groupPath: "clients/acme" }, "clients/acme"],
      [{ groupPath: null }, null],
    ] as const) {
      expect(
        await readJsonObj(await write({ conversationId, ...body })),
      ).toMatchObject({ slug, groupPath });
    }
    for (const groupPath of [
      "",
      "ops//billing",
      "a/b/c/d",
      "A",
      "a".repeat(65),
    ]) {
      expect((await write({ conversationId, groupPath })).status).toBe(400);
    }
    for (const url of [
      "/v1/workspace-shell",
      "/v1/inbox",
      "/v1/inbox/wait",
      "/v1/messages/search?query=reply",
    ]) {
      expect(
        (
          await app.request(
            url + (url.includes("?") ? "&" : "?") + "groupPrefix=ops//",
            { headers: ownerAHeaders() },
          )
        ).status,
      ).toBe(400);
    }
  });
  test("[control:group-wait] only events inside the group wake a filtered reader", async () => {
    await admin`update public.channels set group_path=case when conversation_id=${convPrivateAId} then 'ops/billing' else 'ops-legacy' end where workspace_id=${wsAId} and conversation_id in (${convPrivateAId},${convPublicAId})`;
    const get = async (url: string) =>
      readJsonObj(await app.request(url, { headers: agentAHeaders() }));
    const prefix = "groupPrefix=ops%2F";
    const snapshot = await get("/v1/workspaces/shell?" + prefix);
    expect(snapshot).toMatchObject({
      channels: [{ conversationId: convPrivateAId, groupPath: "ops/billing" }],
      activeChannel: { conversationId: convPrivateAId },
      directMessages: [],
      discoverableChannels: [],
    });
    const { nextCursor } = await get(
      "/v1/inbox/wait?timeoutSeconds=0&" + prefix,
    );
    const filter = prefix + "&afterCursor=" + String(nextCursor);
    const ready = Promise.withResolvers<void>();
    let checks = 0;
    afterCheck = async () => {
      checks++;
      ready.resolve();
    };
    try {
      const pending = wait("timeoutSeconds=3&" + filter, agentAHeaders());
      await ready.promise;
      const inject = (c: string, m: string) =>
        broker.injectNotification(
          JSON.stringify({ t: "message.created", w: wsAId, c, m, s: "1" }),
        );
      const wrong = await send(convPublicAId);
      const dm = await send(convDmAId);
      const id = await send(convPrivateAId);
      const checked = Promise.withResolvers<void>();
      let candidates = 0;
      afterGroupCheck = (count) => {
        candidates += count;
        if (candidates === 2) checked.resolve();
      };
      inject(convPublicAId, wrong);
      inject(convDmAId, dm);
      await checked.promise;
      expect(checks).toBe(1);
      for (const revoked of [true, false]) {
        await admin`update public.conversation_members set revoked_at=case when ${revoked} then now() else null end where conversation_id=${convPublicAId} and participant_id=${partAgentAId}`;
        const membership = Promise.withResolvers<void>();
        afterGroupCheck = () => membership.resolve();
        broker.injectNotification(
          JSON.stringify({
            t: "membership.changed",
            w: wsAId,
            c: convPublicAId,
            p: partAgentAId,
          }),
        );
        await Promise.race([membership.promise, pending]);
        expect(checks).toBe(1);
        expect(observers.size).toBe(1);
      }
      inject(convPrivateAId, id);
      expect(await readJsonObj(await pending)).toMatchObject({
        changed: true,
        items: [{ message: { id } }],
      });
      expect(checks).toBe(2);
      expect(await get("/v1/inbox?" + filter)).toMatchObject({
        items: [{ message: { id } }],
      });
      const search = JSON.stringify(
        await get("/v1/messages/search?query=reply&" + prefix),
      );
      expect(search).toContain(id);
      expect(search).not.toContain(wrong);
      expect(search).not.toContain(dm);
    } finally {
      afterGroupCheck = undefined;
      afterCheck = undefined;
    }
  });
  test.each(["ops/billing", "ops-legacy"])(
    "[control:group-wait-membership] revocation ends the wait for a channel that started in %s",
    async (initialGroup) => {
      await admin`update public.channels set group_path=${initialGroup} where conversation_id=${convPrivateAId}`;
      const ready = Promise.withResolvers<void>();
      let reads = 0;
      afterCheck = async () => {
        reads++;
        ready.resolve();
      };
      try {
        const pending = wait(
          "groupPrefix=ops&timeoutSeconds=2",
          agentAHeaders(),
        );
        await ready.promise;
        if (initialGroup === "ops-legacy") {
          const checked = Promise.withResolvers<void>();
          afterGroupCheck = () => checked.resolve();
          await admin`update public.channels set group_path='ops/billing' where conversation_id=${convPrivateAId}`;
          broker.injectNotification(
            JSON.stringify({
              t: "channel.updated",
              w: wsAId,
              c: convPrivateAId,
            }),
          );
          await Promise.race([checked.promise, pending]);
        }
        await admin`update public.conversation_members set revoked_at=now() where conversation_id=${convPrivateAId} and participant_id=${partAgentAId}`;
        broker.injectNotification(
          JSON.stringify({
            t: "membership.changed",
            w: wsAId,
            c: convPrivateAId,
            p: partAgentAId,
          }),
        );
        const response = await pending;
        expect(response.status).toBe(403);
        expect(await readJsonObj(response)).toMatchObject({
          error: {
            code: "FORBIDDEN",
            message: "Access changed. Check your access before waiting again.",
          },
        });
        expect(reads).toBe(1);
        expect(observers.size).toBe(0);
      } finally {
        afterCheck = undefined;
        afterGroupCheck = undefined;
        await admin`update public.conversation_members set revoked_at=null where conversation_id=${convPrivateAId} and participant_id=${partAgentAId}`;
      }
    },
  );
  test("[control:wait-live] wait wakes on committed replies, ignores self and catches up after reconnect", async () => {
    const { nextCursor } = await readJsonObj(await wait("timeoutSeconds=0"));
    const query = "timeoutSeconds=3&afterCursor=" + String(nextCursor);
    const pending = wait(query);
    await subscribed(1);
    const inject = (m: string) =>
      broker.injectNotification(
        JSON.stringify({
          t: "message.created",
          w: wsAId,
          c: convPublicAId,
          m,
          s: "1",
        }),
      );
    inject(await send(convPublicAId, undefined, memberAHeaders()));
    const id = await send(convPublicAId);
    inject(id);
    const page = await readJsonObj(await pending);
    expect(page).toMatchObject({ changed: true, items: [{ message: { id } }] });
    const reconnect = wait(
      "timeoutSeconds=3&afterCursor=" + String(page.nextCursor),
    );
    await subscribed(1);
    const missed = await send(convPublicAId);
    for (const observer of observers) observer.onListen?.({ reconnect: true });
    expect(await readJsonObj(await reconnect)).toMatchObject({
      changed: true,
      items: [{ message: { id: missed } }],
    });
    expect(observers.size).toBe(0);
  });
  test("[control:wait-cap] wait returns on timeout and releases all five slots on disconnect", async () => {
    expect(await readJsonObj(await wait("timeoutSeconds=1"))).toMatchObject({
      changed: false,
      timedOut: true,
    });
    const controller = new AbortController();
    const requests = Array.from({ length: 5 }, () =>
      wait("timeoutSeconds=5", memberAHeaders(), controller.signal),
    );
    try {
      await subscribed(5);
      expect((await wait("timeoutSeconds=1")).status).toBe(429);
    } finally {
      controller.abort();
      await Promise.all(requests);
    }
    expect(observers.size).toBe(0);
    expect((await wait("timeoutSeconds=0")).status).toBe(200);
  });
  test("[control:wait-race] a burst while the snapshot returns schedules just one more read", async () => {
    const snapshot = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    let checks = 0;
    afterCheck = async () => {
      checks++;
      snapshot.resolve();
      await resume.promise;
    };
    try {
      const pending = wait("timeoutSeconds=3");
      await snapshot.promise;
      expect(observers.size).toBe(1);
      const id = await send(convPublicAId);
      for (let i = 0; i < 20; i++)
        broker.injectNotification(
          JSON.stringify({
            t: "message.created",
            w: wsAId,
            c: convPublicAId,
            m: id,
            s: "1",
          }),
        );
      resume.resolve();
      expect(await readJsonObj(await pending)).toMatchObject({
        changed: true,
        items: [{ message: { id } }],
      });
      expect(checks).toBe(2);
    } finally {
      resume.resolve();
      afterCheck = undefined;
    }
  });
  test("[control:wait-credential] a revoked guest credential ends an unfiltered wait", async () => {
    const pending = wait("timeoutSeconds=4", guestAHeaders());
    await subscribed(1);
    await admin`update private.credentials set revoked_at=now() where id=${credGuestAId}`;
    broker.injectNotification(
      JSON.stringify({
        t: "auth.credential",
        w: wsAId,
        p: partGuestAId,
        k: credGuestAId,
      }),
    );
    expect((await pending).status).toBe(403);
    expect(observers.size).toBe(0);
  });
  test("[control:wait-membership] membership loss ends a wait during a quiet period", async () => {
    const pending = wait("conversationId=" + convPublicAId);
    const wholeInbox = wait("timeoutSeconds=2");
    await subscribed(2);
    await admin`update public.conversation_members set revoked_at=now() where workspace_id=${wsAId} and conversation_id=${convPublicAId} and participant_id=${partMemberAId}`;
    broker.injectNotification(
      JSON.stringify({
        t: "membership.changed",
        w: wsAId,
        c: convPublicAId,
        p: partMemberAId,
      }),
    );
    expect((await pending).status).toBe(404);
    expect((await wholeInbox).status).toBe(403);
    expect(observers.size).toBe(0);
  });
  test("[control:wait-listen] PostgreSQL wakes an idle wait without an injected notification", async () => {
    expect((await broker.start()).ok).toBe(true);
    const ready = Promise.withResolvers<void>();
    afterCheck = async () => {
      ready.resolve();
    };
    try {
      const pending = wait("timeoutSeconds=25", ownerAHeaders());
      await ready.promise;
      const id = await send(convPrivateAId, undefined, agentAHeaders());
      expect(await readJsonObj(await pending)).toMatchObject({
        changed: true,
        items: [{ message: { id } }],
      });
    } finally {
      afterCheck = undefined;
    }
  });
  test("[control:wait-shutdown] broker shutdown ends a wait and removes its observer", async () => {
    const pending = wait("timeoutSeconds=4", agentAHeaders());
    await subscribed(1);
    await broker.shutdown();
    expect((await pending).status).toBe(503);
    expect(observers.size).toBe(0);
  });
});
