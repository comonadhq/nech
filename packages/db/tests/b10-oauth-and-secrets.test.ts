import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  authenticateBearerToken,
  authenticateHumanJwt,
  authenticateMcpOAuthToken,
  computePkceS256Challenge,
  createSecretCipher,
  parseConnectionId,
  parseConversationId,
  parseIdempotencyKey,
  parseOAuthClientId,
  parseSecretKeyRing,
  parseWorkspaceId,
  type HumanPrincipal,
  type SecretCipher,
} from "@nech/auth";
import { sql } from "drizzle-orm";
import postgres from "postgres";
import {
  appendMessage,
  createConnection,
  createPgCredentialLookupStore,
  createRlsDb,
  exchangeCode,
  issueCode,
  listSigningSecrets,
  lookupOAuthClient,
  lookupOAuthClientByUri,
  refreshToken,
  registerOAuthClient,
  revokeConnection,
  revokeCredential,
  revokeToken,
  rotateCredential,
  setConnectionSecret,
  touchCimdOAuthClientCache,
  upsertCimdOAuthClient,
  withRlsTransaction,
  type RlsDb,
} from "../src";
import {
  ADMIN_URL,
  RUNTIME_URL,
  createTestHumanJwtVerifier,
  signHumanTestJwt,
} from "./test-env";

const jwtVerifier = createTestHumanJwtVerifier();
const MCP_RESOURCE = "http://127.0.0.1:3701/mcp";
const REDIRECT_URI = "http://127.0.0.1:8787/callback";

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

function requireRefreshToken(value: string | undefined): string {
  if (value === undefined) {
    throw new Error("expected refreshToken to be issued");
  }
  return value;
}

function makeCipher(): SecretCipher {
  const k1 = randomBytes(32).toString("base64");
  const ring = parseSecretKeyRing({
    NECH_SECRET_KEYS: `k1:${k1}`,
    NECH_SECRET_ACTIVE_KEY_ID: "k1",
  });
  if (!ring.ok) {
    throw new Error(ring.error.reason);
  }
  return createSecretCipher(ring.value);
}

function makeVerifier(): {
  readonly verifier: string;
  readonly challenge: string;
} {
  const verifier = randomBytes(32).toString("base64url");
  return {
    verifier,
    challenge: computePkceS256Challenge(verifier),
  };
}

