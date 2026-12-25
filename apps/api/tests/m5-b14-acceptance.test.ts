import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import {
  authorizeWorkerOutbox,
  createSecretCipher,
  hashBearerToken,
  PARTICIPANT_SCOPES,
  parseConnectionId,
  parseConnectionSecretId,
  parseOutboxId,
  parseSecretKeyRing,
  parseWorkspaceId,
} from "@nech/auth";
import {
  claimDelivery,
  createPgCredentialLookupStore,
  createRlsDb,
  expandOutbox,
  loadDeliveryPayload,
  type RlsDb,
} from "@nech/db";
import {
  buildDeliveryWebhookBody,
  createProcessRuntime,
  createRlsProcessLayer,
  isRecord,
  type NechProcessRuntime,
} from "@nech/runtime";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import postgres from "postgres";
import {
  createConfiguredKnowledgeSweepRuntime,
  type KnowledgeSweepProcessRuntime,
} from "../../worker/src";
import { createApiApp, createJoseJwtVerifier } from "../src";

const ADMIN_URL =
  process.env.NECH_TEST_ADMIN_DB_URL ??
  "postgresql://postgres:postgres@127.0.0.1:55322/postgres";
const RUNTIME_URL =
  process.env.NECH_TEST_RUNTIME_DB_URL ??
  "postgresql://nech_runtime:nech_local_runtime@127.0.0.1:55322/postgres";
const WORKER_RUNTIME_URL =
  process.env.NECH_TEST_WORKER_DB_URL ??
  "postgresql://nech_worker_runtime:nech_local_worker_runtime@127.0.0.1:55322/postgres";
const TEST_ISSUER = "http://127.0.0.1:55321/auth/v1";
const TEST_AUDIENCE = "authenticated";

