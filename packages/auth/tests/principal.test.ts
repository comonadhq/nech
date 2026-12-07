import { createHmac } from "node:crypto";
import { describe, expect, test } from "bun:test";
import {
  authenticateBearerToken,
  authenticateHumanJwt,
  authenticateStreamTicket,
  authorizeWorkerOutbox,
  createHs256JwtVerifier,
  generateStreamTicket,
  hashBearerToken,
  isStreamTicket,
  isVerifiedPrincipal,
  listWorkspacesForHumanJwt,
  parseConversationId,
  parseOutboxId,
  parseParticipantId,
  parseWorkspaceId,
  toRlsBinding,
  type CredentialLookupRow,
  type CredentialLookupStore,
  type HumanLookupRow,
  type HumanWorkspaceLookupRow,
  type StreamTicketConsumeRow,
  type WorkerOutboxLookupRow,
} from "../src/principal";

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
    async lookupCredentialByHash(tokenHash) {
      return { ok: true, value: options.credentials?.[tokenHash] };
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
        authMode: "supabase-jwt",
      });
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
        authMode: "worker-task",
      });
    }

    expect(
      await authorizeWorkerOutbox(store, wsB.value, outboxA.value),
    ).toEqual({
      ok: false,
      error: { _tag: "Forbidden", reason: "outbox workspace mismatch" },
    });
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
      expect(firstUse.value.principal.scopes).toEqual(["messages:read"]);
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
});
