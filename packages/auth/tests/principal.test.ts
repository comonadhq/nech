import { createHmac, randomBytes } from "node:crypto";
import { describe, expect, test } from "bun:test";
import {
  verifiedEmailClaims,
  authenticateBearerToken,
  authenticateHumanJwt,
  authenticateStreamTicket,
  authenticateWebhookBinding,
  authorizeWorkerArtefactScan,
  authorizeWorkerHandoffExport,
  authorizeWorkerKnowledgeExpiry,
  authorizeWorkerOutbox,
  authorizeWorkerApprovalExpiry,
  parseApprovalId,
  authorizeWorkerHeldWake,
  parseHeldWakeId,
  authorizeWorkerRequest,
  computeSha256Hex,
  createHs256JwtVerifier,
  generateArtefactId,
  generateArtefactVersionId,
  generateParticipantToken,
  generateStreamTicket,
  hashBearerToken,
  isStreamTicket,
  isVerifiedPrincipal,
  listWorkspacesForHumanJwt,
  PARTICIPANT_SCOPES,
  PARTICIPANT_TOKEN_PREFIX,
  parseArtefactId,
  parseArtefactVersionId,
  parseConnectionId,
  parseConnectionSecretId,
  parseConversationId,
  parseHandoffExportId,
  parseHandoffId,
  parseHandoffItemId,
  parseHandoffTransitionId,
  parseKnowledgeRequestId,
  parseKnowledgeResponseId,
  parseMemoryConflictId,
  parseMemoryId,
  parseOutboxId,
  parseParticipantId,
  parseRequestId,
  parseScopes,
  parseWorkspaceId,
  toRlsBinding,
  type ArtefactScanLookupStore,
  type CredentialLookupRow,
  type CredentialLookupStore,
  type HandoffExportLookupStore,
  type HumanLookupRow,
  type HumanWorkspaceLookupRow,
  type KnowledgeExpiryLookupStore,
  type RequestSweepLookupStore,
  type StreamTicketConsumeRow,
  type WebhookBindingLookupStore,
  type WorkerArtefactVersionLookupRow,
  type WorkerHandoffExportLookupRow,
  type WorkerKnowledgeRequestLookupRow,
  type WorkerOutboxLookupRow,
  type WorkerRequestLookupRow,
} from "../src/principal";
import {
  createSecretCipher,
  formatSigningSecret,
  generateOutboundSigningSecret,
  parseInboundSigningSecret,
  parseSecretKeyRing,
} from "../src/secret-cipher";

const TEST_SECRET = "nech-unit-test-hs256-secret-32-bytes";
const TEST_ISS = "http://127.0.0.1:55321/auth/v1";
const TEST_AUD = "authenticated";

function signJwt(
  payload: Readonly<Record<string, unknown>>,
  secret: string = TEST_SECRET,
  header: Readonly<Record<string, unknown>> = { alg: "HS256", typ: "JWT" },
): string {
  const encodedHeader = Buffer.from(JSON.stringify(header), "utf8").toString(
    "base64url",
  );
  const encodedPayload = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url",
  );
  const signature = createHmac("sha256", secret)
    .update(`${encodedHeader}.${encodedPayload}`, "utf8")
    .digest("base64url");
  return `${encodedHeader}.${encodedPayload}.${signature}`;
}

const WORKSPACE_A = "11111111-1111-4111-8111-111111111111";
const WORKSPACE_B = "22222222-2222-4222-8222-222222222222";
const PARTICIPANT_A = "33333333-3333-4333-8333-333333333333";
const USER_A = "44444444-4444-4444-8444-444444444444";
const CONNECTION_A = "55555555-5555-4555-8555-555555555555";
const CREDENTIAL_A = "66666666-6666-4666-8666-666666666666";
const CONTACT_A = "77777777-7777-4777-8777-777777777777";
const OUTBOX_A = "88888888-8888-4888-8888-888888888888";

function createFakeStore(options: {
  readonly credentials?: Readonly<Record<string, CredentialLookupRow>>;
  readonly human?: HumanLookupRow;
  readonly humanWorkspaces?: readonly HumanWorkspaceLookupRow[];
  readonly outbox?: WorkerOutboxLookupRow;
  readonly tickets?: Map<string, StreamTicketConsumeRow>;
}): CredentialLookupStore {
  return {
    async consumeContactBudget() {
      return { ok: true, value: { _tag: "Allowed" } };
    },
    async lookupCredentialByHash(tokenHash) {
      return { ok: true, value: options.credentials?.[tokenHash] };
    },
    async lookupOAuthAccessCredentialByHash() {
      return { ok: true, value: undefined };
    },
    async lookupHumanParticipant() {
      return { ok: true, value: options.human };
    },
    async listHumanWorkspaces() {
      return { ok: true, value: options.humanWorkspaces ?? [] };
    },
    async lookupOutboxForWorker() {
      return { ok: true, value: options.outbox };
    },
    async consumeStreamTicket(tokenHash, workspaceId) {
      const ticket = options.tickets?.get(tokenHash);
      if (ticket === undefined || ticket.workspaceId !== workspaceId) {
        return { ok: true, value: undefined };
      }
      options.tickets?.delete(tokenHash);
      return { ok: true, value: ticket };
    },
  };
}

