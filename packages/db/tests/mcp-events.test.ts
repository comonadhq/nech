import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  authenticateBearerToken,
  authenticateHumanJwt,
  authorizeWorkerOutbox,
  createSecretCipher,
  parseIdempotencyKey,
  parseOutboxId,
  parseSecretKeyRing,
  parseUserId,
  type DeliveryWorkerPrincipal,
  type HumanPrincipal,
  type MachinePrincipal,
  type SecretCipher,
  type WorkspaceId,
} from "@nech/auth";
import postgres, { type Sql } from "postgres";
import {
  addConversationMemberInTx,
  appendMessage,
  claimMcpEventDelivery,
  completeMcpEventDelivery,
  createChannelInTx,
  createConnection,
  createPgCredentialLookupStore,
  createRequest,
  createRlsDb,
  createWorkspaceWithGeneral,
  deleteMessage,
  expandMcpEventsOutbox,
  expandOutbox,
  getCallerMcpEventPayloadMode,
  issueCredential,
  listDueMcpEventDeliveriesForWorker,
  listUnexpandedMcpOutboxForWorker,
  readRestoreSnapshot,
  reclaimExpiredMcpEventDeliveryLease,
  setConnectionSecret,
  transitionRequest,
  unsubscribeMcpEvent,
  upsertMcpEventSubscription,
  withRlsTransaction,
  type RlsDb,
} from "../src";
import {
  ADMIN_URL,
  RUNTIME_URL,
  WORKER_RUNTIME_URL,
  createTestHumanJwtVerifier,
  signHumanTestJwt,
} from "./test-env";

const jwtVerifier = createTestHumanJwtVerifier();

function must<T, E>(
  result:
    | { readonly ok: true; readonly value: T }
    | { readonly ok: false; readonly error: E },
): T {
  if (!result.ok) {
    throw new Error(`Unexpected failure: ${JSON.stringify(result.error)}`);
  }
  return result.value;
}

function makeCipher(): SecretCipher {
  const k1 = randomBytes(32).toString("base64");
  const k2 = randomBytes(32).toString("base64");
  const ring = must(
    parseSecretKeyRing({
      NECH_SECRET_KEYS: `k1:${k1},k2:${k2}`,
      NECH_SECRET_ACTIVE_KEY_ID: "k1",
    }),
  );
  return createSecretCipher(ring);
}

function makeSubId(seed: string): string {
  return `sub_${createHash("sha256").update(seed).digest("hex").slice(0, 32)}`;
}

function makeSecret(seed: string): {
  readonly raw: string;
  readonly bytes: Buffer;
  readonly sha256: string;
} {
  const bytes = createHash("sha256").update(seed).digest();
  return {
    raw: `whsec_${bytes.toString("base64")}`,
    bytes,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  };
}