describe("Milestone M5 B14 end-to-end API acceptance: profiles, inline @mentions, open-pool claim/release/reclaim, Knowledge Requests with redaction, and worker expiry", () => {
  const admin = postgres(ADMIN_URL, {
    max: 4,
    prepare: false,
    onnotice: () => {},
  });
  const wsId = randomUUID();
  const ownerUserId = randomUUID();
  const memberUserId = randomUUID();
  const ownerPartId = randomUUID();
  const memberPartId = randomUUID();
  const alphaPartId = randomUUID();
  const betaPartId = randomUUID();
  const alphaConnId = randomUUID();
  const betaConnId = randomUUID();
  const alphaToken = `nech_pat_m5_alpha_${randomBytes(16).toString("hex")}`;
  const betaToken = `nech_pat_m5_beta_${randomBytes(16).toString("hex")}`;
  const generalConvId = randomUUID();
  const vaultConvId = randomUUID();

  let runtimeDb: RlsDb;
  let runtime: NechProcessRuntime;
  let app: ReturnType<typeof createApiApp>;
  let knowledgeWorker: {
    readonly runtime: KnowledgeSweepProcessRuntime;
    readonly close: () => Promise<void>;
  };
  let ownerJwt = "";
  let memberJwt = "";

  function headers(token: string): Record<string, string> {
    return {
      authorization: `Bearer ${token}`,
      "x-nech-workspace-id": wsId,
      "content-type": "application/json",
    };
  }

  beforeAll(async () => {
    const { publicKey, privateKey } = await generateKeyPair("ES256");
    const jwk = await exportJWK(publicKey);
    jwk.kid = "m5-acc-es256";
    const signJwt = (sub: string) =>
      new SignJWT({ role: "authenticated" })
        .setProtectedHeader({ alg: "ES256", kid: "m5-acc-es256" })
        .setSubject(sub)
        .setIssuer(TEST_ISSUER)
        .setAudience(TEST_AUDIENCE)
        .setExpirationTime("1h")
        .sign(privateKey);

    ownerJwt = await signJwt(ownerUserId);
    memberJwt = await signJwt(memberUserId);

    await admin`insert into public.workspaces (id, slug, name) values
      (${wsId}::uuid, ${`m5-acc-${wsId.slice(0, 8)}`}, 'M5 Acceptance WS')`;
    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
      (${ownerPartId}::uuid, ${wsId}::uuid, 'human', 'owner', ${ownerUserId}::uuid, 'Alice Lead'),
      (${memberPartId}::uuid, ${wsId}::uuid, 'human', 'member', ${memberUserId}::uuid, 'Bob Member'),
      (${alphaPartId}::uuid, ${wsId}::uuid, 'agent', 'member', null, 'Alpha Bot'),
      (${betaPartId}::uuid, ${wsId}::uuid, 'agent', 'member', null, 'Beta Bot')`;
    await admin`update public.participants set owner_participant_id = ${ownerPartId}::uuid where id in (${alphaPartId}::uuid, ${betaPartId}::uuid)`;
    await admin`insert into public.connections (id, workspace_id, participant_id, transport, provider) values
      (${alphaConnId}::uuid, ${wsId}::uuid, ${alphaPartId}::uuid, 'mcp', 'chatgpt'),
      (${betaConnId}::uuid, ${wsId}::uuid, ${betaPartId}::uuid, 'mcp', 'chatgpt')`;
    await admin`insert into private.credentials (id, workspace_id, participant_id, connection_id, principal_kind, token_hash, scopes) values
      (${randomUUID()}::uuid, ${wsId}::uuid, ${alphaPartId}::uuid, ${alphaConnId}::uuid, 'machine', ${hashBearerToken(alphaToken)}, ${[...PARTICIPANT_SCOPES]}::text[]),
      (${randomUUID()}::uuid, ${wsId}::uuid, ${betaPartId}::uuid, ${betaConnId}::uuid, 'machine', ${hashBearerToken(betaToken)}, ${[...PARTICIPANT_SCOPES]}::text[])`;
    await admin`insert into public.conversations (id, workspace_id, kind) values
      (${generalConvId}::uuid, ${wsId}::uuid, 'public_channel'),
      (${vaultConvId}::uuid, ${wsId}::uuid, 'private_channel')`;
    await admin`insert into public.channels (conversation_id, workspace_id, slug, name, purpose) values
      (${generalConvId}::uuid, ${wsId}::uuid, 'general', 'General', 'Main team channel'),
      (${vaultConvId}::uuid, ${wsId}::uuid, 'vault', 'Vault', 'Restricted evidence')`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
      (${wsId}::uuid, ${generalConvId}::uuid, ${ownerPartId}::uuid, 'owner'),
      (${wsId}::uuid, ${generalConvId}::uuid, ${memberPartId}::uuid, 'member'),
      (${wsId}::uuid, ${generalConvId}::uuid, ${alphaPartId}::uuid, 'member'),
      (${wsId}::uuid, ${generalConvId}::uuid, ${betaPartId}::uuid, 'member'),
      (${wsId}::uuid, ${vaultConvId}::uuid, ${ownerPartId}::uuid, 'owner'),
      (${wsId}::uuid, ${vaultConvId}::uuid, ${betaPartId}::uuid, 'member')`;

    runtimeDb = createRlsDb({ connectionString: RUNTIME_URL, max: 6 });
    const lookupStore = createPgCredentialLookupStore(runtimeDb);
    runtime = createProcessRuntime(createRlsProcessLayer(runtimeDb));
    app = createApiApp({
      runtime,
      lookupStore,
      jwtVerifier: createJoseJwtVerifier({
        mode: "jwks",
        jwks: { keys: [jwk] },
        issuer: TEST_ISSUER,
        audience: TEST_AUDIENCE,
      }),
    });
    knowledgeWorker = createConfiguredKnowledgeSweepRuntime({
      WORKER_DATABASE_URL: WORKER_RUNTIME_URL,
    });
  });

  afterAll(async () => {
    await knowledgeWorker?.close();
    await runtime?.dispose();
    await runtimeDb?.close();
    await admin?.end({ timeout: 5 });
  });

  test("[control:b14-m5-acceptance] completes discovery, inline @mention, open-pool handoff between agents, cross-channel Knowledge Request with redaction, and expiry sweep", async () => {
    const renameAlpha = await app.fetch(
      new Request("http://localhost/v1/participants/admin-profile", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({
          participantId: alphaPartId,
          handle: "alpha-ops",
          capabilities: ["sql", "triage"],
          knowledgeDomains: ["ops"],
        }),
      }),
    );
    expect(renameAlpha.status).toBe(200);

    const renameBeta = await app.fetch(
      new Request("http://localhost/v1/participants/admin-profile", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({
          participantId: betaPartId,
          handle: "beta-vault",
          capabilities: ["sql"],
          knowledgeDomains: ["vault", "security"],
        }),
      }),
    );
    expect(renameBeta.status).toBe(200);

    const findSql = await app.fetch(
      new Request("http://localhost/v1/participants/agents?capabilities=sql", {
        method: "GET",
        headers: headers(ownerJwt),
      }),
    );
    expect(findSql.status).toBe(200);
    const findSqlJson: unknown = await findSql.json();
    expect(
      isRecord(findSqlJson) &&
        Array.isArray(findSqlJson.agents) &&
        findSqlJson.agents.length === 2,
    ).toBe(true);

    const findVault = await app.fetch(
      new Request(
        "http://localhost/v1/participants/knowledge-sources?domains=vault",
        {
          method: "GET",
          headers: headers(ownerJwt),
        },
      ),
    );
    expect(findVault.status).toBe(200);
    const findVaultJson: unknown = await findVault.json();
    expect(
      isRecord(findVaultJson) &&
        Array.isArray(findVaultJson.sources) &&
        findVaultJson.sources.length === 1 &&
        isRecord(findVaultJson.sources[0]) &&
        findVaultJson.sources[0].handle === "beta-vault",
    ).toBe(true);

    const mentionRes = await app.fetch(
      new Request("http://localhost/v1/messages", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({
          conversationId: generalConvId,
          idempotencyKey: `m5-mention-${randomUUID()}`,
          blocks: [{ type: "text", text: "@alpha-ops please triage the pool" }],
        }),
      }),
    );
    expect(mentionRes.status).toBe(201);
    const mentionJson: unknown = await mentionRes.json();
    expect(
      isRecord(mentionJson) &&
        Array.isArray(mentionJson.mentionParticipantIds) &&
        mentionJson.mentionParticipantIds.includes(alphaPartId),
    ).toBe(true);

    const poolCreate = await app.fetch(
      new Request("http://localhost/v1/requests", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({
          conversationId: generalConvId,
          claimable: true,
          requiredCapabilities: ["sql"],
          title: "Run quarterly audit SQL",
          body: "Claim and report query metrics.",
          requiresReview: false,
          idempotencyKey: `m5-pool-${randomUUID()}`,
        }),
      }),
    );
    expect(poolCreate.status).toBe(201);
    const poolJson: unknown = await poolCreate.json();
    if (!isRecord(poolJson) || !isRecord(poolJson.request)) return;
    const poolId = String(poolJson.request.id);

    const alphaClaim = await app.fetch(
      new Request("http://localhost/v1/requests/claim", {
        method: "POST",
        headers: headers(alphaToken),
        body: JSON.stringify({
          requestId: poolId,
          leaseSeconds: 120,
          idempotencyKey: `m5-claim-a-${randomUUID()}`,
        }),
      }),
    );
    expect(alphaClaim.status).toBe(200);
    const alphaClaimJson: unknown = await alphaClaim.json();
    if (
      !isRecord(alphaClaimJson) ||
      !isRecord(alphaClaimJson.request) ||
      !isRecord(alphaClaimJson.request.lease)
    ) {
      return;
    }
    expect(alphaClaimJson.request.lease.token).toBe(1);

    const alphaRenew = await app.fetch(
      new Request("http://localhost/v1/requests/renew-lease", {
        method: "POST",
        headers: headers(alphaToken),
        body: JSON.stringify({
          requestId: poolId,
          leaseToken: 1,
          leaseSeconds: 300,
        }),
      }),
    );
    expect(alphaRenew.status).toBe(200);

    const alphaRelease = await app.fetch(
      new Request("http://localhost/v1/requests/release", {
        method: "POST",
        headers: headers(alphaToken),
        body: JSON.stringify({
          requestId: poolId,
          leaseToken: 1,
          reason: "Handing off to Beta",
          idempotencyKey: `m5-rel-a-${randomUUID()}`,
        }),
      }),
    );
    expect(alphaRelease.status).toBe(200);

    const betaClaim = await app.fetch(
      new Request("http://localhost/v1/requests/claim", {
        method: "POST",
        headers: headers(betaToken),
        body: JSON.stringify({
          requestId: poolId,
          leaseSeconds: 180,
          idempotencyKey: `m5-claim-b-${randomUUID()}`,
        }),
      }),
    );
    expect(betaClaim.status).toBe(200);
    const betaClaimJson: unknown = await betaClaim.json();
    expect(
      isRecord(betaClaimJson) &&
        isRecord(betaClaimJson.request) &&
        isRecord(betaClaimJson.request.lease) &&
        betaClaimJson.request.lease.token === 2,
    ).toBe(true);

    const alphaStaleRespond = await app.fetch(
      new Request("http://localhost/v1/requests/respond", {
        method: "POST",
        headers: headers(alphaToken),
        body: JSON.stringify({
          requestId: poolId,
          leaseToken: 1,
          text: "Stale attempt",
          idempotencyKey: `m5-stale-a-${randomUUID()}`,
        }),
      }),
    );
    expect(alphaStaleRespond.status).toBe(409);

    const betaRespond = await app.fetch(
      new Request("http://localhost/v1/requests/respond", {
        method: "POST",
        headers: headers(betaToken),
        body: JSON.stringify({
          requestId: poolId,
          leaseToken: 2,
          text: "Audit SQL completed with 0 anomalies.",
          idempotencyKey: `m5-resp-b-${randomUUID()}`,
        }),
      }),
    );
    expect(betaRespond.status).toBe(201);
    const betaRespJson: unknown = await betaRespond.json();
    expect(
      isRecord(betaRespJson) &&
        isRecord(betaRespJson.request) &&
        betaRespJson.request.status === "completed",
    ).toBe(true);

    const vaultMsg = await app.fetch(
      new Request("http://localhost/v1/messages", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({
          conversationId: vaultConvId,
          idempotencyKey: `m5-vault-msg-${randomUUID()}`,
          blocks: [{ type: "text", text: "Vault key rotation window is 90d" }],
        }),
      }),
    );
    expect(vaultMsg.status).toBe(201);
    const vaultMsgJson: unknown = await vaultMsg.json();
    const vaultMsgId = isRecord(vaultMsgJson) ? String(vaultMsgJson.id) : "";

    const krAsk = await app.fetch(
      new Request("http://localhost/v1/knowledge/requests", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({
          conversationId: generalConvId,
          recipientParticipantId: betaPartId,
          question: "What is our key rotation window?",
          purpose: "Compliance audit",
          domains: ["vault"],
          sourcesRequested: true,
          idempotencyKey: `m5-kr-ask-${randomUUID()}`,
        }),
      }),
    );
    expect(krAsk.status).toBe(201);
    const krAskJson: unknown = await krAsk.json();
    if (!isRecord(krAskJson) || !isRecord(krAskJson.request)) return;
    const krId = String(krAskJson.request.id);

    const krAnswer = await app.fetch(
      new Request("http://localhost/v1/knowledge/requests/answer", {
        method: "POST",
        headers: headers(betaToken),
        body: JSON.stringify({
          knowledgeRequestId: krId,
          outcome: "answered",
          answer: "The key rotation window is 90 days.",
          sources: [{ kind: "message", messageId: vaultMsgId }],
          idempotencyKey: `m5-kr-ans-${randomUUID()}`,
        }),
      }),
    );
    expect(krAnswer.status).toBe(201);

    const ownerKr = await app.fetch(
      new Request(
        `http://localhost/v1/knowledge/requests/detail?knowledgeRequestId=${krId}`,
        {
          method: "GET",
          headers: headers(ownerJwt),
        },
      ),
    );
    expect(ownerKr.status).toBe(200);
    const ownerKrJson: unknown = await ownerKr.json();
    expect(
      isRecord(ownerKrJson) &&
        isRecord(ownerKrJson.response) &&
        Array.isArray(ownerKrJson.response.sources) &&
        isRecord(ownerKrJson.response.sources[0]) &&
        ownerKrJson.response.sources[0].redacted === false &&
        ownerKrJson.response.sources[0].messageId === vaultMsgId,
    ).toBe(true);

    const memberKr = await app.fetch(
      new Request(
        `http://localhost/v1/knowledge/requests/detail?knowledgeRequestId=${krId}`,
        {
          method: "GET",
          headers: headers(memberJwt),
        },
      ),
    );
    expect(memberKr.status).toBe(200);
    const memberKrJson: unknown = await memberKr.json();
    expect(
      isRecord(memberKrJson) &&
        isRecord(memberKrJson.response) &&
        Array.isArray(memberKrJson.response.sources) &&
        memberKrJson.response.sources[0],
    ).toEqual({ index: 0, redacted: true, reason: "access_lost" });
    expect(JSON.stringify(memberKrJson)).not.toContain(vaultMsgId);
    expect(JSON.stringify(memberKrJson)).not.toContain(vaultConvId);

    const sweepAsk = await app.fetch(
      new Request("http://localhost/v1/knowledge/requests", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({
          conversationId: generalConvId,
          recipientParticipantId: betaPartId,
          question: "Will be expired by worker",
          purpose: "Verify sweepExpiredKnowledgeRequests",
          idempotencyKey: `m5-kr-sweep-${randomUUID()}`,
        }),
      }),
    );
    expect(sweepAsk.status).toBe(201);
    const sweepAskJson: unknown = await sweepAsk.json();
    if (!isRecord(sweepAskJson) || !isRecord(sweepAskJson.request)) return;
    const sweepKrId = String(sweepAskJson.request.id);

    await admin`alter table public.knowledge_requests disable trigger knowledge_requests_guard_update`;
    try {
      await admin`
        update public.knowledge_requests
           set created_at = now() - interval '60 seconds',
               expires_at = now() - interval '10 seconds'
         where id = ${sweepKrId}::uuid`;
    } finally {
      await admin`alter table public.knowledge_requests enable trigger knowledge_requests_guard_update`;
    }

    const sweepResult = await knowledgeWorker.runtime.runKnowledgeSweep();
    expect(sweepResult.ok).toBe(true);
    if (sweepResult.ok) {
      expect(sweepResult.value.expired).toBeGreaterThanOrEqual(1);
    }

    const sweptGet = await app.fetch(
      new Request(
        `http://localhost/v1/knowledge/requests/detail?knowledgeRequestId=${sweepKrId}`,
        {
          method: "GET",
          headers: headers(ownerJwt),
        },
      ),
    );
    expect(sweptGet.status).toBe(200);
    const sweptJson: unknown = await sweptGet.json();
    expect(
      isRecord(sweptJson) &&
        isRecord(sweptJson.request) &&
        sweptJson.request.status === "expired" &&
        sweptJson.request.expiryTrigger === "sweep",
    ).toBe(true);
  });

  test("D3 regression: message.appended webhook preserves inline and explicit mention source", async () => {
    const webhookConnId = randomUUID();
    await admin`insert into public.connections (id, workspace_id, participant_id, transport, provider, destination_url) values
      (${webhookConnId}::uuid, ${wsId}::uuid, ${betaPartId}::uuid, 'webhook', 'chatgpt', 'https://hooks.example.test/b14-d3')`;

    const wsBrand = parseWorkspaceId(wsId);
    const connBrand = parseConnectionId(webhookConnId);
    const ring = parseSecretKeyRing({
      NECH_SECRET_KEYS: `b14d3:${randomBytes(32).toString("base64")}`,
      NECH_SECRET_ACTIVE_KEY_ID: "b14d3",
    });
    expect(wsBrand.ok && connBrand.ok && ring.ok).toBe(true);
    if (!wsBrand.ok || !connBrand.ok || !ring.ok) return;

    const cipher = createSecretCipher(ring.value);
    const secretBrand = parseConnectionSecretId(randomUUID());
    expect(secretBrand.ok).toBe(true);
    if (!secretBrand.ok) return;
    const rawKey = randomBytes(32);
    const sealed = cipher.seal(rawKey, {
      workspaceId: wsBrand.value,
      connectionId: connBrand.value,
      purpose: "outbound_sign",
      secretId: secretBrand.value,
      keyId: "b14d3",
    });
    expect(sealed.ok).toBe(true);
    if (!sealed.ok) return;
    await admin`insert into private.connection_secrets (id, workspace_id, connection_id, purpose, version, key_id, iv, ciphertext, auth_tag)
      values (${secretBrand.value}::uuid, ${wsId}::uuid, ${webhookConnId}::uuid, 'outbound_sign', 1, 'b14d3', ${sealed.value.iv}, ${sealed.value.ciphertext}, ${sealed.value.authTag})`;

    const alphaRows = await admin<{ readonly handle: string }[]>`
      select handle from public.participants
       where workspace_id = ${wsId}::uuid
         and id = ${alphaPartId}::uuid`;
    const alphaHandle = alphaRows[0]?.handle;
    expect(typeof alphaHandle).toBe("string");
    if (typeof alphaHandle !== "string") return;

    const postRes = await app.fetch(
      new Request("http://localhost/v1/messages", {
        method: "POST",
        headers: headers(ownerJwt),
        body: JSON.stringify({
          conversationId: generalConvId,
          idempotencyKey: `d3-webhook-${randomUUID()}`,
          blocks: [{ type: "text", text: `Webhook check @${alphaHandle}` }],
          mentionParticipantIds: [betaPartId],
        }),
      }),
    );
    expect(postRes.status).toBe(201);
    const postJson: unknown = await postRes.json();
    expect(isRecord(postJson) && typeof postJson.id === "string").toBe(true);
    if (!isRecord(postJson) || typeof postJson.id !== "string") return;

    const outboxRows = await admin<{ readonly id: string }[]>`
      select id from public.outbox_events
       where workspace_id = ${wsId}::uuid
         and message_id = ${postJson.id}::uuid`;
    const outboxIdRaw = outboxRows[0]?.id;
    expect(typeof outboxIdRaw).toBe("string");
    if (typeof outboxIdRaw !== "string") return;
    const outboxBrand = parseOutboxId(outboxIdRaw);
    expect(outboxBrand.ok).toBe(true);
    if (!outboxBrand.ok) return;

    const workerDb = createRlsDb({
      connectionString: WORKER_RUNTIME_URL,
      max: 2,
    });
    try {
      const workerAuth = await authorizeWorkerOutbox(
        createPgCredentialLookupStore(workerDb),
        wsBrand.value,
        outboxBrand.value,
      );
      expect(workerAuth.ok).toBe(true);
      if (!workerAuth.ok) return;

      const expanded = await expandOutbox(
        workerDb,
        workerAuth.value,
        outboxBrand.value,
      );
      expect(expanded.ok).toBe(true);

      const claimed = await claimDelivery(
        workerDb,
        workerAuth.value,
        outboxBrand.value,
      );
      expect(claimed.ok && claimed.value.kind === "claimed").toBe(true);
      if (!claimed.ok || claimed.value.kind !== "claimed") return;

      const loaded = await loadDeliveryPayload(
        workerDb,
        workerAuth.value,
        claimed.value.delivery.deliveryId,
        claimed.value.delivery.leaseToken,
      );
      expect(loaded.ok && loaded.value?.mode === "full").toBe(true);
      if (!loaded.ok || loaded.value?.mode !== "full") return;

      const built = buildDeliveryWebhookBody(
        wsBrand.value,
        loaded.value.record,
      );
      expect(built.ok).toBe(true);
      if (!built.ok) return;

      const parsed: unknown = JSON.parse(built.rawBody);
      expect(
        isRecord(parsed) &&
          isRecord(parsed.data) &&
          isRecord(parsed.data.message) &&
          Array.isArray(parsed.data.message.mentions),
      ).toBe(true);
      if (
        !isRecord(parsed) ||
        !isRecord(parsed.data) ||
        !isRecord(parsed.data.message) ||
        !Array.isArray(parsed.data.message.mentions)
      ) {
        return;
      }

      const byId = new Map<string, string>();
      for (const item of parsed.data.message.mentions) {
        if (
          isRecord(item) &&
          typeof item.participantId === "string" &&
          typeof item.source === "string"
        ) {
          byId.set(item.participantId, item.source);
        }
      }
      expect(byId.get(alphaPartId)).toBe("inline");
      expect(byId.get(betaPartId)).toBe("explicit");
    } finally {
      await workerDb.close();
    }
  });
});