describe("opaque verified Principal constructors and lookup contracts", () => {
  test("authenticates machine and external-contact bearer tokens and maps RLS bindings", async () => {
    const wsA = parseWorkspaceId(WORKSPACE_A);
    const wsB = parseWorkspaceId(WORKSPACE_B);
    expect(wsA.ok && wsB.ok).toBe(true);
    if (!wsA.ok || !wsB.ok) return;

    const machineToken = "nech_tok_machine_secret_fixture";
    const contactToken = "nech_tok_contact_secret_fixture";
    const expiredToken = "nech_tok_expired_fixture";
    const revokedToken = "nech_tok_revoked_fixture";

    const store = createFakeStore({
      credentials: {
        [hashBearerToken(machineToken)]: {
          credentialId: CREDENTIAL_A,
          workspaceId: WORKSPACE_A,
          participantId: PARTICIPANT_A,
          connectionId: CONNECTION_A,
          contactId: null,
          principalKind: "machine",
          contactStatus: null,
          scopes: ["messages:send", "messages:read"],
          revokedAt: null,
          expiresAt: new Date("2026-12-10T00:00:00Z"),
        },
        [hashBearerToken(contactToken)]: {
          credentialId: CREDENTIAL_A,
          workspaceId: WORKSPACE_A,
          participantId: PARTICIPANT_A,
          connectionId: null,
          contactId: CONTACT_A,
          principalKind: "external-contact",
          contactStatus: "active",
          scopes: ["messages:send"],
          revokedAt: null,
          expiresAt: null,
        },
        [hashBearerToken(expiredToken)]: {
          credentialId: CREDENTIAL_A,
          workspaceId: WORKSPACE_A,
          participantId: PARTICIPANT_A,
          connectionId: CONNECTION_A,
          contactId: null,
          principalKind: "machine",
          contactStatus: null,
          scopes: ["messages:send"],
          revokedAt: null,
          expiresAt: new Date("2026-12-01T00:00:00Z"),
        },
        [hashBearerToken(revokedToken)]: {
          credentialId: CREDENTIAL_A,
          workspaceId: WORKSPACE_A,
          participantId: PARTICIPANT_A,
          connectionId: CONNECTION_A,
          contactId: null,
          principalKind: "machine",
          contactStatus: null,
          scopes: ["messages:send"],
          revokedAt: new Date("2026-12-01T12:00:00Z"),
          expiresAt: null,
        },
      },
    });

    const fixedNow = () => new Date("2026-12-02T00:00:00Z");

    const machine = await authenticateBearerToken(
      store,
      machineToken,
      wsA.value,
      fixedNow,
    );
    expect(machine.ok).toBe(true);
    if (machine.ok) {
      expect(isVerifiedPrincipal(machine.value)).toBe(true);
      expect(toRlsBinding(machine.value)).toEqual({
        role: "nech_tenant",
        workspaceId: wsA.value,
        principalKind: "machine",
        participantId: PARTICIPANT_A,
        userId: "",
        credentialId: CREDENTIAL_A,
        connectionId: CONNECTION_A,
        contactId: "",
        outboxId: "",
        requestId: "",
        artefactVersionId: "",
        handoffExportId: "",
        heldWakeId: "",
        approvalId: "",
        knowledgeRequestId: "",
        adapterDeliveryId: "",
        authMode: "participant-token",
      });
    }

    const contact = await authenticateBearerToken(
      store,
      contactToken,
      wsA.value,
      fixedNow,
    );
    expect(contact.ok).toBe(true);
    if (contact.ok) {
      expect(toRlsBinding(contact.value)).toEqual({
        role: "nech_tenant",
        workspaceId: wsA.value,
        principalKind: "external-contact",
        participantId: PARTICIPANT_A,
        userId: "",
        credentialId: CREDENTIAL_A,
        connectionId: "",
        contactId: CONTACT_A,
        outboxId: "",
        requestId: "",
        artefactVersionId: "",
        handoffExportId: "",
        heldWakeId: "",
        approvalId: "",
        knowledgeRequestId: "",
        adapterDeliveryId: "",
        authMode: "external-contact-token",
      });
    }

    expect(
      await authenticateBearerToken(store, machineToken, wsB.value, fixedNow),
    ).toEqual({
      ok: false,
      error: { _tag: "Forbidden", reason: "credential workspace mismatch" },
    });

    expect(
      await authenticateBearerToken(store, expiredToken, wsA.value, fixedNow),
    ).toEqual({
      ok: false,
      error: { _tag: "Unauthenticated", reason: "credential expired" },
    });

    expect(
      await authenticateBearerToken(store, revokedToken, wsA.value, fixedNow),
    ).toEqual({
      ok: false,
      error: { _tag: "Forbidden", reason: "credential revoked" },
    });
  });

  test("authenticates verified human JWTs, blocks spread forgery, and restricts workers to one workspace and outbox row", async () => {
    const wsA = parseWorkspaceId(WORKSPACE_A);
    const wsB = parseWorkspaceId(WORKSPACE_B);
    const outboxA = parseOutboxId(OUTBOX_A);
    expect(wsA.ok && wsB.ok && outboxA.ok).toBe(true);
    if (!wsA.ok || !wsB.ok || !outboxA.ok) return;

    const store = createFakeStore({
      human: {
        workspaceId: WORKSPACE_A,
        participantId: PARTICIPANT_A,
        userId: USER_A,
        role: "owner",
        revokedAt: null,
      },
      outbox: {
        workspaceId: WORKSPACE_A,
        outboxId: OUTBOX_A,
      },
    });
    const verifier = createHs256JwtVerifier({
      secret: TEST_SECRET,
      issuer: TEST_ISS,
      audience: TEST_AUD,
    });
    const fixedNow = () => new Date("2026-12-02T00:00:00Z");
    const fixedSec = Math.floor(fixedNow().getTime() / 1000);

    const validJwt = signJwt({
      sub: USER_A,
      iss: TEST_ISS,
      aud: TEST_AUD,
      exp: fixedSec + 600,
    });
    const badSigJwt = signJwt(
      { sub: USER_A, iss: TEST_ISS, aud: TEST_AUD, exp: fixedSec + 600 },
      "wrong-secret",
    );
    const algNoneJwt = signJwt(
      { sub: USER_A, iss: TEST_ISS, aud: TEST_AUD, exp: fixedSec + 600 },
      TEST_SECRET,
      { alg: "none", typ: "JWT" },
    );
    const expiredJwt = signJwt({
      sub: USER_A,
      iss: TEST_ISS,
      aud: TEST_AUD,
      exp: fixedSec - 1,
    });

    expect(
      await authenticateHumanJwt(
        verifier,
        store,
        badSigJwt,
        wsA.value,
        fixedNow,
      ),
    ).toEqual({
      ok: false,
      error: { _tag: "Unauthenticated", reason: "invalid jwt signature" },
    });
    expect(
      await authenticateHumanJwt(
        verifier,
        store,
        algNoneJwt,
        wsA.value,
        fixedNow,
      ),
    ).toEqual({
      ok: false,
      error: { _tag: "Unauthenticated", reason: "unsupported jwt alg" },
    });
    expect(
      await authenticateHumanJwt(
        verifier,
        store,
        expiredJwt,
        wsA.value,
        fixedNow,
      ),
    ).toEqual({
      ok: false,
      error: { _tag: "Unauthenticated", reason: "jwt expired" },
    });

    const human = await authenticateHumanJwt(
      verifier,
      store,
      validJwt,
      wsA.value,
      fixedNow,
    );
    expect(human.ok).toBe(true);
    if (human.ok) {
      expect(human.value.authMode).toBe("jwt");
      expect(isVerifiedPrincipal(human.value)).toBe(true);
      const spreadForged = { ...human.value, workspaceId: wsB.value };
      expect(isVerifiedPrincipal(spreadForged)).toBe(false);
      expect(toRlsBinding(human.value)).toEqual({
        role: "nech_tenant",
        workspaceId: wsA.value,
        principalKind: "human",
        participantId: PARTICIPANT_A,
        userId: USER_A,
        credentialId: "",
        connectionId: "",
        contactId: "",
        outboxId: "",
        requestId: "",
        artefactVersionId: "",
        handoffExportId: "",
        heldWakeId: "",
        approvalId: "",
        knowledgeRequestId: "",
        adapterDeliveryId: "",
        authMode: "supabase-jwt",
      });
      expect(human.value.scopes).toEqual([...PARTICIPANT_SCOPES]);
    }

    const worker = await authorizeWorkerOutbox(store, wsA.value, outboxA.value);
    expect(worker.ok).toBe(true);
    if (worker.ok) {
      expect(isVerifiedPrincipal(worker.value)).toBe(true);
      expect(
        isVerifiedPrincipal({ ...worker.value, workspaceId: wsB.value }),
      ).toBe(false);
      expect(toRlsBinding(worker.value)).toEqual({
        role: "nech_worker",
        workspaceId: wsA.value,
        principalKind: "worker",
        participantId: "",
        userId: "",
        credentialId: "",
        connectionId: "",
        contactId: "",
        outboxId: OUTBOX_A,
        requestId: "",
        artefactVersionId: "",
        handoffExportId: "",
        heldWakeId: "",
        approvalId: "",
        knowledgeRequestId: "",
        adapterDeliveryId: "",
        authMode: "worker-task",
      });
    }

    expect(
      await authorizeWorkerOutbox(store, wsB.value, outboxA.value),
    ).toEqual({
      ok: false,
      error: { _tag: "Forbidden", reason: "outbox workspace mismatch" },
    });

    const parsedReqId = parseRequestId("99999999-9999-4999-8999-999999999999");
    expect(parsedReqId.ok).toBe(true);
    if (!parsedReqId.ok) return;

    const sweepStore: RequestSweepLookupStore = {
      async lookupRequestForWorker(_workspaceId, requestId) {
        if (requestId !== parsedReqId.value) {
          return { ok: true, value: undefined };
        }
        const row: WorkerRequestLookupRow = {
          workspaceId: WORKSPACE_A,
          requestId: parsedReqId.value,
        };
        return { ok: true, value: row };
      },
    };
    const sweepPrincipal = await authorizeWorkerRequest(
      sweepStore,
      wsA.value,
      parsedReqId.value,
    );
    expect(sweepPrincipal.ok).toBe(true);
    if (sweepPrincipal.ok) {
      expect(isVerifiedPrincipal(sweepPrincipal.value)).toBe(true);
      expect(sweepPrincipal.value.task).toBe("sweep-expired-requests");
      expect(toRlsBinding(sweepPrincipal.value)).toEqual({
        role: "nech_worker",
        workspaceId: wsA.value,
        principalKind: "worker",
        participantId: "",
        userId: "",
        credentialId: "",
        connectionId: "",
        contactId: "",
        outboxId: "",
        requestId: parsedReqId.value,
        artefactVersionId: "",
        handoffExportId: "",
        heldWakeId: "",
        approvalId: "",
        knowledgeRequestId: "",
        adapterDeliveryId: "",
        authMode: "worker-task",
      });
    }
    expect(
      await authorizeWorkerRequest(sweepStore, wsB.value, parsedReqId.value),
    ).toEqual({
      ok: false,
      error: { _tag: "Forbidden", reason: "request workspace mismatch" },
    });
    expect(
      await authorizeWorkerRequest(
        {
          async lookupRequestForWorker() {
            return { ok: true, value: undefined };
          },
        },
        wsA.value,
        parsedReqId.value,
      ),
    ).toEqual({
      ok: false,
      error: { _tag: "Forbidden", reason: "request row not found" },
    });

    const parsedAllScopes = parseScopes([...PARTICIPANT_SCOPES]);
    expect(parsedAllScopes).toEqual({
      ok: true,
      value: [...PARTICIPANT_SCOPES],
    });
    expect(PARTICIPANT_SCOPES.length).toBe(17);
    expect(PARTICIPANT_SCOPES.join(" ").length).toBe(256);
    expect(PARTICIPANT_SCOPES).toContain("invitations:write");
  });

  test("lists active workspaces for a verified human JWT and rejects invalid tokens", async () => {
    const verifier = createHs256JwtVerifier({
      secret: TEST_SECRET,
      issuer: TEST_ISS,
      audience: TEST_AUD,
    });
    const now = new Date("2026-12-06T00:00:00Z");
    const validJwt = signJwt({
      iss: TEST_ISS,
      aud: TEST_AUD,
      sub: USER_A,
      exp: Math.floor(now.getTime() / 1000) + 3600,
    });
    const store = createFakeStore({
      humanWorkspaces: [
        {
          workspaceId: WORKSPACE_A,
          workspaceSlug: "alpha",
          workspaceName: "Alpha",
          participantId: PARTICIPANT_A,
          role: "owner",
        },
      ],
    });
    const parsedWs = parseWorkspaceId(WORKSPACE_A);
    const parsedPart = parseParticipantId(PARTICIPANT_A);
    expect(parsedWs.ok && parsedPart.ok).toBe(true);
    if (!parsedWs.ok || !parsedPart.ok) return;
    const listed = await listWorkspacesForHumanJwt(
      verifier,
      store,
      validJwt,
      () => now,
    );
    expect(listed.ok).toBe(true);
    if (listed.ok) {
      expect(listed.value).toEqual([
        {
          workspaceId: parsedWs.value,
          workspaceSlug: "alpha",
          workspaceName: "Alpha",
          participantId: parsedPart.value,
          role: "owner",
        },
      ]);
    }
    const invalid = await listWorkspacesForHumanJwt(
      verifier,
      store,
      "nech_not_a_jwt_token",
      () => now,
    );
    expect(invalid.ok).toBe(false);
    if (!invalid.ok) {
      expect(invalid.error._tag).toBe("Unauthenticated");
    }
  });

  test("rejects malformed UUIDs for WorkspaceId", () => {
    expect(parseWorkspaceId("not-a-uuid")).toEqual({
      ok: false,
      error: 'invalid Workspace UUID "not-a-uuid"',
    });
  });

  test("[control:realtime-ticket-prefix-auth] rejects nech_rt_ stream tickets on authenticateBearerToken and consumes valid tickets once", async () => {
    const wsA = parseWorkspaceId(WORKSPACE_A);
    const wsB = parseWorkspaceId(WORKSPACE_B);
    const convA = parseConversationId("99999999-9999-4999-8999-999999999999");
    expect(wsA.ok && wsB.ok && convA.ok).toBe(true);
    if (!wsA.ok || !wsB.ok || !convA.ok) return;

    const generated = generateStreamTicket();
    expect(isStreamTicket(generated.rawToken)).toBe(true);
    expect(isStreamTicket("nech_tok_not_a_ticket")).toBe(false);

    let credentialLookups = 0;
    const now = new Date("2026-12-07T12:00:00Z");
    const ticketMap = new Map<string, StreamTicketConsumeRow>([
      [
        generated.tokenHash,
        {
          workspaceId: WORKSPACE_A,
          participantId: PARTICIPANT_A,
          userId: USER_A,
          conversationId: convA.value,
          streamExpiresAt: new Date("2026-12-07T12:15:00Z"),
        },
      ],
    ]);
    const baseStore = createFakeStore({ tickets: ticketMap });
    const store: CredentialLookupStore = {
      ...baseStore,
      async consumeContactBudget() {
        return { ok: true, value: { _tag: "Allowed" } };
      },
      async lookupCredentialByHash(tokenHash) {
        credentialLookups += 1;
        return baseStore.lookupCredentialByHash(tokenHash);
      },
    };

    const nonSseRejected = await authenticateBearerToken(
      store,
      generated.rawToken,
      wsA.value,
      () => now,
    );
    expect(nonSseRejected.ok).toBe(false);
    if (!nonSseRejected.ok) {
      expect(nonSseRejected.error._tag).toBe("Unauthenticated");
    }
    expect(credentialLookups).toBe(0);

    const wrongWorkspace = await authenticateStreamTicket(
      store,
      generated.rawToken,
      wsB.value,
      () => now,
    );
    expect(wrongWorkspace.ok).toBe(false);
    expect(ticketMap.has(generated.tokenHash)).toBe(true);

    const firstUse = await authenticateStreamTicket(
      store,
      generated.rawToken,
      wsA.value,
      () => now,
    );
    expect(firstUse.ok).toBe(true);
    if (firstUse.ok) {
      expect(isVerifiedPrincipal(firstUse.value.principal)).toBe(true);
      expect(firstUse.value.principal.authMode).toBe("jwt");
      expect(firstUse.value.principal.scopes).toEqual([...PARTICIPANT_SCOPES]);
      expect(firstUse.value.conversationId).toBe(convA.value);
    }

    const replay = await authenticateStreamTicket(
      store,
      generated.rawToken,
      wsA.value,
      () => now,
    );
    expect(replay.ok).toBe(false);
    if (!replay.ok) {
      expect(replay.error._tag).toBe("Unauthenticated");
    }
  });

  test("generates nech_pat_ participant tokens, carries credentialExpiresAt, and seals webhook binding principals", async () => {
    const wsA = parseWorkspaceId(WORKSPACE_A);
    const connA = parseConnectionId(CONNECTION_A);
    const secretA = parseConnectionSecretId(
      "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    );
    expect(wsA.ok && connA.ok && secretA.ok).toBe(true);
    if (!wsA.ok || !connA.ok || !secretA.ok) return;

    const generated = generateParticipantToken();
    expect(generated.rawToken.startsWith(PARTICIPANT_TOKEN_PREFIX)).toBe(true);
    expect(generated.rawToken).toMatch(/^nech_pat_[A-Za-z0-9_-]{43}$/);
    expect(generated.tokenHash).toBe(hashBearerToken(generated.rawToken));
    expect(generated.tokenHash).toMatch(/^[0-9a-f]{64}$/);
    expect(generated.tokenHint).toBe(generated.rawToken.slice(-4));

    const expiresAt = new Date("2026-12-10T00:00:00Z");
    const store = createFakeStore({
      credentials: {
        [generated.tokenHash]: {
          credentialId: CREDENTIAL_A,
          workspaceId: WORKSPACE_A,
          participantId: PARTICIPANT_A,
          connectionId: CONNECTION_A,
          contactId: null,
          principalKind: "machine",
          contactStatus: null,
          scopes: ["messages:read"],
          revokedAt: null,
          expiresAt,
        },
      },
    });
    const authed = await authenticateBearerToken(
      store,
      generated.rawToken,
      wsA.value,
      () => new Date("2026-12-08T00:00:00Z"),
    );
    expect(authed.ok).toBe(true);
    if (authed.ok && authed.value.kind === "machine") {
      expect(authed.value.credentialExpiresAt).toEqual(expiresAt);
    }

    const webhookStore: WebhookBindingLookupStore = {
      async lookupWebhookBinding(connectionId, provider) {
        if (connectionId !== connA.value || provider === "grok") {
          return { ok: true, value: [] };
        }
        return {
          ok: true,
          value: [
            {
              workspaceId: WORKSPACE_A,
              participantId: PARTICIPANT_A,
              connectionId: CONNECTION_A,
              provider: "chatgpt",
              credentialId: CREDENTIAL_A,
              secretId: secretA.value,
              keyId: "k1",
              iv: Buffer.alloc(12, 1),
              ciphertext: Buffer.alloc(32, 2),
              authTag: Buffer.alloc(16, 3),
            },
          ],
        };
      },
    };
    const candidates = await authenticateWebhookBinding(
      webhookStore,
      connA.value,
      "chatgpt",
    );
    expect(candidates.ok).toBe(true);
    if (candidates.ok) {
      expect(candidates.value).toHaveLength(1);
      const first = candidates.value[0];
      expect(first).toBeDefined();
      if (first !== undefined) {
        expect(isVerifiedPrincipal(first.principal)).toBe(true);
        expect(first.principal.scopes).toEqual(["messages:send"]);
        expect(first.principal.credentialExpiresAt).toBeNull();
      }
    }
  });

  test("[control:b08-keyring-boot] parses strict 1..8 AES-256 secret key rings and rejects malformed configs", () => {
    const k1 = randomBytes(32).toString("base64");
    const k2 = randomBytes(32).toString("base64");

    const okRing = parseSecretKeyRing({
      NECH_SECRET_KEYS: `k1:${k1},k2:${k2}`,
      NECH_SECRET_ACTIVE_KEY_ID: "k2",
    });
    expect(okRing.ok).toBe(true);
    if (okRing.ok) {
      expect(okRing.value.activeKeyId).toBe("k2");
      expect(okRing.value.keys.size).toBe(2);
    }

    expect(parseSecretKeyRing({}).ok).toBe(false);
    expect(parseSecretKeyRing({ NECH_SECRET_KEYS: `k1:${k1}` }).ok).toBe(false);
    expect(
      parseSecretKeyRing({
        NECH_SECRET_KEYS: `k1:${k1}`,
        NECH_SECRET_ACTIVE_KEY_ID: "k2",
      }).ok,
    ).toBe(false);
    expect(
      parseSecretKeyRing({
        NECH_SECRET_KEYS: `k1:${k1},k1:${k2}`,
        NECH_SECRET_ACTIVE_KEY_ID: "k1",
      }).ok,
    ).toBe(false);
    expect(
      parseSecretKeyRing({
        NECH_SECRET_KEYS: `k1:${randomBytes(16).toString("base64")}`,
        NECH_SECRET_ACTIVE_KEY_ID: "k1",
      }).ok,
    ).toBe(false);
    expect(
      parseSecretKeyRing({
        NECH_SECRET_KEYS: `k1:${k1.replace(/=+$/, "")}`,
        NECH_SECRET_ACTIVE_KEY_ID: "k1",
      }).ok,
    ).toBe(false);
    expect(
      parseSecretKeyRing({
        NECH_SECRET_KEYS: `BadKey:${k1}`,
        NECH_SECRET_ACTIVE_KEY_ID: "BadKey",
      }).ok,
    ).toBe(false);
    expect(
      parseSecretKeyRing({
        NECH_SECRET_KEYS: `k1:${k1}`,
        NECH_SECRET_ACTIVE_KEY_ID: " k1 ",
      }).ok,
    ).toBe(false);
    const nineKeys = Array.from(
      { length: 9 },
      (_, idx) => `k${idx}:${randomBytes(32).toString("base64")}`,
    ).join(",");
    expect(
      parseSecretKeyRing({
        NECH_SECRET_KEYS: nineKeys,
        NECH_SECRET_ACTIVE_KEY_ID: "k0",
      }).ok,
    ).toBe(false);

    const swapped = parseSecretKeyRing({
      NECH_SECRET_KEYS: `${k1}:k1,k2:${k2}`,
      NECH_SECRET_ACTIVE_KEY_ID: "k2",
    });
    expect(swapped.ok).toBe(false);
    if (!swapped.ok) {
      expect(swapped.error.reason).not.toContain(k1);
      expect(swapped.error.reason).not.toContain(k2);
    }
  });

  test("[control:b08-secret-envelope-fail] enforces AES-256-GCM 12B IV, 16B tag, and full AAD binding", () => {
    const wsA = parseWorkspaceId(WORKSPACE_A);
    const wsB = parseWorkspaceId(WORKSPACE_B);
    const connA = parseConnectionId(CONNECTION_A);
    const secretA = parseConnectionSecretId(
      "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
    );
    const secretB = parseConnectionSecretId(
      "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    );
    expect(wsA.ok && wsB.ok && connA.ok && secretA.ok && secretB.ok).toBe(true);
    if (!wsA.ok || !wsB.ok || !connA.ok || !secretA.ok || !secretB.ok) return;

    const k1 = randomBytes(32).toString("base64");
    const k2 = randomBytes(32).toString("base64");
    const ring = parseSecretKeyRing({
      NECH_SECRET_KEYS: `k1:${k1},k2:${k2}`,
      NECH_SECRET_ACTIVE_KEY_ID: "k1",
    });
    expect(ring.ok).toBe(true);
    if (!ring.ok) return;

    const cipher = createSecretCipher(ring.value);
    const plaintext = randomBytes(32);
    const sealed = cipher.seal(plaintext, {
      workspaceId: wsA.value,
      connectionId: connA.value,
      purpose: "inbound_verify",
      secretId: secretA.value,
    });
    expect(sealed.ok).toBe(true);
    if (!sealed.ok) return;

    const opened = cipher.open(sealed.value, {
      workspaceId: wsA.value,
      connectionId: connA.value,
      purpose: "inbound_verify",
      secretId: secretA.value,
    });
    expect(opened.ok).toBe(true);
    if (opened.ok) {
      expect(opened.value.equals(plaintext)).toBe(true);
    }

    expect(
      cipher.open(sealed.value, {
        workspaceId: wsB.value,
        connectionId: connA.value,
        purpose: "inbound_verify",
        secretId: secretA.value,
      }).ok,
    ).toBe(false);
    expect(
      cipher.open(sealed.value, {
        workspaceId: wsA.value,
        connectionId: connA.value,
        purpose: "outbound_sign",
        secretId: secretA.value,
      }).ok,
    ).toBe(false);
    expect(
      cipher.open(sealed.value, {
        workspaceId: wsA.value,
        connectionId: connA.value,
        purpose: "inbound_verify",
        secretId: secretB.value,
      }).ok,
    ).toBe(false);
    expect(
      cipher.open(
        { ...sealed.value, keyId: "k2" },
        {
          workspaceId: wsA.value,
          connectionId: connA.value,
          purpose: "inbound_verify",
          secretId: secretA.value,
        },
      ).ok,
    ).toBe(false);
    expect(
      cipher.open(
        { ...sealed.value, iv: Buffer.alloc(16, 1) },
        {
          workspaceId: wsA.value,
          connectionId: connA.value,
          purpose: "inbound_verify",
          secretId: secretA.value,
        },
      ).ok,
    ).toBe(false);
    expect(
      cipher.open(
        { ...sealed.value, authTag: sealed.value.authTag.subarray(0, 4) },
        {
          workspaceId: wsA.value,
          connectionId: connA.value,
          purpose: "inbound_verify",
          secretId: secretA.value,
        },
      ).ok,
    ).toBe(false);
    const flipped = Buffer.from(sealed.value.ciphertext);
    const firstByte = flipped[0];
    if (firstByte !== undefined) flipped[0] = firstByte ^ 0xff;
    expect(
      cipher.open(
        { ...sealed.value, ciphertext: flipped },
        {
          workspaceId: wsA.value,
          connectionId: connA.value,
          purpose: "inbound_verify",
          secretId: secretA.value,
        },
      ).ok,
    ).toBe(false);
  });

  test("[control:waitlist-claim-purpose] a waitlist claim opens only for its own purpose and while its key stays in the ring", () => {
    const workspace = parseWorkspaceId(WORKSPACE_A);
    if (!workspace.ok) throw new Error("invalid test workspace");
    const oldKey = ["k1", Buffer.alloc(32, 1)] as const;
    const newKey = ["k2", Buffer.alloc(32, 2)] as const;
    const before = createSecretCipher({
      activeKeyId: "k1",
      keys: new Map([oldKey]),
    });
    const overlap = createSecretCipher({
      activeKeyId: "k2",
      keys: new Map([oldKey, newKey]),
    });
    const after = createSecretCipher({
      activeKeyId: "k2",
      keys: new Map([newKey]),
    });
    const plaintext = randomBytes(32);
    const event = {
      workspaceId: workspace.value,
      subscriptionId: "subscription",
      slot: "current",
    } as const;
    const claim = before.sealWaitlistClaim(plaintext);
    const other = before.sealMcpEventSecret(plaintext, event);
    if (!claim.ok || !other.ok) throw new Error("the test secret did not seal");

    expect(overlap.openWaitlistClaim(claim.value)).toEqual({
      ok: true,
      value: plaintext,
    });
    expect([
      after.openWaitlistClaim(claim.value).ok,
      before.openWaitlistClaim(other.value).ok,
      before.openMcpEventSecret(claim.value, event).ok,
    ]).toEqual([false, false, false]);
  });

  test("[control:b08-secret-input] validates pasted inbound secrets strictly and mints 32B whsec_ outbound secrets", () => {
    const generated = generateOutboundSigningSecret();
    expect(generated.keyBytes.length).toBe(32);
    expect(generated.rawSecret).toBe(formatSigningSecret(generated.keyBytes));
    expect(generated.rawSecret.startsWith("whsec_")).toBe(true);

    const parsedGenerated = parseInboundSigningSecret(generated.rawSecret);
    expect(parsedGenerated.ok).toBe(true);
    if (parsedGenerated.ok) {
      expect(parsedGenerated.value.equals(generated.keyBytes)).toBe(true);
    }

    expect(parseInboundSigningSecret("a".repeat(16)).ok).toBe(true);
    expect(parseInboundSigningSecret("a".repeat(512)).ok).toBe(true);
    expect(
      parseInboundSigningSecret(`whsec_${randomBytes(512).toString("base64")}`)
        .ok,
    ).toBe(true);

    expect(parseInboundSigningSecret("a".repeat(15)).ok).toBe(false);
    expect(parseInboundSigningSecret("a".repeat(513)).ok).toBe(false);
    expect(parseInboundSigningSecret(` ${"a".repeat(16)}`).ok).toBe(false);
    expect(parseInboundSigningSecret(`${"a".repeat(16)}\n`).ok).toBe(false);
    expect(
      parseInboundSigningSecret(`${"a".repeat(8)}\u0000${"a".repeat(8)}`).ok,
    ).toBe(false);
    expect(
      parseInboundSigningSecret(`whsec_${randomBytes(15).toString("base64")}`)
        .ok,
    ).toBe(false);
    expect(
      parseInboundSigningSecret(`whsec_${randomBytes(513).toString("base64")}`)
        .ok,
    ).toBe(false);
    expect(parseInboundSigningSecret("whsec_not-valid-base64!!!").ok).toBe(
      false,
    );
  });

  test("[control:b12-worker-auth] parses Artefact IDs, computes SHA-256, and seals scan-artefact-version WorkerPrincipal", async () => {
    const wsA = parseWorkspaceId(WORKSPACE_A);
    const wsB = parseWorkspaceId(WORKSPACE_B);
    expect(wsA.ok && wsB.ok).toBe(true);
    if (!wsA.ok || !wsB.ok) return;

    const artId = generateArtefactId();
    const verId = generateArtefactVersionId();
    expect(parseArtefactId(artId.toUpperCase())).toEqual({
      ok: true,
      value: artId,
    });
    expect(parseArtefactVersionId(verId.toUpperCase())).toEqual({
      ok: true,
      value: verId,
    });
    expect(parseArtefactId("not-a-uuid").ok).toBe(false);
    expect(parseArtefactVersionId("not-a-uuid").ok).toBe(false);
    expect(computeSha256Hex(Buffer.from("hello world", "utf8"))).toBe(
      "b94d27b9934d3e08a52e52d7da7dabfac484efe37a5380ee9088f7ace2efcde9",
    );

    const scanStore: ArtefactScanLookupStore = {
      async lookupArtefactVersionForWorker(_workspaceId, artefactVersionId) {
        if (artefactVersionId !== verId) {
          return { ok: true, value: undefined };
        }
        const row: WorkerArtefactVersionLookupRow = {
          workspaceId: WORKSPACE_A,
          artefactVersionId: verId,
        };
        return { ok: true, value: row };
      },
    };

    const scanPrincipal = await authorizeWorkerArtefactScan(
      scanStore,
      wsA.value,
      verId,
    );
    expect(scanPrincipal.ok).toBe(true);
    if (scanPrincipal.ok) {
      expect(isVerifiedPrincipal(scanPrincipal.value)).toBe(true);
      expect(
        isVerifiedPrincipal({ ...scanPrincipal.value, workspaceId: wsB.value }),
      ).toBe(false);
      expect(scanPrincipal.value.task).toBe("scan-artefact-version");
      expect(toRlsBinding(scanPrincipal.value)).toEqual({
        role: "nech_worker",
        workspaceId: wsA.value,
        principalKind: "worker",
        participantId: "",
        userId: "",
        credentialId: "",
        connectionId: "",
        contactId: "",
        outboxId: "",
        requestId: "",
        artefactVersionId: verId,
        handoffExportId: "",
        heldWakeId: "",
        approvalId: "",
        knowledgeRequestId: "",
        adapterDeliveryId: "",
        authMode: "worker-task",
      });
    }

    expect(
      await authorizeWorkerArtefactScan(scanStore, wsB.value, verId),
    ).toEqual({
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "artefact version workspace mismatch",
      },
    });
    expect(
      await authorizeWorkerArtefactScan(
        {
          async lookupArtefactVersionForWorker() {
            return { ok: true, value: undefined };
          },
        },
        wsA.value,
        verId,
      ),
    ).toEqual({
      ok: false,
      error: { _tag: "Forbidden", reason: "artefact version row not found" },
    });
  });

  test("[control:b13-worker-auth] parses Handoff IDs and seals export-handoff-zip WorkerPrincipal", async () => {
    const wsA = parseWorkspaceId(WORKSPACE_A);
    const wsB = parseWorkspaceId(WORKSPACE_B);
    const hfId = parseHandoffId("aaaaaaaa-1111-4111-8111-111111111111");
    const itemId = parseHandoffItemId("bbbbbbbb-2222-4222-8222-222222222222");
    const transId = parseHandoffTransitionId(
      "cccccccc-3333-4333-8333-333333333333",
    );
    const expId = parseHandoffExportId("dddddddd-4444-4444-8444-444444444444");
    expect(
      wsA.ok && wsB.ok && hfId.ok && itemId.ok && transId.ok && expId.ok,
    ).toBe(true);
    if (
      !wsA.ok ||
      !wsB.ok ||
      !hfId.ok ||
      !itemId.ok ||
      !transId.ok ||
      !expId.ok
    ) {
      return;
    }

    expect(parseHandoffId("bad").ok).toBe(false);
    expect(parseHandoffItemId("bad").ok).toBe(false);
    expect(parseHandoffTransitionId("bad").ok).toBe(false);
    expect(parseHandoffExportId("bad").ok).toBe(false);

    const exportStore: HandoffExportLookupStore = {
      async lookupHandoffExportForWorker(_workspaceId, handoffExportId) {
        if (handoffExportId !== expId.value) {
          return { ok: true, value: undefined };
        }
        const row: WorkerHandoffExportLookupRow = {
          workspaceId: WORKSPACE_A,
          handoffExportId: expId.value,
        };
        return { ok: true, value: row };
      },
    };

    const exportPrincipal = await authorizeWorkerHandoffExport(
      exportStore,
      wsA.value,
      expId.value,
    );
    expect(exportPrincipal.ok).toBe(true);
    if (exportPrincipal.ok) {
      expect(isVerifiedPrincipal(exportPrincipal.value)).toBe(true);
      expect(
        isVerifiedPrincipal({
          ...exportPrincipal.value,
          workspaceId: wsB.value,
        }),
      ).toBe(false);
      expect(exportPrincipal.value.task).toBe("export-handoff-zip");
      expect(toRlsBinding(exportPrincipal.value)).toEqual({
        role: "nech_worker",
        workspaceId: wsA.value,
        principalKind: "worker",
        participantId: "",
        userId: "",
        credentialId: "",
        connectionId: "",
        contactId: "",
        outboxId: "",
        requestId: "",
        artefactVersionId: "",
        handoffExportId: expId.value,
        heldWakeId: "",
        approvalId: "",
        knowledgeRequestId: "",
        adapterDeliveryId: "",
        authMode: "worker-task",
      });
    }

    expect(
      await authorizeWorkerHandoffExport(exportStore, wsB.value, expId.value),
    ).toEqual({
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "handoff export workspace mismatch",
      },
    });
    expect(
      await authorizeWorkerHandoffExport(
        {
          async lookupHandoffExportForWorker() {
            return { ok: true, value: undefined };
          },
        },
        wsA.value,
        expId.value,
      ),
    ).toEqual({
      ok: false,
      error: { _tag: "Forbidden", reason: "handoff export row not found" },
    });
  });

  test("[control:b14-worker-auth] parses Knowledge IDs and seals sweep-expired-knowledge-requests WorkerPrincipal", async () => {
    const wsA = parseWorkspaceId(WORKSPACE_A);
    const wsB = parseWorkspaceId(WORKSPACE_B);
    const krId = parseKnowledgeRequestId(
      "eeeeeeee-5555-4555-8555-555555555555",
    );
    const krespId = parseKnowledgeResponseId(
      "ffffffff-6666-4666-8666-666666666666",
    );
    expect(wsA.ok && wsB.ok && krId.ok && krespId.ok).toBe(true);
    if (!wsA.ok || !wsB.ok || !krId.ok || !krespId.ok) {
      return;
    }

    expect(parseKnowledgeRequestId("bad").ok).toBe(false);
    expect(parseKnowledgeResponseId("bad").ok).toBe(false);

    const knowledgeStore: KnowledgeExpiryLookupStore = {
      async lookupKnowledgeRequestForWorker(_workspaceId, knowledgeRequestId) {
        if (knowledgeRequestId !== krId.value) {
          return { ok: true, value: undefined };
        }
        const row: WorkerKnowledgeRequestLookupRow = {
          workspaceId: WORKSPACE_A,
          knowledgeRequestId: krId.value,
        };
        return { ok: true, value: row };
      },
    };

    const workerPrincipal = await authorizeWorkerKnowledgeExpiry(
      knowledgeStore,
      wsA.value,
      krId.value,
    );
    expect(workerPrincipal.ok).toBe(true);
    if (workerPrincipal.ok) {
      expect(isVerifiedPrincipal(workerPrincipal.value)).toBe(true);
      expect(
        isVerifiedPrincipal({
          ...workerPrincipal.value,
          workspaceId: wsB.value,
        }),
      ).toBe(false);
      expect(workerPrincipal.value.task).toBe(
        "sweep-expired-knowledge-requests",
      );
      expect(toRlsBinding(workerPrincipal.value)).toEqual({
        role: "nech_worker",
        workspaceId: wsA.value,
        principalKind: "worker",
        participantId: "",
        userId: "",
        credentialId: "",
        connectionId: "",
        contactId: "",
        outboxId: "",
        requestId: "",
        artefactVersionId: "",
        handoffExportId: "",
        heldWakeId: "",
        approvalId: "",
        knowledgeRequestId: krId.value,
        adapterDeliveryId: "",
        authMode: "worker-task",
      });
    }

    expect(
      await authorizeWorkerKnowledgeExpiry(
        knowledgeStore,
        wsB.value,
        krId.value,
      ),
    ).toEqual({
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "knowledge request workspace mismatch",
      },
    });
    expect(
      await authorizeWorkerKnowledgeExpiry(
        {
          async lookupKnowledgeRequestForWorker() {
            return { ok: true, value: undefined };
          },
        },
        wsA.value,
        krId.value,
      ),
    ).toEqual({
      ok: false,
      error: { _tag: "Forbidden", reason: "knowledge request row not found" },
    });
  });

  test("parses branded B15 MemoryId and MemoryConflictId and admits memory scopes", () => {
    const memoryId = parseMemoryId("AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA");
    const conflictId = parseMemoryConflictId(
      "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
    );
    expect(memoryId.ok).toBe(true);
    if (memoryId.ok) {
      expect<string>(memoryId.value).toBe(
        "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
      );
    }
    expect(conflictId.ok).toBe(true);
    if (conflictId.ok) {
      expect<string>(conflictId.value).toBe(
        "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
      );
    }
    expect(parseMemoryId("not-a-uuid").ok).toBe(false);
    expect(parseMemoryConflictId("").ok).toBe(false);
    expect(parseScopes(["memory:read", "memory:write"])).toEqual({
      ok: true,
      value: ["memory:read", "memory:write"],
    });
  });
});