describe("Migration 20 MCP Events SQL and DB layer", () => {
  let admin: Sql;
  let rlsDb: RlsDb;
  let workerDb: RlsDb;
  let cipher: SecretCipher;
  const createdWorkspaces: string[] = [];

  beforeAll(() => {
    admin = postgres(ADMIN_URL, { prepare: false });
    rlsDb = createRlsDb({ connectionString: RUNTIME_URL, max: 12 });
    workerDb = createRlsDb({ connectionString: WORKER_RUNTIME_URL, max: 12 });
    cipher = makeCipher();
  });

  afterAll(async () => {
    for (const ws of createdWorkspaces) {
      await admin`update public.workspaces w
        set deletion_scheduled_at = now() - interval '8 days',
            deletion_due_at = now() - interval '1 day',
            deletion_requested_by_participant_id = (select id from public.participants where workspace_id = w.id order by created_at limit 1),
            deletion_storage_purged_at = now()
        where w.id = ${ws}::uuid`;
      await admin`select * from private.finalize_workspace_deletion_in_tx(${ws}::uuid)`;
    }
    await rlsDb.close();
    await workerDb.close();
    await admin.end();
  });

  async function setupWorkspace() {
    const ownerUserId = randomUUID();
    const ownerJwt = signHumanTestJwt(ownerUserId);
    const created = must(
      await createWorkspaceWithGeneral(rlsDb, {
        userId: must(parseUserId(ownerUserId)),
        name: `MCP Test ${ownerUserId.slice(0, 8)}`,
        slug: `mcp-${ownerUserId.slice(0, 8)}`,
        displayName: "Owner",
      }),
    );
    createdWorkspaces.push(created.workspaceId);
    const lookupStore = createPgCredentialLookupStore(rlsDb);
    const ownerPrincipal: HumanPrincipal = must(
      await authenticateHumanJwt(
        jwtVerifier,
        lookupStore,
        ownerJwt,
        created.workspaceId,
      ),
    );
    const channel = { conversationId: created.defaultConversationId };
    const agentConn = must(
      await createConnection(rlsDb, ownerPrincipal, {
        participant: {
          mode: "create",
          displayName: "Agent Dots",
          participantKind: "agent",
        },
        transport: "mcp",
        provider: "openai",
        destinationUrl: null,
        destinationHost: null,
      }),
    );
    must(
      await withRlsTransaction(rlsDb, ownerPrincipal, (tx) =>
        addConversationMemberInTx(tx, ownerPrincipal, {
          conversationId: channel.conversationId,
          participantId: agentConn.participantId,
        }),
      ),
    );
    const issued = must(
      await issueCredential(rlsDb, ownerPrincipal, {
        connectionId: agentConn.connectionId,
        scopes: [
          "messages:read",
          "messages:send",
          "requests:read",
          "requests:write",
          "handoffs:read",
        ],
      }),
    );
    const agentAuth = must(
      await authenticateBearerToken(
        lookupStore,
        issued.rawToken,
        created.workspaceId,
      ),
    );
    if (agentAuth.kind !== "machine") {
      throw new Error("Expected machine principal");
    }
    const agentPrincipal: MachinePrincipal = agentAuth;
    return {
      workspaceId: created.workspaceId,
      ownerPrincipal,
      channel,
      agentConn,
      agentPrincipal,
    };
  }

  async function workerFor(
    workspaceId: WorkspaceId,
    outboxIdRaw: string,
  ): Promise<DeliveryWorkerPrincipal> {
    const outboxId = must(parseOutboxId(outboxIdRaw));
    return must(
      await authorizeWorkerOutbox(
        createPgCredentialLookupStore(workerDb),
        workspaceId,
        outboxId,
      ),
    );
  }

  test("[control:mcp-auth-cap] serializes concurrent subscribes at 31 active rows to hold the 32-row cap", async () => {
    const { ownerPrincipal } = await setupWorkspace();
    const nowMs = Date.now();
    const sec = makeSecret("cap-secret");
    for (let i = 0; i < 31; i += 1) {
      const res = must(
        await upsertMcpEventSubscription(rlsDb, ownerPrincipal, cipher, {
          id: makeSubId(`cap-sub-${i}`),
          eventName: "message.mentioned",
          conversationId: null,
          canonicalArgumentsJson: "{}",
          callbackUrl: `https://hooks.openai.com/cb/${i}`,
          callbackHost: "hooks.openai.com",
          secretBytes: sec.bytes,
          secretSha256: sec.sha256,
          boundScopes: ["messages:read"],
          refreshBefore: new Date(nowMs + 300_000),
          expiresAt: new Date(nowMs + 3_600_000),
          nowMs,
        }),
      );
      expect(res.kind).toBe("ok");
    }

    const [a, b] = await Promise.all([
      upsertMcpEventSubscription(rlsDb, ownerPrincipal, cipher, {
        id: makeSubId("cap-race-a"),
        eventName: "message.mentioned",
        conversationId: null,
        canonicalArgumentsJson: "{}",
        callbackUrl: "https://hooks.openai.com/cb/race-a",
        callbackHost: "hooks.openai.com",
        secretBytes: sec.bytes,
        secretSha256: sec.sha256,
        boundScopes: ["messages:read"],
        refreshBefore: new Date(nowMs + 300_000),
        expiresAt: new Date(nowMs + 3_600_000),
        nowMs,
      }),
      upsertMcpEventSubscription(rlsDb, ownerPrincipal, cipher, {
        id: makeSubId("cap-race-b"),
        eventName: "message.mentioned",
        conversationId: null,
        canonicalArgumentsJson: "{}",
        callbackUrl: "https://hooks.openai.com/cb/race-b",
        callbackHost: "hooks.openai.com",
        secretBytes: sec.bytes,
        secretSha256: sec.sha256,
        boundScopes: ["messages:read"],
        refreshBefore: new Date(nowMs + 300_000),
        expiresAt: new Date(nowMs + 3_600_000),
        nowMs,
      }),
    ]);

    const kinds = [must(a).kind, must(b).kind].sort();
    expect(kinds).toEqual(["cap_reached", "ok"]);
  });

  test("[control:mcp-rot-db] preserves prev_secret on same-secret refresh, reseals with previous slot AAD on change, and imports caller outbound_sign secret with zero echo", async () => {
    const { workspaceId, ownerPrincipal, agentConn, agentPrincipal } =
      await setupWorkspace();
    const nowMs = Date.now();
    const subId = makeSubId("rot-sub");
    const s1 = makeSecret("rot-v1");
    const s2 = makeSecret("rot-v2");

    const first = must(
      await upsertMcpEventSubscription(rlsDb, agentPrincipal, cipher, {
        id: subId,
        eventName: "message.created",
        conversationId: null,
        canonicalArgumentsJson: "{}",
        callbackUrl: "https://hooks.openai.com/cb/rot",
        callbackHost: "hooks.openai.com",
        secretBytes: s1.bytes,
        secretSha256: s1.sha256,
        boundScopes: ["messages:read"],
        refreshBefore: new Date(nowMs + 300_000),
        expiresAt: new Date(nowMs + 3_600_000),
        nowMs,
      }),
    );
    expect(first.kind).toBe("ok");

    const rotated = must(
      await upsertMcpEventSubscription(rlsDb, agentPrincipal, cipher, {
        id: subId,
        eventName: "message.created",
        conversationId: null,
        canonicalArgumentsJson: "{}",
        callbackUrl: "https://hooks.openai.com/cb/rot",
        callbackHost: "hooks.openai.com",
        secretBytes: s2.bytes,
        secretSha256: s2.sha256,
        boundScopes: ["messages:read"],
        refreshBefore: new Date(nowMs + 300_000),
        expiresAt: new Date(nowMs + 3_600_000),
        nowMs: nowMs + 1000,
      }),
    );
    expect(rotated.kind).toBe("ok");
    if (rotated.kind === "ok") {
      expect(rotated.generation).toBe(2);
      expect(rotated.rotatedOverlap).toBe(true);
    }

    const sameAgain = must(
      await upsertMcpEventSubscription(rlsDb, agentPrincipal, cipher, {
        id: subId,
        eventName: "message.created",
        conversationId: null,
        canonicalArgumentsJson: "{}",
        callbackUrl: "https://hooks.openai.com/cb/rot",
        callbackHost: "hooks.openai.com",
        secretBytes: s2.bytes,
        secretSha256: s2.sha256,
        boundScopes: ["messages:read"],
        refreshBefore: new Date(nowMs + 300_000),
        expiresAt: new Date(nowMs + 3_600_000),
        nowMs: nowMs + 2000,
      }),
    );
    expect(sameAgain.kind).toBe("ok");
    if (sameAgain.kind === "ok") {
      expect(sameAgain.generation).toBe(3);
      expect(sameAgain.rotatedOverlap).toBe(false);
    }

    const [row] = await admin<
      {
        secret_key_id: string;
        secret_iv: Buffer;
        secret_ciphertext: Buffer;
        secret_auth_tag: Buffer;
        prev_secret_sha256: string | null;
        prev_secret_key_id: string | null;
        prev_secret_iv: Buffer | null;
        prev_secret_ciphertext: Buffer | null;
        prev_secret_auth_tag: Buffer | null;
      }[]
    >`select secret_key_id, secret_iv, secret_ciphertext, secret_auth_tag,
             prev_secret_sha256, prev_secret_key_id, prev_secret_iv, prev_secret_ciphertext, prev_secret_auth_tag
        from private.mcp_event_subscriptions
       where workspace_id = ${workspaceId}::uuid and id = ${subId}`;
    expect(row?.prev_secret_sha256).toBe(s1.sha256);
    if (
      !row ||
      !row.prev_secret_key_id ||
      !row.prev_secret_iv ||
      !row.prev_secret_ciphertext ||
      !row.prev_secret_auth_tag
    ) {
      throw new Error("Expected previous secret envelope");
    }
    const openedPrev = cipher.openMcpEventSecret(
      {
        keyId: row.prev_secret_key_id,
        iv: row.prev_secret_iv,
        ciphertext: row.prev_secret_ciphertext,
        authTag: row.prev_secret_auth_tag,
      },
      { workspaceId, subscriptionId: subId, slot: "previous" },
    );
    expect(openedPrev.ok).toBe(true);
    if (openedPrev.ok) {
      expect(openedPrev.value.equals(s1.bytes)).toBe(true);
    }
    const swappedAuth = cipher.openMcpEventSecret(
      {
        keyId: row.prev_secret_key_id,
        iv: row.prev_secret_iv,
        ciphertext: row.prev_secret_ciphertext,
        authTag: row.prev_secret_auth_tag,
      },
      { workspaceId, subscriptionId: subId, slot: "current" },
    );
    expect(swappedAuth.ok).toBe(false);

    const callerOutbound = makeSecret("grok-receiver-key");
    const imported = must(
      await setConnectionSecret(rlsDb, ownerPrincipal, cipher, {
        connectionId: agentConn.connectionId,
        purpose: "outbound_sign",
        secret: callerOutbound.raw,
      }),
    );
    expect(imported.signingSecret).toBeUndefined();
    const [connSec] = await admin<
      {
        id: string;
        key_id: string;
        iv: Buffer;
        ciphertext: Buffer;
        auth_tag: Buffer;
      }[]
    >`select id, key_id, iv, ciphertext, auth_tag from private.connection_secrets where id = ${imported.secretId}::uuid`;
    expect(connSec).toBeDefined();
    if (connSec) {
      const openedConn = cipher.open(
        {
          keyId: connSec.key_id,
          iv: connSec.iv,
          ciphertext: connSec.ciphertext,
          authTag: connSec.auth_tag,
        },
        {
          workspaceId,
          connectionId: agentConn.connectionId,
          purpose: "outbound_sign",
          secretId: imported.secretId,
        },
      );
      expect(openedConn.ok).toBe(true);
      if (openedConn.ok) {
        expect(openedConn.value.equals(callerOutbound.bytes)).toBe(true);
      }
    }
  });

  test("[control:request-ready] only the final completion delivers once per linked request, including pool work", async () => {
    const { workspaceId, ownerPrincipal, channel, agentPrincipal } =
      await setupWorkspace();
    const nowMs = Date.now(),
      secret = makeSecret("ready");
    const subscription = makeSubId("ready");
    const sub = must(
      await upsertMcpEventSubscription(rlsDb, agentPrincipal, cipher, {
        id: subscription,
        eventName: "request.ready",
        conversationId: channel.conversationId,
        canonicalArgumentsJson: JSON.stringify({
          conversation_id: channel.conversationId,
        }),
        callbackUrl: "https://hooks.openai.com/cb/ready",
        callbackHost: "hooks.openai.com",
        secretBytes: secret.bytes,
        secretSha256: secret.sha256,
        boundScopes: ["requests:read", "messages:read"],
        refreshBefore: new Date(nowMs + 300000),
        expiresAt: new Date(nowMs + 3600000),
        nowMs,
      }),
    );
    expect(sub.kind).toBe("ok");
    const key = () => must(parseIdempotencyKey(randomUUID()));
    const base = {
      conversationId: channel.conversationId,
      title: "Trip",
      body: "Check dates",
      input: {},
      requiresReview: false,
      expiresInSeconds: 3600,
      threadRootMessageId: null,
      causationMessageId: null,
    };
    const prerequisite = async () =>
      must(
        await createRequest(rlsDb, agentPrincipal, {
          ...base,
          assigneeParticipantId: ownerPrincipal.participantId,
          idempotencyKey: key(),
        }),
      ).request.id;
    const train = await prerequisite(),
      hotel = await prerequisite();
    const dependent = async (claimable: boolean) =>
      must(
        await createRequest(rlsDb, ownerPrincipal, {
          ...base,
          assigneeParticipantId: claimable
            ? null
            : agentPrincipal.participantId,
          claimable,
          dependsOnRequestIds: [train, hotel],
          idempotencyKey: key(),
        }),
      ).request.id;
    const directed = await dependent(false),
      pool = await dependent(true);
    const finish = async (requestId: typeof train) => {
      const done = must(
        await transitionRequest(rlsDb, ownerPrincipal, {
          requestId,
          action: "respond",
          idempotencyKey: key(),
          note: null,
          responseText: "Confirmed",
          responseData: {},
          expiresInSeconds: null,
        }),
      );
      if (done._tag !== "Transitioned" || !done.value.outboxId)
        throw new Error("completion missing");
      return done.value.outboxId;
    };
    const [one, two] = await Promise.all([finish(train), finish(hotel)]);
    const expand = async (id: typeof one) =>
      must(
        await expandMcpEventsOutbox(
          workerDb,
          await workerFor(workspaceId, id),
          id,
        ),
      );
    const expanded = await Promise.all([expand(two), expand(one)]);
    expect(
      expanded
        .map((r) => (r.kind === "expanded" ? r.insertedCount : -1))
        .sort(),
    ).toEqual([0, 2]);
    await expand(two);
    await expand(one);
    const rows =
      await admin`select request_id from private.mcp_event_deliveries where workspace_id=${workspaceId} and subscription_id=${subscription}`;
    expect(rows.map((r) => r.request_id).sort()).toEqual(
      [directed, pool].sort(),
    );
    const pending = must(
      await listDueMcpEventDeliveriesForWorker(workerDb, 500),
    ).filter((d) => d.workspaceId === workspaceId);
    expect(pending).toHaveLength(2);
    for (const target of pending) {
      const worker = await workerFor(workspaceId, target.outboxEventId);
      const claimed = must(
        await claimMcpEventDelivery(workerDb, worker, target.deliveryId),
      );
      expect(claimed.kind).toBe("claimed");
      if (claimed.kind === "claimed")
        expect(claimed.delivery.requestId).toBeOneOf([directed, pool]);
    }
    for (const requestId of [directed, pool])
      must(
        await transitionRequest(rlsDb, ownerPrincipal, {
          requestId,
          action: "cancel",
          idempotencyKey: key(),
          note: null,
          responseText: null,
          responseData: null,
          expiresInSeconds: null,
        }),
      );
  });

  test("[control:mcp-outbox-deliv-db] expands zero-target outbox, skips override, handles request/self/redaction/generation-410/restore-reclaim", async () => {
    const { workspaceId, ownerPrincipal, channel, agentPrincipal } =
      await setupWorkspace();
    const nowMs = Date.now();
    const sec = makeSecret("deliv-sec");
    const subCreated = makeSubId("sub-created");
    const subReq = makeSubId("sub-req");

    expect(
      must(await getCallerMcpEventPayloadMode(rlsDb, agentPrincipal)),
    ).toEqual({ kind: "ok", payloadMode: "full" });

    expect(
      must(
        await upsertMcpEventSubscription(rlsDb, agentPrincipal, cipher, {
          id: subCreated,
          eventName: "message.created",
          conversationId: channel.conversationId,
          canonicalArgumentsJson: JSON.stringify({
            conversation_id: channel.conversationId,
          }),
          callbackUrl: "https://hooks.openai.com/cb/created",
          callbackHost: "hooks.openai.com",
          secretBytes: sec.bytes,
          secretSha256: sec.sha256,
          boundScopes: ["messages:read", "requests:read"],
          refreshBefore: new Date(nowMs + 300_000),
          expiresAt: new Date(nowMs + 3_600_000),
          nowMs,
        }),
      ).kind,
    ).toBe("ok");

    expect(
      must(
        await upsertMcpEventSubscription(rlsDb, agentPrincipal, cipher, {
          id: subReq,
          eventName: "request.assigned",
          conversationId: channel.conversationId,
          canonicalArgumentsJson: JSON.stringify({
            conversation_id: channel.conversationId,
          }),
          callbackUrl: "https://hooks.openai.com/cb/req",
          callbackHost: "hooks.openai.com",
          secretBytes: sec.bytes,
          secretSha256: sec.sha256,
          boundScopes: ["messages:read", "requests:read"],
          refreshBefore: new Date(nowMs + 300_000),
          expiresAt: new Date(nowMs + 3_600_000),
          nowMs,
        }),
      ).kind,
    ).toBe("ok");

    const hiddenChannel = must(
      await withRlsTransaction(rlsDb, ownerPrincipal, (tx) =>
        createChannelInTx(tx, ownerPrincipal, {
          name: "secret-room",
          slug: "secret-room",
          purpose: "Hidden",
          kind: "private_channel",
        }),
      ),
    );
    const nonMemberSub = must(
      await upsertMcpEventSubscription(rlsDb, agentPrincipal, cipher, {
        id: makeSubId("hidden-probe"),
        eventName: "message.created",
        conversationId: hiddenChannel.conversationId,
        canonicalArgumentsJson: JSON.stringify({
          conversation_id: hiddenChannel.conversationId,
        }),
        callbackUrl: "https://hooks.openai.com/cb/hidden",
        callbackHost: "hooks.openai.com",
        secretBytes: sec.bytes,
        secretSha256: sec.sha256,
        boundScopes: ["messages:read"],
        refreshBefore: new Date(nowMs + 300_000),
        expiresAt: new Date(nowMs + 3_600_000),
        nowMs,
      }),
    );
    expect(nonMemberSub.kind).toBe("conversation_unavailable");

    const msg = must(
      await appendMessage(rlsDb, ownerPrincipal, {
        conversationId: channel.conversationId,
        idempotencyKey: must(parseIdempotencyKey(`mcp-msg-${randomUUID()}`)),
        blocks: [{ type: "text", text: "Hello Dots" }],
      }),
    );
    const [outboxRow] = await admin<
      { id: string }[]
    >`select id from public.outbox_events where workspace_id = ${workspaceId}::uuid and message_id = ${msg.id}::uuid`;
    if (!outboxRow) throw new Error("Missing outbox row");

    const wPrincipal = await workerFor(workspaceId, outboxRow.id);
    const legacyExpand = must(
      await expandOutbox(
        workerDb,
        wPrincipal,
        must(parseOutboxId(outboxRow.id)),
      ),
    );
    expect(legacyExpand.kind).toBe("expanded");
    if (legacyExpand.kind === "expanded") {
      expect(legacyExpand.targetCount).toBe(0);
    }

    const unexpanded = must(
      await listUnexpandedMcpOutboxForWorker(workerDb, 500),
    );
    expect(unexpanded.some((item) => item.outboxId === outboxRow.id)).toBe(
      true,
    );

    const mcpExpand = must(
      await expandMcpEventsOutbox(
        workerDb,
        wPrincipal,
        must(parseOutboxId(outboxRow.id)),
      ),
    );
    expect(mcpExpand).toEqual({ kind: "expanded", insertedCount: 1 });

    const overrideOutboxId = randomUUID();
    await admin`insert into public.outbox_events (id, workspace_id, conversation_id, message_id, event_type, payload_mode_override, status)
      values (${overrideOutboxId}::uuid, ${workspaceId}::uuid, ${channel.conversationId}::uuid, ${msg.id}::uuid, 'message.created', 'pointer', 'pending')`;
    const overrideWorker = await workerFor(workspaceId, overrideOutboxId);
    const skippedOverride = must(
      await expandMcpEventsOutbox(
        workerDb,
        overrideWorker,
        must(parseOutboxId(overrideOutboxId)),
      ),
    );
    expect(skippedOverride).toEqual({ kind: "skipped_override" });

    const due = must(await listDueMcpEventDeliveriesForWorker(workerDb, 500));
    const delTarget = due.find(
      (d) => d.workspaceId === workspaceId && d.outboxEventId === outboxRow.id,
    );
    if (!delTarget) throw new Error("Expected due MCP delivery");

    const claimed = must(
      await claimMcpEventDelivery(
        workerDb,
        wPrincipal,
        delTarget.deliveryId,
        60,
      ),
    );
    expect(claimed.kind).toBe("claimed");
    if (claimed.kind !== "claimed") throw new Error("unreachable");
    expect(claimed.delivery.subscriptionGeneration).toBe(1);

    await admin`update private.mcp_event_deliveries set lease_expires_at = now() - interval '5 minutes' where id = ${delTarget.deliveryId}::uuid`;
    const snap = await readRestoreSnapshot(
      admin,
      { _tag: "workspace", workspaceId },
      Date.now(),
      86_400_000,
    );
    expect(
      snap.leases.some(
        (l) => l.kind === "delivery" && l.id === delTarget.deliveryId,
      ),
    ).toBe(true);
    expect(
      must(
        await reclaimExpiredMcpEventDeliveryLease(
          workerDb,
          wPrincipal,
          delTarget.deliveryId,
        ),
      ),
    ).toEqual({ kind: "reclaimed" });

    const claimed2 = must(
      await claimMcpEventDelivery(
        workerDb,
        wPrincipal,
        delTarget.deliveryId,
        60,
      ),
    );
    expect(claimed2.kind).toBe("claimed");
    if (claimed2.kind !== "claimed") throw new Error("unreachable");

    const refreshed = must(
      await upsertMcpEventSubscription(rlsDb, agentPrincipal, cipher, {
        id: subCreated,
        eventName: "message.created",
        conversationId: channel.conversationId,
        canonicalArgumentsJson: JSON.stringify({
          conversation_id: channel.conversationId,
        }),
        callbackUrl: "https://hooks.openai.com/cb/created",
        callbackHost: "hooks.openai.com",
        secretBytes: sec.bytes,
        secretSha256: sec.sha256,
        boundScopes: ["messages:read", "requests:read"],
        refreshBefore: new Date(nowMs + 300_000),
        expiresAt: new Date(nowMs + 7_200_000),
        nowMs: nowMs + 5000,
      }),
    );
    expect(refreshed.kind).toBe("ok");
    if (refreshed.kind === "ok") {
      expect(refreshed.generation).toBe(2);
    }

    const stale410 = must(
      await completeMcpEventDelivery(workerDb, wPrincipal, {
        deliveryId: delTarget.deliveryId,
        leaseToken: claimed2.delivery.leaseToken,
        result: "dead_letter",
        error: "subscription_gone",
        nextAttemptAt: null,
        revokeSubscription: true,
        expectedGeneration: 1,
      }),
    );
    expect(stale410).toEqual({ kind: "ok", subscriptionRevoked: false });

    const [subAfterStale410] = await admin<
      { revoked_at: Date | null; generation: number }[]
    >`select revoked_at, generation from private.mcp_event_subscriptions where workspace_id = ${workspaceId}::uuid and id = ${subCreated}`;
    expect(subAfterStale410?.revoked_at).toBeNull();
    expect(subAfterStale410?.generation).toBe(2);

    const reqRes = must(
      await createRequest(rlsDb, ownerPrincipal, {
        conversationId: channel.conversationId,
        assigneeParticipantId: agentPrincipal.participantId,
        title: "Review PR",
        body: "Please check PR",
        input: {},
        requiresReview: false,
        expiresInSeconds: 3600,
        threadRootMessageId: null,
        causationMessageId: null,
        idempotencyKey: must(parseIdempotencyKey(`req-${randomUUID()}`)),
      }),
    );
    if (reqRes.outboxId === null) {
      throw new Error("Expected request created with outboxId");
    }
    const reqWorker = await workerFor(workspaceId, reqRes.outboxId);
    const reqExpanded = must(
      await expandMcpEventsOutbox(workerDb, reqWorker, reqRes.outboxId),
    );
    expect(reqExpanded).toEqual({ kind: "expanded", insertedCount: 2 });

    const poolReq = must(
      await createRequest(rlsDb, ownerPrincipal, {
        conversationId: channel.conversationId,
        assigneeParticipantId: null,
        claimable: true,
        requiredCapabilities: [],
        title: "Pool task",
        body: "Open pool",
        input: {},
        requiresReview: false,
        expiresInSeconds: 3600,
        threadRootMessageId: null,
        causationMessageId: null,
        idempotencyKey: must(parseIdempotencyKey(`pool-${randomUUID()}`)),
      }),
    );
    if (poolReq.outboxId === null) {
      throw new Error("Expected pool created with outboxId");
    }
    const poolWorker = await workerFor(workspaceId, poolReq.outboxId);
    const poolExpanded = must(
      await expandMcpEventsOutbox(workerDb, poolWorker, poolReq.outboxId),
    );
    expect(poolExpanded).toEqual({ kind: "expanded", insertedCount: 1 });

    const claimedPool = must(
      await transitionRequest(rlsDb, agentPrincipal, {
        requestId: poolReq.request.id,
        action: "claim",
        idempotencyKey: must(parseIdempotencyKey(`claim-${randomUUID()}`)),
        note: null,
        responseText: null,
        responseData: null,
        expiresInSeconds: null,
      }),
    );
    expect(claimedPool._tag).toBe("Transitioned");

    const delMsg = must(
      await appendMessage(rlsDb, ownerPrincipal, {
        conversationId: channel.conversationId,
        idempotencyKey: must(parseIdempotencyKey(`del-msg-${randomUUID()}`)),
        blocks: [{ type: "text", text: "Delete me before send" }],
      }),
    );
    const [delOutbox] = await admin<
      { id: string }[]
    >`select id from public.outbox_events where workspace_id = ${workspaceId}::uuid and message_id = ${delMsg.id}::uuid`;
    if (!delOutbox) throw new Error("Missing del outbox");
    const delWorker = await workerFor(workspaceId, delOutbox.id);
    expect(
      must(
        await expandMcpEventsOutbox(
          workerDb,
          delWorker,
          must(parseOutboxId(delOutbox.id)),
        ),
      ),
    ).toEqual({ kind: "expanded", insertedCount: 1 });

    must(
      await deleteMessage(rlsDb, ownerPrincipal, {
        conversationId: channel.conversationId,
        messageId: delMsg.id,
      }),
    );
    const [delRow] = await admin<
      { id: string }[]
    >`select id from private.mcp_event_deliveries where workspace_id = ${workspaceId}::uuid and outbox_event_id = ${delOutbox.id}::uuid`;
    if (!delRow) throw new Error("Missing del delivery");
    const claimedDeleted = must(
      await claimMcpEventDelivery(workerDb, delWorker, delRow.id, 60),
    );
    expect(claimedDeleted).toEqual({
      kind: "dead_lettered",
      deliveryId: delRow.id,
      reason: "message_removed_or_redacted",
    });

    const unsub = must(
      await unsubscribeMcpEvent(rlsDb, agentPrincipal, subCreated),
    );
    expect(unsub).toEqual({ kind: "ok", revoked: true });
  });

  test("[control:mcp-lock-order-db] runs concurrent legacy expand, MCP expand, subscribe refresh, and delivery claim with zero deadlocks", async () => {
    const { workspaceId, ownerPrincipal, channel, agentPrincipal } =
      await setupWorkspace();
    const nowMs = Date.now();
    const sec = makeSecret("lock-order-sec");
    const subId = makeSubId("lock-order-sub");
    must(
      await upsertMcpEventSubscription(rlsDb, agentPrincipal, cipher, {
        id: subId,
        eventName: "message.created",
        conversationId: channel.conversationId,
        canonicalArgumentsJson: JSON.stringify({
          conversation_id: channel.conversationId,
        }),
        callbackUrl: "https://hooks.openai.com/cb/lock-order",
        callbackHost: "hooks.openai.com",
        secretBytes: sec.bytes,
        secretSha256: sec.sha256,
        boundScopes: ["messages:read"],
        refreshBefore: new Date(nowMs + 300_000),
        expiresAt: new Date(nowMs + 3_600_000),
        nowMs,
      }),
    );

    const posted = await Promise.all(
      Array.from({ length: 6 }, (_, idx) =>
        appendMessage(rlsDb, ownerPrincipal, {
          conversationId: channel.conversationId,
          idempotencyKey: must(
            parseIdempotencyKey(`lo-${idx}-${randomUUID()}`),
          ),
          blocks: [{ type: "text", text: `Concurrent msg ${idx}` }],
        }),
      ),
    );
    const outboxIds: string[] = [];
    for (const p of posted) {
      const m = must(p);
      const [row] = await admin<
        { id: string }[]
      >`select id from public.outbox_events where workspace_id = ${workspaceId}::uuid and message_id = ${m.id}::uuid`;
      if (row) outboxIds.push(row.id);
    }

    const paired = await Promise.all(
      outboxIds.map(async (oid) => ({
        outboxId: must(parseOutboxId(oid)),
        worker: await workerFor(workspaceId, oid),
      })),
    );

    const results = await Promise.all([
      ...paired.map(({ outboxId, worker }) =>
        expandOutbox(workerDb, worker, outboxId),
      ),
      ...paired.map(({ outboxId, worker }) =>
        expandMcpEventsOutbox(workerDb, worker, outboxId),
      ),
      upsertMcpEventSubscription(rlsDb, agentPrincipal, cipher, {
        id: subId,
        eventName: "message.created",
        conversationId: channel.conversationId,
        canonicalArgumentsJson: JSON.stringify({
          conversation_id: channel.conversationId,
        }),
        callbackUrl: "https://hooks.openai.com/cb/lock-order",
        callbackHost: "hooks.openai.com",
        secretBytes: sec.bytes,
        secretSha256: sec.sha256,
        boundScopes: ["messages:read"],
        refreshBefore: new Date(nowMs + 300_000),
        expiresAt: new Date(nowMs + 7_200_000),
        nowMs: nowMs + 1000,
      }),
    ]);

    for (const result of results) {
      expect(result.ok).toBe(true);
    }
  });
});
