import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  authenticateBearerToken,
  authenticateHumanJwt,
  authorizeWorkerOutbox,
  createSecretCipher,
  hashBearerToken,
  parseConnectionId,
  parseConversationId,
  parseIdempotencyKey,
  parseParticipantId,
  parseSecretKeyRing,
  parseWorkspaceId,
  type ConnectionId,
  type ConversationId,
  type DeliveryId,
  type DeliveryWorkerPrincipal,
  type HumanPrincipal,
  type OutboxId,
  type ParticipantId,
  type SecretCipher,
  type WorkspaceId,
} from "@nech/auth";
import { sql } from "drizzle-orm";
import postgres from "postgres";
import { checkSchemaDrift } from "../../../tooling/schema-drift";
import {
  appendMessage,
  assembleConversationMessages,
  claimDelivery,
  completeDelivery,
  createConnection,
  createPgCredentialLookupStore,
  createRlsDb,
  DELIVERY_FAILURE_CODE_VALUES,
  DELIVERY_STATUS_VALUES,
  DELIVERY_TERMINAL_CODES,
  deleteMessage,
  expandOutbox,
  listDeliveries,
  listDueOutboxForWorker,
  loadDeliveryPayloadInTx,
  markConversationRead,
  pollInbox,
  redriveDeliveries,
  revokeConnection,
  setConnectionSecret,
  updateConnectionDestination,
  withRlsTransaction,
  type RlsDb,
} from "../src";
import {
  ADMIN_URL,
  REPO_ROOT,
  RUNTIME_URL,
  WORKER_RUNTIME_URL,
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

function makeCipher(): SecretCipher {
  const k1 = randomBytes(32).toString("base64");
  const k2 = randomBytes(32).toString("base64");
  const ring = parseSecretKeyRing({
    NECH_SECRET_KEYS: `k1:${k1},k2:${k2}`,
    NECH_SECRET_ACTIVE_KEY_ID: "k1",
  });
  if (!ring.ok) {
    throw new Error(ring.error.reason);
  }
  return createSecretCipher(ring.value);
}

function extractCheckLiterals(definition: string): readonly string[] {
  const literals: string[] = [];
  const pattern = /'([A-Za-z0-9_]+)'::text/g;
  for (const match of definition.matchAll(pattern)) {
    const val = match[1];
    if (val !== undefined) literals.push(val);
  }
  return [...new Set(literals)].sort();
}

describe("B09 leased outbox delivery, fencing CAS, admin redrive, lock order, inbox cursor order, and upgrade cutover", () => {
  let admin: postgres.Sql;
  let rlsDb: RlsDb;
  let workerDb: RlsDb;
  let runtimeLookup: ReturnType<typeof createPgCredentialLookupStore>;
  let workerLookup: ReturnType<typeof createPgCredentialLookupStore>;
  const cipher = makeCipher();

  const wsId = must(parseWorkspaceId(randomUUID()));
  const wsOtherId = must(parseWorkspaceId(randomUUID()));
  const ownerUserId = randomUUID();
  const adminUserId = randomUUID();
  const memberUserId = randomUUID();
  const ownerPartId = must(parseParticipantId(randomUUID()));
  const adminPartId = must(parseParticipantId(randomUUID()));
  const memberPartId = must(parseParticipantId(randomUUID()));
  const conv1Id = must(parseConversationId(randomUUID()));
  const conv2Id = must(parseConversationId(randomUUID()));

  let owner: HumanPrincipal;
  let member: HumanPrincipal;

  async function authWorker(
    workspaceId: WorkspaceId,
    outboxId: OutboxId,
  ): Promise<DeliveryWorkerPrincipal> {
    const auth = await authorizeWorkerOutbox(
      workerLookup,
      workspaceId,
      outboxId,
    );
    if (!auth.ok) {
      throw new Error(`worker auth failed: ${auth.error._tag}`);
    }
    return auth.value;
  }

  async function enableAllMessages(channel: ConversationId) {
    await admin`insert into public.policies (workspace_id, scope, conversation_id, updated_by_participant_id, wake_mode)
    values (${wsId}, 'channel', ${channel}, ${ownerPartId}, 'all_messages')`;
  }

  async function seedAgentConnection(options: {
    readonly displayName: string;
    readonly transport: "mcp" | "webhook" | "rest" | "a2a";
    readonly destinationUrl: string | null;
    readonly joinConversations: readonly ConversationId[];
    readonly withOutboundSecret: boolean;
    readonly participantKind?: "agent" | "service";
  }): Promise<{
    readonly connectionId: ConnectionId;
    readonly participantId: ParticipantId;
  }> {
    const created = await createConnection(rlsDb, owner, {
      participant: {
        mode: "create",
        displayName: options.displayName,
        participantKind: options.participantKind ?? "agent",
      },
      transport: options.transport,
      provider: "chatgpt",
      destinationUrl: options.destinationUrl,
      destinationHost:
        options.destinationUrl === null
          ? null
          : new URL(options.destinationUrl).hostname,
    });
    if (!created.ok) {
      throw new Error(`createConnection failed: ${created.error._tag}`);
    }
    for (const convId of options.joinConversations) {
      await admin`
        insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
        values (${wsId}::uuid, ${convId}::uuid, ${created.value.participantId}::uuid, 'member')`;
    }
    if (options.withOutboundSecret) {
      const secret = await setConnectionSecret(rlsDb, owner, cipher, {
        connectionId: created.value.connectionId,
        purpose: "outbound_sign",
      });
      if (!secret.ok) {
        throw new Error(`setConnectionSecret failed: ${secret.error._tag}`);
      }
    }
    return {
      connectionId: created.value.connectionId,
      participantId: created.value.participantId,
    };
  }

  beforeAll(async () => {
    admin = postgres(ADMIN_URL, { max: 6, prepare: false });
    rlsDb = createRlsDb({ connectionString: RUNTIME_URL, max: 6 });
    workerDb = createRlsDb({ connectionString: WORKER_RUNTIME_URL, max: 6 });
    runtimeLookup = createPgCredentialLookupStore(rlsDb);
    workerLookup = createPgCredentialLookupStore(workerDb);

    await admin`
      insert into public.workspaces (id, slug, name) values
        (${wsId}::uuid, ${`b09-ws-${wsId.slice(0, 8)}`}, 'B09 Workspace'),
        (${wsOtherId}::uuid, ${`b09-other-${wsOtherId.slice(0, 8)}`}, 'B09 Other')`;
    await admin`update public.usage_limits set max_active_agents=50 where workspace_id=${wsId}`;
    await admin`
      insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
        (${ownerPartId}::uuid, ${wsId}::uuid, 'human', 'owner', ${ownerUserId}::uuid, 'Owner A'),
        (${adminPartId}::uuid, ${wsId}::uuid, 'human', 'admin', ${adminUserId}::uuid, 'Admin A'),
        (${memberPartId}::uuid, ${wsId}::uuid, 'human', 'member', ${memberUserId}::uuid, 'Member A')`;
    await admin`
      insert into public.conversations (id, workspace_id, kind, last_sequence) values
        (${conv1Id}::uuid, ${wsId}::uuid, 'public_channel', 0),
        (${conv2Id}::uuid, ${wsId}::uuid, 'public_channel', 0)`;
    await admin`
      insert into public.channels (conversation_id, workspace_id, slug, name) values
        (${conv1Id}::uuid, ${wsId}::uuid, 'ops', 'Ops'),
        (${conv2Id}::uuid, ${wsId}::uuid, 'eng', 'Eng')`;
    await admin`
      insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
        (${wsId}::uuid, ${conv1Id}::uuid, ${ownerPartId}::uuid, 'owner'),
        (${wsId}::uuid, ${conv1Id}::uuid, ${adminPartId}::uuid, 'member'),
        (${wsId}::uuid, ${conv1Id}::uuid, ${memberPartId}::uuid, 'member'),
        (${wsId}::uuid, ${conv2Id}::uuid, ${ownerPartId}::uuid, 'owner'),
        (${wsId}::uuid, ${conv2Id}::uuid, ${memberPartId}::uuid, 'member')`;

    const ownerAuth = await authenticateHumanJwt(
      jwtVerifier,
      runtimeLookup,
      signHumanTestJwt(ownerUserId),
      wsId,
    );
    const memberAuth = await authenticateHumanJwt(
      jwtVerifier,
      runtimeLookup,
      signHumanTestJwt(memberUserId),
      wsId,
    );
    if (!ownerAuth.ok || !memberAuth.ok) {
      throw new Error("failed to authenticate B09 human fixtures");
    }
    owner = ownerAuth.value;
    member = memberAuth.value;
  });

  afterAll(async () => {
    await workerDb.close();
    await rlsDb.close();
    await admin.end({ timeout: 5 });
  });

  test("[control:b09-expand] [control:b09-outbox-aggregate] fans out active non-sender connections across all transports, maintains aggregate outbox status, and matches SQL CHECK literals", async () => {
    const checkRows = await admin<
      { readonly conname: string; readonly def: string }[]
    >`
      select conname, pg_get_constraintdef(oid) as def
      from pg_constraint
      where conname in (
        'deliveries_status_check',
        'deliveries_failure_code_check',
        'deliveries_dead_reason_code_check',
        'delivery_attempts_code_check'
      )`;
    const checkMap = new Map(checkRows.map((row) => [row.conname, row.def]));
    expect(
      extractCheckLiterals(checkMap.get("deliveries_status_check") ?? ""),
    ).toEqual([...DELIVERY_STATUS_VALUES].sort());
    expect(
      extractCheckLiterals(checkMap.get("deliveries_failure_code_check") ?? ""),
    ).toEqual([...DELIVERY_FAILURE_CODE_VALUES].sort());
    expect(
      extractCheckLiterals(
        checkMap.get("deliveries_dead_reason_code_check") ?? "",
      ),
    ).toEqual([...DELIVERY_TERMINAL_CODES].sort());
    expect(
      extractCheckLiterals(checkMap.get("delivery_attempts_code_check") ?? ""),
    ).toEqual([...DELIVERY_FAILURE_CODE_VALUES].sort());

    const emptyConvId = must(parseConversationId(randomUUID()));
    await admin`
      insert into public.conversations (id, workspace_id, kind, last_sequence)
      values (${emptyConvId}::uuid, ${wsId}::uuid, 'public_channel', 0)`;
    await admin`
      insert into public.channels (conversation_id, workspace_id, slug, name)
      values (${emptyConvId}::uuid, ${wsId}::uuid, 'zero-targets', 'Zero Targets')`;
    await admin`
      insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
      values (${wsId}::uuid, ${emptyConvId}::uuid, ${ownerPartId}::uuid, 'owner')`;

    const zeroPost = await appendMessage(rlsDb, owner, {
      conversationId: emptyConvId,
      idempotencyKey: must(parseIdempotencyKey(`zero-${randomUUID()}`)),
      blocks: [{ type: "text", text: "zero targets" }],
    });
    expect(zeroPost.ok).toBe(true);
    if (!zeroPost.ok || zeroPost.value.outboxId === undefined) return;
    const zeroWorker = await authWorker(wsId, zeroPost.value.outboxId);
    const zeroExpand = await expandOutbox(
      workerDb,
      zeroWorker,
      zeroPost.value.outboxId,
    );
    expect(zeroExpand).toEqual({
      ok: true,
      value: { kind: "expanded", targetCount: 0, outboxStatus: "delivered" },
    });

    const fanoutConvId = must(parseConversationId(randomUUID()));
    await admin`
      insert into public.conversations (id, workspace_id, kind, last_sequence)
      values (${fanoutConvId}::uuid, ${wsId}::uuid, 'public_channel', 0)`;
    await admin`
      insert into public.channels (conversation_id, workspace_id, slug, name)
      values (${fanoutConvId}::uuid, ${wsId}::uuid, 'fanout', 'Fanout')`;
    await enableAllMessages(fanoutConvId);
    await admin`
      insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
      values (${wsId}::uuid, ${fanoutConvId}::uuid, ${ownerPartId}::uuid, 'owner')`;

    const whTarget = await seedAgentConnection({
      displayName: "Webhook Agent",
      transport: "webhook",
      destinationUrl: "https://hooks.example.test/wh",
      joinConversations: [fanoutConvId],
      withOutboundSecret: true,
    });
    const mcpTarget = await seedAgentConnection({
      displayName: "MCP Agent",
      transport: "mcp",
      destinationUrl: "https://hooks.example.test/mcp",
      joinConversations: [fanoutConvId],
      withOutboundSecret: false,
    });
    const restTarget = await seedAgentConnection({
      displayName: "REST Service",
      transport: "rest",
      destinationUrl: "https://hooks.example.test/rest",
      joinConversations: [fanoutConvId],
      withOutboundSecret: true,
      participantKind: "service",
    });
    await seedAgentConnection({
      displayName: "No Dest Agent",
      transport: "a2a",
      destinationUrl: null,
      joinConversations: [fanoutConvId],
      withOutboundSecret: true,
    });
    const revokedTarget = await seedAgentConnection({
      displayName: "Revoked Agent",
      transport: "webhook",
      destinationUrl: "https://hooks.example.test/revoked",
      joinConversations: [fanoutConvId],
      withOutboundSecret: true,
    });
    await revokeConnection(rlsDb, owner, {
      connectionId: revokedTarget.connectionId,
    });

    const posted = await appendMessage(rlsDb, owner, {
      conversationId: fanoutConvId,
      idempotencyKey: must(parseIdempotencyKey(`fanout-${randomUUID()}`)),
      blocks: [{ type: "text", text: "hello fanout" }],
    });
    expect(posted.ok).toBe(true);
    if (!posted.ok || posted.value.outboxId === undefined) return;
    const outboxId = posted.value.outboxId;

    await admin`
      update public.outbox_events
         set created_at = now() - interval '10 years'
       where id = ${outboxId}::uuid`;

    const dueBefore = await listDueOutboxForWorker(workerDb, 100);
    expect(dueBefore.ok).toBe(true);
    if (dueBefore.ok) {
      expect(dueBefore.value.some((item) => item.outboxId === outboxId)).toBe(
        true,
      );
    }

    await admin`
      update public.outbox_events
         set created_at = now()
       where id = ${outboxId}::uuid`;

    const worker = await authWorker(wsId, outboxId);
    const expanded = await expandOutbox(workerDb, worker, outboxId);
    expect(expanded).toEqual({
      ok: true,
      value: { kind: "expanded", targetCount: 3, outboxStatus: "processing" },
    });

    const expandedAgain = await expandOutbox(workerDb, worker, outboxId);
    expect(expandedAgain).toEqual({
      ok: true,
      value: {
        kind: "already_expanded",
        targetCount: 3,
        outboxStatus: "processing",
      },
    });

    const deliveryRows = await admin<{ readonly connection_id: string }[]>`
      select connection_id from public.deliveries
      where workspace_id = ${wsId}::uuid and outbox_id = ${outboxId}::uuid`;
    expect(deliveryRows.map((row) => row.connection_id).sort()).toEqual(
      [
        whTarget.connectionId,
        mcpTarget.connectionId,
        restTarget.connectionId,
      ].sort(),
    );

    let sentCount = 0;
    let deadLetterCount = 0;
    let lastOutboxStatus = "";
    for (let i = 0; i < 3; i += 1) {
      const claimed = await claimDelivery(workerDb, worker, outboxId);
      expect(claimed.ok).toBe(true);
      if (!claimed.ok) return;
      if (claimed.value.kind === "dead_lettered") {
        expect(claimed.value.connectionId).toBe(mcpTarget.connectionId);
        expect(claimed.value.deadLetterReason).toBe("MISSING_SIGNING_SECRET");
        deadLetterCount += 1;
        lastOutboxStatus = claimed.value.outboxStatus;
      } else if (claimed.value.kind === "claimed") {
        const done = await completeDelivery(workerDb, worker, {
          deliveryId: claimed.value.delivery.deliveryId,
          leaseToken: claimed.value.delivery.leaseToken,
          outcome: { verdict: "sent", httpStatus: 202 },
          startedAt: new Date(),
        });
        expect(done.ok).toBe(true);
        if (done.ok && done.value.kind === "ok") {
          expect(done.value.status).toBe("sent");
          sentCount += 1;
          lastOutboxStatus = done.value.outboxStatus;
        }
      }
    }
    expect(sentCount).toBe(2);
    expect(deadLetterCount).toBe(1);
    expect(lastOutboxStatus).toBe("dead_letter");

    const listedDead = await listDeliveries(rlsDb, owner, {
      status: "dead_letter",
      connectionId: mcpTarget.connectionId,
      limit: 10,
    });
    expect(listedDead.ok).toBe(true);
    if (!listedDead.ok) return;
    expect(listedDead.value.items.length).toBe(1);
    const deadRow = listedDead.value.items[0];
    expect(deadRow?.deadLetterReason).toBe("MISSING_SIGNING_SECRET");
    if (deadRow === undefined) return;

    await setConnectionSecret(rlsDb, owner, cipher, {
      connectionId: mcpTarget.connectionId,
      purpose: "outbound_sign",
    });

    const redriven = await redriveDeliveries(rlsDb, owner, {
      mode: "single",
      deliveryId: deadRow.id,
    });
    expect(redriven.ok).toBe(true);

    const outboxAfterRedrive = await admin<{ readonly status: string }[]>`
      select status from public.outbox_events where id = ${outboxId}::uuid`;
    expect(outboxAfterRedrive[0]?.status).toBe("processing");

    const claimRedriven = await claimDelivery(workerDb, worker, outboxId);
    expect(claimRedriven.ok).toBe(true);
    if (!claimRedriven.ok || claimRedriven.value.kind !== "claimed") return;
    const finishRedriven = await completeDelivery(workerDb, worker, {
      deliveryId: claimRedriven.value.delivery.deliveryId,
      leaseToken: claimRedriven.value.delivery.leaseToken,
      outcome: { verdict: "sent", httpStatus: 200 },
      startedAt: new Date(),
    });
    expect(finishRedriven.ok).toBe(true);
    if (finishRedriven.ok && finishRedriven.value.kind === "ok") {
      expect(finishRedriven.value.outboxStatus).toBe("delivered");
    }

    const senderToken = `nech_sender_excl_${randomBytes(16).toString("hex")}`;
    await admin`
      insert into private.credentials (workspace_id, participant_id, connection_id, principal_kind, token_hash, scopes)
      values (${wsId}::uuid, ${whTarget.participantId}::uuid, ${whTarget.connectionId}::uuid, 'machine', ${hashBearerToken(senderToken)}, array['messages:read', 'messages:send']::text[])`;
    const senderAuth = await authenticateBearerToken(
      runtimeLookup,
      senderToken,
      wsId,
    );
    expect(senderAuth.ok).toBe(true);
    if (!senderAuth.ok) return;

    const agentPost = await appendMessage(rlsDb, senderAuth.value, {
      conversationId: fanoutConvId,
      idempotencyKey: must(parseIdempotencyKey(`sender-excl-${randomUUID()}`)),
      blocks: [{ type: "text", text: "agent self-post" }],
    });
    expect(agentPost.ok).toBe(true);
    if (!agentPost.ok || agentPost.value.outboxId === undefined) return;
    const senderOutboxId = agentPost.value.outboxId;
    const senderWorker = await authWorker(wsId, senderOutboxId);
    const senderExpand = await expandOutbox(
      workerDb,
      senderWorker,
      senderOutboxId,
    );
    expect(senderExpand).toEqual({
      ok: true,
      value: { kind: "expanded", targetCount: 2, outboxStatus: "processing" },
    });
    const senderDeliveryRows = await admin<
      { readonly connection_id: string }[]
    >`
      select connection_id from public.deliveries
      where workspace_id = ${wsId}::uuid and outbox_id = ${senderOutboxId}::uuid`;
    expect(senderDeliveryRows.map((row) => row.connection_id).sort()).toEqual(
      [mcpTarget.connectionId, restTarget.connectionId].sort(),
    );
  });

  test("[control:b09-fencing-cas] [control:b09-attempt-limits] [control:b09-revocation-window] enforces 90s lease > 60s maxDuration, monotonic fencing CAS, 8th-attempt takeover without 23505, TTL/retry bounds, bigint payload, and post-revoke claim stop", async () => {
    const convId = must(parseConversationId(randomUUID()));
    await admin`
      insert into public.conversations (id, workspace_id, kind, last_sequence)
      values (${convId}::uuid, ${wsId}::uuid, 'public_channel', 9007199254740992)`;
    await admin`
      insert into public.channels (conversation_id, workspace_id, slug, name)
      values (${convId}::uuid, ${wsId}::uuid, 'fence-room', 'Fence Room')`;
    await enableAllMessages(convId);
    await admin`
      insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
      values (${wsId}::uuid, ${convId}::uuid, ${ownerPartId}::uuid, 'owner')`;

    const agent = await seedAgentConnection({
      displayName: "Fence Agent",
      transport: "webhook",
      destinationUrl: "https://hooks.example.test/fence",
      joinConversations: [convId],
      withOutboundSecret: true,
    });
    await setConnectionSecret(rlsDb, owner, cipher, {
      connectionId: agent.connectionId,
      purpose: "outbound_sign",
      overlapSeconds: 3600,
    });

    const post = await appendMessage(rlsDb, owner, {
      conversationId: convId,
      idempotencyKey: must(parseIdempotencyKey(`fence-${randomUUID()}`)),
      blocks: [{ type: "text", text: "fenced message" }],
    });
    expect(post.ok).toBe(true);
    if (!post.ok || post.value.outboxId === undefined) return;
    expect(post.value.sequence).toBe(9007199254740993n);
    const outboxId = post.value.outboxId;
    const worker = await authWorker(wsId, outboxId);

    const exp = await expandOutbox(workerDb, worker, outboxId);
    expect(exp.ok).toBe(true);

    const claim1 = await claimDelivery(workerDb, worker, outboxId);
    expect(claim1.ok).toBe(true);
    if (!claim1.ok || claim1.value.kind !== "claimed") return;
    const deliveryId = claim1.value.delivery.deliveryId;
    expect(claim1.value.delivery.leaseToken).toBe(1n);
    expect(claim1.value.delivery.attempt).toBe(1);

    const leaseDelta = await admin<{ readonly seconds: number }[]>`
      select extract(epoch from (lease_expires_at - now()))::double precision as seconds
      from public.deliveries where id = ${deliveryId}::uuid`;
    expect((leaseDelta[0]?.seconds ?? 0) > 60).toBe(true);

    const payloadTx = await withRlsTransaction(workerDb, worker, (tx) =>
      loadDeliveryPayloadInTx(tx, deliveryId, 1n),
    );
    expect(payloadTx.ok).toBe(true);
    if (!payloadTx.ok || payloadTx.value?.mode !== "full")
      throw new Error("missing full delivery");
    expect(payloadTx.value.record.rawMessage.sequence).toBe(9007199254740993n);
    expect(payloadTx.value.record.envelopes.length).toBe(2);
    expect(payloadTx.value.record.envelopes[0]?.version).toBe(2);
    expect(payloadTx.value.record.envelopes[1]?.version).toBe(1);

    const badDelay = await completeDelivery(workerDb, worker, {
      deliveryId,
      leaseToken: 1n,
      outcome: {
        verdict: "transient",
        failureCode: "HTTP_5XX",
        httpStatus: 503,
        retryDelayMs: 5_000,
      },
      startedAt: new Date(),
    });
    expect(badDelay.ok).toBe(false);

    const tooLargeDelay = await completeDelivery(workerDb, worker, {
      deliveryId,
      leaseToken: 1n,
      outcome: {
        verdict: "transient",
        failureCode: "HTTP_5XX",
        httpStatus: 503,
        retryDelayMs: 900_001,
      },
      startedAt: new Date(),
    });
    expect(tooLargeDelay.ok).toBe(false);

    await admin`
      update public.deliveries
         set lease_expires_at = now() - interval '2 seconds'
       where id = ${deliveryId}::uuid`;

    const claim2 = await claimDelivery(workerDb, worker, outboxId);
    expect(claim2.ok).toBe(true);
    if (!claim2.ok || claim2.value.kind !== "claimed") return;
    expect(claim2.value.delivery.leaseToken).toBe(2n);
    expect(claim2.value.delivery.attempt).toBe(2);

    const staleFinish = await completeDelivery(workerDb, worker, {
      deliveryId,
      leaseToken: 1n,
      outcome: { verdict: "sent", httpStatus: 200 },
      startedAt: new Date(),
    });
    expect(staleFinish).toEqual({ ok: true, value: { kind: "stale_lease" } });

    const stalePayload = await withRlsTransaction(workerDb, worker, (tx) =>
      loadDeliveryPayloadInTx(tx, deliveryId, 1n),
    );
    expect(stalePayload).toEqual({ ok: true, value: null });

    const attemptsAfterTakeover = await admin<
      { readonly lease_token: string; readonly failure_code: string | null }[]
    >`
      select lease_token::text, failure_code
      from private.delivery_attempts
      where delivery_id = ${deliveryId}::uuid
      order by lease_token asc`;
    expect([...attemptsAfterTakeover]).toEqual([
      { lease_token: "1", failure_code: "LEASE_EXPIRED" },
    ]);

    await admin`
      update public.deliveries
         set attempt = 8,
             lease_expires_at = now() - interval '2 seconds'
       where id = ${deliveryId}::uuid`;

    const claimEighthExpired = await claimDelivery(workerDb, worker, outboxId);
    expect(claimEighthExpired.ok).toBe(true);
    if (
      !claimEighthExpired.ok ||
      claimEighthExpired.value.kind !== "dead_lettered"
    ) {
      return;
    }
    expect(claimEighthExpired.value.deadLetterReason).toBe("MAX_ATTEMPTS");
    expect(claimEighthExpired.value.leaseToken).toBe(3n);

    const attemptsAfterEighth = await admin<
      {
        readonly lease_token: string;
        readonly outcome: string;
        readonly failure_code: string | null;
      }[]
    >`
      select lease_token::text, outcome, failure_code
      from private.delivery_attempts
      where delivery_id = ${deliveryId}::uuid
      order by lease_token asc`;
    expect([...attemptsAfterEighth]).toEqual([
      { lease_token: "1", outcome: "retry", failure_code: "LEASE_EXPIRED" },
      { lease_token: "2", outcome: "retry", failure_code: "LEASE_EXPIRED" },
      {
        lease_token: "3",
        outcome: "dead_letter",
        failure_code: "MAX_ATTEMPTS",
      },
    ]);

    const redriveAgain = await redriveDeliveries(rlsDb, owner, {
      mode: "single",
      deliveryId,
    });
    expect(redriveAgain.ok).toBe(true);

    const ttlClaim = await claimDelivery(workerDb, worker, outboxId);
    expect(ttlClaim.ok).toBe(true);
    if (!ttlClaim.ok || ttlClaim.value.kind !== "claimed") return;
    expect(ttlClaim.value.delivery.leaseToken).toBe(4n);
    expect(ttlClaim.value.delivery.attempt).toBe(1);

    await admin`
      update public.deliveries
         set expires_at = now() + interval '5 seconds'
       where id = ${deliveryId}::uuid`;
    const ttlDone = await completeDelivery(workerDb, worker, {
      deliveryId,
      leaseToken: 4n,
      outcome: {
        verdict: "transient",
        failureCode: "HTTP_5XX",
        httpStatus: 503,
        retryDelayMs: 15_000,
      },
      startedAt: new Date(),
    });
    expect(ttlDone.ok).toBe(true);
    if (ttlDone.ok && ttlDone.value.kind === "ok") {
      expect(ttlDone.value.status).toBe("dead_letter");
      expect(ttlDone.value.deadLetterReason).toBe("TTL_EXPIRED");
    }

    const redriveRevoke = await redriveDeliveries(rlsDb, owner, {
      mode: "single",
      deliveryId,
    });
    expect(redriveRevoke.ok).toBe(true);

    const delMsg = await deleteMessage(rlsDb, owner, {
      conversationId: convId,
      messageId: post.value.id,
    });
    expect(delMsg.ok).toBe(true);

    const tombstoneClaim = await claimDelivery(workerDb, worker, outboxId);
    expect(tombstoneClaim.ok).toBe(true);
    if (!tombstoneClaim.ok || tombstoneClaim.value.kind !== "claimed") return;
    const tombstoneLeaseToken = tombstoneClaim.value.delivery.leaseToken;
    const tombstonePayload = await withRlsTransaction(workerDb, worker, (tx) =>
      loadDeliveryPayloadInTx(tx, deliveryId, tombstoneLeaseToken),
    );
    expect(tombstonePayload.ok).toBe(true);
    expect(tombstonePayload.ok && tombstonePayload.value?.mode).toBe("full");
    if (tombstonePayload.ok && tombstonePayload.value?.mode === "full") {
      expect(tombstonePayload.value.record.rawMessage.deletedAt).not.toBeNull();
      expect(tombstonePayload.value.record.rawMessage.blocks).toEqual([]);
    }
    await completeDelivery(workerDb, worker, {
      deliveryId,
      leaseToken: tombstoneClaim.value.delivery.leaseToken,
      outcome: {
        verdict: "transient",
        failureCode: "TIMEOUT",
        httpStatus: null,
        retryDelayMs: 15_000,
      },
      startedAt: new Date(),
    });
    await admin`
      update public.deliveries
         set next_attempt_at = now() - interval '1 second'
       where id = ${deliveryId}::uuid`;

    await revokeConnection(rlsDb, owner, { connectionId: agent.connectionId });
    const postRevokeClaim = await claimDelivery(workerDb, worker, outboxId);
    expect(postRevokeClaim.ok).toBe(true);
    if (postRevokeClaim.ok) {
      expect(postRevokeClaim.value.kind).toBe("dead_lettered");
      if (postRevokeClaim.value.kind === "dead_lettered") {
        expect(postRevokeClaim.value.deadLetterReason).toBe("TARGET_REVOKED");
      }
    }

    const branchAgent = await seedAgentConnection({
      displayName: "Branch Agent",
      transport: "webhook",
      destinationUrl: "https://hooks.example.test/branches",
      joinConversations: [convId],
      withOutboundSecret: true,
    });
    const branchPost = await appendMessage(rlsDb, owner, {
      conversationId: convId,
      idempotencyKey: must(parseIdempotencyKey(`branch-${randomUUID()}`)),
      blocks: [{ type: "text", text: "branch coverage" }],
    });
    if (!branchPost.ok || branchPost.value.outboxId === undefined) return;
    const branchOutbox = branchPost.value.outboxId;
    const branchWorker = await authWorker(wsId, branchOutbox);
    await expandOutbox(workerDb, branchWorker, branchOutbox);

    const branchClaim = await claimDelivery(
      workerDb,
      branchWorker,
      branchOutbox,
    );
    expect(branchClaim.ok).toBe(true);
    if (!branchClaim.ok || branchClaim.value.kind !== "claimed") return;
    const branchDeliveryId = branchClaim.value.delivery.deliveryId;
    await admin`
      update public.deliveries
         set attempt = 8
       where workspace_id = ${wsId}::uuid and id = ${branchDeliveryId}::uuid`;
    const attempt8Transient = await completeDelivery(workerDb, branchWorker, {
      deliveryId: branchDeliveryId,
      leaseToken: branchClaim.value.delivery.leaseToken,
      outcome: {
        verdict: "transient",
        failureCode: "HTTP_5XX",
        httpStatus: 503,
        retryDelayMs: 15_000,
      },
      startedAt: new Date(),
    });
    expect(attempt8Transient.ok).toBe(true);
    if (attempt8Transient.ok && attempt8Transient.value.kind === "ok") {
      expect(attempt8Transient.value.status).toBe("dead_letter");
      expect(attempt8Transient.value.deadLetterReason).toBe("MAX_ATTEMPTS");
    }

    const redriveForClaimTtl = await redriveDeliveries(rlsDb, owner, {
      mode: "single",
      deliveryId: branchDeliveryId,
    });
    expect(redriveForClaimTtl.ok).toBe(true);
    await admin`
      update public.deliveries
         set expires_at = now() - interval '2 seconds'
       where workspace_id = ${wsId}::uuid and id = ${branchDeliveryId}::uuid`;
    const claimTimeTtl = await claimDelivery(
      workerDb,
      branchWorker,
      branchOutbox,
    );
    expect(claimTimeTtl.ok).toBe(true);
    if (claimTimeTtl.ok && claimTimeTtl.value.kind === "dead_lettered") {
      expect(claimTimeTtl.value.deadLetterReason).toBe("TTL_EXPIRED");
    } else {
      throw new Error("expected claim-time TTL_EXPIRED dead_lettered");
    }

    const redriveForNullDest = await redriveDeliveries(rlsDb, owner, {
      mode: "single",
      deliveryId: branchDeliveryId,
    });
    expect(redriveForNullDest.ok).toBe(true);
    await admin`
      update public.connections
         set destination_url = null
       where workspace_id = ${wsId}::uuid and id = ${branchAgent.connectionId}::uuid`;
    const claimTimeNullDest = await claimDelivery(
      workerDb,
      branchWorker,
      branchOutbox,
    );
    expect(claimTimeNullDest.ok).toBe(true);
    if (
      claimTimeNullDest.ok &&
      claimTimeNullDest.value.kind === "dead_lettered"
    ) {
      expect(claimTimeNullDest.value.deadLetterReason).toBe("TARGET_REVOKED");
    } else {
      throw new Error("expected claim-time null destination TARGET_REVOKED");
    }

    const memberRevokeAgent = await seedAgentConnection({
      displayName: "Member Revoke Agent",
      transport: "webhook",
      destinationUrl: "https://hooks.example.test/member-revoke",
      joinConversations: [convId],
      withOutboundSecret: true,
    });
    const memPost = await appendMessage(rlsDb, owner, {
      conversationId: convId,
      idempotencyKey: must(parseIdempotencyKey(`mem-rev-${randomUUID()}`)),
      blocks: [{ type: "text", text: "membership revoke target" }],
    });
    if (!memPost.ok || memPost.value.outboxId === undefined) return;
    const memOutbox = memPost.value.outboxId;
    const memWorker = await authWorker(wsId, memOutbox);
    await expandOutbox(workerDb, memWorker, memOutbox);
    await admin`
      update public.conversation_members
         set revoked_at = now()
       where workspace_id = ${wsId}::uuid
         and conversation_id = ${convId}::uuid
         and participant_id = ${memberRevokeAgent.participantId}::uuid`;
    const claimTimeMemRevoke = await claimDelivery(
      workerDb,
      memWorker,
      memOutbox,
    );
    expect(claimTimeMemRevoke.ok).toBe(true);
    if (
      claimTimeMemRevoke.ok &&
      claimTimeMemRevoke.value.kind === "dead_lettered"
    ) {
      expect(claimTimeMemRevoke.value.deadLetterReason).toBe("TARGET_REVOKED");
    } else {
      throw new Error(
        "expected claim-time membership revocation TARGET_REVOKED",
      );
    }
  });

  test("[control:b09-redrive-selection] [control:b09-redrive-audit] enforces concurrent single redrive arbitration, batch mixed-eligibility skipping, inactive-connection refusal, and atomic audit", async () => {
    const convA = must(parseConversationId(randomUUID()));
    const convB = must(parseConversationId(randomUUID()));
    await admin`
      insert into public.conversations (id, workspace_id, kind, last_sequence) values
        (${convA}::uuid, ${wsId}::uuid, 'public_channel', 0),
        (${convB}::uuid, ${wsId}::uuid, 'public_channel', 0)`;
    await admin`
      insert into public.channels (conversation_id, workspace_id, slug, name) values
        (${convA}::uuid, ${wsId}::uuid, 'redrive-a', 'Redrive A'),
        (${convB}::uuid, ${wsId}::uuid, 'redrive-b', 'Redrive B')`;
    await enableAllMessages(convA);
    await enableAllMessages(convB);
    await admin`
      insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
        (${wsId}::uuid, ${convA}::uuid, ${ownerPartId}::uuid, 'owner'),
        (${wsId}::uuid, ${convB}::uuid, ${ownerPartId}::uuid, 'owner')`;

    const batchAgent = await seedAgentConnection({
      displayName: "Batch Agent",
      transport: "webhook",
      destinationUrl: "https://hooks.example.test/batch",
      joinConversations: [convA, convB],
      withOutboundSecret: false,
    });

    const outboxes: OutboxId[] = [];
    for (const [idx, cId] of [convA, convA, convB].entries()) {
      const p = await appendMessage(rlsDb, owner, {
        conversationId: cId,
        idempotencyKey: must(
          parseIdempotencyKey(`batch-${String(idx)}-${randomUUID()}`),
        ),
        blocks: [{ type: "text", text: `batch msg ${String(idx)}` }],
      });
      if (!p.ok || p.value.outboxId === undefined) {
        throw new Error("appendMessage failed");
      }
      const w = await authWorker(wsId, p.value.outboxId);
      await expandOutbox(workerDb, w, p.value.outboxId);
      await claimDelivery(workerDb, w, p.value.outboxId);
      outboxes.push(p.value.outboxId);
    }

    await admin`
      update public.conversation_members
         set revoked_at = now()
       where workspace_id = ${wsId}::uuid
         and conversation_id = ${convB}::uuid
         and participant_id = ${batchAgent.participantId}::uuid`;

    const batch1 = await redriveDeliveries(rlsDb, owner, {
      mode: "batch",
      connectionId: batchAgent.connectionId,
      limit: 1,
    });
    expect(batch1.ok).toBe(true);
    if (!batch1.ok) return;
    expect(batch1.value.redriven.length).toBe(1);
    expect(batch1.value.skippedInactive).toBe(1);
    expect(batch1.value.hasMore).toBe(true);

    const batchAudits = await admin<
      { readonly entity_type: string; readonly metadata: unknown }[]
    >`
      select entity_type, metadata
      from public.audit_events
      where workspace_id = ${wsId}::uuid
        and event_type = 'delivery.redriven'
        and entity_id = ${batchAgent.connectionId}::uuid`;
    expect(batchAudits.length).toBe(1);
    expect(batchAudits[0]?.entity_type).toBe("connection");

    const remainingDead = await listDeliveries(rlsDb, owner, {
      status: "dead_letter",
      connectionId: batchAgent.connectionId,
      limit: 10,
    });
    expect(remainingDead.ok).toBe(true);
    if (!remainingDead.ok) return;
    const convADead = remainingDead.value.items.find(
      (item) => item.conversationId === convA,
    );
    expect(convADead).toBeDefined();
    if (convADead === undefined) return;

    const [r1, r2] = await Promise.all([
      redriveDeliveries(rlsDb, owner, {
        mode: "single",
        deliveryId: convADead.id,
      }),
      redriveDeliveries(rlsDb, owner, {
        mode: "single",
        deliveryId: convADead.id,
      }),
    ]);
    const okCount = [r1, r2].filter((res) => res.ok).length;
    const conflictCount = [r1, r2].filter(
      (res) => !res.ok && res.error._tag === "Conflict",
    ).length;
    expect(okCount).toBe(1);
    expect(conflictCount).toBe(1);

    const singleAudits = await admin<{ readonly id: string }[]>`
      select id from public.audit_events
      where workspace_id = ${wsId}::uuid
        and event_type = 'delivery.redriven'
        and entity_id = ${convADead.id}::uuid`;
    expect(singleAudits.length).toBe(1);

    await updateConnectionDestination(rlsDb, owner, {
      connectionId: batchAgent.connectionId,
      destinationUrl: null,
      destinationHost: null,
    });
    const noDestRefused = await redriveDeliveries(rlsDb, owner, {
      mode: "batch",
      connectionId: batchAgent.connectionId,
      limit: 10,
    });
    expect(noDestRefused.ok).toBe(false);
    if (!noDestRefused.ok) {
      expect(noDestRefused.error._tag).toBe("Conflict");
    }

    const unknownConn = await redriveDeliveries(rlsDb, owner, {
      mode: "batch",
      connectionId: must(parseConnectionId(randomUUID())),
      limit: 10,
    });
    expect(unknownConn.ok).toBe(false);
    if (!unknownConn.ok) {
      expect(unknownConn.error._tag).toBe("ConnectionUnavailable");
    }
    expect(outboxes.length).toBe(3);

    const raceBatchAgent = await seedAgentConnection({
      displayName: "Batch Race Agent",
      transport: "webhook",
      destinationUrl: "https://batch-race.example.test/hook",
      joinConversations: [convA],
      withOutboundSecret: false,
    });
    const raceOutboxes: OutboxId[] = [];
    for (let idx = 0; idx < 2; idx += 1) {
      const p = await appendMessage(rlsDb, owner, {
        conversationId: convA,
        idempotencyKey: must(
          parseIdempotencyKey(`batch-race-${String(idx)}-${randomUUID()}`),
        ),
        blocks: [{ type: "text", text: `batch race msg ${String(idx)}` }],
      });
      if (!p.ok || p.value.outboxId === undefined) {
        throw new Error("appendMessage failed");
      }
      const w = await authWorker(wsId, p.value.outboxId);
      expect((await expandOutbox(workerDb, w, p.value.outboxId)).ok).toBe(true);
      await admin`
        update public.deliveries
           set status = 'dead_letter',
               attempt = 1,
               lease_token = 1,
               dead_letter_reason = 'HTTP_4XX',
               last_failure_code = 'HTTP_4XX'
         where workspace_id = ${wsId}::uuid
           and outbox_id = ${p.value.outboxId}::uuid
           and connection_id = ${raceBatchAgent.connectionId}::uuid
      `;
      await admin`
        update public.outbox_events
           set status = 'dead_letter',
               updated_at = '2026-01-01T00:00:00Z'::timestamptz
         where workspace_id = ${wsId}::uuid
           and id = ${p.value.outboxId}::uuid
      `;
      raceOutboxes.push(p.value.outboxId);
    }
    const raceOb1 = raceOutboxes[0];
    const raceOb2 = raceOutboxes[1];
    if (raceOb1 === undefined || raceOb2 === undefined) {
      throw new Error("missing race outboxes");
    }

    const beforeOutbox = await admin<readonly { updated_at: Date }[]>`
      select updated_at from public.outbox_events
       where workspace_id = ${wsId}::uuid and id = ${raceOb1}::uuid
    `;
    const beforeUpdatedAt = beforeOutbox[0]?.updated_at.toISOString();
    expect(beforeUpdatedAt).toBeDefined();

    let pendingRedrive: ReturnType<typeof redriveDeliveries> | undefined;
    await admin.begin(async (lockTx) => {
      await lockTx`
        select id from public.outbox_events
         where workspace_id = ${wsId}::uuid
           and id in (${raceOb1}::uuid, ${raceOb2}::uuid)
         order by id asc
         for no key update
      `;
      pendingRedrive = redriveDeliveries(rlsDb, owner, {
        mode: "batch",
        connectionId: raceBatchAgent.connectionId,
        limit: 1,
      });
      await Bun.sleep(60);
      await lockTx`
        update public.deliveries
           set status = 'pending',
               dead_letter_reason = null
         where workspace_id = ${wsId}::uuid
           and connection_id = ${raceBatchAgent.connectionId}::uuid
           and outbox_id in (${raceOb1}::uuid, ${raceOb2}::uuid)
      `;
    });
    if (pendingRedrive === undefined) {
      throw new Error("missing pendingRedrive");
    }
    const raceRedriveRes = await pendingRedrive;
    expect(raceRedriveRes.ok).toBe(true);
    if (raceRedriveRes.ok) {
      expect(raceRedriveRes.value.redriven).toEqual([]);
      expect(raceRedriveRes.value.hasMore).toBe(false);
    }
    const untouchedOutbox = await admin<readonly { updated_at: Date }[]>`
      select updated_at from public.outbox_events
       where workspace_id = ${wsId}::uuid and id = ${raceOb1}::uuid
    `;
    expect(untouchedOutbox[0]?.updated_at.toISOString()).toBe(beforeUpdatedAt);

    const capAgent = await seedAgentConnection({
      displayName: "Batch Cap 51 Agent",
      transport: "webhook",
      destinationUrl: "https://hooks.example.test/cap51",
      joinConversations: [convA],
      withOutboundSecret: true,
    });
    const capMsgId = randomUUID();
    await admin`
      insert into public.messages (id, workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, blocks)
      values (${capMsgId}::uuid, ${wsId}::uuid, ${convA}::uuid, ${ownerPartId}::uuid, 5000, ${`cap51-msg-${randomUUID()}`}, ${"9".repeat(64)}, '[{"type":"text","text":"cap 51"}]'::jsonb)`;
    await admin`
      with seeded as (
        insert into public.outbox_events (id, workspace_id, event_type, conversation_id, message_id, status)
        select gen_random_uuid(), ${wsId}::uuid, 'message.appended', ${convA}::uuid, ${capMsgId}::uuid, 'dead_letter'
        from generate_series(1, 51)
        returning id
      )
      insert into public.deliveries (
        workspace_id, outbox_id, message_id, recipient_participant_id, connection_id,
        status, attempt, lease_token, next_attempt_at, expires_at, last_failure_code, dead_letter_reason
      )
      select ${wsId}::uuid, id, ${capMsgId}::uuid, ${capAgent.participantId}::uuid, ${capAgent.connectionId}::uuid,
             'dead_letter', 1, 1, now(), now() + interval '1 hour', 'HTTP_5XX', 'MAX_ATTEMPTS'
      from seeded`;

    const capBatch1 = await redriveDeliveries(rlsDb, owner, {
      mode: "batch",
      connectionId: capAgent.connectionId,
      limit: 50,
    });
    expect(capBatch1.ok).toBe(true);
    if (capBatch1.ok) {
      expect(capBatch1.value.redriven.length).toBe(50);
      expect(capBatch1.value.hasMore).toBe(true);
    }

    const capBatch2 = await redriveDeliveries(rlsDb, owner, {
      mode: "batch",
      connectionId: capAgent.connectionId,
      limit: 50,
    });
    expect(capBatch2.ok).toBe(true);
    if (capBatch2.ok) {
      expect(capBatch2.value.redriven.length).toBe(1);
      expect(capBatch2.value.hasMore).toBe(false);
    }

    const capBatch3 = await redriveDeliveries(rlsDb, owner, {
      mode: "batch",
      connectionId: capAgent.connectionId,
      limit: 50,
    });
    expect(capBatch3.ok).toBe(true);
    if (capBatch3.ok) {
      expect(capBatch3.value.redriven).toEqual([]);
      expect(capBatch3.value.hasMore).toBe(false);
    }

    const capAudits = await admin<{ readonly count: number }[]>`
      select count(*)::integer as count
      from public.audit_events
      where workspace_id = ${wsId}::uuid
        and event_type = 'delivery.redriven'
        and metadata->>'connectionId' = ${capAgent.connectionId}`;
    expect(capAudits[0]?.count).toBe(2);
  });

  test("[control:b09-lock-order] serializes caller demotion against redrive and runs concurrent revoke, append, claim, and redrive with 0 deadlocks", async () => {
    const demoteUserId = randomUUID();
    const demotePartId = must(parseParticipantId(randomUUID()));
    await admin`
      insert into public.participants (id, workspace_id, kind, role, user_id, display_name)
      values (${demotePartId}::uuid, ${wsId}::uuid, 'human', 'admin', ${demoteUserId}::uuid, 'Demoted Admin')`;
    const demoteAuth = await authenticateHumanJwt(
      jwtVerifier,
      runtimeLookup,
      signHumanTestJwt(demoteUserId),
      wsId,
    );
    if (!demoteAuth.ok) throw new Error("demoteAuth failed");
    const demoteAdmin = demoteAuth.value;

    const convId = must(parseConversationId(randomUUID()));
    await admin`
      insert into public.conversations (id, workspace_id, kind, last_sequence)
      values (${convId}::uuid, ${wsId}::uuid, 'public_channel', 0)`;
    await admin`
      insert into public.channels (conversation_id, workspace_id, slug, name)
      values (${convId}::uuid, ${wsId}::uuid, 'lock-room', 'Lock Room')`;
    await enableAllMessages(convId);
    await admin`
      insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
      values (${wsId}::uuid, ${convId}::uuid, ${ownerPartId}::uuid, 'owner')`;

    const lockAgent = await seedAgentConnection({
      displayName: "Lock Agent",
      transport: "webhook",
      destinationUrl: "https://hooks.example.test/lock",
      joinConversations: [convId],
      withOutboundSecret: false,
    });

    const post = await appendMessage(rlsDb, owner, {
      conversationId: convId,
      idempotencyKey: must(parseIdempotencyKey(`lock-${randomUUID()}`)),
      blocks: [{ type: "text", text: "lock test" }],
    });
    if (!post.ok || post.value.outboxId === undefined) {
      throw new Error("append failed");
    }
    const w = await authWorker(wsId, post.value.outboxId);
    await expandOutbox(workerDb, w, post.value.outboxId);
    const dead = await claimDelivery(workerDb, w, post.value.outboxId);
    if (!dead.ok || dead.value.kind !== "dead_lettered") {
      throw new Error("expected dead_lettered");
    }
    const targetDeliveryId = dead.value.deliveryId;

    let releaseDemote: (() => void) | undefined;
    let lockedDemote: (() => void) | undefined;
    const demoteGate = new Promise<void>((resolve) => {
      releaseDemote = resolve;
    });
    const demoteLocked = new Promise<void>((resolve) => {
      lockedDemote = resolve;
    });

    const demotePromise = admin.begin(async (sqlTx) => {
      await sqlTx`
        update public.participants
           set role = 'member'
         where workspace_id = ${wsId}::uuid
           and id = ${demotePartId}::uuid`;
      lockedDemote?.();
      await demoteGate;
    });

    await demoteLocked;
    const redriveDuringDemote = redriveDeliveries(rlsDb, demoteAdmin, {
      mode: "single",
      deliveryId: targetDeliveryId,
    });

    await Bun.sleep(100);
    releaseDemote?.();
    await demotePromise;

    const redriveResult = await redriveDuringDemote;
    expect(redriveResult.ok).toBe(false);
    if (!redriveResult.ok) {
      expect(redriveResult.error._tag).toBe("Forbidden");
    }

    const raceAgent = await seedAgentConnection({
      displayName: "Race Agent",
      transport: "webhook",
      destinationUrl: "https://hooks.example.test/race",
      joinConversations: [convId],
      withOutboundSecret: true,
    });
    const racePost1 = await appendMessage(rlsDb, owner, {
      conversationId: convId,
      idempotencyKey: must(parseIdempotencyKey(`race1-${randomUUID()}`)),
      blocks: [{ type: "text", text: "race test 1" }],
    });
    const racePost2 = await appendMessage(rlsDb, owner, {
      conversationId: convId,
      idempotencyKey: must(parseIdempotencyKey(`race2-${randomUUID()}`)),
      blocks: [{ type: "text", text: "race test 2" }],
    });
    if (
      !racePost1.ok ||
      racePost1.value.outboxId === undefined ||
      !racePost2.ok ||
      racePost2.value.outboxId === undefined
    ) {
      throw new Error("race append failed");
    }
    const raceWorker1 = await authWorker(wsId, racePost1.value.outboxId);
    const raceWorker2 = await authWorker(wsId, racePost2.value.outboxId);
    await expandOutbox(workerDb, raceWorker1, racePost1.value.outboxId);
    await expandOutbox(workerDb, raceWorker2, racePost2.value.outboxId);

    let raceDelivery2Id: DeliveryId | undefined;
    let raceDelivery2Lease: bigint | undefined;
    for (let i = 0; i < 3; i += 1) {
      const claimAttempt = await claimDelivery(
        workerDb,
        raceWorker2,
        racePost2.value.outboxId,
      );
      if (claimAttempt.ok && claimAttempt.value.kind === "claimed") {
        raceDelivery2Id = claimAttempt.value.delivery.deliveryId;
        raceDelivery2Lease = claimAttempt.value.delivery.leaseToken;
        break;
      }
    }
    if (raceDelivery2Id === undefined || raceDelivery2Lease === undefined) {
      throw new Error("expected claimed delivery on racePost2");
    }
    await completeDelivery(workerDb, raceWorker2, {
      deliveryId: raceDelivery2Id,
      leaseToken: raceDelivery2Lease,
      outcome: {
        verdict: "terminal",
        failureCode: "HTTP_4XX",
        httpStatus: 400,
      },
      startedAt: new Date(),
    });

    const wave1 = await Promise.all([
      claimDelivery(workerDb, raceWorker1, racePost1.value.outboxId),
      redriveDeliveries(rlsDb, owner, {
        mode: "single",
        deliveryId: raceDelivery2Id,
      }),
      redriveDeliveries(rlsDb, owner, {
        mode: "batch",
        connectionId: raceAgent.connectionId,
        limit: 50,
      }),
      appendMessage(rlsDb, owner, {
        conversationId: convId,
        idempotencyKey: must(parseIdempotencyKey(`race-wave1-${randomUUID()}`)),
        blocks: [{ type: "text", text: "concurrent append wave 1" }],
      }),
      updateConnectionDestination(rlsDb, owner, {
        connectionId: raceAgent.connectionId,
        destinationUrl: "https://hooks.example.test/race-v2",
        destinationHost: "hooks.example.test",
      }),
    ]);

    const wave2 = await Promise.all([
      revokeConnection(rlsDb, owner, { connectionId: raceAgent.connectionId }),
      claimDelivery(workerDb, raceWorker2, racePost2.value.outboxId),
      claimDelivery(workerDb, raceWorker1, racePost1.value.outboxId),
      redriveDeliveries(rlsDb, owner, {
        mode: "batch",
        connectionId: raceAgent.connectionId,
        limit: 50,
      }),
      appendMessage(rlsDb, owner, {
        conversationId: convId,
        idempotencyKey: must(parseIdempotencyKey(`race-wave2-${randomUUID()}`)),
        blocks: [{ type: "text", text: "concurrent append wave 2" }],
      }),
    ]);

    for (const outcome of [...wave1, ...wave2]) {
      if (!outcome.ok) {
        expect(outcome.error._tag).not.toBe("StorageUnavailable");
      }
    }
    expect(lockAgent.connectionId.length).toBeGreaterThan(0);
  });

  test("[control:b09-inbox-order] serializes workspace inbox_cursor commit order across distinct conversations so polling skips 0 rows", async () => {
    let releaseHold: (() => void) | undefined;
    let lockAcquired: (() => void) | undefined;
    const holdGate = new Promise<void>((resolve) => {
      releaseHold = resolve;
    });
    const acquiredPromise = new Promise<void>((resolve) => {
      lockAcquired = resolve;
    });

    const holder = admin.begin(async (sqlTx) => {
      await sqlTx`select pg_advisory_xact_lock(9090, hashtext(${wsId}))`;
      lockAcquired?.();
      await holdGate;
    });
    await acquiredPromise;

    const blockedAppend = appendMessage(rlsDb, owner, {
      conversationId: conv2Id,
      idempotencyKey: must(parseIdempotencyKey(`barrier-${randomUUID()}`)),
      blocks: [{ type: "text", text: "blocked behind advisory lock" }],
    });

    let sawWaitingAdvisoryLock = false;
    for (let i = 0; i < 30; i += 1) {
      const locks = await admin<{ readonly count: number }[]>`
        select count(*)::integer as count
        from pg_locks
        where locktype = 'advisory'
          and granted = false
          and classid = 9090`;
      if ((locks[0]?.count ?? 0) > 0) {
        sawWaitingAdvisoryLock = true;
        break;
      }
      await Bun.sleep(20);
    }
    expect(sawWaitingAdvisoryLock).toBe(true);
    releaseHold?.();
    await holder;

    const unblocked = await blockedAppend;
    expect(unblocked.ok).toBe(true);

    const startCursorRows = await admin<{ readonly cursor: string }[]>`
      select coalesce(max(inbox_cursor), 0)::text as cursor
      from public.inbox_items
      where workspace_id = ${wsId}::uuid
        and recipient_participant_id = ${memberPartId}::uuid`;
    let cursor = BigInt(startCursorRows[0]?.cursor ?? "0");

    const observedIds = new Set<string>();
    let polling = true;
    const pollLoop = (async () => {
      while (polling) {
        const res = await withRlsTransaction(rlsDb, member, async (tx) => {
          const rows = await tx.execute(sql`
            select message_id, inbox_cursor::text as cursor
            from public.inbox_items
            where workspace_id = ${wsId}::uuid
              and recipient_participant_id = ${memberPartId}::uuid
              and inbox_cursor > ${cursor.toString()}::bigint
            order by inbox_cursor asc`);
          return { ok: true as const, value: rows };
        });
        if (res.ok) {
          for (const row of res.value) {
            if (
              typeof row === "object" &&
              row !== null &&
              "message_id" in row &&
              "cursor" in row &&
              typeof row.message_id === "string" &&
              typeof row.cursor === "string"
            ) {
              const next = BigInt(row.cursor);
              expect(next > cursor).toBe(true);
              cursor = next;
              observedIds.add(row.message_id);
            }
          }
        }
        await Bun.sleep(5);
      }
    })();

    const appendedIds = new Set<string>();
    const burst = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        appendMessage(rlsDb, owner, {
          conversationId: i % 2 === 0 ? conv1Id : conv2Id,
          idempotencyKey: must(
            parseIdempotencyKey(`burst-${String(i)}-${randomUUID()}`),
          ),
          blocks: [{ type: "text", text: `concurrent inbox ${String(i)}` }],
        }),
      ),
    );
    for (const res of burst) {
      expect(res.ok).toBe(true);
      if (res.ok) appendedIds.add(res.value.id);
    }

    polling = false;
    await pollLoop;

    const finalDrain = await admin<
      { readonly message_id: string; readonly cursor: string }[]
    >`
      select message_id, inbox_cursor::text as cursor
      from public.inbox_items
      where workspace_id = ${wsId}::uuid
        and recipient_participant_id = ${memberPartId}::uuid
        and inbox_cursor > ${cursor.toString()}::bigint
      order by inbox_cursor asc`;
    for (const row of finalDrain) {
      const next = BigInt(row.cursor);
      expect(next > cursor).toBe(true);
      cursor = next;
      observedIds.add(row.message_id);
    }

    expect(observedIds.size).toBe(appendedIds.size);
    for (const id of appendedIds) {
      expect(observedIds.has(id)).toBe(true);
    }
  });

  test("[control:b09-upgrade-cutover] upgrades a populated B08 database cleanly to B09 with monotonic inbox_cursor backfill and 0 live drift", async () => {
    const tempDbName = `nech_b09_upg_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
    await admin.unsafe(`create database ${tempDbName}`);
    const parsedUrl = new URL(ADMIN_URL);
    parsedUrl.pathname = `/${tempDbName}`;
    const tempUrl = parsedUrl.toString();
    const tempAdmin = postgres(tempUrl, {
      max: 2,
      prepare: false,
      onnotice: () => {},
    });
    const migrationsDir = join(
      REPO_ROOT,
      "packages",
      "supabase",
      "supabase",
      "migrations",
    );

    try {
      await tempAdmin.unsafe("create schema if not exists extensions");
      const b08Migrations = [
        "20261202000100_m1_foundation.sql",
        "20261203000100_b03_webhook_replays.sql",
        "20261206000100_b04_human_workspace_lookup.sql",
        "20261206000200_b05_workspaces_channels_dms.sql",
        "20261207000100_b06_threads_mentions_revisions_search_unread.sql",
        "20261207000200_b07_realtime_tickets_and_notifications.sql",
        "20261208000100_b08_connections_credentials_egress.sql",
      ];
      for (const file of b08Migrations) {
        await tempAdmin.unsafe(readFileSync(join(migrationsDir, file), "utf8"));
      }

      const upgWs = randomUUID();
      const upgOwnerUser = randomUUID();
      const upgOwner = randomUUID();
      const upgAgent = randomUUID();
      const upgConn = randomUUID();
      const upgConv = randomUUID();
      const upgMsg1 = randomUUID();
      const upgMsg2 = randomUUID();
      const upgOutbox = randomUUID();

      await tempAdmin`insert into public.workspaces (id, slug, name) values (${upgWs}::uuid, 'b08-legacy', 'Legacy B08')`;
      await tempAdmin`
        insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
          (${upgOwner}::uuid, ${upgWs}::uuid, 'human', 'owner', ${upgOwnerUser}::uuid, 'Legacy Owner'),
          (${upgAgent}::uuid, ${upgWs}::uuid, 'agent', 'member', null, 'Legacy Agent')`;
      await tempAdmin`
        insert into public.connections (id, workspace_id, participant_id, transport, provider, destination_url)
        values (${upgConn}::uuid, ${upgWs}::uuid, ${upgAgent}::uuid, 'webhook', 'chatgpt', 'https://legacy.example.test/hook')`;
      await tempAdmin`
        insert into public.conversations (id, workspace_id, kind, last_sequence)
        values (${upgConv}::uuid, ${upgWs}::uuid, 'public_channel', 2)`;
      await tempAdmin`
        insert into public.channels (conversation_id, workspace_id, slug, name)
        values (${upgConv}::uuid, ${upgWs}::uuid, 'general', 'General')`;
      await tempAdmin`
        insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
          (${upgWs}::uuid, ${upgConv}::uuid, ${upgOwner}::uuid, 'owner'),
          (${upgWs}::uuid, ${upgConv}::uuid, ${upgAgent}::uuid, 'member')`;
      await tempAdmin`
        insert into public.messages (id, workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, blocks) values
          (${upgMsg1}::uuid, ${upgWs}::uuid, ${upgConv}::uuid, ${upgOwner}::uuid, 1, 'k1', 'h1', '[{"type":"text","text":"legacy 1"}]'::jsonb),
          (${upgMsg2}::uuid, ${upgWs}::uuid, ${upgConv}::uuid, ${upgOwner}::uuid, 2, 'k2', 'h2', '[{"type":"text","text":"legacy 2"}]'::jsonb)`;
      await tempAdmin`
        insert into public.inbox_items (workspace_id, conversation_id, message_id, recipient_participant_id) values
          (${upgWs}::uuid, ${upgConv}::uuid, ${upgMsg1}::uuid, ${upgAgent}::uuid),
          (${upgWs}::uuid, ${upgConv}::uuid, ${upgMsg2}::uuid, ${upgAgent}::uuid)`;
      await tempAdmin`
        insert into public.outbox_events (id, workspace_id, conversation_id, message_id, event_type, status)
        values (${upgOutbox}::uuid, ${upgWs}::uuid, ${upgConv}::uuid, ${upgMsg1}::uuid, 'message.appended', 'pending')`;

      await tempAdmin.unsafe(
        readFileSync(
          join(
            migrationsDir,
            "20261209000100_b09_outbox_delivery_and_inbox_cursor.sql",
          ),
          "utf8",
        ),
      );

      const legacyCursors = await tempAdmin<{ readonly cursor: string }[]>`
        select inbox_cursor::text as cursor
        from public.inbox_items
        where workspace_id = ${upgWs}::uuid
        order by inbox_cursor asc`;
      expect(legacyCursors.length).toBe(2);
      const maxLegacy = BigInt(legacyCursors[1]?.cursor ?? "0");
      expect(maxLegacy > BigInt(legacyCursors[0]?.cursor ?? "0")).toBe(true);

      const dueAfterUpgrade = await tempAdmin<{ readonly outbox_id: string }[]>`
        select outbox_id from private.list_due_outbox_for_worker(10)`;
      expect(dueAfterUpgrade.map((row) => row.outbox_id)).toContain(upgOutbox);

      const b09RlsCount = await tempAdmin<{ readonly count: number }[]>`
        select count(*)::integer as count
        from pg_class c
        join pg_namespace n on n.oid = c.relnamespace
        where n.nspname in ('public', 'private')
          and c.relkind = 'r'
          and c.relrowsecurity = true
          and c.relforcerowsecurity = true`;
      expect(b09RlsCount[0]?.count).toBe(21);

      await tempAdmin.unsafe(
        readFileSync(
          join(
            migrationsDir,
            "20261210000100_b10_oauth_pkce_and_signing_secrets.sql",
          ),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20261211000100_b11_requests.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20261212000100_b12_artefacts.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20261213000100_b13_handoffs.sql"),
          "utf8",
        ),
      );

      await tempAdmin`
        insert into public.participants (id, workspace_id, kind, role, user_id, display_name, created_at) values
          (${randomUUID()}::uuid, ${upgWs}::uuid, 'agent', 'member', null, 'Alice', '2026-12-13T00:00:01Z'::timestamptz),
          (${randomUUID()}::uuid, ${upgWs}::uuid, 'agent', 'member', null, 'Alice', '2026-12-13T00:00:02Z'::timestamptz),
          (${randomUUID()}::uuid, ${upgWs}::uuid, 'agent', 'member', null, 'Alice 2', '2026-12-13T00:00:03Z'::timestamptz)`;

      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20261214000100_b14_knowledge.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20261215000100_b15_memory.sql"),
          "utf8",
        ),
      );

      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20261216000100_b17_external_agent_connect.sql"),
          "utf8",
        ),
      );

      await tempAdmin.unsafe(
        readFileSync(
          join(
            migrationsDir,
            "20261217000100_b19_governance_and_approvals.sql",
          ),
          "utf8",
        ),
      );

      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20261218000100_b20_adapters.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20261219000100_b22_billing.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20261220000100_b23_compliance.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20261221000100_mcp_events.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20261222000100_agent_oversight.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(
            migrationsDir,
            "20261223000100_member_multi_transport_and_agent_onboarding.sql",
          ),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20261224000100_shareable_webmcp_links.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20261225000100_agent_nicknames.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20261226000100_mcp_connection_metadata.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(
            migrationsDir,
            "20261226000200_mcp_connection_metadata_validate.sql",
          ),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20261227000100_oauth_cimd.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20261227000200_oauth_cimd_validate.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20261228000100_workspace_identity.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20261229000100_message_sender_harness.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(
            migrationsDir,
            "20261229000200_message_sender_harness_validate.sql",
          ),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(
            migrationsDir,
            "20261230000100_chat_experience_and_connection_provider.sql",
          ),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20261231000100_client_approvals.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20270101000100_agent_owner_access.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20270102000100_owner_exports.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20270103000100_agent_owner_change.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20270104000100_channel_policy.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20270105000100_guest_token_managers.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20270106000100_event_subscription_access.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20270107000100_adapter_account.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20270108000100_message_read_rule.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20270109000100_message_read_one_call.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20270110000100_agent_topics.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20270111000100_temporary_objects.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20270112000100_work_read_rule_requests.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(
            migrationsDir,
            "20270112000200_work_read_rule_request_transitions.sql",
          ),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20270112000300_work_read_rule_handoffs.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20270115000100_artefact_picture_shape.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(
            migrationsDir,
            "20270115000200_artefact_picture_shape_validate.sql",
          ),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20270115000300_conversation_read_rule.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20270115000400_channel_read_rule.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20270116000100_pending_answers.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20270117000100_pending_messages.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20270117000200_held_texts.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20270117000300_message_files.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(
            migrationsDir,
            "20270115000500_conversation_member_read_rule.sql",
          ),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20270118000100_kept_answers.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20270118000200_kept_answers_validate.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20270118000300_guest_file_versions.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20270118000350_held_files.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20270118000400_reply_answers.sql"),
          "utf8",
        ),
      );
      for (const file of readdirSync(migrationsDir).sort())
        if (/_upload_addresses(_validate)?\.sql$/.test(file))
          await tempAdmin.unsafe(
            readFileSync(join(migrationsDir, file), "utf8"),
          );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20270118000450_held_message_extras.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20270118000500_text_after_question.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20270127000100_app_uploads.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20270128000100_guest_leaves.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20270129000100_redacted_facts.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20270130000100_card_of_two_questions.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20270131000100_memory_read_rule.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20270131000200_question_read_rule.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20270131000300_answer_read_rule.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20270131000400_facts_in_one_statement.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20270201000100_mcp_event_filters.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20270201000200_mcp_event_filters_validate.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20270202000100_message_reactions.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20270203000100_thread_labels.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20270204000100_request_dags.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20270204000200_request_dags_validate.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20270205000100_thread_inbox_preferences.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20270206000100_scheduled_messages.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20270207000100_sandbox_tokens.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20270207000200_sandbox_tokens_validate.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(migrationsDir, "20270208000100_structured_data_blocks.sql"),
          "utf8",
        ),
      );
      await tempAdmin.unsafe(
        readFileSync(
          join(
            migrationsDir,
            "20270208000200_structured_data_blocks_validate.sql",
          ),
          "utf8",
        ),
      );
      for (const file of [
        "20270209000100_channel_group_paths.sql",
        "20270209000200_channel_group_paths_validate.sql",
        "20270210000100_channel_sync.sql",
        "20270210000200_channel_sync_validate.sql",
      ]) {
        await tempAdmin.unsafe(readFileSync(join(migrationsDir, file), "utf8"));
      }
      const backfilledHandles = await tempAdmin<{ readonly handle: string }[]>`
        select handle
        from public.participants
        where workspace_id = ${upgWs}::uuid
          and display_name in ('Alice', 'Alice 2')
        order by created_at asc, id asc`;
      expect(backfilledHandles.map((row) => row.handle)).toEqual([
        "alice",
        "alice-2",
        "alice-2-2",
      ]);

      const tempRuntimeUrl = new URL(RUNTIME_URL);
      tempRuntimeUrl.pathname = `/${tempDbName}`;
      const tempRlsDb = createRlsDb({
        connectionString: tempRuntimeUrl.toString(),
        max: 2,
      });
      try {
        const tempLookup = createPgCredentialLookupStore(tempRlsDb);
        const upgJwt = await signHumanTestJwt(upgOwnerUser);
        const upgAuth = await authenticateHumanJwt(
          jwtVerifier,
          tempLookup,
          upgJwt,
          must(parseWorkspaceId(upgWs)),
        );
        expect(upgAuth.ok).toBe(true);
        if (!upgAuth.ok) return;
        const appendedAfterUpgrade = await appendMessage(
          tempRlsDb,
          upgAuth.value,
          {
            conversationId: must(parseConversationId(upgConv)),
            idempotencyKey: must(parseIdempotencyKey("post-upgrade-k3")),
            blocks: [{ type: "text", text: "post upgrade via nech_tenant" }],
          },
        );
        expect(appendedAfterUpgrade.ok).toBe(true);
        if (!appendedAfterUpgrade.ok) return;
        const postCursors = await tempAdmin<{ readonly cursor: string }[]>`
          select inbox_cursor::text as cursor
          from public.inbox_items
          where workspace_id = ${upgWs}::uuid
            and message_id = ${appendedAfterUpgrade.value.id}::uuid`;
        expect(postCursors.length).toBe(1);
        expect(BigInt(postCursors[0]?.cursor ?? "0") > maxLegacy).toBe(true);
      } finally {
        await tempRlsDb.close();
      }

      const drift = await checkSchemaDrift({ liveConnectionString: tempUrl });
      expect(drift).toEqual({
        ok: true,
        value: { sqlTables: 84, drizzleTables: 52, liveChecked: true },
      });
    } finally {
      await tempAdmin.end({ timeout: 5 });
      await admin.unsafe(`drop database if exists ${tempDbName} with (force)`);
    }
  });

  test("[control:b09-inbox-paging] [control:b09-inbox-privacy] [control:b09-inbox-deletions] polls multi-conversation inbox with accurate reply counts, unreadOnly filtering, tombstones, external-contact privacy, and scope checks", async () => {
    const chA = must(parseConversationId(randomUUID()));
    const chB = must(parseConversationId(randomUUID()));
    const hiddenCh = must(parseConversationId(randomUUID()));
    const guestPartId = must(parseParticipantId(randomUUID()));
    const guestContactId = randomUUID();
    const guestToken = `nech_guest_${randomBytes(16).toString("hex")}`;
    const sendOnlyAgentPartId = must(parseParticipantId(randomUUID()));
    const sendOnlyConnId = must(parseConnectionId(randomUUID()));
    const sendOnlyToken = `nech_sendonly_${randomBytes(16).toString("hex")}`;
    const formerSenderId = must(parseParticipantId(randomUUID()));

    await admin`
      insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
        (${guestPartId}::uuid, ${wsId}::uuid, 'external_contact', 'contact', null, 'Guest Poller'),
        (${sendOnlyAgentPartId}::uuid, ${wsId}::uuid, 'agent', 'member', null, 'SendOnly Bot'),
        (${formerSenderId}::uuid, ${wsId}::uuid, 'human', 'member', ${randomUUID()}::uuid, 'Former Sender')`;
    await admin`
      insert into public.contacts (id, workspace_id, participant_id, external_identifier, scopes)
      values (${guestContactId}::uuid, ${wsId}::uuid, ${guestPartId}::uuid, 'guest-poll@example.test', array['messages:read', 'messages:send']::text[])`;
    await admin`
      insert into public.connections (id, workspace_id, participant_id, transport, provider, status)
      values (${sendOnlyConnId}::uuid, ${wsId}::uuid, ${sendOnlyAgentPartId}::uuid, 'rest', 'chatgpt', 'active')`;
    await admin`
      insert into private.credentials (workspace_id, participant_id, connection_id, contact_id, principal_kind, token_hash, scopes) values
        (${wsId}::uuid, ${guestPartId}::uuid, null, ${guestContactId}::uuid, 'external-contact', ${hashBearerToken(guestToken)}, array['messages:read', 'messages:send']::text[]),
        (${wsId}::uuid, ${sendOnlyAgentPartId}::uuid, ${sendOnlyConnId}::uuid, null, 'machine', ${hashBearerToken(sendOnlyToken)}, array['messages:send']::text[])`;
    await admin`
      insert into public.conversations (id, workspace_id, kind, last_sequence) values
        (${chA}::uuid, ${wsId}::uuid, 'public_channel', 0),
        (${chB}::uuid, ${wsId}::uuid, 'private_channel', 0),
        (${hiddenCh}::uuid, ${wsId}::uuid, 'private_channel', 0)`;
    await admin`
      insert into public.channels (conversation_id, workspace_id, slug, name) values
        (${chA}::uuid, ${wsId}::uuid, 'inbox-a', 'Inbox A'),
        (${chB}::uuid, ${wsId}::uuid, 'inbox-b', 'Inbox B'),
        (${hiddenCh}::uuid, ${wsId}::uuid, 'inbox-hidden', 'Inbox Hidden')`;
    await admin`
      insert into public.conversation_members (workspace_id, conversation_id, participant_id, role, history_mode, history_floor_sequence) values
        (${wsId}::uuid, ${chA}::uuid, ${ownerPartId}::uuid, 'owner', 'authorised', 0),
        (${wsId}::uuid, ${chA}::uuid, ${guestPartId}::uuid, 'guest', 'authorised', 0),
        (${wsId}::uuid, ${chA}::uuid, ${formerSenderId}::uuid, 'member', 'authorised', 0),
        (${wsId}::uuid, ${chB}::uuid, ${ownerPartId}::uuid, 'owner', 'authorised', 0),
        (${wsId}::uuid, ${chB}::uuid, ${guestPartId}::uuid, 'guest', 'authorised', 0),
        (${wsId}::uuid, ${hiddenCh}::uuid, ${ownerPartId}::uuid, 'owner', 'authorised', 0)`;

    const guestAuth = await authenticateBearerToken(
      runtimeLookup,
      guestToken,
      wsId,
    );
    const sendOnlyAuth = await authenticateBearerToken(
      runtimeLookup,
      sendOnlyToken,
      wsId,
    );
    expect(guestAuth.ok).toBe(true);
    expect(sendOnlyAuth.ok).toBe(true);
    if (!guestAuth.ok || !sendOnlyAuth.ok) return;

    const deniedPoll = await pollInbox(rlsDb, sendOnlyAuth.value, {
      afterCursor: 0n,
      limit: 10,
      unreadOnly: false,
    });
    expect(deniedPoll.ok).toBe(false);
    if (!deniedPoll.ok) {
      expect(deniedPoll.error._tag).toBe("Forbidden");
    }

    const rootA = await appendMessage(rlsDb, owner, {
      conversationId: chA,
      idempotencyKey: must(parseIdempotencyKey(`inb-a-${randomUUID()}`)),
      blocks: [{ type: "text", text: "root A" }],
    });
    const rootB = await appendMessage(rlsDb, owner, {
      conversationId: chB,
      idempotencyKey: must(parseIdempotencyKey(`inb-b-${randomUUID()}`)),
      blocks: [{ type: "text", text: "root B" }],
    });
    const hiddenMsg = await appendMessage(rlsDb, owner, {
      conversationId: hiddenCh,
      idempotencyKey: must(parseIdempotencyKey(`inb-h-${randomUUID()}`)),
      blocks: [{ type: "text", text: "hidden secret" }],
    });
    if (!rootA.ok || !rootB.ok || !hiddenMsg.ok) {
      throw new Error("failed to append inbox test roots");
    }

    await appendMessage(rlsDb, owner, {
      conversationId: chA,
      idempotencyKey: must(parseIdempotencyKey(`inb-a-r1-${randomUUID()}`)),
      blocks: [{ type: "text", text: "reply A1" }],
      threadRootMessageId: rootA.value.id,
    });
    await appendMessage(rlsDb, owner, {
      conversationId: chB,
      idempotencyKey: must(parseIdempotencyKey(`inb-b-r1-${randomUUID()}`)),
      blocks: [{ type: "text", text: "reply B1" }],
      threadRootMessageId: rootB.value.id,
    });
    await appendMessage(rlsDb, owner, {
      conversationId: chB,
      idempotencyKey: must(parseIdempotencyKey(`inb-b-r2-${randomUUID()}`)),
      blocks: [{ type: "text", text: "reply B2" }],
      threadRootMessageId: rootB.value.id,
    });

    const delRootA = await deleteMessage(rlsDb, owner, {
      conversationId: chA,
      messageId: rootA.value.id,
    });
    expect(delRootA.ok).toBe(true);

    const formerMsg = await appendMessage(rlsDb, owner, {
      conversationId: chA,
      idempotencyKey: must(parseIdempotencyKey(`inb-f-${randomUUID()}`)),
      blocks: [{ type: "text", text: "ping former member" }],
      mentionParticipantIds: [formerSenderId],
    });
    expect(formerMsg.ok).toBe(true);
    if (!formerMsg.ok) return;
    await admin`
      update public.conversation_members
         set revoked_at = now()
       where workspace_id = ${wsId}::uuid
         and conversation_id = ${chA}::uuid
         and participant_id = ${formerSenderId}::uuid`;

    const page1 = await pollInbox(rlsDb, guestAuth.value, {
      afterCursor: 0n,
      limit: 2,
      unreadOnly: false,
    });
    expect(page1.ok).toBe(true);
    if (!page1.ok) return;
    expect(page1.value.hasMore).toBe(true);
    expect(page1.value.items.length).toBe(2);
    expect(page1.value.items[0]?.message.id).toBe(rootA.value.id);
    expect(page1.value.items[0]?.message.status).toBe("deleted");
    expect(page1.value.items[0]?.message.blocks).toEqual([]);
    expect(page1.value.items[0]?.message.replyCount).toBe(1);
    expect(page1.value.items[0]?.channelSlug).toBe("inbox-a");
    expect(page1.value.items[1]?.message.id).toBe(rootB.value.id);
    expect(page1.value.items[1]?.message.replyCount).toBe(2);
    expect(page1.value.items[1]?.channelSlug).toBe("inbox-b");

    const page2 = await pollInbox(rlsDb, guestAuth.value, {
      afterCursor: page1.value.nextCursor,
      limit: 20,
      unreadOnly: false,
    });
    expect(page2.ok).toBe(true);
    if (!page2.ok) return;
    expect(page2.value.hasMore).toBe(false);
    expect(
      page2.value.items.some((item) => item.message.id === hiddenMsg.value.id),
    ).toBe(false);
    const formerItem = page2.value.items.find(
      (item) => item.message.id === formerMsg.value.id,
    );
    expect(formerItem?.message.mentions).toEqual([
      {
        participantId: formerSenderId,
        displayName: "Former Member",
        handle: null,
        source: "explicit",
      },
    ]);

    const assembledFallback = assembleConversationMessages(
      [
        {
          id: formerMsg.value.id,
          conversationId: chA,
          senderParticipantId: formerSenderId,
          senderDisplayName: null,
          sequence: 1n,
          kind: "message",
          requestId: null,
          correlationId: null,
          causationId: null,
          postedAt: new Date(),
          threadRootMessageId: null,
          broadcastToChannel: false,
          revisionCount: 0,
          editedAt: null,
          deletedAt: null,
          blocks: [{ type: "text", text: "fallback check" }],
        },
      ],
      new Map(),
      new Map(),
    );
    expect(assembledFallback.ok).toBe(true);
    if (assembledFallback.ok) {
      expect(assembledFallback.value[0]?.senderDisplayName).toBe(
        "Former Member",
      );
    }

    const emptyPage = await pollInbox(rlsDb, guestAuth.value, {
      afterCursor: page2.value.nextCursor,
      limit: 10,
      unreadOnly: false,
    });
    expect(emptyPage).toEqual({
      ok: true,
      value: {
        items: [],
        hasMore: false,
        nextCursor: page2.value.nextCursor,
      },
    });

    await markConversationRead(rlsDb, guestAuth.value, {
      conversationId: chA,
    });
    const unreadOnlyPage = await pollInbox(rlsDb, guestAuth.value, {
      afterCursor: 0n,
      limit: 20,
      unreadOnly: true,
    });
    expect(unreadOnlyPage.ok).toBe(true);
    if (unreadOnlyPage.ok) {
      expect(
        unreadOnlyPage.value.items.every(
          (item) => item.message.conversationId === chB && item.readAt === null,
        ),
      ).toBe(true);
      expect(unreadOnlyPage.value.items.length).toBe(3);
    }

    const formerUserId = randomUUID();
    const formerDeletedPartId = must(parseParticipantId(randomUUID()));
    await admin`
      insert into public.participants (id, workspace_id, kind, role, user_id, display_name)
      values (${formerDeletedPartId}::uuid, ${wsId}::uuid, 'human', 'member', ${formerUserId}::uuid, 'Departed Author')`;
    await admin`
      insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
      values (${wsId}::uuid, ${chA}::uuid, ${formerDeletedPartId}::uuid, 'member')`;
    const formerAuthorAuth = await authenticateHumanJwt(
      jwtVerifier,
      runtimeLookup,
      signHumanTestJwt(formerUserId),
      wsId,
    );
    if (!formerAuthorAuth.ok) throw new Error("former author auth failed");
    const formerAuthored = await appendMessage(rlsDb, formerAuthorAuth.value, {
      conversationId: chA,
      idempotencyKey: must(
        parseIdempotencyKey(`inb-former-del-${randomUUID()}`),
      ),
      blocks: [{ type: "text", text: "soon deleted by departed author" }],
    });
    expect(formerAuthored.ok).toBe(true);
    if (!formerAuthored.ok) return;
    await deleteMessage(rlsDb, owner, {
      conversationId: chA,
      messageId: formerAuthored.value.id,
    });
    await admin`
      update public.conversation_members
         set revoked_at = now()
       where workspace_id = ${wsId}::uuid
         and conversation_id = ${chA}::uuid
         and participant_id = ${formerDeletedPartId}::uuid`;

    const afterFormerDel = await pollInbox(rlsDb, guestAuth.value, {
      afterCursor: page2.value.nextCursor,
      limit: 10,
      unreadOnly: false,
    });
    expect(afterFormerDel.ok).toBe(true);
    if (!afterFormerDel.ok) return;
    expect(afterFormerDel.value.items.length).toBe(1);
    expect(afterFormerDel.value.items[0]?.message.id).toBe(
      formerAuthored.value.id,
    );
    expect(afterFormerDel.value.items[0]?.message.status).toBe("deleted");
    expect(afterFormerDel.value.items[0]?.message.blocks).toEqual([]);
    expect(afterFormerDel.value.items[0]?.message.senderDisplayName).toBe(
      "Former Member",
    );

    const cursorBeforeBehindDelete = afterFormerDel.value.nextCursor;
    await deleteMessage(rlsDb, owner, {
      conversationId: chB,
      messageId: rootB.value.id,
    });
    const afterBehindDelete = await pollInbox(rlsDb, guestAuth.value, {
      afterCursor: cursorBeforeBehindDelete,
      limit: 10,
      unreadOnly: false,
    });
    expect(afterBehindDelete).toEqual({
      ok: true,
      value: {
        items: [],
        hasMore: false,
        nextCursor: cursorBeforeBehindDelete,
      },
    });
    const replayFromZero = await pollInbox(rlsDb, guestAuth.value, {
      afterCursor: 0n,
      limit: 20,
      unreadOnly: false,
    });
    expect(replayFromZero.ok).toBe(true);
    if (replayFromZero.ok) {
      const rootBEntry = replayFromZero.value.items.find(
        (item) => item.message.id === rootB.value.id,
      );
      expect(rootBEntry?.message.status).toBe("deleted");
      expect(rootBEntry?.message.blocks).toEqual([]);
    }

    await admin`
      update public.conversation_members
         set revoked_at = now()
       where workspace_id = ${wsId}::uuid
         and conversation_id = ${chA}::uuid
         and participant_id = ${guestPartId}::uuid`;
    const afterPollerRevoked = await pollInbox(rlsDb, guestAuth.value, {
      afterCursor: 0n,
      limit: 50,
      unreadOnly: false,
    });
    expect(afterPollerRevoked.ok).toBe(true);
    if (afterPollerRevoked.ok) {
      expect(
        afterPollerRevoked.value.items.some(
          (item) => item.message.conversationId === chA,
        ),
      ).toBe(false);
      expect(
        afterPollerRevoked.value.items.some(
          (item) => item.message.conversationId === chB,
        ),
      ).toBe(true);
    }
  });

  test("enforces 5s statement_timeout and 2s lock_timeout on worker transactions and pre-tenant worker queries", async () => {
    const convId = must(parseConversationId(randomUUID()));
    await admin`
      insert into public.conversations (id, workspace_id, kind, last_sequence)
      values (${convId}::uuid, ${wsId}::uuid, 'public_channel', 0)`;
    await admin`
      insert into public.channels (conversation_id, workspace_id, slug, name)
      values (${convId}::uuid, ${wsId}::uuid, 'timeout-room', 'Timeout Room')`;
    await admin`
      insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
      values (${wsId}::uuid, ${convId}::uuid, ${ownerPartId}::uuid, 'owner')`;

    const post = await appendMessage(rlsDb, owner, {
      conversationId: convId,
      idempotencyKey: must(parseIdempotencyKey(`timeout-${randomUUID()}`)),
      blocks: [{ type: "text", text: "timeout probe" }],
    });
    if (!post.ok || post.value.outboxId === undefined) {
      throw new Error("timeout probe append failed");
    }
    const obId = post.value.outboxId;
    const worker = await authWorker(wsId, obId);

    const timeouts = await withRlsTransaction<
      { readonly statementTimeout: string; readonly lockTimeout: string },
      { readonly _tag: "StorageUnavailable"; readonly reason: string }
    >(workerDb, worker, async (tx) => {
      const rows = await tx.execute(
        sql`select current_setting('statement_timeout') as st, current_setting('lock_timeout') as lt`,
      );
      const first = rows[0];
      if (
        typeof first !== "object" ||
        first === null ||
        typeof first.st !== "string" ||
        typeof first.lt !== "string"
      ) {
        return {
          ok: false,
          error: { _tag: "StorageUnavailable", reason: "no row" },
        };
      }
      return {
        ok: true,
        value: { statementTimeout: first.st, lockTimeout: first.lt },
      };
    });
    expect(timeouts).toEqual({
      ok: true,
      value: { statementTimeout: "5s", lockTimeout: "2s" },
    });

    let lockedReady: (() => void) | undefined;
    let releaseLock: (() => void) | undefined;
    const lockAcquired = new Promise<void>((resolve) => {
      lockedReady = resolve;
    });
    const lockDone = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });

    const safetyTimer = setTimeout(() => {
      releaseLock?.();
    }, 3_500);

    const lockHolder = admin
      .begin(async (tx) => {
        await tx`lock table public.outbox_events in access exclusive mode`;
        lockedReady?.();
        await lockDone;
      })
      .catch(() => undefined);

    try {
      await lockAcquired;
      const [dueRes, lookupRes] = await Promise.all([
        listDueOutboxForWorker(workerDb, 10),
        workerLookup.lookupOutboxForWorker(wsId, obId),
      ]);
      expect(dueRes.ok).toBe(false);
      if (!dueRes.ok) {
        expect(dueRes.error.reason).toMatch(/lock timeout/i);
      }
      expect(lookupRes.ok).toBe(false);
      if (!lookupRes.ok) {
        expect(lookupRes.error._tag).toBe("AuthUnavailable");
        expect(lookupRes.error.reason).toMatch(/lock timeout/i);
      }
    } finally {
      clearTimeout(safetyTimer);
      releaseLock?.();
      await lockHolder;
    }
  });
});