test("held wake authority binds the looked up workspace and wake alone", async () => {
  const ws = parseWorkspaceId(WORKSPACE_A);
  const held = parseHeldWakeId("99999999-9999-4999-8999-999999999999");
  if (!ws.ok || !held.ok) throw Error("invalid fixture");
  const lookup = (value?: { workspaceId: string; heldWakeId: string }) =>
    authorizeWorkerHeldWake(
      {
        async lookupHeldWakeForWorker() {
          return { ok: true, value };
        },
      },
      ws.value,
      held.value,
    );
  const row = { workspaceId: ws.value, heldWakeId: held.value };
  const result = await lookup(row);
  if (!result.ok) throw Error(result.error.reason);
  expect(isVerifiedPrincipal(result.value)).toBe(true);
  expect(result.value.task).toBe("release-held-wakes");
  expect(toRlsBinding(result.value)).toEqual({
    ...row,
    approvalId: "",
    role: "nech_worker",
    principalKind: "worker",
    authMode: "worker-task",
    participantId: "",
    userId: "",
    credentialId: "",
    connectionId: "",
    contactId: "",
    outboxId: "",
    requestId: "",
    artefactVersionId: "",
    handoffExportId: "",
    knowledgeRequestId: "",
    adapterDeliveryId: "",
  });
  for (const bad of [
    undefined,
    { ...row, workspaceId: WORKSPACE_B },
    { ...row, heldWakeId: OUTBOX_A },
  ]) {
    expect(await lookup(bad)).toMatchObject({
      ok: false,
      error: { _tag: "Forbidden" },
    });
  }
  expect(await lookup({ ...row, heldWakeId: "broken" })).toMatchObject({
    ok: false,
    error: { _tag: "AuthUnavailable" },
  });
});