describe("B10 OAuth 2.1 PKCE DB layer, family locking, and signing secret metadata", () => {
  let admin: postgres.Sql;
  let rlsDb: RlsDb;
  let lookupStore: ReturnType<typeof createPgCredentialLookupStore>;

  const wsAId = must(parseWorkspaceId(randomUUID()));
  const wsBId = must(parseWorkspaceId(randomUUID()));
  const ownerAUserId = randomUUID();
  const memberAUserId = randomUUID();
  const ownerBUserId = randomUUID();
  const ownerAPartId = randomUUID();
  const memberAPartId = randomUUID();
  const ownerBPartId = randomUUID();
  const convAId = must(parseConversationId(randomUUID()));
  const createdClientIds: string[] = [];

  let ownerA: HumanPrincipal;
  let memberA: HumanPrincipal;
  let ownerB: HumanPrincipal;

  async function registerClient(name: string) {
    const res = await registerOAuthClient(rlsDb, {
      clientName: name,
      redirectUris: [REDIRECT_URI],
      grantTypes: ["authorization_code", "refresh_token"],
      responseTypes: ["code"],
      scopes: ["messages:read", "messages:send", "channels:write"],
    });
    expect(res.ok).toBe(true);
    if (!res.ok || res.value._tag !== "Registered") {
      throw new Error("expected registered OAuth client");
    }
    createdClientIds.push(res.value.client.clientId);
    return res.value.client;
  }

  async function createMcpConn(name: string) {
    const created = await createConnection(rlsDb, ownerA, {
      participant: {
        mode: "create",
        displayName: name,
        participantKind: "agent",
      },
      transport: "mcp",
      provider: "custom",
      destinationUrl: null,
      destinationHost: null,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) {
      throw new Error(created.error.reason);
    }
    await admin`
      insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
      values (${wsAId}::uuid, ${convAId}::uuid, ${created.value.participantId}::uuid, 'member')
      on conflict do nothing
    `;
    return created.value;
  }

  beforeAll(async () => {
    admin = postgres(ADMIN_URL, { max: 4 });
    rlsDb = createRlsDb({ connectionString: RUNTIME_URL, max: 12 });
    lookupStore = createPgCredentialLookupStore(rlsDb);

    await admin`
      insert into public.workspaces (id, slug, name) values
        (${wsAId}::uuid, ${`b10-a-${wsAId.slice(0, 8)}`}, 'B10 WS A'),
        (${wsBId}::uuid, ${`b10-b-${wsBId.slice(0, 8)}`}, 'B10 WS B')
    `;
    await admin`
      insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
        (${ownerAPartId}::uuid, ${wsAId}::uuid, 'human', 'owner', ${ownerAUserId}::uuid, 'Owner A'),
        (${memberAPartId}::uuid, ${wsAId}::uuid, 'human', 'member', ${memberAUserId}::uuid, 'Member A'),
        (${ownerBPartId}::uuid, ${wsBId}::uuid, 'human', 'owner', ${ownerBUserId}::uuid, 'Owner B')
    `;
    await admin`
      insert into public.conversations (id, workspace_id, kind, last_sequence)
      values (${convAId}::uuid, ${wsAId}::uuid, 'public_channel', 0)
    `;
    await admin`
      insert into public.channels (conversation_id, workspace_id, slug, name)
      values (${convAId}::uuid, ${wsAId}::uuid, 'general', 'General')
    `;
    await admin`
      insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
      values (${wsAId}::uuid, ${convAId}::uuid, ${ownerAPartId}::uuid, 'owner')
    `;

    const authOwnerA = await authenticateHumanJwt(
      jwtVerifier,
      lookupStore,
      signHumanTestJwt(ownerAUserId),
      wsAId,
    );
    const authMemberA = await authenticateHumanJwt(
      jwtVerifier,
      lookupStore,
      signHumanTestJwt(memberAUserId),
      wsAId,
    );
    const authOwnerB = await authenticateHumanJwt(
      jwtVerifier,
      lookupStore,
      signHumanTestJwt(ownerBUserId),
      wsBId,
    );
    if (!authOwnerA.ok || !authMemberA.ok || !authOwnerB.ok) {
      throw new Error("failed to authenticate B10 DB test principals");
    }
    ownerA = authOwnerA.value;
    memberA = authMemberA.value;
    ownerB = authOwnerB.value;
  });

  afterAll(async () => {
    await rlsDb.close();
    await admin.end({ timeout: 5 });
  });

  test("[control:b10-oauth-tx-commit] commits code burns on mismatch and commits full-family revocation plus audit rows on code and refresh replay", async () => {
    const client = await registerClient("Commit Proof Client");
    const foundClient = await lookupOAuthClient(rlsDb, client.clientId);
    expect(foundClient.ok).toBe(true);
    if (foundClient.ok) {
      expect(foundClient.value?.clientName).toBe("Commit Proof Client");
    }

    const conn = await createMcpConn("MCP Commit Bot");
    const pkceBad = makeVerifier();
    const issuedBad = await issueCode(rlsDb, ownerA, {
      clientId: client.clientId,
      connectionId: conn.connectionId,
      redirectUri: REDIRECT_URI,
      resource: MCP_RESOURCE,
      codeChallenge: pkceBad.challenge,
      scopes: ["messages:read", "messages:send"],
    });
    expect(issuedBad.ok).toBe(true);
    if (!issuedBad.ok) throw new Error(issuedBad.error.reason);

    const wrongVerifierExchange = await exchangeCode(rlsDb, {
      code: issuedBad.value.code,
      clientId: client.clientId,
      redirectUri: REDIRECT_URI,
      resource: MCP_RESOURCE,
      codeVerifier: makeVerifier().verifier,
    });
    expect(wrongVerifierExchange).toEqual({
      ok: true,
      value: {
        _tag: "InvalidGrant",
        reason: "authorization code is invalid, expired, or mismatched",
      },
    });

    const retryWithCorrectVerifier = await exchangeCode(rlsDb, {
      code: issuedBad.value.code,
      clientId: client.clientId,
      redirectUri: REDIRECT_URI,
      resource: MCP_RESOURCE,
      codeVerifier: pkceBad.verifier,
    });
    expect(retryWithCorrectVerifier.ok).toBe(true);
    if (retryWithCorrectVerifier.ok) {
      expect(retryWithCorrectVerifier.value._tag).toBe("CodeReplayed");
    }

    const issuedSentinelChallenge = await issueCode(rlsDb, ownerA, {
      clientId: client.clientId,
      connectionId: conn.connectionId,
      redirectUri: REDIRECT_URI,
      resource: MCP_RESOURCE,
      codeChallenge: "0".repeat(43),
      scopes: ["messages:read"],
    });
    expect(issuedSentinelChallenge.ok).toBe(true);
    if (!issuedSentinelChallenge.ok) {
      throw new Error(issuedSentinelChallenge.error.reason);
    }

    const malformedVerifierExchange = await exchangeCode(rlsDb, {
      code: issuedSentinelChallenge.value.code,
      clientId: client.clientId,
      redirectUri: REDIRECT_URI,
      resource: MCP_RESOURCE,
      codeVerifier: "x",
    });
    expect(malformedVerifierExchange).toEqual({
      ok: true,
      value: {
        _tag: "InvalidGrant",
        reason: "authorization code is invalid, expired, or mismatched",
      },
    });

    const retryAfterMalformedVerifier = await exchangeCode(rlsDb, {
      code: issuedSentinelChallenge.value.code,
      clientId: client.clientId,
      redirectUri: REDIRECT_URI,
      resource: MCP_RESOURCE,
      codeVerifier: makeVerifier().verifier,
    });
    expect(retryAfterMalformedVerifier.ok).toBe(true);
    if (retryAfterMalformedVerifier.ok) {
      expect(retryAfterMalformedVerifier.value._tag).toBe("CodeReplayed");
    }

    const pkceGood = makeVerifier();
    const issuedGood = await issueCode(rlsDb, ownerA, {
      clientId: client.clientId,
      connectionId: conn.connectionId,
      redirectUri: REDIRECT_URI,
      resource: MCP_RESOURCE,
      codeChallenge: pkceGood.challenge,
      scopes: ["messages:read", "messages:send"],
    });
    expect(issuedGood.ok).toBe(true);
    if (!issuedGood.ok) throw new Error(issuedGood.error.reason);

    const exchanged = await exchangeCode(rlsDb, {
      code: issuedGood.value.code,
      clientId: client.clientId,
      redirectUri: REDIRECT_URI,
      resource: MCP_RESOURCE,
      codeVerifier: pkceGood.verifier,
    });
    expect(exchanged.ok).toBe(true);
    if (!exchanged.ok || exchanged.value._tag !== "Issued") {
      throw new Error("expected issued token family");
    }
    const firstToken = exchanged.value.token;

    const authOk = await authenticateMcpOAuthToken(
      lookupStore,
      firstToken.accessToken,
      MCP_RESOURCE,
    );
    expect(authOk.ok).toBe(true);
    if (authOk.ok) {
      expect(authOk.value.workspaceId).toBe(wsAId);
      expect(authOk.value.connectionId).toBe(conn.connectionId);
    }

    const patAuthRejectsMcp = await authenticateBearerToken(
      lookupStore,
      firstToken.accessToken,
      wsAId,
    );
    expect(patAuthRejectsMcp.ok).toBe(false);

    const replayedCode = await exchangeCode(rlsDb, {
      code: issuedGood.value.code,
      clientId: client.clientId,
      redirectUri: REDIRECT_URI,
      resource: MCP_RESOURCE,
      codeVerifier: pkceGood.verifier,
    });
    expect(replayedCode.ok).toBe(true);
    if (replayedCode.ok) {
      expect(replayedCode.value._tag).toBe("CodeReplayed");
    }

    const authAfterCodeReplay = await authenticateMcpOAuthToken(
      lookupStore,
      firstToken.accessToken,
      MCP_RESOURCE,
    );
    expect(authAfterCodeReplay.ok).toBe(false);

    const auditCodeReplay = await admin`
      select count(*)::integer as cnt
      from public.audit_events
      where workspace_id = ${wsAId}::uuid
        and event_type = 'oauth.code_reuse_detected'
        and entity_id = ${firstToken.familyId}::uuid
    `;
    expect(auditCodeReplay[0]?.cnt).toBe(1);

    const pkceRefresh = makeVerifier();
    const issuedRefresh = await issueCode(rlsDb, ownerA, {
      clientId: client.clientId,
      connectionId: conn.connectionId,
      redirectUri: REDIRECT_URI,
      resource: MCP_RESOURCE,
      codeChallenge: pkceRefresh.challenge,
      scopes: ["messages:read", "messages:send"],
    });
    if (!issuedRefresh.ok) throw new Error(issuedRefresh.error.reason);
    const exchanged2 = await exchangeCode(rlsDb, {
      code: issuedRefresh.value.code,
      clientId: client.clientId,
      redirectUri: REDIRECT_URI,
      resource: MCP_RESOURCE,
      codeVerifier: pkceRefresh.verifier,
    });
    if (!exchanged2.ok || exchanged2.value._tag !== "Issued") {
      throw new Error("expected second token family");
    }
    const r1 = exchanged2.value.token;

    const escalated = await refreshToken(rlsDb, {
      refreshToken: requireRefreshToken(r1.refreshToken),
      clientId: client.clientId,
      resource: MCP_RESOURCE,
      requestedScopes: ["channels:write"],
    });
    expect(escalated).toEqual({
      ok: true,
      value: {
        _tag: "InvalidScope",
        reason: "requested scope exceeds granted OAuth scopes",
      },
    });

    await admin`
      update private.credentials
         set expires_at = clock_timestamp() - interval '5 minutes'
       where workspace_id = ${wsAId}::uuid
         and id = ${r1.credentialId}::uuid
    `;

    const rotated = await refreshToken(rlsDb, {
      refreshToken: requireRefreshToken(r1.refreshToken),
      clientId: client.clientId,
      resource: MCP_RESOURCE,
      requestedScopes: ["messages:read"],
    });
    expect(rotated.ok).toBe(true);
    if (!rotated.ok || rotated.value._tag !== "Issued") {
      throw new Error("expected refresh after natural expiry with down-scope");
    }
    const r2 = rotated.value.token;
    expect(r2.scopes).toEqual(["messages:read"]);
    expect(r2.familyId).toBe(r1.familyId);

    const reescalate = await refreshToken(rlsDb, {
      refreshToken: requireRefreshToken(r2.refreshToken),
      clientId: client.clientId,
      resource: MCP_RESOURCE,
      requestedScopes: ["messages:send"],
    });
    expect(reescalate.ok).toBe(true);
    if (reescalate.ok) {
      expect(reescalate.value._tag).toBe("InvalidScope");
    }

    const replayR1 = await refreshToken(rlsDb, {
      refreshToken: requireRefreshToken(r1.refreshToken),
      clientId: client.clientId,
      resource: MCP_RESOURCE,
    });
    expect(replayR1.ok).toBe(true);
    if (replayR1.ok) {
      expect(replayR1.value._tag).toBe("RefreshReplayed");
    }

    const authR2AfterReplay = await authenticateMcpOAuthToken(
      lookupStore,
      r2.accessToken,
      MCP_RESOURCE,
    );
    expect(authR2AfterReplay.ok).toBe(false);

    const refreshR2AfterReplay = await refreshToken(rlsDb, {
      refreshToken: requireRefreshToken(r2.refreshToken),
      clientId: client.clientId,
      resource: MCP_RESOURCE,
    });
    expect(refreshR2AfterReplay.ok).toBe(true);
    if (refreshR2AfterReplay.ok) {
      expect(refreshR2AfterReplay.value._tag).toBe("InvalidGrant");
    }

    const replayR1Again = await refreshToken(rlsDb, {
      refreshToken: requireRefreshToken(r1.refreshToken),
      clientId: client.clientId,
      resource: "https://wrong.example/mcp",
    });
    expect(replayR1Again.ok).toBe(true);
    if (replayR1Again.ok) {
      expect(replayR1Again.value._tag).toBe("RefreshReplayed");
    }

    const auditRefreshReplay = await admin`
      select count(*)::integer as cnt
      from public.audit_events
      where workspace_id = ${wsAId}::uuid
        and event_type = 'oauth.refresh_reuse_detected'
        and entity_id = ${r1.familyId}::uuid
    `;
    expect(auditRefreshReplay[0]?.cnt).toBe(1);
  });

  test("[control:b10-oauth-admin-revoke-family] synchronous admin revoke of either overlapping or current nech_mcp_ token kills the entire family and blocks PAT rotation", async () => {
    const client = await registerClient("Admin Revoke Client");
    const conn = await createMcpConn("MCP Admin Revoke Bot");
    const pkce = makeVerifier();

    const code = await issueCode(rlsDb, ownerA, {
      clientId: client.clientId,
      connectionId: conn.connectionId,
      redirectUri: REDIRECT_URI,
      resource: MCP_RESOURCE,
      codeChallenge: pkce.challenge,
      scopes: ["messages:read", "messages:send"],
    });
    if (!code.ok) throw new Error(code.error.reason);

    const ex = await exchangeCode(rlsDb, {
      code: code.value.code,
      clientId: client.clientId,
      redirectUri: REDIRECT_URI,
      resource: MCP_RESOURCE,
      codeVerifier: pkce.verifier,
    });
    if (!ex.ok || ex.value._tag !== "Issued") {
      throw new Error("expected exchanged token");
    }
    const t1 = ex.value.token;

    const rotAttempt = await rotateCredential(rlsDb, ownerA, {
      credentialId: t1.credentialId,
      overlapSeconds: 3600,
    });
    expect(rotAttempt.ok).toBe(false);
    if (!rotAttempt.ok) {
      expect(rotAttempt.error._tag).toBe("InvalidInput");
    }

    const ref = await refreshToken(rlsDb, {
      refreshToken: requireRefreshToken(t1.refreshToken),
      clientId: client.clientId,
      resource: MCP_RESOURCE,
    });
    if (!ref.ok || ref.value._tag !== "Issued") {
      throw new Error("expected refreshed token");
    }
    const t2 = ref.value.token;

    const authT1Overlap = await authenticateMcpOAuthToken(
      lookupStore,
      t1.accessToken,
      MCP_RESOURCE,
    );
    const authT2Active = await authenticateMcpOAuthToken(
      lookupStore,
      t2.accessToken,
      MCP_RESOURCE,
    );
    expect(authT1Overlap.ok).toBe(true);
    expect(authT2Active.ok).toBe(true);

    const revoked = await revokeCredential(rlsDb, ownerA, {
      credentialId: t1.credentialId,
      reason: "admin kill during overlap",
    });
    expect(revoked.ok).toBe(true);

    const authT1After = await authenticateMcpOAuthToken(
      lookupStore,
      t1.accessToken,
      MCP_RESOURCE,
    );
    const authT2After = await authenticateMcpOAuthToken(
      lookupStore,
      t2.accessToken,
      MCP_RESOURCE,
    );
    expect(authT1After.ok).toBe(false);
    expect(authT2After.ok).toBe(false);

    const refreshT2After = await refreshToken(rlsDb, {
      refreshToken: requireRefreshToken(t2.refreshToken),
      clientId: client.clientId,
      resource: MCP_RESOURCE,
    });
    expect(refreshT2After.ok).toBe(true);
    if (refreshT2After.ok) {
      expect(refreshT2After.value._tag).toBe("InvalidGrant");
    }

    const falseReuseAfterAdminRevoke = await admin`
      select count(*)::integer as cnt
      from public.audit_events
      where workspace_id = ${wsAId}::uuid
        and event_type = 'oauth.refresh_reuse_detected'
        and entity_id = ${t1.familyId}::uuid
    `;
    expect(falseReuseAfterAdminRevoke[0]?.cnt).toBe(0);
  });

  test("[control:b10-oauth-revoke-client] enforces client ownership on revokeToken and supports both refresh and access tokens", async () => {
    const clientA = await registerClient("Revoke Owner A");
    const clientB = await registerClient("Revoke Attacker B");
    const conn = await createMcpConn("MCP Client Revoke Bot");
    const pkce = makeVerifier();

    const code = await issueCode(rlsDb, ownerA, {
      clientId: clientA.clientId,
      connectionId: conn.connectionId,
      redirectUri: REDIRECT_URI,
      resource: MCP_RESOURCE,
      codeChallenge: pkce.challenge,
      scopes: ["messages:read"],
    });
    if (!code.ok) throw new Error(code.error.reason);

    const ex = await exchangeCode(rlsDb, {
      code: code.value.code,
      clientId: clientA.clientId,
      redirectUri: REDIRECT_URI,
      resource: MCP_RESOURCE,
      codeVerifier: pkce.verifier,
    });
    if (!ex.ok || ex.value._tag !== "Issued") {
      throw new Error("expected issued token");
    }
    const tok = ex.value.token;

    const wrongClientRevoke = await revokeToken(rlsDb, {
      token: tok.accessToken,
      clientId: clientB.clientId,
    });
    expect(wrongClientRevoke).toEqual({ ok: true, value: { _tag: "Noop" } });

    const stillValid = await authenticateMcpOAuthToken(
      lookupStore,
      tok.accessToken,
      MCP_RESOURCE,
    );
    expect(stillValid.ok).toBe(true);

    const ownerAccessRevoke = await revokeToken(rlsDb, {
      token: tok.accessToken,
      clientId: clientA.clientId,
    });
    expect(ownerAccessRevoke).toEqual({
      ok: true,
      value: { _tag: "Revoked", familyId: tok.familyId },
    });

    const afterRevoke = await authenticateMcpOAuthToken(
      lookupStore,
      tok.accessToken,
      MCP_RESOURCE,
    );
    expect(afterRevoke.ok).toBe(false);

    const idempotentAgain = await revokeToken(rlsDb, {
      token: requireRefreshToken(tok.refreshToken),
      clientId: clientA.clientId,
    });
    expect(idempotentAgain).toEqual({ ok: true, value: { _tag: "Noop" } });

    const fakeClientId = must(parseOAuthClientId(randomUUID()));
    const unknownRevoke = await revokeToken(rlsDb, {
      token: "nech_pat_not_an_oauth_token_12345678901234567890123",
      clientId: fakeClientId,
    });
    expect(unknownRevoke).toEqual({ ok: true, value: { _tag: "Noop" } });

    const pkcePostLock = makeVerifier();
    const codePostLock = await issueCode(rlsDb, ownerA, {
      clientId: clientA.clientId,
      connectionId: conn.connectionId,
      redirectUri: REDIRECT_URI,
      resource: MCP_RESOURCE,
      codeChallenge: pkcePostLock.challenge,
      scopes: ["messages:read"],
    });
    if (!codePostLock.ok) throw new Error(codePostLock.error.reason);
    const exPostLock = await exchangeCode(rlsDb, {
      code: codePostLock.value.code,
      clientId: clientA.clientId,
      redirectUri: REDIRECT_URI,
      resource: MCP_RESOURCE,
      codeVerifier: pkcePostLock.verifier,
    });
    if (!exPostLock.ok || exPostLock.value._tag !== "Issued") {
      throw new Error("expected issued token for post-lock timestamp check");
    }
    const postLockTok = exPostLock.value.token;

    let releaseHolder: (() => void) | undefined;
    const holderAcquired = new Promise<void>((resolve) => {
      releaseHolder = resolve;
    });
    let releaseLock: (() => void) | undefined;
    const lockCanRelease = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });

    const holderPromise = admin.begin(async (tx) => {
      await tx`select pg_catalog.pg_advisory_xact_lock(9091, pg_catalog.hashtext(${postLockTok.familyId}::text))`;
      releaseHolder?.();
      await lockCanRelease;
      const rows = await tx<readonly { readonly ts: string }[]>`
        select pg_catalog.clock_timestamp()::text as ts`;
      return rows[0]?.ts ?? "";
    });

    await holderAcquired;
    const blockedRevokePromise = revokeToken(rlsDb, {
      token: requireRefreshToken(postLockTok.refreshToken),
      clientId: clientA.clientId,
    });
    await new Promise((resolve) => setTimeout(resolve, 80));
    releaseLock?.();
    const [releasedAtIso, revokeAfterWait] = await Promise.all([
      holderPromise,
      blockedRevokePromise,
    ]);
    expect(revokeAfterWait).toEqual({
      ok: true,
      value: { _tag: "Revoked", familyId: postLockTok.familyId },
    });
    const rtRows = await admin<readonly { readonly revoked_at: string }[]>`
      select revoked_at::text as revoked_at
        from private.oauth_refresh_tokens
       where family_id = ${postLockTok.familyId}::uuid`;
    const revokedAtMs = Date.parse(rtRows[0]?.revoked_at ?? "");
    const releasedAtMs = Date.parse(releasedAtIso);
    expect(revokedAtMs).toBeGreaterThanOrEqual(releasedAtMs);
  });

  test("[control:b10-oauth-family-lock] concurrent exchange, refresh, revoke, and message append races produce zero 40P01 deadlocks and revoke on concurrent replay", async () => {
    const client = await registerClient("Concurrency Client");
    const conn = await createMcpConn("MCP Race Bot");

    const pkceCodeRace = makeVerifier();
    const codeRace = await issueCode(rlsDb, ownerA, {
      clientId: client.clientId,
      connectionId: conn.connectionId,
      redirectUri: REDIRECT_URI,
      resource: MCP_RESOURCE,
      codeChallenge: pkceCodeRace.challenge,
      scopes: ["messages:read", "messages:send"],
    });
    if (!codeRace.ok) throw new Error(codeRace.error.reason);

    const codeResults = await Promise.all(
      Array.from({ length: 4 }, () =>
        exchangeCode(rlsDb, {
          code: codeRace.value.code,
          clientId: client.clientId,
          redirectUri: REDIRECT_URI,
          resource: MCP_RESOURCE,
          codeVerifier: pkceCodeRace.verifier,
        }),
      ),
    );
    for (const res of codeResults) {
      expect(res.ok).toBe(true);
    }
    const issuedCount = codeResults.filter(
      (r) => r.ok && r.value._tag === "Issued",
    ).length;
    const replayedCount = codeResults.filter(
      (r) => r.ok && r.value._tag === "CodeReplayed",
    ).length;
    expect(issuedCount).toBe(1);
    expect(replayedCount).toBe(3);

    const winner = codeResults.find((r) => r.ok && r.value._tag === "Issued");
    if (winner?.ok && winner.value._tag === "Issued") {
      const revokedWinner = await authenticateMcpOAuthToken(
        lookupStore,
        winner.value.token.accessToken,
        MCP_RESOURCE,
      );
      expect(revokedWinner.ok).toBe(false);
    }

    for (let round = 0; round < 5; round += 1) {
      const roundConn = await createMcpConn(`MCP Race Bot ${round}`);
      const pkceRefreshRace = makeVerifier();
      const codeForRefresh = await issueCode(rlsDb, ownerA, {
        clientId: client.clientId,
        connectionId: roundConn.connectionId,
        redirectUri: REDIRECT_URI,
        resource: MCP_RESOURCE,
        codeChallenge: pkceRefreshRace.challenge,
        scopes: ["messages:read", "messages:send"],
      });
      if (!codeForRefresh.ok) throw new Error(codeForRefresh.error.reason);

      const initialEx = await exchangeCode(rlsDb, {
        code: codeForRefresh.value.code,
        clientId: client.clientId,
        redirectUri: REDIRECT_URI,
        resource: MCP_RESOURCE,
        codeVerifier: pkceRefreshRace.verifier,
      });
      if (!initialEx.ok || initialEx.value._tag !== "Issued") {
        throw new Error("expected initial token for refresh race");
      }
      const baseToken = initialEx.value.token;
      const machineAuth = await authenticateMcpOAuthToken(
        lookupStore,
        baseToken.accessToken,
        MCP_RESOURCE,
      );
      if (!machineAuth.ok) throw new Error(machineAuth.error.reason);

      const mixedRace = await Promise.all([
        refreshToken(rlsDb, {
          refreshToken: requireRefreshToken(baseToken.refreshToken),
          clientId: client.clientId,
          resource: MCP_RESOURCE,
        }),
        refreshToken(rlsDb, {
          refreshToken: requireRefreshToken(baseToken.refreshToken),
          clientId: client.clientId,
          resource: MCP_RESOURCE,
        }),
        revokeCredential(rlsDb, ownerA, {
          credentialId: baseToken.credentialId,
          reason: "race revoke",
        }),
        appendMessage(rlsDb, machineAuth.value, {
          conversationId: convAId,
          idempotencyKey: must(parseIdempotencyKey(`race-${randomUUID()}`)),
          blocks: [
            { type: "text", text: "concurrent send during refresh race" },
          ],
        }),
        revokeConnection(rlsDb, ownerA, {
          connectionId: roundConn.connectionId,
          reason: "race conn revoke",
        }),
      ]);

      for (const outcome of mixedRace) {
        if (!outcome.ok) {
          expect(outcome.error._tag).not.toBe("StorageUnavailable");
        }
      }
    }
  });

  test("[control:b10-secrets-door] listSigningSecrets returns metadata only for workspace admins and rejects members and cross-workspace IDs", async () => {
    const cipher = makeCipher();
    const conn = await createMcpConn("Secret Metadata Bot");
    const first = await setConnectionSecret(rlsDb, ownerA, cipher, {
      connectionId: conn.connectionId,
      purpose: "outbound_sign",
      overlapSeconds: 3600,
    });
    expect(first.ok).toBe(true);
    const second = await setConnectionSecret(rlsDb, ownerA, cipher, {
      connectionId: conn.connectionId,
      purpose: "outbound_sign",
      overlapSeconds: 3600,
    });
    expect(second.ok).toBe(true);

    const adminList = await listSigningSecrets(
      rlsDb,
      ownerA,
      conn.connectionId,
    );
    expect(adminList.ok).toBe(true);
    if (adminList.ok) {
      expect(adminList.value.length).toBe(2);
      expect(adminList.value.map((s) => s.status)).toEqual([
        "active",
        "overlapping",
      ]);
      expect(adminList.value[0]?.version).toBe(2);
      expect(adminList.value[0]?.expiresAt).toBeNull();
      expect(adminList.value[1]?.version).toBe(1);
      expect(adminList.value[1]?.expiresAt).not.toBeNull();
      const serialized = JSON.stringify(adminList.value);
      expect(serialized).not.toContain("ciphertext");
      expect(serialized).not.toContain("authTag");
      expect(serialized).not.toContain("keyId");
      expect(serialized).not.toContain("whsec_");
    }

    const memberList = await listSigningSecrets(
      rlsDb,
      memberA,
      conn.connectionId,
    );
    expect(memberList.ok).toBe(false);
    if (!memberList.ok) {
      expect(memberList.error._tag).toBe("Forbidden");
    }

    const crossWsList = await listSigningSecrets(
      rlsDb,
      ownerB,
      conn.connectionId,
    );
    expect(crossWsList.ok).toBe(false);
    if (!crossWsList.ok) {
      expect(crossWsList.error._tag).toBe("ConnectionUnavailable");
    }

    const unknownConnId = must(parseConnectionId(randomUUID()));
    const unknownList = await listSigningSecrets(rlsDb, ownerA, unknownConnId);
    expect(unknownList.ok).toBe(false);
    if (!unknownList.ok) {
      expect(unknownList.error._tag).toBe("ConnectionUnavailable");
    }
  });

  test("[control:mcp-client-metadata-sql] registerOAuthClient and lookupOAuthClient persist optional HTTPS RFC 7591 URIs, default omitted fields to null, and insert zero rows on invalid metadata", async () => {
    const withMeta = await registerOAuthClient(rlsDb, {
      clientName: "DB Metadata Client",
      redirectUris: [REDIRECT_URI],
      grantTypes: ["authorization_code", "refresh_token"],
      responseTypes: ["code"],
      scopes: ["messages:read"],
      logoUri: "https://cdn.example.com/icon.png",
      clientUri: "https://example.com",
      policyUri: "https://example.com/legal#privacy",
      tosUri: "https://example.com/legal#terms",
    });
    expect(withMeta.ok).toBe(true);
    if (!withMeta.ok) {
      throw new Error(
        `expected withMeta ok: ${JSON.stringify(withMeta.error)}`,
      );
    }
    expect(withMeta.value._tag).toBe("Registered");
    if (withMeta.value._tag !== "Registered") {
      throw new Error("expected Registered outcome for withMeta");
    }
    createdClientIds.push(withMeta.value.client.clientId);
    expect(withMeta.value.client.logoUri).toBe(
      "https://cdn.example.com/icon.png",
    );
    expect(withMeta.value.client.clientUri).toBe("https://example.com");
    expect(withMeta.value.client.policyUri).toBe(
      "https://example.com/legal#privacy",
    );
    expect(withMeta.value.client.tosUri).toBe(
      "https://example.com/legal#terms",
    );

    const lookedUp = await lookupOAuthClient(
      rlsDb,
      withMeta.value.client.clientId,
    );
    expect(lookedUp.ok).toBe(true);
    if (!lookedUp.ok) {
      throw new Error(
        `expected lookedUp ok: ${JSON.stringify(lookedUp.error)}`,
      );
    }
    expect(lookedUp.value).toBeDefined();
    if (lookedUp.value === undefined) {
      throw new Error("expected lookedUp client to be defined");
    }
    expect(lookedUp.value.logoUri).toBe("https://cdn.example.com/icon.png");
    expect(lookedUp.value.clientUri).toBe("https://example.com");
    expect(lookedUp.value.policyUri).toBe("https://example.com/legal#privacy");
    expect(lookedUp.value.tosUri).toBe("https://example.com/legal#terms");

    const withoutMeta = await registerOAuthClient(rlsDb, {
      clientName: "DB Omitted Metadata Client",
      redirectUris: [REDIRECT_URI],
      grantTypes: ["authorization_code"],
      responseTypes: ["code"],
      scopes: ["messages:read"],
    });
    expect(withoutMeta.ok).toBe(true);
    if (!withoutMeta.ok) {
      throw new Error(
        `expected withoutMeta ok: ${JSON.stringify(withoutMeta.error)}`,
      );
    }
    expect(withoutMeta.value._tag).toBe("Registered");
    if (withoutMeta.value._tag !== "Registered") {
      throw new Error("expected Registered outcome for withoutMeta");
    }
    createdClientIds.push(withoutMeta.value.client.clientId);
    expect(withoutMeta.value.client.logoUri).toBeNull();
    expect(withoutMeta.value.client.clientUri).toBeNull();
    expect(withoutMeta.value.client.policyUri).toBeNull();
    expect(withoutMeta.value.client.tosUri).toBeNull();

    const rejectedName = `DB Rejected Metadata ${randomUUID().slice(0, 8)}`;
    const rejected = await registerOAuthClient(rlsDb, {
      clientName: rejectedName,
      redirectUris: [REDIRECT_URI],
      grantTypes: ["authorization_code"],
      responseTypes: ["code"],
      scopes: ["messages:read"],
      logoUri: "http://example.com/insecure.png",
    });
    expect(rejected.ok).toBe(true);
    if (!rejected.ok) {
      throw new Error(
        `expected rejected ok: ${JSON.stringify(rejected.error)}`,
      );
    }
    expect(rejected.value._tag).toBe("InvalidClientMetadata");
    const inserted = await admin`
      select count(*)::integer as count
      from private.oauth_clients
      where client_name = ${rejectedName}
    `;
    expect(Number(inserted[0]?.count ?? -1)).toBe(0);
  });

  test("[control:cimd-sql-cache-and-isolation] CIMD upsert, cache touch, DCR/CIMD disjointness, revocation non-resurrection, and clientIdUri token lifecycle", async () => {
    const suffix = randomUUID().slice(0, 8);
    const clientIdUri = `https://cimd-${suffix}.acme.dev/oauth/client.json`;
    const otherClientIdUri = `https://other-${suffix}.acme.dev/oauth/client.json`;
    const now = new Date("2026-12-20T12:00:00.000Z");
    const expires = new Date("2026-12-20T12:15:00.000Z");
    const later = new Date("2026-12-20T12:30:00.000Z");

    const upserted = await upsertCimdOAuthClient(rlsDb, {
      clientIdUri,
      clientName: "CIMD DB Client",
      redirectUris: [REDIRECT_URI],
      grantTypes: ["authorization_code", "refresh_token"],
      responseTypes: ["code"],
      scopes: ["messages:read", "messages:send"],
      logoUri: "https://cdn.acme.dev/logo.png",
      clientUri: "https://acme.dev",
      policyUri: "https://acme.dev/privacy",
      tosUri: "https://acme.dev/terms",
      metadataCacheMode: "cacheable",
      metadataEtag: '"v1"',
      metadataLastModified: "Sun, 20 Dec 2026 11:00:00 GMT",
      metadataCachedAt: now,
      metadataExpiresAt: expires,
    });
    expect(upserted.ok).toBe(true);
    if (!upserted.ok || upserted.value._tag !== "Upserted") {
      throw new Error(`expected Upserted, got ${JSON.stringify(upserted)}`);
    }
    const surrogateId = upserted.value.client.clientId;
    createdClientIds.push(surrogateId);
    expect(upserted.value.client.clientIdUri).toBe(clientIdUri);
    expect(upserted.value.client.metadataCacheMode).toBe("cacheable");
    expect(upserted.value.client.metadataEtag).toBe('"v1"');

    const byUri = await lookupOAuthClientByUri(rlsDb, clientIdUri);
    expect(byUri.ok).toBe(true);
    if (!byUri.ok || byUri.value === undefined) {
      throw new Error("expected lookupOAuthClientByUri match");
    }
    expect(byUri.value.clientId).toBe(surrogateId);

    const byDcrId = await lookupOAuthClient(rlsDb, surrogateId);
    expect(byDcrId.ok).toBe(true);
    if (!byDcrId.ok) {
      throw new Error("expected lookupOAuthClient ok");
    }
    expect(byDcrId.value).toBeUndefined();

    const updated = await upsertCimdOAuthClient(rlsDb, {
      clientIdUri,
      clientName: "CIMD DB Client Updated",
      redirectUris: [REDIRECT_URI],
      grantTypes: ["authorization_code", "refresh_token"],
      responseTypes: ["code"],
      scopes: ["messages:read", "messages:send"],
      logoUri: null,
      clientUri: "https://acme.dev",
      metadataCacheMode: "cacheable",
      metadataEtag: '"v2"',
      metadataLastModified: null,
      metadataCachedAt: expires,
      metadataExpiresAt: later,
    });
    expect(updated.ok).toBe(true);
    if (!updated.ok || updated.value._tag !== "Upserted") {
      throw new Error("expected updated CIMD client");
    }
    expect(updated.value.client.clientId).toBe(surrogateId);
    expect(updated.value.client.clientName).toBe("CIMD DB Client Updated");
    expect(updated.value.client.metadataEtag).toBe('"v2"');

    const touched = await touchCimdOAuthClientCache(rlsDb, {
      clientIdUri,
      metadataCacheMode: "revalidate",
      metadataEtag: '"v3"',
      metadataLastModified: null,
      metadataCachedAt: later,
      metadataExpiresAt: later,
    });
    expect(touched.ok).toBe(true);
    if (!touched.ok || touched.value._tag !== "Updated") {
      throw new Error(`expected Updated touch, got ${JSON.stringify(touched)}`);
    }
    expect(touched.value.client.metadataCacheMode).toBe("revalidate");
    expect(touched.value.client.metadataEtag).toBe('"v3"');

    const noStoreUri = `https://nostore-${suffix}.acme.dev/client.json`;
    const noStoreUpsert = await upsertCimdOAuthClient(rlsDb, {
      clientIdUri: noStoreUri,
      clientName: "CIMD NoStore Client",
      redirectUris: [REDIRECT_URI],
      grantTypes: ["authorization_code"],
      responseTypes: ["code"],
      scopes: ["messages:read"],
      metadataCacheMode: "no_store",
      metadataEtag: '"should-strip"',
      metadataLastModified: "Sun, 20 Dec 2026 11:00:00 GMT",
      metadataCachedAt: now,
      metadataExpiresAt: now,
    });
    expect(noStoreUpsert.ok).toBe(true);
    if (!noStoreUpsert.ok || noStoreUpsert.value._tag !== "Upserted") {
      throw new Error("expected no_store CIMD upsert");
    }
    createdClientIds.push(noStoreUpsert.value.client.clientId);
    expect(noStoreUpsert.value.client.metadataCacheMode).toBe("no_store");
    expect(noStoreUpsert.value.client.metadataEtag).toBeNull();
    expect(noStoreUpsert.value.client.metadataLastModified).toBeNull();

    const createdConn = await createConnection(rlsDb, ownerB, {
      participant: {
        mode: "create",
        displayName: `CIMD Conn ${suffix}`,
        participantKind: "agent",
      },
      transport: "mcp",
      provider: "custom",
      destinationUrl: null,
      destinationHost: null,
    });
    expect(createdConn.ok).toBe(true);
    if (!createdConn.ok) {
      throw new Error(createdConn.error.reason);
    }
    const conn = createdConn.value;
    const pkce = makeVerifier();

    const spoofedIssue = await issueCode(rlsDb, ownerB, {
      clientId: surrogateId,
      connectionId: conn.connectionId,
      redirectUri: REDIRECT_URI,
      resource: MCP_RESOURCE,
      codeChallenge: pkce.challenge,
      scopes: ["messages:read"],
    });
    expect(spoofedIssue.ok).toBe(false);
    if (!spoofedIssue.ok) {
      expect(spoofedIssue.error._tag).toBe("InvalidClient");
    }

    const issued = await issueCode(rlsDb, ownerB, {
      clientIdUri,
      connectionId: conn.connectionId,
      redirectUri: REDIRECT_URI,
      resource: MCP_RESOURCE,
      codeChallenge: pkce.challenge,
      scopes: ["messages:read"],
    });
    expect(issued.ok).toBe(true);
    if (!issued.ok) {
      throw new Error(`expected CIMD code issued: ${JSON.stringify(issued)}`);
    }

    const wrongUriExchange = await exchangeCode(rlsDb, {
      code: issued.value.code,
      clientIdUri: otherClientIdUri,
      redirectUri: REDIRECT_URI,
      resource: MCP_RESOURCE,
      codeVerifier: pkce.verifier,
    });
    expect(wrongUriExchange.ok).toBe(true);
    if (wrongUriExchange.ok) {
      expect(wrongUriExchange.value._tag).toBe("InvalidGrant");
    }

    const pkce2 = makeVerifier();
    const issued2 = await issueCode(rlsDb, ownerB, {
      clientIdUri,
      connectionId: conn.connectionId,
      redirectUri: REDIRECT_URI,
      resource: MCP_RESOURCE,
      codeChallenge: pkce2.challenge,
      scopes: ["messages:read"],
    });
    expect(issued2.ok).toBe(true);
    if (!issued2.ok) {
      throw new Error("expected second CIMD code issued");
    }

    const exchanged = await exchangeCode(rlsDb, {
      code: issued2.value.code,
      clientIdUri,
      redirectUri: REDIRECT_URI,
      resource: MCP_RESOURCE,
      codeVerifier: pkce2.verifier,
    });
    expect(exchanged.ok).toBe(true);
    if (!exchanged.ok || exchanged.value._tag !== "Issued") {
      throw new Error(
        `expected Issued token, got ${JSON.stringify(exchanged)}`,
      );
    }
    const rt1 = requireRefreshToken(exchanged.value.token.refreshToken);

    const wrongRefresh = await refreshToken(rlsDb, {
      refreshToken: rt1,
      clientId: surrogateId,
      resource: MCP_RESOURCE,
    });
    expect(wrongRefresh.ok).toBe(true);
    if (wrongRefresh.ok) {
      expect(wrongRefresh.value._tag).toBe("InvalidGrant");
    }

    const refreshed = await refreshToken(rlsDb, {
      refreshToken: rt1,
      clientIdUri,
      resource: MCP_RESOURCE,
    });
    expect(refreshed.ok).toBe(true);
    if (!refreshed.ok || refreshed.value._tag !== "Issued") {
      throw new Error("expected refreshed CIMD token");
    }
    const rt2 = requireRefreshToken(refreshed.value.token.refreshToken);

    const wrongRevoke = await revokeToken(rlsDb, {
      token: rt2,
      clientIdUri: otherClientIdUri,
    });
    expect(wrongRevoke.ok).toBe(true);
    if (wrongRevoke.ok) {
      expect(wrongRevoke.value._tag).toBe("Noop");
    }

    const revoked = await revokeToken(rlsDb, {
      token: rt2,
      clientIdUri,
    });
    expect(revoked.ok).toBe(true);
    if (revoked.ok) {
      expect(revoked.value._tag).toBe("Revoked");
    }

    await admin`
      update private.oauth_clients
      set revoked_at = now()
      where id = ${surrogateId}::uuid
    `;

    const revokedUpsert = await upsertCimdOAuthClient(rlsDb, {
      clientIdUri,
      clientName: "Should Not Resurrect",
      redirectUris: [REDIRECT_URI],
      grantTypes: ["authorization_code"],
      responseTypes: ["code"],
      scopes: ["messages:read"],
      metadataCacheMode: "cacheable",
      metadataCachedAt: later,
      metadataExpiresAt: later,
    });
    expect(revokedUpsert.ok).toBe(true);
    if (revokedUpsert.ok) {
      expect(revokedUpsert.value._tag).toBe("Revoked");
    }

    const revokedTouch = await touchCimdOAuthClientCache(rlsDb, {
      clientIdUri,
      metadataCacheMode: "cacheable",
      metadataCachedAt: later,
      metadataExpiresAt: later,
    });
    expect(revokedTouch.ok).toBe(true);
    if (revokedTouch.ok) {
      expect(revokedTouch.value._tag).toBe("Revoked");
    }
  });

  test("regression (S1): presenting a CIMD clientIdUri never matches a DCR authorization code, refresh token, or revocation target", async () => {
    const suffix = randomUUID().slice(0, 8);
    const dcrClient = await registerClient(`S1 DCR Client ${suffix}`);
    const attackerCimdUri = `https://attacker-${suffix}.acme.dev/oauth/client.json`;
    const createdConn = await createConnection(rlsDb, ownerB, {
      participant: {
        mode: "create",
        displayName: `S1 DCR Conn ${suffix}`,
        participantKind: "agent",
      },
      transport: "mcp",
      provider: "custom",
      destinationUrl: null,
      destinationHost: null,
    });
    expect(createdConn.ok).toBe(true);
    if (!createdConn.ok) {
      throw new Error(createdConn.error.reason);
    }
    const conn = createdConn.value;

    const pkce1 = makeVerifier();
    const dcrCode1 = await issueCode(rlsDb, ownerB, {
      clientId: dcrClient.clientId,
      connectionId: conn.connectionId,
      redirectUri: REDIRECT_URI,
      resource: MCP_RESOURCE,
      codeChallenge: pkce1.challenge,
      scopes: ["messages:read"],
    });
    expect(dcrCode1.ok).toBe(true);
    if (!dcrCode1.ok) {
      throw new Error("expected DCR code 1");
    }

    const cimdSpoofExchange = await exchangeCode(rlsDb, {
      code: dcrCode1.value.code,
      clientIdUri: attackerCimdUri,
      redirectUri: REDIRECT_URI,
      resource: MCP_RESOURCE,
      codeVerifier: pkce1.verifier,
    });
    expect(cimdSpoofExchange.ok).toBe(true);
    if (cimdSpoofExchange.ok) {
      expect(cimdSpoofExchange.value._tag).toBe("InvalidGrant");
    }

    const pkce2 = makeVerifier();
    const dcrCode2 = await issueCode(rlsDb, ownerB, {
      clientId: dcrClient.clientId,
      connectionId: conn.connectionId,
      redirectUri: REDIRECT_URI,
      resource: MCP_RESOURCE,
      codeChallenge: pkce2.challenge,
      scopes: ["messages:read"],
    });
    expect(dcrCode2.ok).toBe(true);
    if (!dcrCode2.ok) {
      throw new Error("expected DCR code 2");
    }

    const dcrExchanged = await exchangeCode(rlsDb, {
      code: dcrCode2.value.code,
      clientId: dcrClient.clientId,
      redirectUri: REDIRECT_URI,
      resource: MCP_RESOURCE,
      codeVerifier: pkce2.verifier,
    });
    expect(dcrExchanged.ok).toBe(true);
    if (!dcrExchanged.ok || dcrExchanged.value._tag !== "Issued") {
      throw new Error("expected DCR token issued");
    }
    const dcrRefresh = requireRefreshToken(
      dcrExchanged.value.token.refreshToken,
    );

    const cimdSpoofRefresh = await refreshToken(rlsDb, {
      refreshToken: dcrRefresh,
      clientIdUri: attackerCimdUri,
      resource: MCP_RESOURCE,
    });
    expect(cimdSpoofRefresh.ok).toBe(true);
    if (cimdSpoofRefresh.ok) {
      expect(cimdSpoofRefresh.value._tag).toBe("InvalidGrant");
    }

    const cimdSpoofRevoke = await revokeToken(rlsDb, {
      token: dcrRefresh,
      clientIdUri: attackerCimdUri,
    });
    expect(cimdSpoofRevoke.ok).toBe(true);
    if (cimdSpoofRevoke.ok) {
      expect(cimdSpoofRevoke.value._tag).toBe("Noop");
    }

    const genuineRefresh = await refreshToken(rlsDb, {
      refreshToken: dcrRefresh,
      clientId: dcrClient.clientId,
      resource: MCP_RESOURCE,
    });
    expect(genuineRefresh.ok).toBe(true);
    if (genuineRefresh.ok) {
      expect(genuineRefresh.value._tag).toBe("Issued");
    }
  });

  test("regression (R2-1): issue_oauth_authorization_code_in_tx returns invalid_input when p_cimd_anchor omits required JSON keys", async () => {
    const suffix = randomUUID().slice(0, 8);
    const cimdUri = `https://r2-1-${suffix}.acme.dev/oauth/client.json`;
    const conn = await createConnection(rlsDb, ownerB, {
      participant: {
        mode: "create",
        displayName: `R2-1 Agent ${suffix}`,
        participantKind: "agent",
      },
      transport: "mcp",
      provider: "custom",
      destinationUrl: null,
      destinationHost: null,
    });
    expect(conn.ok).toBe(true);
    if (!conn.ok) {
      throw new Error("expected connection");
    }
    const pkce = makeVerifier();
    const baseAnchor = {
      kind: "upsert",
      expectedRowVersion: "absent",
      clientName: "R2-1 Client",
      redirectUris: [REDIRECT_URI],
      grantTypes: ["authorization_code"],
      responseTypes: ["code"],
      scopes: ["messages:read"],
      metadataCacheMode: "cacheable",
      metadataCacheFreshnessSource: "default",
      metadataCachedAt: "2026-12-20T12:00:00.000Z",
      metadataExpiresAt: "2026-12-20T12:05:00.000Z",
    };
    const missingKeyPayloads: readonly Record<string, unknown>[] = [
      { ...baseAnchor, kind: undefined },
      { ...baseAnchor, expectedRowVersion: undefined },
      { ...baseAnchor, expectedRowVersion: "not-a-valid-version" },
      { ...baseAnchor, metadataCacheMode: undefined },
      { ...baseAnchor, metadataCacheFreshnessSource: undefined },
      { ...baseAnchor, metadataCacheFreshnessSource: "bogus" },
      { ...baseAnchor, clientName: undefined },
      { ...baseAnchor, redirectUris: undefined },
      { ...baseAnchor, redirectUris: 123 },
      { ...baseAnchor, metadataCachedAt: undefined },
      { ...baseAnchor, metadataExpiresAt: undefined },
      { kind: "verify" },
      { kind: "verify", expectedRowVersion: "absent" },
    ];

    for (const payload of missingKeyPayloads) {
      const cleaned = Object.fromEntries(
        Object.entries(payload).filter(([, value]) => value !== undefined),
      );
      const codeHash = createHash("sha256")
        .update(`r2-1-${randomUUID()}`)
        .digest("hex");
      const res = await withRlsTransaction(rlsDb, ownerB, async (tx) => {
        const rows = await tx.execute(
          sql`select outcome
          from private.issue_oauth_authorization_code_in_tx(
            ${codeHash},
            null::uuid,
            ${conn.value.connectionId}::uuid,
            ${REDIRECT_URI},
            ${MCP_RESOURCE},
            ${pkce.challenge},
            array['messages:read']::text[],
            ${cimdUri},
            ${JSON.stringify(cleaned)}::jsonb
          )`,
        );
        const row = rows[0];
        const outcome =
          typeof row === "object" && row !== null && "outcome" in row
            ? String(row.outcome)
            : "missing";
        return { ok: true as const, value: outcome };
      });
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.value).toBe("invalid_input");
      }
    }
  });

  test("regression (R4-2): CIMD write functions reject cacheable mode with zero metadata_cache_max_age_seconds", async () => {
    const suffix = randomUUID().slice(0, 8);
    const cimdUri = `https://r4-2-${suffix}.acme.dev/oauth/client.json`;
    const now = new Date("2026-12-20T13:00:00.000Z");
    const later = new Date(now.getTime() + 5 * 60 * 1000);

    const badUpsert = await upsertCimdOAuthClient(rlsDb, {
      clientIdUri: cimdUri,
      clientName: "R4-2 Bad Zero MaxAge",
      redirectUris: [REDIRECT_URI],
      grantTypes: ["authorization_code"],
      responseTypes: ["code"],
      scopes: ["messages:read"],
      metadataCacheMode: "cacheable",
      metadataCacheMaxAgeSeconds: 0,
      metadataCachedAt: now,
      metadataExpiresAt: later,
    });
    expect(badUpsert.ok).toBe(true);
    if (badUpsert.ok) {
      expect(badUpsert.value._tag).toBe("InvalidClientMetadata");
    }

    const seeded = await upsertCimdOAuthClient(rlsDb, {
      clientIdUri: cimdUri,
      clientName: "R4-2 Seeded",
      redirectUris: [REDIRECT_URI],
      grantTypes: ["authorization_code"],
      responseTypes: ["code"],
      scopes: ["messages:read"],
      metadataCacheMode: "revalidate",
      metadataCacheMaxAgeSeconds: 0,
      metadataCachedAt: now,
      metadataExpiresAt: now,
    });
    expect(seeded.ok).toBe(true);
    if (!seeded.ok || seeded.value._tag !== "Upserted") {
      throw new Error("expected seeded revalidate row with max_age 0");
    }

    const badTouch = await touchCimdOAuthClientCache(rlsDb, {
      clientIdUri: cimdUri,
      metadataCacheMode: "cacheable",
      metadataCacheMaxAgeSeconds: 0,
      metadataCachedAt: now,
      metadataExpiresAt: later,
    });
    expect(badTouch.ok).toBe(true);
    if (badTouch.ok) {
      expect(badTouch.value._tag).toBe("InvalidInput");
    }

    const conn = await createConnection(rlsDb, ownerB, {
      participant: {
        mode: "create",
        displayName: `R4-2 Agent ${suffix}`,
        participantKind: "agent",
      },
      transport: "mcp",
      provider: "custom",
      destinationUrl: null,
      destinationHost: null,
    });
    expect(conn.ok).toBe(true);
    if (!conn.ok) {
      throw new Error("expected connection");
    }
    const pkce = makeVerifier();
    const badAnchor = await issueCode(rlsDb, ownerB, {
      clientIdUri: cimdUri,
      connectionId: conn.value.connectionId,
      redirectUri: REDIRECT_URI,
      resource: MCP_RESOURCE,
      codeChallenge: pkce.challenge,
      scopes: ["messages:read"],
      cimdAnchor: {
        kind: "touch",
        expectedRowVersion: seeded.value.client.metadataRowVersion,
        metadataCacheMode: "cacheable",
        metadataCacheFreshnessSource: "max_age",
        metadataCacheMaxAgeSeconds: 0,
        metadataCachedAt: now,
        metadataExpiresAt: later,
      },
    });
    expect(badAnchor.ok).toBe(false);
    if (!badAnchor.ok) {
      expect(badAnchor.error._tag).toBe("InvalidInput");
    }
  });

  test("regression (PR58-P2): verify anchor rejects stale fresh-cache row version after redirect removal and succeeds on current version without writing", async () => {
    const suffix = randomUUID().slice(0, 8);
    const cimdUri = `https://pr58-p2-${suffix}.acme.dev/oauth/client.json`;
    const cbV1 = `https://pr58-p2-${suffix}.acme.dev/callback-v1`;
    const cbV2 = `https://pr58-p2-${suffix}.acme.dev/callback-v2`;
    const t0 = new Date("2026-12-20T14:00:00.000Z");
    const t1 = new Date("2026-12-20T14:01:05.000Z");

    const v1 = await upsertCimdOAuthClient(rlsDb, {
      clientIdUri: cimdUri,
      clientName: "PR58-P2 V1",
      redirectUris: [cbV1],
      grantTypes: ["authorization_code"],
      responseTypes: ["code"],
      scopes: ["messages:read"],
      metadataCacheMode: "cacheable",
      metadataCacheFreshnessSource: "max_age",
      metadataCacheMaxAgeSeconds: 60,
      metadataEtag: '"v1"',
      metadataCachedAt: t0,
      metadataExpiresAt: new Date(t0.getTime() + 60_000),
    });
    expect(v1.ok).toBe(true);
    if (!v1.ok || v1.value._tag !== "Upserted") {
      throw new Error("expected V1 row");
    }
    const v1Version = v1.value.client.metadataRowVersion;

    const v2 = await upsertCimdOAuthClient(rlsDb, {
      clientIdUri: cimdUri,
      clientName: "PR58-P2 V2",
      redirectUris: [cbV2],
      grantTypes: ["authorization_code"],
      responseTypes: ["code"],
      scopes: ["messages:read"],
      metadataCacheMode: "cacheable",
      metadataCacheFreshnessSource: "max_age",
      metadataCacheMaxAgeSeconds: 300,
      metadataEtag: '"v2"',
      metadataCachedAt: t1,
      metadataExpiresAt: new Date(t1.getTime() + 300_000),
      expectedRowVersion: v1Version,
    });
    expect(v2.ok).toBe(true);
    if (!v2.ok || v2.value._tag !== "Upserted") {
      throw new Error("expected V2 row");
    }
    const v2Version = v2.value.client.metadataRowVersion;
    expect(v2Version).not.toBe(v1Version);

    const conn = await createConnection(rlsDb, ownerB, {
      participant: {
        mode: "create",
        displayName: `PR58-P2 Agent ${suffix}`,
        participantKind: "agent",
      },
      transport: "mcp",
      provider: "custom",
      destinationUrl: null,
      destinationHost: null,
    });
    expect(conn.ok).toBe(true);
    if (!conn.ok) {
      throw new Error("expected connection");
    }

    const pkce = makeVerifier();
    const staleVerify = await issueCode(rlsDb, ownerB, {
      clientIdUri: cimdUri,
      connectionId: conn.value.connectionId,
      redirectUri: cbV1,
      resource: MCP_RESOURCE,
      codeChallenge: pkce.challenge,
      scopes: ["messages:read"],
      cimdAnchor: {
        kind: "verify",
        expectedRowVersion: v1Version,
      },
    });
    expect(staleVerify.ok).toBe(false);
    if (!staleVerify.ok) {
      expect(staleVerify.error._tag).toBe("Conflict");
    }

    const [codesAfterConflict] = await admin`
      select count(*)::int as cnt
      from private.oauth_authorization_codes
      where client_id = ${v2.value.client.clientId}::uuid
        and redirect_uri = ${cbV1}
    `;
    expect(codesAfterConflict?.cnt).toBe(0);

    const [beforeVerifyRow] = await admin<{ readonly row_xmin: string }[]>`
      select xmin::text as row_xmin
      from private.oauth_clients
      where id = ${v2.value.client.clientId}::uuid
    `;
    if (beforeVerifyRow === undefined) {
      throw new Error("expected oauth_clients row before verify approval");
    }
    expect(beforeVerifyRow.row_xmin).toMatch(/^\d+$/);

    const freshVerify = await issueCode(rlsDb, ownerB, {
      clientIdUri: cimdUri,
      connectionId: conn.value.connectionId,
      redirectUri: cbV2,
      resource: MCP_RESOURCE,
      codeChallenge: pkce.challenge,
      scopes: ["messages:read"],
      cimdAnchor: {
        kind: "verify",
        expectedRowVersion: v2Version,
      },
    });
    expect(freshVerify.ok).toBe(true);

    const [afterVerifyRow] = await admin<{ readonly row_xmin: string }[]>`
      select xmin::text as row_xmin
      from private.oauth_clients
      where id = ${v2.value.client.clientId}::uuid
    `;
    if (afterVerifyRow === undefined) {
      throw new Error("expected oauth_clients row after verify approval");
    }
    expect(afterVerifyRow.row_xmin).toBe(beforeVerifyRow.row_xmin);

    const afterVerify = await lookupOAuthClientByUri(rlsDb, cimdUri);
    expect(afterVerify.ok).toBe(true);
    if (afterVerify.ok) {
      expect(afterVerify.value?.metadataRowVersion).toBe(v2Version);
    }

    await admin`
      update private.oauth_clients
      set client_name = client_name
      where id = ${v2.value.client.clientId}::uuid
    `;
    const [afterSameValueUpdateRow] = await admin<
      { readonly row_xmin: string }[]
    >`
      select xmin::text as row_xmin
      from private.oauth_clients
      where id = ${v2.value.client.clientId}::uuid
    `;
    if (afterSameValueUpdateRow === undefined) {
      throw new Error(
        "expected oauth_clients row after positive-control update",
      );
    }
    expect(afterSameValueUpdateRow.row_xmin).toMatch(/^\d+$/);
    expect(afterSameValueUpdateRow.row_xmin).not.toBe(beforeVerifyRow.row_xmin);

    await admin`
      update private.oauth_clients
      set revoked_at = now()
      where id = ${v2.value.client.clientId}::uuid
    `;
    const revokedVerify = await issueCode(rlsDb, ownerB, {
      clientIdUri: cimdUri,
      connectionId: conn.value.connectionId,
      redirectUri: cbV2,
      resource: MCP_RESOURCE,
      codeChallenge: pkce.challenge,
      scopes: ["messages:read"],
      cimdAnchor: {
        kind: "verify",
        expectedRowVersion: v2Version,
      },
    });
    expect(revokedVerify.ok).toBe(false);
    if (!revokedVerify.ok) {
      expect(revokedVerify.error._tag).toBe("InvalidClient");
    }
  });
});
