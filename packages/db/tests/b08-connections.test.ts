import { dropTempDatabase } from "./support/temp-db";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  authenticateBearerToken,
  authenticateHumanJwt,
  authenticateWebhookBinding,
  createSecretCipher,
  formatSigningSecret,
  hashBearerToken,
  parseConnectionId,
  parseConversationId,
  parseCredentialId,
  parseIdempotencyKey,
  parseParticipantId,
  parseSecretKeyRing,
  parseWorkspaceId,
  type HumanPrincipal,
  type MachinePrincipal,
  type SecretCipher,
} from "@nech/auth";
import { sql } from "drizzle-orm";
import postgres from "postgres";
import {
  appendMessage,
  createConnection,
  createPgCredentialLookupStore,
  createPgWebhookBindingLookupStore,
  createRlsDb,
  getWorkspaceConnection,
  issueCredential,
  listConnectionCredentials,
  listWorkspaceConnections,
  loadWorkspaceShell,
  markConversationRead,
  readPgErrorCode,
  resealConnectionSecret,
  revokeConnection,
  revokeConnectionSecret,
  revokeCredential,
  rotateCredential,
  setConnectionSecret,
  updateConnectionDestination,
  verifyRealtimeAccess,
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

function makeCipher(activeKeyId: "k1" | "k2" = "k1"): {
  readonly cipher: SecretCipher;
  readonly k1: string;
  readonly k2: string;
} {
  const k1 = randomBytes(32).toString("base64");
  const k2 = randomBytes(32).toString("base64");
  const ring = parseSecretKeyRing({
    NECH_SECRET_KEYS: `k1:${k1},k2:${k2}`,
    NECH_SECRET_ACTIVE_KEY_ID: activeKeyId,
  });
  if (!ring.ok) {
    throw new Error(ring.error.reason);
  }
  return { cipher: createSecretCipher(ring.value), k1, k2 };
}

describe("B08 connections, credential rotation, encrypted secrets, cursor narrowing, races, and upgrade cutover", () => {
  let admin: postgres.Sql;
  let rlsDb: RlsDb;
  let lookupStore: ReturnType<typeof createPgCredentialLookupStore>;
  let webhookStore: ReturnType<typeof createPgWebhookBindingLookupStore>;

  const wsAId = must(parseWorkspaceId(randomUUID()));
  const wsBId = must(parseWorkspaceId(randomUUID()));

  const ownerAUserId = randomUUID();
  const adminAUserId = randomUUID();
  const memberAUserId = randomUUID();
  const ownerBUserId = randomUUID();

  const ownerAPartId = must(parseParticipantId(randomUUID()));
  const adminAPartId = must(parseParticipantId(randomUUID()));
  const memberAPartId = must(parseParticipantId(randomUUID()));
  const ownerBPartId = must(parseParticipantId(randomUUID()));
  const guestAPartId = must(parseParticipantId(randomUUID()));
  const guestAContactId = randomUUID();
  const guestACredId = must(parseCredentialId(randomUUID()));
  const legacyAgentPartId = must(parseParticipantId(randomUUID()));
  const legacyConnId = must(parseConnectionId(randomUUID()));
  const legacyCredId = must(parseCredentialId(randomUUID()));
  const legacyRawToken = `legacy_b07_tok_${randomBytes(24).toString("hex")}`;

  const convAId = must(parseConversationId(randomUUID()));

  let ownerA: HumanPrincipal;
  let adminA: HumanPrincipal;
  let memberA: HumanPrincipal;
  let ownerB: HumanPrincipal;
  let legacyMachine: MachinePrincipal;

  beforeAll(async () => {
    admin = postgres(ADMIN_URL, { max: 4, onnotice: () => {} });
    rlsDb = createRlsDb({ connectionString: RUNTIME_URL, max: 10 });
    lookupStore = createPgCredentialLookupStore(rlsDb);
    webhookStore = createPgWebhookBindingLookupStore(rlsDb);

    await admin`
      insert into public.workspaces (id, slug, name)
      values
        (${wsAId}::uuid, ${`b08-ws-a-${wsAId.slice(0, 8)}`}, 'B08 Workspace A'),
        (${wsBId}::uuid, ${`b08-ws-b-${wsBId.slice(0, 8)}`}, 'B08 Workspace B')
    `;
    await admin`
      update public.usage_limits
      set max_active_agents = 100
      where workspace_id = ${wsAId}::uuid
    `;

    await admin`
      insert into public.participants (id, workspace_id, kind, role, user_id, display_name)
      values
        (${ownerAPartId}::uuid, ${wsAId}::uuid, 'human', 'owner', ${ownerAUserId}::uuid, 'Owner A'),
        (${adminAPartId}::uuid, ${wsAId}::uuid, 'human', 'admin', ${adminAUserId}::uuid, 'Admin A'),
        (${memberAPartId}::uuid, ${wsAId}::uuid, 'human', 'member', ${memberAUserId}::uuid, 'Member A'),
        (${guestAPartId}::uuid, ${wsAId}::uuid, 'external_contact', 'contact', null, 'Guest A'),
        (${legacyAgentPartId}::uuid, ${wsAId}::uuid, 'agent', 'member', null, 'Legacy B07 Agent'),
        (${ownerBPartId}::uuid, ${wsBId}::uuid, 'human', 'owner', ${ownerBUserId}::uuid, 'Owner B')
    `;
    await admin`update public.participants set owner_participant_id = ${ownerAPartId}::uuid where workspace_id = ${wsAId}::uuid and id = ${legacyAgentPartId}::uuid`;

    await admin`
      insert into public.contacts (id, workspace_id, participant_id, external_identifier, scopes)
      values (${guestAContactId}::uuid, ${wsAId}::uuid, ${guestAPartId}::uuid, 'guest-b08@external.test', array['messages:send', 'messages:read'])
    `;

    await admin`
      insert into public.connections (id, workspace_id, participant_id, transport, provider)
      values (${legacyConnId}::uuid, ${wsAId}::uuid, ${legacyAgentPartId}::uuid, 'mcp', 'chatgpt')
    `;

    await admin`
      insert into private.credentials (id, workspace_id, participant_id, connection_id, contact_id, principal_kind, token_hash, scopes)
      values
        (${legacyCredId}::uuid, ${wsAId}::uuid, ${legacyAgentPartId}::uuid, ${legacyConnId}::uuid, null, 'machine', ${hashBearerToken(legacyRawToken)}, array['messages:send', 'messages:read']),
        (${guestACredId}::uuid, ${wsAId}::uuid, ${guestAPartId}::uuid, null, ${guestAContactId}::uuid, 'external-contact', ${hashBearerToken(`guest_tok_${randomBytes(16).toString("hex")}`)}, array['messages:read'])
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
      values
        (${wsAId}::uuid, ${convAId}::uuid, ${ownerAPartId}::uuid, 'owner'),
        (${wsAId}::uuid, ${convAId}::uuid, ${memberAPartId}::uuid, 'member'),
        (${wsAId}::uuid, ${convAId}::uuid, ${legacyAgentPartId}::uuid, 'member')
    `;

    const authOwnerA = await authenticateHumanJwt(
      jwtVerifier,
      lookupStore,
      signHumanTestJwt(ownerAUserId),
      wsAId,
    );
    const authAdminA = await authenticateHumanJwt(
      jwtVerifier,
      lookupStore,
      signHumanTestJwt(adminAUserId),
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
    const authLegacy = await authenticateBearerToken(
      lookupStore,
      legacyRawToken,
      wsAId,
    );

    if (
      !authOwnerA.ok ||
      !authAdminA.ok ||
      !authMemberA.ok ||
      !authOwnerB.ok ||
      !authLegacy.ok ||
      authLegacy.value.kind !== "machine"
    ) {
      throw new Error("failed to authenticate B08 DB test principals");
    }
    ownerA = authOwnerA.value;
    adminA = authAdminA.value;
    memberA = authMemberA.value;
    ownerB = authOwnerB.value;
    legacyMachine = authLegacy.value;
  });

  afterAll(async () => {
    await rlsDb.close();
    await admin.end({ timeout: 5 });
  });

  test("[control:b08-admin-lock] [control:b08-admin-isolation] [control:b08-admin-atomicity] enforces human admin authority, cross-workspace isolation, host-only audit metadata, and demotion races", async () => {
    const secretPathUrl =
      "https://hooks.acme.example/v1/ingest?cap=super_secret_cap_token_999";
    const created = await createConnection(rlsDb, ownerA, {
      participant: {
        mode: "create",
        displayName: "Ops Webhook Bot",
        participantKind: "agent",
      },
      transport: "webhook",
      provider: "chatgpt",
      destinationUrl: secretPathUrl,
      destinationHost: "hooks.acme.example",
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.value.destinationUrl).toBe(secretPathUrl);

    const listedByOwner = await listWorkspaceConnections(rlsDb, ownerA);
    expect(listedByOwner.ok).toBe(true);
    if (listedByOwner.ok) {
      expect(
        listedByOwner.value.some(
          (item) => item.connectionId === created.value.connectionId,
        ),
      ).toBe(true);
    }

    const memberCreate = await createConnection(rlsDb, memberA, {
      participant: {
        mode: "create",
        displayName: "Blocked",
        participantKind: "service",
      },
      transport: "rest",
      provider: "custom",
      destinationUrl: null,
      destinationHost: null,
    });
    expect(memberCreate.ok).toBe(false);
    if (!memberCreate.ok) expect(memberCreate.error._tag).toBe("Forbidden");

    const memberList = await listWorkspaceConnections(rlsDb, memberA);
    expect(memberList.ok).toBe(true);
    if (memberList.ok) expect(memberList.value).toEqual([]);

    const machineList = await listWorkspaceConnections(rlsDb, legacyMachine);
    expect(machineList.ok).toBe(false);
    if (!machineList.ok) expect(machineList.error._tag).toBe("Forbidden");

    const crossWsGet = await getWorkspaceConnection(
      rlsDb,
      ownerB,
      created.value.connectionId,
    );
    expect(crossWsGet.ok).toBe(false);
    if (!crossWsGet.ok) {
      expect(crossWsGet.error._tag).toBe("ConnectionUnavailable");
    }

    const crossWsCreds = await listConnectionCredentials(
      rlsDb,
      ownerB,
      created.value.connectionId,
    );
    expect(crossWsCreds.ok).toBe(false);
    if (!crossWsCreds.ok) {
      expect(crossWsCreds.error._tag).toBe("ConnectionUnavailable");
    }

    const updated = await updateConnectionDestination(rlsDb, ownerA, {
      connectionId: created.value.connectionId,
      destinationUrl: "https://relay.acme.example/events?secret=never_audit",
      destinationHost: "relay.acme.example",
    });
    expect(updated.ok).toBe(true);

    const auditRows = await admin<{ event_type: string; metadata: unknown }[]>`
      select event_type, metadata
        from public.audit_events
       where workspace_id = ${wsAId}::uuid
         and entity_id = ${created.value.connectionId}::uuid
       order by occurred_at asc
    `;
    expect(auditRows.map((row) => row.event_type)).toEqual([
      "connection.created",
      "connection.destination_updated",
    ]);
    const serializedAudit = JSON.stringify(auditRows);
    expect(serializedAudit).toContain("hooks.acme.example");
    expect(serializedAudit).toContain("relay.acme.example");
    expect(serializedAudit).not.toContain("super_secret_cap_token_999");
    expect(serializedAudit).not.toContain("never_audit");

    try {
      const demotionBarrier = admin.begin(async (tx) => {
        await tx`
          update public.participants
             set role = 'member'
           where workspace_id = ${wsAId}::uuid
             and id = ${adminAPartId}::uuid
        `;
        await Bun.sleep(150);
      });
      await Bun.sleep(30);
      const racedCreate = await createConnection(rlsDb, adminA, {
        participant: {
          mode: "create",
          displayName: "Post-Demotion Service",
          participantKind: "service",
        },
        transport: "rest",
        provider: "custom",
        destinationUrl: null,
        destinationHost: null,
      });
      await demotionBarrier;
      expect(racedCreate.ok).toBe(false);
      if (!racedCreate.ok) {
        expect(racedCreate.error._tag).toBe("Forbidden");
      }
    } finally {
      await admin`
        update public.participants
           set role = 'admin'
         where workspace_id = ${wsAId}::uuid
           and id = ${adminAPartId}::uuid
      `;
    }
  });

  test("[control:credential-rotation-overlap] [control:b08-pat-lineage] [control:b08-pat-compat] [control:b08-pat-input] handles nech_pat_ issuance, overlap rotation, predecessor revocation, expiry cutoff, and legacy token compatibility", async () => {
    const conn = await createConnection(rlsDb, ownerA, {
      participant: {
        mode: "create",
        displayName: "PAT Rotation Agent",
        participantKind: "agent",
      },
      transport: "mcp",
      provider: "chatgpt",
      destinationUrl: null,
      destinationHost: null,
    });
    expect(conn.ok).toBe(true);
    if (!conn.ok) return;

    const badPastExpiry = await issueCredential(rlsDb, ownerA, {
      connectionId: conn.value.connectionId,
      scopes: ["messages:read"],
      expiresAt: new Date(Date.now() - 10_000),
    });
    expect(badPastExpiry.ok).toBe(false);
    if (!badPastExpiry.ok)
      expect(badPastExpiry.error._tag).toBe("InvalidInput");

    const badDupScopes = await issueCredential(rlsDb, ownerA, {
      connectionId: conn.value.connectionId,
      scopes: ["messages:read", "messages:read"],
    });
    expect(badDupScopes.ok).toBe(false);
    if (!badDupScopes.ok) expect(badDupScopes.error._tag).toBe("InvalidInput");

    const shortInitialExpiry = new Date(Date.now() + 1_200_000);
    const issued = await issueCredential(rlsDb, ownerA, {
      connectionId: conn.value.connectionId,
      scopes: ["messages:send", "messages:read"],
      expiresAt: shortInitialExpiry,
    });
    expect(issued.ok).toBe(true);
    if (!issued.ok) return;
    expect(issued.value.rawToken).toMatch(/^nech_pat_[A-Za-z0-9_-]{43}$/);
    expect(issued.value.tokenPrefix).toBe("nech_pat_");
    expect(issued.value.tokenHint).toBe(issued.value.rawToken.slice(-4));

    const authed1 = await authenticateBearerToken(
      lookupStore,
      issued.value.rawToken,
      wsAId,
    );
    expect(authed1.ok).toBe(true);
    if (!authed1.ok || authed1.value.kind !== "machine") return;
    expect(authed1.value.scopes).toEqual(["messages:send", "messages:read"]);
    expect(authed1.value.credentialExpiresAt?.getTime()).toBe(
      shortInitialExpiry.getTime(),
    );

    const rot1 = await rotateCredential(rlsDb, ownerA, {
      credentialId: issued.value.credentialId,
      overlapSeconds: 86_400,
    });
    expect(rot1.ok).toBe(true);
    if (!rot1.ok) return;
    expect(rot1.value.scopes).toEqual(["messages:send", "messages:read"]);
    expect(rot1.value.oldRevokedAt).toBeNull();
    expect(rot1.value.oldExpiresAt).not.toBeNull();
    if (rot1.value.oldExpiresAt === null) return;
    expect(rot1.value.oldExpiresAt.getTime()).toBeLessThanOrEqual(
      shortInitialExpiry.getTime(),
    );

    const oldStillWorks = await authenticateBearerToken(
      lookupStore,
      issued.value.rawToken,
      wsAId,
    );
    const newWorks = await authenticateBearerToken(
      lookupStore,
      rot1.value.rawToken,
      wsAId,
    );
    expect(oldStillWorks.ok).toBe(true);
    expect(newWorks.ok).toBe(true);
    if (newWorks.ok && newWorks.value.kind === "machine") {
      expect(newWorks.value.credentialExpiresAt).not.toBeNull();
      if (newWorks.value.credentialExpiresAt !== null) {
        const preservedTtlMs =
          newWorks.value.credentialExpiresAt.getTime() -
          rot1.value.createdAt.getTime();
        expect(preservedTtlMs).toBeGreaterThanOrEqual(1_150_000);
        expect(preservedTtlMs).toBeLessThanOrEqual(1_250_000);
      }
    }

    const realtimeVerify = await verifyRealtimeAccess(rlsDb, authed1.value, []);
    expect(realtimeVerify.ok).toBe(true);
    if (realtimeVerify.ok) {
      expect(realtimeVerify.value.active).toBe(true);
      expect(realtimeVerify.value.credentialExpiresAt?.getTime()).toBe(
        rot1.value.oldExpiresAt.getTime(),
      );
    }

    const alreadyRotated = await rotateCredential(rlsDb, ownerA, {
      credentialId: issued.value.credentialId,
      overlapSeconds: 300,
    });
    expect(alreadyRotated.ok).toBe(false);
    if (!alreadyRotated.ok) expect(alreadyRotated.error._tag).toBe("Conflict");

    const rot2 = await rotateCredential(rlsDb, ownerA, {
      credentialId: rot1.value.newCredentialId,
      overlapSeconds: 3600,
    });
    expect(rot2.ok).toBe(true);
    if (!rot2.ok) return;

    const predRevokedNow = await authenticateBearerToken(
      lookupStore,
      issued.value.rawToken,
      wsAId,
    );
    expect(predRevokedNow.ok).toBe(false);
    const midStillWorks = await authenticateBearerToken(
      lookupStore,
      rot1.value.rawToken,
      wsAId,
    );
    const latestWorks = await authenticateBearerToken(
      lookupStore,
      rot2.value.rawToken,
      wsAId,
    );
    expect(midStillWorks.ok).toBe(true);
    expect(latestWorks.ok).toBe(true);
    if (latestWorks.ok && latestWorks.value.kind === "machine") {
      expect(latestWorks.value.credentialExpiresAt).not.toBeNull();
    }

    await admin`
      update private.credentials
         set expires_at = clock_timestamp() - interval '2 seconds'
       where id = ${rot1.value.newCredentialId}::uuid
    `;
    const midExpired = await authenticateBearerToken(
      lookupStore,
      rot1.value.rawToken,
      wsAId,
    );
    expect(midExpired.ok).toBe(false);

    const [raceA, raceB] = await Promise.all([
      rotateCredential(rlsDb, ownerA, {
        credentialId: rot2.value.newCredentialId,
        overlapSeconds: 0,
      }),
      rotateCredential(rlsDb, ownerA, {
        credentialId: rot2.value.newCredentialId,
        overlapSeconds: 0,
      }),
    ]);
    const okCount = [raceA, raceB].filter((res) => res.ok).length;
    const conflictCount = [raceA, raceB].filter(
      (res) => !res.ok && res.error._tag === "Conflict",
    ).length;
    expect(okCount).toBe(1);
    expect(conflictCount).toBe(1);

    const rot2ImmediateCutoff = await authenticateBearerToken(
      lookupStore,
      rot2.value.rawToken,
      wsAId,
    );
    expect(rot2ImmediateCutoff.ok).toBe(false);

    const guestRotate = await rotateCredential(rlsDb, ownerA, {
      credentialId: guestACredId,
      overlapSeconds: 60,
    });
    expect(guestRotate.ok).toBe(false);
    if (!guestRotate.ok) expect(guestRotate.error._tag).toBe("InvalidInput");

    const legacyRot = await rotateCredential(rlsDb, ownerA, {
      credentialId: legacyCredId,
      overlapSeconds: 3600,
    });
    expect(legacyRot.ok).toBe(true);
    if (!legacyRot.ok) return;
    expect(legacyRot.value.rawToken).toMatch(/^nech_pat_[A-Za-z0-9_-]{43}$/);
    const legacyStillWorks = await authenticateBearerToken(
      lookupStore,
      legacyRawToken,
      wsAId,
    );
    const legacySuccessorWorks = await authenticateBearerToken(
      lookupStore,
      legacyRot.value.rawToken,
      wsAId,
    );
    expect(legacyStillWorks.ok).toBe(true);
    expect(legacySuccessorWorks.ok).toBe(true);
    if (
      legacySuccessorWorks.ok &&
      legacySuccessorWorks.value.kind === "machine"
    ) {
      expect(legacySuccessorWorks.value.credentialExpiresAt).toBeNull();
    }

    const listedCreds = await listConnectionCredentials(
      rlsDb,
      ownerA,
      conn.value.connectionId,
    );
    expect(listedCreds.ok).toBe(true);
    if (listedCreds.ok) {
      expect(listedCreds.value.length).toBeGreaterThanOrEqual(4);
      expect(JSON.stringify(listedCreds.value)).not.toContain("token_hash");
      expect(JSON.stringify(listedCreds.value)).not.toContain(
        issued.value.rawToken,
      );
    }
  });

  test("[control:b08-revoke-repeat] [control:b08-revoke-races] guarantees idempotent revokes and zero deadlocks under concurrent revoke vs appendMessage", async () => {
    for (let round = 0; round < 10; round += 1) {
      const conn = await createConnection(rlsDb, ownerA, {
        participant: {
          mode: "create",
          displayName: `Race Agent ${round}`,
          participantKind: "agent",
        },
        transport: "rest",
        provider: "custom",
        destinationUrl: null,
        destinationHost: null,
      });
      expect(conn.ok).toBe(true);
      if (!conn.ok) return;

      await admin`
        insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
        values (${wsAId}::uuid, ${convAId}::uuid, ${conn.value.participantId}::uuid, 'member')
        on conflict (workspace_id, conversation_id, participant_id) do nothing
      `;
      const cred = await issueCredential(rlsDb, ownerA, {
        connectionId: conn.value.connectionId,
        scopes: ["messages:send", "messages:read"],
      });
      expect(cred.ok).toBe(true);
      if (!cred.ok) return;

      const machineRes = await authenticateBearerToken(
        lookupStore,
        cred.value.rawToken,
        wsAId,
      );
      expect(machineRes.ok).toBe(true);
      if (!machineRes.ok || machineRes.value.kind !== "machine") return;
      const machine = machineRes.value;

      const [revokeRes, appendA, appendB] = await Promise.all([
        round % 2 === 0
          ? revokeConnection(rlsDb, ownerA, {
              connectionId: conn.value.connectionId,
              reason: "race revoke",
            })
          : revokeCredential(rlsDb, ownerA, {
              credentialId: cred.value.credentialId,
              reason: "race cred revoke",
            }),
        appendMessage(rlsDb, machine, {
          conversationId: convAId,
          idempotencyKey: must(parseIdempotencyKey(`race-${round}-a`)),
          blocks: [{ type: "text", text: `race msg ${round} a` }],
        }),
        appendMessage(rlsDb, machine, {
          conversationId: convAId,
          idempotencyKey: must(parseIdempotencyKey(`race-${round}-b`)),
          blocks: [{ type: "text", text: `race msg ${round} b` }],
        }),
      ]);
      expect(revokeRes.ok).toBe(true);
      for (const appRes of [appendA, appendB]) {
        if (!appRes.ok) {
          expect(appRes.error._tag).not.toBe("StorageUnavailable");
        }
      }

      const afterRevokeAuth = await authenticateBearerToken(
        lookupStore,
        cred.value.rawToken,
        wsAId,
      );
      expect(afterRevokeAuth.ok).toBe(false);

      if (round === 0 && revokeRes.ok && "connectionId" in revokeRes.value) {
        const firstRevokedAt = revokeRes.value.revokedAt;
        const secondRevoke = await revokeConnection(rlsDb, ownerA, {
          connectionId: conn.value.connectionId,
          reason: "duplicate revoke",
        });
        expect(secondRevoke.ok).toBe(true);
        if (secondRevoke.ok) {
          expect(secondRevoke.value.revokedAt.getTime()).toBe(
            firstRevokedAt.getTime(),
          );
        }
        const auditCount = await admin<{ count: number }[]>`
          select count(*)::integer as count
            from public.audit_events
           where workspace_id = ${wsAId}::uuid
             and entity_id = ${conn.value.connectionId}::uuid
             and event_type = 'connection.revoked'
        `;
        expect(auditCount[0]?.count).toBe(1);
      }
      if (round === 1 && revokeRes.ok && "credentialId" in revokeRes.value) {
        const firstRevokedAt = revokeRes.value.revokedAt;
        const secondRevoke = await revokeCredential(rlsDb, ownerA, {
          credentialId: cred.value.credentialId,
          reason: "duplicate cred revoke",
        });
        expect(secondRevoke.ok).toBe(true);
        if (secondRevoke.ok) {
          expect(secondRevoke.value.revokedAt.getTime()).toBe(
            firstRevokedAt.getTime(),
          );
        }
        const auditCount = await admin<{ count: number }[]>`
          select count(*)::integer as count
            from public.audit_events
           where workspace_id = ${wsAId}::uuid
             and entity_id = ${cred.value.credentialId}::uuid
             and event_type = 'credential.revoked'
        `;
        expect(auditCount[0]?.count).toBe(1);
      }
    }
  });

  test("[control:b08-secret-lineage] [control:b08-secret-reseal] enforces 2-secret overlap, hidden webhook_binding lifecycle, and concurrent reseal conflict detection", async () => {
    const { cipher, k1, k2 } = makeCipher("k1");
    const ringK2 = parseSecretKeyRing({
      NECH_SECRET_KEYS: `k1:${k1},k2:${k2}`,
      NECH_SECRET_ACTIVE_KEY_ID: "k2",
    });
    expect(ringK2.ok).toBe(true);
    if (!ringK2.ok) return;
    const cipherK2 = createSecretCipher(ringK2.value);

    const conn = await createConnection(rlsDb, ownerA, {
      participant: {
        mode: "create",
        displayName: "Secret Lineage Webhook",
        participantKind: "agent",
      },
      transport: "webhook",
      provider: "chatgpt",
      destinationUrl: null,
      destinationHost: null,
    });
    expect(conn.ok).toBe(true);
    if (!conn.ok) return;

    const rawSecret1 = formatSigningSecret(randomBytes(32));
    const rawSecret2 = "raw_provider_secret_value_at_least_16b";
    const rawSecret3 = formatSigningSecret(randomBytes(32));

    const s1 = await setConnectionSecret(rlsDb, ownerA, cipher, {
      connectionId: conn.value.connectionId,
      purpose: "inbound_verify",
      secret: rawSecret1,
      overlapSeconds: 3600,
    });
    expect(s1.ok).toBe(true);
    if (!s1.ok) return;
    expect(s1.value.version).toBe(1);
    expect(s1.value.signingSecret).toBeUndefined();

    const hiddenCheck = await listConnectionCredentials(
      rlsDb,
      ownerA,
      conn.value.connectionId,
    );
    expect(hiddenCheck.ok).toBe(true);
    if (hiddenCheck.ok) {
      expect(hiddenCheck.value).toHaveLength(0);
    }

    const s2 = await setConnectionSecret(rlsDb, ownerA, cipher, {
      connectionId: conn.value.connectionId,
      purpose: "inbound_verify",
      secret: rawSecret2,
      overlapSeconds: 3600,
    });
    expect(s2.ok).toBe(true);
    if (!s2.ok) return;
    expect(s2.value.version).toBe(2);
    expect(s2.value.previousSecretId).toBe(s1.value.secretId);
    expect(s2.value.previousNotAfter).not.toBeNull();

    const lookupTwo = await authenticateWebhookBinding(
      webhookStore,
      conn.value.connectionId,
      "chatgpt",
    );
    expect(lookupTwo.ok).toBe(true);
    if (lookupTwo.ok) {
      expect(lookupTwo.value).toHaveLength(2);
      expect(lookupTwo.value[0]?.secretId).toBe(s2.value.secretId);
      expect(lookupTwo.value[1]?.secretId).toBe(s1.value.secretId);
    }

    const [resealA, resealB] = await Promise.all([
      resealConnectionSecret(rlsDb, ownerA, cipherK2, {
        secretId: s2.value.secretId,
        targetKeyId: "k2",
      }),
      resealConnectionSecret(rlsDb, adminA, cipherK2, {
        secretId: s2.value.secretId,
        targetKeyId: "k2",
      }),
    ]);
    expect([resealA, resealB].filter((res) => res.ok)).toHaveLength(1);
    expect(
      [resealA, resealB].filter(
        (res) => !res.ok && res.error._tag === "Conflict",
      ),
    ).toHaveLength(1);

    const lookupAfterReseal = await authenticateWebhookBinding(
      webhookStore,
      conn.value.connectionId,
      "chatgpt",
    );
    expect(lookupAfterReseal.ok).toBe(true);
    if (lookupAfterReseal.ok) {
      const current = lookupAfterReseal.value[0];
      expect(current?.keyId).toBe("k2");
      if (current !== undefined) {
        const opened = cipherK2.open(
          {
            keyId: current.keyId,
            iv: current.iv,
            ciphertext: current.ciphertext,
            authTag: current.authTag,
          },
          {
            workspaceId: current.workspaceId,
            connectionId: current.connectionId,
            purpose: "inbound_verify",
            secretId: current.secretId,
          },
        );
        expect(opened.ok).toBe(true);
        if (opened.ok) {
          expect(opened.value.toString("utf8")).toBe(rawSecret2);
        }
      }
    }

    const s3 = await setConnectionSecret(rlsDb, ownerA, cipherK2, {
      connectionId: conn.value.connectionId,
      purpose: "inbound_verify",
      secret: rawSecret3,
      overlapSeconds: 3600,
    });
    expect(s3.ok).toBe(true);
    if (!s3.ok) return;
    expect(s3.value.version).toBe(3);

    const bindingRows = await admin<{ id: string; revoked_at: Date | null }[]>`
      select id, revoked_at
        from private.credentials
       where workspace_id = ${wsAId}::uuid
         and connection_id = ${conn.value.connectionId}::uuid
         and usage = 'webhook_binding'
    `;
    expect(bindingRows).toHaveLength(1);
    expect(bindingRows[0]?.revoked_at).toBeNull();

    const revS2 = await revokeConnectionSecret(rlsDb, ownerA, {
      secretId: s2.value.secretId,
    });
    expect(revS2.ok).toBe(true);
    const revS3 = await revokeConnectionSecret(rlsDb, ownerA, {
      secretId: s3.value.secretId,
    });
    expect(revS3.ok).toBe(true);
    const revS3Repeat = await revokeConnectionSecret(rlsDb, ownerA, {
      secretId: s3.value.secretId,
    });
    expect(revS3Repeat.ok).toBe(true);
    if (revS3.ok && revS3Repeat.ok) {
      expect(revS3Repeat.value.revokedAt.getTime()).toBe(
        revS3.value.revokedAt.getTime(),
      );
    }

    const bindingAfterLastRevoke = await admin<{ revoked_at: Date | null }[]>`
      select revoked_at
        from private.credentials
       where workspace_id = ${wsAId}::uuid
         and connection_id = ${conn.value.connectionId}::uuid
         and usage = 'webhook_binding'
    `;
    expect(bindingAfterLastRevoke[0]?.revoked_at).not.toBeNull();

    const resealRevoked = await resealConnectionSecret(
      rlsDb,
      ownerA,
      cipherK2,
      {
        secretId: s3.value.secretId,
        targetKeyId: "k1",
      },
    );
    expect(resealRevoked.ok).toBe(false);
    if (!resealRevoked.ok) {
      expect(resealRevoked.error._tag).toBe("SecretUnavailable");
    }

    const outSign = await setConnectionSecret(rlsDb, ownerA, cipherK2, {
      connectionId: conn.value.connectionId,
      purpose: "outbound_sign",
    });
    expect(outSign.ok).toBe(true);
    if (outSign.ok) {
      expect(outSign.value.signingSecret).toBeDefined();
      expect(outSign.value.signingSecret?.startsWith("whsec_")).toBe(true);
    }

    const lockWaitConn = await createConnection(rlsDb, ownerA, {
      participant: {
        mode: "create",
        displayName: "ClockWait Secret Bot",
        participantKind: "service",
      },
      transport: "webhook",
      provider: "chatgpt",
      destinationUrl: null,
      destinationHost: null,
    });
    expect(lockWaitConn.ok).toBe(true);
    if (!lockWaitConn.ok) return;

    const lwS1 = await setConnectionSecret(rlsDb, ownerA, cipher, {
      connectionId: lockWaitConn.value.connectionId,
      purpose: "inbound_verify",
      secret: "lock-wait-inbound-secret-v1-aaaa",
      overlapSeconds: 3600,
    });
    expect(lwS1.ok).toBe(true);
    const lwS2 = await setConnectionSecret(rlsDb, ownerA, cipher, {
      connectionId: lockWaitConn.value.connectionId,
      purpose: "inbound_verify",
      secret: "lock-wait-inbound-secret-v2-bbbb",
      overlapSeconds: 3600,
    });
    expect(lwS2.ok).toBe(true);
    if (!lwS1.ok || !lwS2.ok) return;

    await admin`update private.connection_secrets
      set not_after = clock_timestamp() + interval '250 milliseconds'
      where id = ${lwS1.value.secretId}::uuid`;

    let releaseLock: (() => void) | undefined;
    let markLockHeld: (() => void) | undefined;
    const lockHeld = new Promise<void>((resolve) => {
      markLockHeld = resolve;
    });
    const waitLockRelease = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });

    const blocker = admin.begin(async (sqlTx) => {
      await sqlTx`select 1 from public.connections where id = ${lockWaitConn.value.connectionId}::uuid for no key update`;
      markLockHeld?.();
      await waitLockRelease;
    });

    await lockHeld;
    const revokePromise = revokeConnectionSecret(rlsDb, ownerA, {
      secretId: lwS2.value.secretId,
    });
    await Bun.sleep(450);
    releaseLock?.();
    const [revokeOutcome] = await Promise.all([revokePromise, blocker]);
    expect(revokeOutcome.ok).toBe(true);

    const [bindingAfterWait] = await admin<{ revoked_at: Date | null }[]>`
      select revoked_at from private.credentials
      where connection_id = ${lockWaitConn.value.connectionId}::uuid
        and usage = 'webhook_binding'`;
    expect(bindingAfterWait?.revoked_at).not.toBeNull();
  });

  test("[control:b08-cursor-consistency] loads per-caller read cursors through list_own_read_cursors without co-member leakage or stale zero fallback", async () => {
    const sent = await appendMessage(rlsDb, ownerA, {
      conversationId: convAId,
      idempotencyKey: must(parseIdempotencyKey(`cursor-msg-${randomUUID()}`)),
      blocks: [{ type: "text", text: "Unread test message" }],
    });
    expect(sent.ok).toBe(true);
    if (!sent.ok) return;

    const markOwner = await markConversationRead(rlsDb, ownerA, {
      conversationId: convAId,
      lastReadSequence: sent.value.sequence,
    });
    expect(markOwner.ok).toBe(true);

    const ownerShell = await loadWorkspaceShell(rlsDb, ownerA, {
      messageLimit: 20,
    });
    const memberShell = await loadWorkspaceShell(rlsDb, memberA, {
      messageLimit: 20,
    });
    expect(ownerShell.ok && memberShell.ok).toBe(true);
    if (!ownerShell.ok || !memberShell.ok) return;

    const ownerChannel = ownerShell.value.channels.find(
      (ch) => ch.conversationId === convAId,
    );
    const memberChannel = memberShell.value.channels.find(
      (ch) => ch.conversationId === convAId,
    );
    expect(ownerChannel?.lastReadSequence).toBe(sent.value.sequence);
    expect(memberChannel?.lastReadSequence).toBe(0n);
    expect(memberChannel?.unreadCount).toBeGreaterThanOrEqual(1);

    let pgCode: string | undefined;
    const directRead = await withRlsTransaction(rlsDb, memberA, async (tx) => {
      try {
        await tx.execute(
          sql`select last_read_sequence from public.conversation_members`,
        );
        return { ok: true as const, value: "leaked" };
      } catch (error) {
        pgCode = readPgErrorCode(error);
        return {
          ok: false as const,
          error: { _tag: "Blocked" as const, reason: "permission denied" },
        };
      }
    });
    expect(directRead.ok).toBe(false);
    expect(pgCode).toBe("42501");
  });

  test("[control:b08-upgrade-cutover] upgrades a populated B07 database to B08 preserving legacy credentials and read cursors", async () => {
    const upgradeDbName = `nech_b08_upg_${randomUUID().replace(/-/g, "").slice(0, 10)}`;
    await admin.unsafe(`create database ${upgradeDbName}`);
    const upgAdminUrl = ADMIN_URL.replace(/\/postgres$/, `/${upgradeDbName}`);
    const upgRuntimeUrl = RUNTIME_URL.replace(
      /\/postgres$/,
      `/${upgradeDbName}`,
    );
    const upgAdmin = postgres(upgAdminUrl, { max: 2, onnotice: () => {} });
    let upgRlsDb: RlsDb | undefined;
    try {
      await upgAdmin.unsafe("create schema if not exists extensions");
      const migrationsDir = join(
        REPO_ROOT,
        "packages",
        "supabase",
        "supabase",
        "migrations",
      );
      const preB08Migrations = [
        "20261202000100_m1_foundation.sql",
        "20261203000100_b03_webhook_replays.sql",
        "20261206000100_b04_human_workspace_lookup.sql",
        "20261206000200_b05_workspaces_channels_dms.sql",
        "20261207000100_b06_threads_mentions_revisions_search_unread.sql",
        "20261207000200_b07_realtime_tickets_and_notifications.sql",
      ];
      for (const file of preB08Migrations) {
        await upgAdmin.unsafe(readFileSync(join(migrationsDir, file), "utf8"));
      }

      const uWsId = must(parseWorkspaceId(randomUUID()));
      const uOwnerId = randomUUID();
      const uOwnerUserId = randomUUID();
      const uAgentId = randomUUID();
      const uConnId = randomUUID();
      const uCredId = must(parseCredentialId(randomUUID()));
      const uConvId = randomUUID();
      const uRawLegacy = `upg_b07_tok_${randomBytes(24).toString("hex")}`;

      await upgAdmin`
        insert into public.workspaces (id, slug, name)
        values (${uWsId}::uuid, 'upg-b08', 'Upgrade B08')
      `;
      await upgAdmin`
        insert into public.participants (id, workspace_id, kind, role, user_id, display_name)
        values
          (${uOwnerId}::uuid, ${uWsId}::uuid, 'human', 'owner', ${uOwnerUserId}::uuid, 'Upg Owner'),
          (${uAgentId}::uuid, ${uWsId}::uuid, 'agent', 'member', null, 'Upg Legacy Agent')
      `;
      await upgAdmin`
        insert into public.connections (id, workspace_id, participant_id, transport, provider)
        values (${uConnId}::uuid, ${uWsId}::uuid, ${uAgentId}::uuid, 'mcp', 'chatgpt')
      `;
      await upgAdmin`
        insert into private.credentials (id, workspace_id, participant_id, connection_id, principal_kind, token_hash, scopes)
        values (${uCredId}::uuid, ${uWsId}::uuid, ${uAgentId}::uuid, ${uConnId}::uuid, 'machine', ${hashBearerToken(uRawLegacy)}, array['messages:read'])
      `;
      await upgAdmin`
        insert into public.conversations (id, workspace_id, kind, last_sequence)
        values (${uConvId}::uuid, ${uWsId}::uuid, 'public_channel', 5)
      `;
      await upgAdmin`
        insert into public.channels (conversation_id, workspace_id, slug, name)
        values (${uConvId}::uuid, ${uWsId}::uuid, 'general', 'General')
      `;
      await upgAdmin`
        insert into public.conversation_members (workspace_id, conversation_id, participant_id, role, last_read_sequence)
        values (${uWsId}::uuid, ${uConvId}::uuid, ${uOwnerId}::uuid, 'owner', 3)
      `;

      await upgAdmin.unsafe(
        readFileSync(
          join(
            migrationsDir,
            "20261208000100_b08_connections_credentials_egress.sql",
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
      expect(rlsCountRows[0]?.count).toBe(20);

      upgRlsDb = createRlsDb({ connectionString: upgRuntimeUrl, max: 4 });
      const upgStore = createPgCredentialLookupStore(upgRlsDb);

      const legacyRuntime = postgres(upgRuntimeUrl, { max: 1 });
      try {
        const legacyAuth = await legacyRuntime`
          select credential_id, workspace_id, participant_id, connection_id, scopes
            from private.lookup_credential(${hashBearerToken(uRawLegacy)})
        `;
        expect([...legacyAuth]).toEqual([
          {
            credential_id: uCredId,
            workspace_id: uWsId,
            participant_id: uAgentId,
            connection_id: uConnId,
            scopes: ["messages:read"],
          },
        ]);
      } finally {
        await legacyRuntime.end();
      }

      const upgOwner = await authenticateHumanJwt(
        jwtVerifier,
        upgStore,
        signHumanTestJwt(uOwnerUserId),
        uWsId,
      );
      expect(upgOwner.ok).toBe(true);
      if (upgOwner.ok) {
        const rotated = await rotateCredential(upgRlsDb, upgOwner.value, {
          credentialId: uCredId,
          overlapSeconds: 3600,
        });
        expect(rotated.ok).toBe(true);
        if (rotated.ok) {
          expect(rotated.value.rawToken).toMatch(
            /^nech_pat_[A-Za-z0-9_-]{43}$/,
          );
        }

        const postB08Migrations = [
          "20261209000100_b09_outbox_delivery_and_inbox_cursor.sql",
          "20261210000100_b10_oauth_pkce_and_signing_secrets.sql",
          "20261211000100_b11_requests.sql",
          "20261212000100_b12_artefacts.sql",
          "20261213000100_b13_handoffs.sql",
          "20261214000100_b14_knowledge.sql",
          "20261215000100_b15_memory.sql",
          "20261216000100_b17_external_agent_connect.sql",
          "20261217000100_b19_governance_and_approvals.sql",
          "20261218000100_b20_adapters.sql",
          "20261219000100_b22_billing.sql",
          "20261220000100_b23_compliance.sql",
          "20261221000100_mcp_events.sql",
          "20261222000100_agent_oversight.sql",
          "20261223000100_member_multi_transport_and_agent_onboarding.sql",
          "20270209000100_channel_group_paths.sql",
          "20270209000200_channel_group_paths_validate.sql",
          "20270210000100_channel_sync.sql",
          "20270210000200_channel_sync_validate.sql",
        ];
        for (const file of postB08Migrations) {
          await upgAdmin.unsafe(
            readFileSync(join(migrationsDir, file), "utf8"),
          );
        }

        const shell = await loadWorkspaceShell(upgRlsDb, upgOwner.value, {
          messageLimit: 20,
        });
        expect(shell.ok).toBe(true);
        if (shell.ok) {
          expect(shell.value.channels[0]?.lastReadSequence).toBe(3n);
        }
      }
    } finally {
      if (upgRlsDb !== undefined) {
        await upgRlsDb.close();
      }
      await upgAdmin.end({ timeout: 5 });
      await dropTempDatabase(admin, upgradeDbName);
    }
  }, 30000);
});