test("approval expiry binds only the verified workspace and approval", async () => {
  const ws = parseWorkspaceId(WORKSPACE_A);
  const held = parseApprovalId("99999999-9999-4999-8999-999999999999");
  if (!ws.ok || !held.ok) throw Error("invalid fixture");
  const lookup = (value?: { workspaceId: string; approvalId: string }) =>
    authorizeWorkerApprovalExpiry(
      {
        async lookupApprovalForWorker() {
          return { ok: true, value };
        },
      },
      ws.value,
      held.value,
    );
  const row = { workspaceId: ws.value, approvalId: held.value };
  const result = await lookup(row);
  if (!result.ok) throw Error(result.error.reason);
  expect(isVerifiedPrincipal(result.value)).toBe(true);
  expect(result.value.task).toBe("sweep-expired-approvals");
  expect(toRlsBinding(result.value)).toEqual({
    ...row,
    heldWakeId: "",
    role: "nech_worker",
    principalKind: "worker",
    authMode: "worker-task",
    participantId: "",
    userId: "",
    credentialId: "",
    connectionId: "",
    contactId: "",
    outboxId: "",
    requestId: "",
    artefactVersionId: "",
    handoffExportId: "",
    knowledgeRequestId: "",
    adapterDeliveryId: "",
  });
  for (const bad of [
    undefined,
    { ...row, workspaceId: WORKSPACE_B },
    { ...row, approvalId: OUTBOX_A },
  ]) {
    expect(await lookup(bad)).toMatchObject({
      ok: false,
      error: { _tag: "Forbidden" },
    });
  }
  expect(await lookup({ ...row, approvalId: "broken" })).toMatchObject({
    ok: false,
    error: { _tag: "AuthUnavailable" },
  });
});

test("Only true or absent verification flags allow an email claim", () => {
  const email = "ada@example.org";
  for (const flag of ["false", "true", false, null, 1]) {
    expect(verifiedEmailClaims({ email, email_verified: flag })).toEqual({});
    expect(
      verifiedEmailClaims({
        email,
        email_verified: true,
        user_metadata: { email_verified: flag },
      }),
    ).toEqual({});
  }
  for (const payload of [
    { email },
    { email, email_verified: true, user_metadata: { email_verified: true } },
  ])
    expect(verifiedEmailClaims(payload)).toEqual({ verifiedEmail: email });
});
