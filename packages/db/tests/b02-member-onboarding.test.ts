import { describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  authenticateBearerToken,
  authenticateHumanJwt,
  computePkceS256Challenge,
  createSecretCipher,
  hashBearerToken,
  parseConversationId,
  parseDeliveryId,
  parseIdempotencyKey,
  parseMessageId,
  parseParticipantId,
  parseWorkspaceId,
  type Result,
} from "@nech/auth";
import {
  appendMessage,
  assertCanCreateConnectionTargetInTx,
  assertCanManageConnectionInTx,
  createConnection,
  createPgCredentialLookupStore,
  createRlsDb,
  deleteMessage,
  enrollOwnedAgentChannelsInTx,
  exchangeCode,
  findAgents,
  findKnowledgeSources,
  getParticipant,
  getSelfProfile,
  getWorkspaceConnection,
  hashMessagePayload,
  issueCode,
  issueCredential,
  listChannelFeedInTx,
  listConnectionCredentials,
  listCorrelatedMessagesInTx,
  listDeliveries,
  listHeldWakesInTx,
  listOversightConversationsInTx,
  listOversightMessagesInTx,
  listOversightThreadInTx,
  listSigningSecrets,
  listThreadMessagesInTx,
  listWorkspaceConnections,
  loadWorkspaceShell,
  openOversightConversationInTx,
  pollInbox,
  redriveDeliveries,
  registerOAuthClient,
  releaseHeldWakeAdminInTx,
  renameAgentInTx,
  revokeConnection,
  revokeConnectionSecret,
  revokeCredential,
  rotateCredential,
  searchMessages,
  searchOversightMessagesInTx,
  setConnectionPayloadModeInTx,
  setConnectionSecret,
  updateConnectionDestination,
  updateConnectionProvider,
  updateParticipantProfile,
  withRlsTransaction,
} from "@nech/db";
import { sql } from "drizzle-orm";
import postgres from "postgres";
import {
  ADMIN_URL,
  RUNTIME_URL,
  createTestHumanJwtVerifier,
  signHumanTestJwt,
} from "./test-env";

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function must<T>(result: Result<T, unknown>): T {
  if (!result.ok) {
    throw new Error(`unexpected failure: ${JSON.stringify(result.error)}`);
  }
  return result.value;
}

const TEST_CIPHER = createSecretCipher({
  activeKeyId: "k1",
  keys: new Map([["k1", Buffer.alloc(32, 7)]]),
});

async function createOnboardingFixture() {
  const admin = postgres(ADMIN_URL, {
    max: 6,
    prepare: false,
    onnotice: () => {},
  });
  const rlsDb = createRlsDb({ connectionString: RUNTIME_URL, max: 8 });
  const lookup = createPgCredentialLookupStore(rlsDb);
  const verifier = createTestHumanJwtVerifier();

  const wsId = must(parseWorkspaceId(randomUUID()));
  const ownerUser = randomUUID();
  const memberUser = randomUUID();
  const ownerPart = must(parseParticipantId(randomUUID()));
  const memberPart = must(parseParticipantId(randomUUID()));
  const generalId = must(parseConversationId(randomUUID()));
  const engId = must(parseConversationId(randomUUID()));
  const memberPrivId = must(parseConversationId(randomUUID()));
  const ownerPrivId = must(parseConversationId(randomUUID()));

  await admin`insert into public.workspaces (id, slug, name) values (${wsId}, ${"b02-m22-" + wsId.slice(0, 8)}, 'B02 Onboarding Workspace')`;
  await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
    (${ownerPart}, ${wsId}, 'human', 'owner', ${ownerUser}, 'Workspace Owner'),
    (${memberPart}, ${wsId}, 'human', 'member', ${memberUser}, 'Workspace Member')`;
  await admin`insert into public.conversations (id, workspace_id, kind) values
    (${generalId}, ${wsId}, 'public_channel'),
    (${engId}, ${wsId}, 'public_channel'),
    (${memberPrivId}, ${wsId}, 'private_channel'),
    (${ownerPrivId}, ${wsId}, 'private_channel')`;
  await admin`insert into public.channels (conversation_id, workspace_id, slug, name) values
    (${generalId}, ${wsId}, 'general', 'General'),
    (${engId}, ${wsId}, 'engineering', 'Engineering'),
    (${memberPrivId}, ${wsId}, 'member-lab', 'Member Lab'),
    (${ownerPrivId}, ${wsId}, 'owner-secret', 'Owner Secret')`;
  await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
    (${wsId}, ${generalId}, ${ownerPart}, 'owner'),
    (${wsId}, ${generalId}, ${memberPart}, 'member'),
    (${wsId}, ${engId}, ${ownerPart}, 'owner'),
    (${wsId}, ${engId}, ${memberPart}, 'member'),
    (${wsId}, ${memberPrivId}, ${memberPart}, 'owner'),
    (${wsId}, ${ownerPrivId}, ${ownerPart}, 'owner')`;

  const owner = must(
    await authenticateHumanJwt(
      verifier,
      lookup,
      signHumanTestJwt(ownerUser, 3600),
      wsId,
    ),
  );
  const member = must(
    await authenticateHumanJwt(
      verifier,
      lookup,
      signHumanTestJwt(memberUser, 3600),
      wsId,
    ),
  );

  return {
    admin,
    rlsDb,
    wsId,
    ownerPart,
    memberPart,
    generalId,
    engId,
    memberPrivId,
    ownerPrivId,
    owner,
    member,
    close: async () => {
      await Promise.all([admin.end({ timeout: 5 }), rlsDb.close()]);
    },
  };
}

describe("B02 Member multi-transport agents, #general enrollment, concurrency, and sender badges", () => {
  test("[control:b02-channel-enrollment-tx] [control:b02-channel-archive-race] enrolls new agents atomically into #general, enforces admin_removed, and rolls back on concurrent archive race", async () => {
    const fx = await createOnboardingFixture();
    const lockConn = postgres(ADMIN_URL, {
      max: 1,
      prepare: false,
      onnotice: () => {},
    });
    try {
      const created = must(
        await createConnection(fx.rlsDb, fx.member, {
          participant: {
            mode: "create",
            displayName: "Claude Helper",
            participantKind: "agent",
          },
          transport: "rest",
          provider: "claude",
          channelIds: [fx.engId, fx.memberPrivId],
        }),
      );
      expect(created.ownerParticipantId).toBe(fx.memberPart);
      expect([...created.enrolledChannelIds].sort()).toEqual(
        [fx.generalId, fx.engId, fx.memberPrivId].sort(),
      );

      const optOut = must(
        await createConnection(fx.rlsDb, fx.member, {
          participant: {
            mode: "create",
            displayName: "Silent OptOut Agent",
            participantKind: "agent",
          },
          transport: "mcp",
          provider: "claude-code",
          joinGeneral: false,
        }),
      );
      expect(optOut.enrolledChannelIds).toEqual([]);

      const forbiddenPriv = await createConnection(fx.rlsDb, fx.member, {
        participant: {
          mode: "create",
          displayName: "Rolled Back Bot",
          participantKind: "agent",
        },
        transport: "webhook",
        provider: "custom",
        destinationUrl: "https://hook.example.test/events",
        destinationHost: "hook.example.test",
        channelIds: [fx.ownerPrivId],
      });
      expect(forbiddenPriv.ok).toBe(false);
      if (!forbiddenPriv.ok) {
        expect(forbiddenPriv.error._tag).toBe("InvalidInput");
      }
      const leakedRows = await fx.admin`
        select id from public.participants
        where workspace_id = ${fx.wsId}::uuid and display_name = 'Rolled Back Bot'`;
      expect(leakedRows).toHaveLength(0);

      const ownerUnownedPriv = await createConnection(fx.rlsDb, fx.owner, {
        participant: {
          mode: "create",
          displayName: "Admin Priv Bypass Bot",
          participantKind: "agent",
        },
        transport: "rest",
        provider: "custom",
        joinGeneral: false,
        channelIds: [fx.memberPrivId],
      });
      expect(ownerUnownedPriv.ok).toBe(false);
      if (!ownerUnownedPriv.ok) {
        expect(ownerUnownedPriv.error._tag).toBe("InvalidInput");
      }
      const missingProbe = await createConnection(fx.rlsDb, fx.member, {
        participant: {
          mode: "create",
          displayName: "Missing Channel Bot",
          participantKind: "agent",
        },
        transport: "rest",
        provider: "custom",
        joinGeneral: false,
        channelIds: [must(parseConversationId(randomUUID()))],
      });
      expect(missingProbe.ok).toBe(false);

      const bystanderPart = must(parseParticipantId(randomUUID()));
      await fx.admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
        (${bystanderPart}, ${fx.wsId}, 'human', 'member', ${randomUUID()}, 'Bystander Member')`;
      const archivedOwnerPrivId = must(parseConversationId(randomUUID()));
      const foreignDmId = must(parseConversationId(randomUUID()));
      const memberJoinedPrivId = must(parseConversationId(randomUUID()));
      await fx.admin`insert into public.conversations (id, workspace_id, kind, dm_pair_key, archived_at) values
        (${archivedOwnerPrivId}, ${fx.wsId}, 'private_channel', null, now()),
        (${foreignDmId}, ${fx.wsId}, 'dm', ${[fx.ownerPart, bystanderPart].sort().join(":")}, null),
        (${memberJoinedPrivId}, ${fx.wsId}, 'private_channel', null, now())`;
      await fx.admin`insert into public.channels (conversation_id, workspace_id, slug, name) values
        (${archivedOwnerPrivId}, ${fx.wsId}, 'archived-owner-priv', 'Archived Owner Priv'),
        (${memberJoinedPrivId}, ${fx.wsId}, 'joined-archived-priv', 'Joined Archived Priv')`;
      await fx.admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
        (${fx.wsId}, ${archivedOwnerPrivId}, ${fx.ownerPart}, 'owner'),
        (${fx.wsId}, ${foreignDmId}, ${fx.ownerPart}, 'member'),
        (${fx.wsId}, ${foreignDmId}, ${bystanderPart}, 'member'),
        (${fx.wsId}, ${memberJoinedPrivId}, ${fx.ownerPart}, 'owner'),
        (${fx.wsId}, ${memberJoinedPrivId}, ${fx.memberPart}, 'member')`;

      const archivedPrivProbe = await createConnection(fx.rlsDb, fx.member, {
        participant: {
          mode: "create",
          displayName: "Archived Priv Probe Bot",
          participantKind: "agent",
        },
        transport: "rest",
        provider: "custom",
        joinGeneral: false,
        channelIds: [archivedOwnerPrivId],
      });
      const foreignDmProbe = await createConnection(fx.rlsDb, fx.member, {
        participant: {
          mode: "create",
          displayName: "Foreign DM Probe Bot",
          participantKind: "agent",
        },
        transport: "rest",
        provider: "custom",
        joinGeneral: false,
        channelIds: [foreignDmId],
      });
      const joinedArchivedPrivProbe = await createConnection(
        fx.rlsDb,
        fx.member,
        {
          participant: {
            mode: "create",
            displayName: "Joined Archived Priv Bot",
            participantKind: "agent",
          },
          transport: "rest",
          provider: "custom",
          joinGeneral: false,
          channelIds: [memberJoinedPrivId],
        },
      );
      expect(missingProbe.ok).toBe(false);
      expect(archivedPrivProbe.ok).toBe(false);
      expect(foreignDmProbe.ok).toBe(false);
      expect(joinedArchivedPrivProbe.ok).toBe(false);
      if (
        !missingProbe.ok &&
        !archivedPrivProbe.ok &&
        !foreignDmProbe.ok &&
        !joinedArchivedPrivProbe.ok
      ) {
        expect(archivedPrivProbe.error).toEqual(missingProbe.error);
        expect(foreignDmProbe.error).toEqual(missingProbe.error);
        expect(joinedArchivedPrivProbe.error._tag).toBe("Forbidden");
      }

      const leakedAdminBypass = await fx.admin`
        select id from public.participants
        where workspace_id = ${fx.wsId}::uuid and display_name = 'Admin Priv Bypass Bot'`;
      expect(leakedAdminBypass).toHaveLength(0);

      await fx.admin`
        update public.conversation_members
           set revoked_at = now(), removal_reason = 'admin_removed'
         where workspace_id = ${fx.wsId}::uuid
           and conversation_id = ${fx.engId}::uuid
           and participant_id = ${created.participantId}::uuid`;

      const bannedReentry = await withRlsTransaction(
        fx.rlsDb,
        fx.member,
        (tx) =>
          enrollOwnedAgentChannelsInTx(tx, fx.member, {
            participantId: created.participantId,
            joinGeneral: false,
            channelIds: [fx.engId],
          }),
      );
      expect(bannedReentry.ok).toBe(false);
      if (!bannedReentry.ok) {
        expect(bannedReentry.error._tag).toBe("Forbidden");
      }

      const ownerReinstate = must(
        await withRlsTransaction(fx.rlsDb, fx.owner, (tx) =>
          enrollOwnedAgentChannelsInTx(tx, fx.owner, {
            participantId: created.participantId,
            joinGeneral: false,
            channelIds: [fx.engId],
          }),
        ),
      );
      expect(ownerReinstate).toEqual([fx.engId]);

      let releaseArchive: () => void = () => {};
      const archiveLocked = new Promise<void>((resolve) => {
        void lockConn.begin(async (tx) => {
          await tx`
            update public.conversations
               set archived_at = now()
             where workspace_id = ${fx.wsId}::uuid
               and id = ${fx.engId}::uuid`;
          resolve();
          await new Promise<void>((done) => {
            releaseArchive = done;
          });
        });
      });

      await archiveLocked;

      const raceCreatePromise = createConnection(fx.rlsDb, fx.member, {
        participant: {
          mode: "create",
          displayName: "Archive Race Bot",
          participantKind: "agent",
        },
        transport: "rest",
        provider: "codex",
        joinGeneral: true,
        channelIds: [fx.engId],
      });

      await Bun.sleep(150);
      releaseArchive();

      const raceResult = await raceCreatePromise;
      expect(raceResult.ok).toBe(false);
      if (!raceResult.ok) {
        expect(raceResult.error._tag).toBe("Conflict");
      }

      const persistedParticipants = await fx.admin`
        select id from public.participants
        where workspace_id = ${fx.wsId}::uuid and display_name = 'Archive Race Bot'`;
      expect(persistedParticipants).toHaveLength(0);

      for (let round = 0; round < 3; round += 1) {
        const raceChannelId = must(parseConversationId(randomUUID()));
        await fx.admin`insert into public.conversations (id, workspace_id, kind) values
          (${raceChannelId}, ${fx.wsId}, 'public_channel')`;
        await fx.admin`insert into public.channels (conversation_id, workspace_id, slug, name) values
          (${raceChannelId}, ${fx.wsId}, ${`race-chan-${round}`}, ${`Race Chan ${round}`})`;
        await fx.admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
          (${fx.wsId}, ${raceChannelId}, ${fx.memberPart}, 'member')`;

        let releaseGate: () => void = () => {};
        const gateHeld = new Promise<void>((resolve) => {
          void lockConn.begin(async (tx) => {
            await tx`
              update public.participants
                 set updated_at = now()
               where workspace_id = ${fx.wsId}::uuid
                 and id = ${optOut.participantId}::uuid`;
            resolve();
            await new Promise<void>((done) => {
              releaseGate = done;
            });
          });
        });
        await gateHeld;

        const racers = Promise.all(
          Array.from({ length: 4 }, () =>
            withRlsTransaction(fx.rlsDb, fx.member, (tx) =>
              enrollOwnedAgentChannelsInTx(tx, fx.member, {
                participantId: optOut.participantId,
                joinGeneral: false,
                channelIds: [raceChannelId],
              }),
            ),
          ),
        );
        await Bun.sleep(60);
        releaseGate();

        const raceResults = await racers;
        for (const result of raceResults) {
          expect(result.ok).toBe(true);
        }
        const enrolledTotal = raceResults.reduce(
          (acc, result) => acc + (result.ok ? result.value.length : 0),
          0,
        );
        expect(enrolledTotal).toBe(1);
      }
    } finally {
      await Promise.all([lockConn.end({ timeout: 5 }), fx.close()]);
    }
  }, 60_000);

  test("[control:b02-owner-transfer-race] concurrent ownership transfer blocks member mutations under FOR SHARE and pre-DNS guards block unauthorized targets", async () => {
    const fx = await createOnboardingFixture();
    const lockConn = postgres(ADMIN_URL, {
      max: 1,
      prepare: false,
      onnotice: () => {},
    });
    try {
      const ownerAgent = must(
        await createConnection(fx.rlsDb, fx.owner, {
          participant: {
            mode: "create",
            displayName: "Owner Webhook Agent",
            participantKind: "agent",
          },
          transport: "webhook",
          provider: "muse",
          destinationUrl: "https://owner-agent.example.test/hook",
          destinationHost: "owner-agent.example.test",
        }),
      );
      const memberAgent = must(
        await createConnection(fx.rlsDb, fx.member, {
          participant: {
            mode: "create",
            displayName: "Member Race Agent",
            participantKind: "agent",
          },
          transport: "webhook",
          provider: "custom",
          destinationUrl: "https://member-before.example.test/hook",
          destinationHost: "member-before.example.test",
        }),
      );

      const preDnsService = await withRlsTransaction(
        fx.rlsDb,
        fx.member,
        (tx) =>
          assertCanCreateConnectionTargetInTx(tx, fx.member, {
            mode: "create",
            displayName: "Member Service",
            participantKind: "service",
          }),
      );
      expect(preDnsService.ok).toBe(false);
      if (!preDnsService.ok) {
        expect(preDnsService.error._tag).toBe("Forbidden");
      }

      const preDnsForeignAttach = await withRlsTransaction(
        fx.rlsDb,
        fx.member,
        (tx) =>
          assertCanCreateConnectionTargetInTx(tx, fx.member, {
            mode: "existing",
            participantId: ownerAgent.participantId,
          }),
      );
      expect(preDnsForeignAttach.ok).toBe(false);
      if (!preDnsForeignAttach.ok) {
        expect(preDnsForeignAttach.error._tag).toBe("Forbidden");
      }

      const preDnsHumanTarget = await withRlsTransaction(
        fx.rlsDb,
        fx.owner,
        (tx) =>
          assertCanCreateConnectionTargetInTx(tx, fx.owner, {
            mode: "existing",
            participantId: fx.member.participantId,
          }),
      );
      expect(preDnsHumanTarget.ok).toBe(false);
      if (!preDnsHumanTarget.ok) {
        expect(preDnsHumanTarget.error._tag).toBe("ParticipantUnavailable");
      }

      const preDnsForeignManage = await withRlsTransaction(
        fx.rlsDb,
        fx.member,
        (tx) =>
          assertCanManageConnectionInTx(tx, fx.member, ownerAgent.connectionId),
      );
      expect(preDnsForeignManage.ok).toBe(false);
      if (!preDnsForeignManage.ok) {
        expect(preDnsForeignManage.error._tag).toBe("Forbidden");
      }

      const preDnsOwnedManage = await withRlsTransaction(
        fx.rlsDb,
        fx.member,
        (tx) =>
          assertCanManageConnectionInTx(
            tx,
            fx.member,
            memberAgent.connectionId,
          ),
      );
      expect(preDnsOwnedManage.ok).toBe(true);

      let releaseTransfer: () => void = () => {};
      const transferLocked = new Promise<void>((resolve) => {
        void lockConn.begin(async (tx) => {
          await tx`
            update public.participants
               set owner_participant_id = ${fx.ownerPart}::uuid
             where workspace_id = ${fx.wsId}::uuid
               and id = ${memberAgent.participantId}::uuid`;
          resolve();
          await new Promise<void>((done) => {
            releaseTransfer = done;
          });
        });
      });

      await transferLocked;

      const raceUpdatePromise = updateConnectionDestination(
        fx.rlsDb,
        fx.member,
        {
          connectionId: memberAgent.connectionId,
          destinationUrl: "https://member-after.example.test/hook",
          destinationHost: "member-after.example.test",
        },
      );

      await Bun.sleep(150);
      releaseTransfer();

      const raceResult = await raceUpdatePromise;
      expect(raceResult.ok).toBe(false);
      if (!raceResult.ok) {
        expect(raceResult.error._tag).toBe("Forbidden");
      }

      const [connRow] = await fx.admin<{ readonly destination_url: string }[]>`
        select destination_url
          from public.connections
         where id = ${memberAgent.connectionId}::uuid`;
      expect(connRow?.destination_url).toBe(
        "https://member-before.example.test/hook",
      );
    } finally {
      await Promise.all([lockConn.end({ timeout: 5 }), fx.close()]);
    }
  }, 60_000);

  test("[control:b02-revoke-oauth-dual-gate] enforces dual-gate OAuth revoke on foreign PAT, owned PAT, and owned pointer-mode MCP token", async () => {
    const fx = await createOnboardingFixture();
    try {
      const foreignConn = must(
        await createConnection(fx.rlsDb, fx.owner, {
          participant: {
            mode: "create",
            displayName: "Owner Agent",
            participantKind: "agent",
          },
          transport: "rest",
          provider: "codex",
        }),
      );
      const foreignPat = must(
        await issueCredential(fx.rlsDb, fx.owner, {
          connectionId: foreignConn.connectionId,
          scopes: ["messages:read"],
        }),
      );

      const ownedMcp = must(
        await createConnection(fx.rlsDb, fx.member, {
          participant: {
            mode: "create",
            displayName: "Member Pointer MCP",
            participantKind: "agent",
          },
          transport: "mcp",
          provider: "cursor",
          destinationUrl: "https://cursor-hook.example.test/events",
          destinationHost: "cursor-hook.example.test",
          deliveryPayloadMode: "pointer",
        }),
      );
      const ownedPat = must(
        await issueCredential(fx.rlsDb, fx.member, {
          connectionId: ownedMcp.connectionId,
          scopes: ["messages:read", "messages:send"],
        }),
      );

      const registered = must(
        await registerOAuthClient(fx.rlsDb, {
          clientName: "Cursor Native Client",
          redirectUris: ["cursor://anysphere.cursor-mcp/oauth/callback"],
          grantTypes: ["authorization_code", "refresh_token"],
          responseTypes: ["code"],
          scopes: ["messages:read", "messages:send"],
        }),
      );
      expect(registered._tag).toBe("Registered");
      if (registered._tag !== "Registered") return;

      const verifier = "v".repeat(48);
      const challenge = computePkceS256Challenge(verifier);
      const code = must(
        await issueCode(fx.rlsDb, fx.member, {
          clientId: registered.client.clientId,
          connectionId: ownedMcp.connectionId,
          redirectUri: "cursor://anysphere.cursor-mcp/oauth/callback",
          resource: "https://api.nech.test/mcp",
          codeChallenge: challenge,
          scopes: ["messages:read", "messages:send"],
        }),
      );
      const exchanged = must(
        await exchangeCode(fx.rlsDb, {
          code: code.code,
          clientId: registered.client.clientId,
          redirectUri: "cursor://anysphere.cursor-mcp/oauth/callback",
          resource: "https://api.nech.test/mcp",
          codeVerifier: verifier,
        }),
      );
      expect(exchanged._tag).toBe("Issued");
      if (exchanged._tag !== "Issued") return;

      const foreignOAuthProbe = await withRlsTransaction(
        fx.rlsDb,
        fx.member,
        async (tx) => {
          const rows = await tx.execute(
            sql`select outcome from private.revoke_oauth_family_for_credential_in_tx(${foreignPat.credentialId}::uuid, null)`,
          );
          const first = rows[0];
          return {
            ok: true,
            value:
              isRecord(first) && typeof first.outcome === "string"
                ? first.outcome
                : null,
          };
        },
      );
      expect(must(foreignOAuthProbe)).toBe("forbidden");

      const foreignRevoke = await revokeCredential(fx.rlsDb, fx.member, {
        credentialId: foreignPat.credentialId,
      });
      expect(foreignRevoke.ok).toBe(false);
      if (!foreignRevoke.ok) {
        expect(foreignRevoke.error._tag).toBe("Forbidden");
      }

      const ownedPatOAuthOutcome = await withRlsTransaction(
        fx.rlsDb,
        fx.member,
        async (tx) => {
          const rows = await tx.execute(
            sql`select outcome from private.revoke_oauth_family_for_credential_in_tx(${ownedPat.credentialId}::uuid, null)`,
          );
          const first = rows[0];
          return {
            ok: true,
            value:
              isRecord(first) && typeof first.outcome === "string"
                ? first.outcome
                : null,
          };
        },
      );
      expect(must(ownedPatOAuthOutcome)).toBe("not_oauth");

      const revokedOwnedPat = await revokeCredential(fx.rlsDb, fx.member, {
        credentialId: ownedPat.credentialId,
        reason: "done",
      });
      expect(revokedOwnedPat.ok).toBe(true);

      const ownedPointerOAuthOutcome = await withRlsTransaction(
        fx.rlsDb,
        fx.member,
        async (tx) => {
          const rows = await tx.execute(
            sql`select outcome from private.revoke_oauth_family_for_credential_in_tx(${exchanged.token.credentialId}::uuid, 'pointer revoke')`,
          );
          const first = rows[0];
          return {
            ok: true,
            value:
              isRecord(first) && typeof first.outcome === "string"
                ? first.outcome
                : null,
          };
        },
      );
      expect(must(ownedPointerOAuthOutcome)).toBe("revoked");

      const [rtRow] = await fx.admin<{ readonly revoked_at: Date | null }[]>`
        select revoked_at
          from private.oauth_refresh_tokens
         where access_credential_id = ${exchanged.token.credentialId}::uuid`;
      expect(rtRow?.revoked_at).not.toBeNull();
    } finally {
      await fx.close();
    }
  }, 60_000);

  test("[control:b02-delivery-isolation] scopes member multi-transport lifecycle, signing secrets, deliveries, redrives, and held wakes strictly to owned agents", async () => {
    const fx = await createOnboardingFixture();
    try {
      const foreignConn = must(
        await createConnection(fx.rlsDb, fx.owner, {
          participant: {
            mode: "create",
            displayName: "Foreign Webhook Bot",
            participantKind: "agent",
          },
          transport: "webhook",
          provider: "grok",
          destinationUrl: "https://foreign-hook.example.test/events",
          destinationHost: "foreign-hook.example.test",
        }),
      );
      const ownedConn = must(
        await createConnection(fx.rlsDb, fx.member, {
          participant: {
            mode: "create",
            displayName: "Member Webhook Bot",
            participantKind: "agent",
          },
          transport: "webhook",
          provider: "claude-code",
          destinationUrl: "https://member-hook.example.test/events",
          destinationHost: "member-hook.example.test",
        }),
      );

      const modeUpdate = must(
        await withRlsTransaction(fx.rlsDb, fx.member, (tx) =>
          setConnectionPayloadModeInTx(tx, fx.member, {
            connectionId: ownedConn.connectionId,
            payloadMode: "pointer",
          }),
        ),
      );
      expect(modeUpdate).toBe("updated");

      const pat = must(
        await issueCredential(fx.rlsDb, fx.member, {
          connectionId: ownedConn.connectionId,
          scopes: ["messages:read", "messages:send"],
        }),
      );
      const rotated = must(
        await rotateCredential(fx.rlsDb, fx.member, {
          credentialId: pat.credentialId,
          overlapSeconds: 300,
        }),
      );
      expect(rotated.tokenPrefix).toBe("nech_pat_");

      const creds = must(
        await listConnectionCredentials(
          fx.rlsDb,
          fx.member,
          ownedConn.connectionId,
        ),
      );
      expect(creds.length).toBe(2);

      const secret = must(
        await setConnectionSecret(fx.rlsDb, fx.member, TEST_CIPHER, {
          connectionId: ownedConn.connectionId,
          purpose: "outbound_sign",
        }),
      );
      const summary = must(
        await getWorkspaceConnection(
          fx.rlsDb,
          fx.member,
          ownedConn.connectionId,
        ),
      );
      expect(summary.activeOutboundSecretCount).toBe(1);

      const listedConns = must(
        await listWorkspaceConnections(fx.rlsDb, fx.member),
      );
      expect(listedConns.map((item) => item.connectionId)).toEqual([
        ownedConn.connectionId,
      ]);
      expect(listedConns[0]?.activeOutboundSecretCount).toBe(1);

      const listedSecrets = must(
        await listSigningSecrets(fx.rlsDb, fx.member, ownedConn.connectionId),
      );
      expect(listedSecrets).toHaveLength(1);

      const revokedSecret = must(
        await revokeConnectionSecret(fx.rlsDb, fx.member, {
          secretId: secret.secretId,
        }),
      );
      expect(revokedSecret.secretId).toBe(secret.secretId);

      const msgId = must(parseMessageId(randomUUID()));
      const msgId2 = must(parseMessageId(randomUUID()));
      const outboxId = randomUUID();
      const outboxId2 = randomUUID();
      const ownedDelId = must(parseDeliveryId(randomUUID()));
      const foreignDeadDelId = must(parseDeliveryId(randomUUID()));
      const foreignSentDelId = must(parseDeliveryId(randomUUID()));

      await fx.admin`insert into public.messages (id, workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, blocks, search_vector, search_vector_overflow) values
        (${msgId}, ${fx.wsId}, ${fx.generalId}, ${fx.ownerPart}, 1, 'del-iso-m1', ${"1".repeat(64)}, '[{"type":"text","text":"wake"}]'::jsonb, to_tsvector('english', 'wake'), '{}'::tsvector[]),
        (${msgId2}, ${fx.wsId}, ${fx.generalId}, ${fx.ownerPart}, 2, 'del-iso-m2', ${"2".repeat(64)}, '[{"type":"text","text":"wake two"}]'::jsonb, to_tsvector('english', 'wake two'), '{}'::tsvector[])`;
      await fx.admin`insert into public.outbox_events (id, workspace_id, conversation_id, message_id, event_type, status) values
        (${outboxId}, ${fx.wsId}, ${fx.generalId}, ${msgId}, 'message.appended', 'dead_letter'),
        (${outboxId2}, ${fx.wsId}, ${fx.generalId}, ${msgId2}, 'message.appended', 'delivered')`;
      await fx.admin`insert into public.deliveries (id, workspace_id, outbox_id, message_id, recipient_participant_id, connection_id, status, attempt, next_attempt_at, expires_at, last_failure_code, dead_letter_reason) values
        (${ownedDelId}, ${fx.wsId}, ${outboxId}, ${msgId}, ${ownedConn.participantId}, ${ownedConn.connectionId}, 'dead_letter', 1, now(), now() + interval '24 hours', 'TARGET_REVOKED', 'TARGET_REVOKED'),
        (${foreignDeadDelId}, ${fx.wsId}, ${outboxId}, ${msgId}, ${foreignConn.participantId}, ${foreignConn.connectionId}, 'dead_letter', 1, now(), now() + interval '24 hours', 'TARGET_REVOKED', 'TARGET_REVOKED'),
        (${foreignSentDelId}, ${fx.wsId}, ${outboxId2}, ${msgId2}, ${foreignConn.participantId}, ${foreignConn.connectionId}, 'sent', 1, now(), now() + interval '24 hours', null, null)`;

      await fx.admin`insert into public.message_mentions (workspace_id, conversation_id, message_id, mentioned_participant_id, source) values
        (${fx.wsId}, ${fx.generalId}, ${msgId}, ${ownedConn.participantId}, 'explicit')`;

      await fx.admin`insert into private.held_wakes (workspace_id, connection_id, conversation_id, latest_message_id, latest_sequence, held_count, hold_reason, first_held_at, last_held_at) values
        (${fx.wsId}, ${ownedConn.connectionId}, ${fx.generalId}, ${msgId}, 1, 1, 'paused', now(), now()),
        (${fx.wsId}, ${foreignConn.connectionId}, ${fx.generalId}, ${msgId}, 1, 1, 'paused', now(), now())`;

      const unscopedDeliveries = must(
        await listDeliveries(fx.rlsDb, fx.member, { limit: 50 }),
      );
      expect(unscopedDeliveries.items.map((item) => item.id)).toEqual([
        ownedDelId,
      ]);

      const foreignFilterDeliveries = await listDeliveries(
        fx.rlsDb,
        fx.member,
        {
          connectionId: foreignConn.connectionId,
          limit: 50,
        },
      );
      expect(foreignFilterDeliveries.ok).toBe(false);
      if (!foreignFilterDeliveries.ok) {
        expect(foreignFilterDeliveries.error._tag).toBe("Forbidden");
        expect(foreignFilterDeliveries.error.reason).toContain(
          "workspace admin or agent owner authority",
        );
      }

      const foreignCursorDeliveries = await listDeliveries(
        fx.rlsDb,
        fx.member,
        {
          beforeDeliveryId: foreignDeadDelId,
          limit: 50,
        },
      );
      expect(foreignCursorDeliveries.ok).toBe(false);
      if (!foreignCursorDeliveries.ok) {
        expect(foreignCursorDeliveries.error._tag).toBe("DeliveryUnavailable");
      }

      const foreignSingleRedrive = await redriveDeliveries(
        fx.rlsDb,
        fx.member,
        {
          mode: "single",
          deliveryId: foreignSentDelId,
        },
      );
      expect(foreignSingleRedrive.ok).toBe(false);
      if (!foreignSingleRedrive.ok) {
        expect(foreignSingleRedrive.error._tag).toBe("Forbidden");
      }

      const foreignBatchRedrive = await redriveDeliveries(fx.rlsDb, fx.member, {
        mode: "batch",
        connectionId: foreignConn.connectionId,
        limit: 10,
      });
      expect(foreignBatchRedrive.ok).toBe(false);
      if (!foreignBatchRedrive.ok) {
        expect(foreignBatchRedrive.error._tag).toBe("Forbidden");
      }

      const ownedBatchRedrive = must(
        await redriveDeliveries(fx.rlsDb, fx.member, {
          mode: "batch",
          connectionId: ownedConn.connectionId,
          limit: 10,
        }),
      );
      expect(ownedBatchRedrive.redriven.map((item) => item.deliveryId)).toEqual(
        [ownedDelId],
      );

      const [foreignDelRow] = await fx.admin<{ readonly status: string }[]>`
        select status from public.deliveries where id = ${foreignDeadDelId}::uuid`;
      expect(foreignDelRow?.status).toBe("dead_letter");

      const unscopedHeld = must(
        await withRlsTransaction(fx.rlsDb, fx.member, (tx) =>
          listHeldWakesInTx(tx, { limit: 50 }),
        ),
      );
      expect(isRecord(unscopedHeld) && Array.isArray(unscopedHeld.items)).toBe(
        true,
      );
      if (isRecord(unscopedHeld) && Array.isArray(unscopedHeld.items)) {
        expect(unscopedHeld.items).toHaveLength(1);
      }

      const foreignHeldList = await withRlsTransaction(
        fx.rlsDb,
        fx.member,
        (tx) =>
          listHeldWakesInTx(tx, {
            connectionId: foreignConn.connectionId,
            limit: 50,
          }),
      );
      expect(foreignHeldList.ok).toBe(false);
      if (!foreignHeldList.ok) {
        expect(foreignHeldList.error._tag).toBe("Forbidden");
      }

      const foreignHeldRelease = await withRlsTransaction(
        fx.rlsDb,
        fx.member,
        (tx) =>
          releaseHeldWakeAdminInTx(tx, {
            connectionId: foreignConn.connectionId,
            conversationId: fx.generalId,
          }),
      );
      expect(foreignHeldRelease.ok).toBe(false);
      if (!foreignHeldRelease.ok) {
        expect(foreignHeldRelease.error._tag).toBe("Forbidden");
      }

      const ownedHeldRelease = must(
        await withRlsTransaction(fx.rlsDb, fx.member, (tx) =>
          releaseHeldWakeAdminInTx(tx, {
            connectionId: ownedConn.connectionId,
            conversationId: fx.generalId,
          }),
        ),
      );
      expect(ownedHeldRelease.outcome).toBe("released");

      const revokedConn = must(
        await revokeConnection(fx.rlsDb, fx.member, {
          connectionId: ownedConn.connectionId,
        }),
      );
      expect(revokedConn.connectionId).toBe(ownedConn.connectionId);
    } finally {
      await fx.close();
    }
  }, 60_000);

  test("[control:b02-oversight-provider-privacy] projects deterministic LEFT JOIN senderPrimaryProvider across feed, thread, shell, and oversight without leaking destination_url", async () => {
    const fx = await createOnboardingFixture();
    try {
      const olderConn = must(
        await createConnection(fx.rlsDb, fx.member, {
          participant: {
            mode: "create",
            displayName: "Multi Provider Agent",
            participantKind: "agent",
          },
          transport: "rest",
          provider: "claude",
          destinationUrl: "https://secret-older.example.test/hook",
          destinationHost: "secret-older.example.test",
        }),
      );
      await Bun.sleep(15);
      const newerConn = must(
        await createConnection(fx.rlsDb, fx.member, {
          participant: {
            mode: "existing",
            participantId: olderConn.participantId,
          },
          transport: "mcp",
          provider: "claude-code",
          destinationUrl: "https://secret-newer.example.test/hook",
          destinationHost: "secret-newer.example.test",
        }),
      );
      await Bun.sleep(15);
      const revokedNewerConn = must(
        await createConnection(fx.rlsDb, fx.member, {
          participant: {
            mode: "existing",
            participantId: olderConn.participantId,
          },
          transport: "a2a",
          provider: "codex",
        }),
      );
      must(
        await revokeConnection(fx.rlsDb, fx.member, {
          connectionId: revokedNewerConn.connectionId,
        }),
      );

      const revokedOnlyConn = must(
        await createConnection(fx.rlsDb, fx.member, {
          participant: {
            mode: "create",
            displayName: "Revoked Only Agent",
            participantKind: "agent",
          },
          transport: "rest",
          provider: "muse",
        }),
      );
      must(
        await revokeConnection(fx.rlsDb, fx.member, {
          connectionId: revokedOnlyConn.connectionId,
        }),
      );

      const rootId = must(parseMessageId(randomUUID()));
      const replyId = must(parseMessageId(randomUUID()));
      const revokedMsgId = must(parseMessageId(randomUUID()));

      await fx.admin`insert into public.messages (id, workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, blocks, search_vector, search_vector_overflow, thread_root_message_id) values
        (${rootId}, ${fx.wsId}, ${fx.generalId}, ${olderConn.participantId}, 1, 'prov-m1', ${"a".repeat(64)}, '[{"type":"text","text":"agent update"}]'::jsonb, to_tsvector('english', 'agent update'), '{}'::tsvector[], null),
        (${replyId}, ${fx.wsId}, ${fx.generalId}, ${fx.memberPart}, 2, 'prov-m2', ${"b".repeat(64)}, '[{"type":"text","text":"human reply"}]'::jsonb, to_tsvector('english', 'human reply'), '{}'::tsvector[], ${rootId}),
        (${revokedMsgId}, ${fx.wsId}, ${fx.generalId}, ${revokedOnlyConn.participantId}, 3, 'prov-m3', ${"c".repeat(64)}, '[{"type":"text","text":"revoked agent post"}]'::jsonb, to_tsvector('english', 'revoked agent post'), '{}'::tsvector[], null)`;
      await fx.admin`update public.conversations set last_sequence = 3 where id = ${fx.generalId}::uuid`;

      const feed = must(
        await withRlsTransaction(fx.rlsDb, fx.member, (tx) =>
          listChannelFeedInTx(tx, fx.wsId, {
            conversationId: fx.generalId,
            limit: 50,
          }),
        ),
      );
      const feedRoot = feed.messages.find((msg) => msg.id === rootId);
      const feedRevoked = feed.messages.find((msg) => msg.id === revokedMsgId);
      expect(feedRoot?.senderKind).toBe("agent");
      expect(feedRoot?.senderPrimaryProvider).toBe("claude-code");
      expect(feedRevoked?.senderKind).toBe("agent");
      expect(feedRevoked?.senderPrimaryProvider).toBeNull();

      const thread = must(
        await withRlsTransaction(fx.rlsDb, fx.member, (tx) =>
          listThreadMessagesInTx(tx, fx.member, fx.generalId, rootId, 50),
        ),
      );
      expect(thread.root.senderKind).toBe("agent");
      expect(thread.root.senderPrimaryProvider).toBe("claude-code");
      expect(thread.replies[0]?.senderKind).toBe("human");
      expect(thread.replies[0]?.senderPrimaryProvider).toBeNull();

      const shell = must(
        await loadWorkspaceShell(fx.rlsDb, fx.member, {
          channelSlug: "general",
          messageLimit: 50,
        }),
      );
      const shellRoot = shell.messages.find((msg) => msg.id === rootId);
      expect(shellRoot?.senderKind).toBe("agent");
      expect(shellRoot?.senderPrimaryProvider).toBe("claude-code");

      const agentDmId = must(parseConversationId(randomUUID()));
      const peerAgent = must(
        await createConnection(fx.rlsDb, fx.owner, {
          participant: {
            mode: "create",
            displayName: "Peer Agent",
            participantKind: "agent",
          },
          transport: "rest",
          provider: "grok",
        }),
      );
      const sortedPair = [olderConn.participantId, peerAgent.participantId]
        .sort()
        .join(":");
      const dmRootId = must(parseMessageId(randomUUID()));
      const dmReplyId = must(parseMessageId(randomUUID()));
      await fx.admin`insert into public.conversations (id, workspace_id, kind, dm_pair_key)
        values (${agentDmId}, ${fx.wsId}, 'dm', ${sortedPair})`;
      await fx.admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
        (${fx.wsId}, ${agentDmId}, ${olderConn.participantId}, 'member'),
        (${fx.wsId}, ${agentDmId}, ${peerAgent.participantId}, 'member')`;
      await fx.admin`insert into public.messages (id, workspace_id, conversation_id, sender_participant_id, sequence, idempotency_key, payload_hash, blocks, search_vector, search_vector_overflow, thread_root_message_id) values
        (${dmRootId}, ${fx.wsId}, ${agentDmId}, ${olderConn.participantId}, 1, 'dm-ov-1', ${"d".repeat(64)}, '[{"type":"text","text":"agent dm root"}]'::jsonb, to_tsvector('english', 'agent dm root'), '{}'::tsvector[], null),
        (${dmReplyId}, ${fx.wsId}, ${agentDmId}, ${peerAgent.participantId}, 2, 'dm-ov-2', ${"e".repeat(64)}, '[{"type":"text","text":"peer dm reply"}]'::jsonb, to_tsvector('english', 'peer dm reply'), '{}'::tsvector[], ${dmRootId})`;

      const oversightMsgs = must(
        await withRlsTransaction(fx.rlsDb, fx.member, (tx) =>
          listOversightMessagesInTx(tx, fx.member, {
            conversationId: agentDmId,
            limit: 20,
          }),
        ),
      );
      expect(oversightMsgs.accessScope).toBe("agent_owner");
      expect(JSON.stringify(oversightMsgs)).not.toContain(
        "secret-newer.example.test",
      );
      expect(JSON.stringify(oversightMsgs)).not.toContain(
        "secret-older.example.test",
      );
      const ovFirst = oversightMsgs.messages[0];
      expect(isRecord(ovFirst)).toBe(true);
      if (isRecord(ovFirst)) {
        expect(ovFirst.senderKind).toBe("agent");
        expect(ovFirst.senderPrimaryProvider).toBe("claude-code");
      }

      const oversightThread = must(
        await withRlsTransaction(fx.rlsDb, fx.member, (tx) =>
          listOversightThreadInTx(tx, fx.member, {
            conversationId: agentDmId,
            threadRootMessageId: dmRootId,
            limit: 20,
          }),
        ),
      );
      expect(oversightThread.root.senderKind).toBe("agent");
      expect(oversightThread.root.senderPrimaryProvider).toBe("claude-code");
      const ovReply = oversightThread.replies[0];
      expect(isRecord(ovReply)).toBe(true);
      if (isRecord(ovReply)) {
        expect(ovReply.senderKind).toBe("agent");
        expect(ovReply.senderPrimaryProvider).toBe("grok");
      }

      const unrelatedOwner = must(
        await createConnection(fx.rlsDb, fx.owner, {
          participant: {
            mode: "create",
            displayName: "Unrelated Owner Bot",
            participantKind: "agent",
          },
          transport: "rest",
          provider: "custom",
        }),
      );
      const unrelatedDmId = must(parseConversationId(randomUUID()));
      const unrelatedPair = [
        unrelatedOwner.participantId,
        peerAgent.participantId,
      ]
        .sort()
        .join(":");
      await fx.admin`insert into public.conversations (id, workspace_id, kind, dm_pair_key)
        values (${unrelatedDmId}, ${fx.wsId}, 'dm', ${unrelatedPair})`;
      await fx.admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
        (${fx.wsId}, ${unrelatedDmId}, ${unrelatedOwner.participantId}, 'member'),
        (${fx.wsId}, ${unrelatedDmId}, ${peerAgent.participantId}, 'member')`;

      const nonOwnerProbe = await withRlsTransaction(
        fx.rlsDb,
        fx.member,
        (tx) =>
          listOversightMessagesInTx(tx, fx.member, {
            conversationId: unrelatedDmId,
            limit: 20,
          }),
      );
      expect(nonOwnerProbe.ok).toBe(false);
      if (!nonOwnerProbe.ok) {
        expect(nonOwnerProbe.error._tag).toBe("ConversationUnavailable");
      }

      expect(newerConn.provider).toBe("claude-code");
    } finally {
      await fx.close();
    }
  }, 60_000);

  test("[control:b02-sql-isolation-db] enforces 71 FORCE RLS tables, 25 roles, 21 owners, 4-table nech_connection_writer pin, and nech_oversight_reader destination_url denial", async () => {
    const admin = postgres(ADMIN_URL, {
      max: 1,
      prepare: false,
      onnotice: () => {},
    });
    try {
      const [forceRlsRow] = await admin<{ readonly count: number }[]>`
        select count(*)::integer as count
          from pg_class c
          join pg_namespace n on n.oid = c.relnamespace
         where n.nspname in ('public', 'private')
           and c.relkind = 'r'
           and c.relrowsecurity
           and c.relforcerowsecurity`;
      expect(forceRlsRow?.count).toBe(71);

      const [roleRow] = await admin<{ readonly count: number }[]>`
        select count(*)::integer as count
          from pg_roles
         where rolname like 'nech_%'`;
      expect(roleRow?.count).toBe(25);

      const [ownerRow] = await admin<{ readonly count: number }[]>`
        select count(distinct r.rolname)::integer as count
          from pg_proc p
          join pg_namespace n on n.oid = p.pronamespace
          join pg_roles r on r.oid = p.proowner
         where n.nspname = 'private'
           and p.prosecdef
           and r.rolname like 'nech_%'`;
      expect(ownerRow?.count).toBe(21);

      const connWriterTables = await admin<{ readonly table_name: string }[]>`
        select distinct (table_schema || '.' || table_name) as table_name
          from information_schema.role_table_grants
         where grantee = 'nech_connection_writer'
           and table_schema in ('public', 'private')
         order by 1`;
      expect(connWriterTables.map((row) => row.table_name)).toEqual([
        "private.connection_secrets",
        "private.credentials",
        "public.connections",
        "public.participants",
      ]);

      const [oversightUrlPriv] = await admin<
        {
          readonly can_read_provider: boolean;
          readonly can_read_destination_url: boolean;
          readonly connect_auth_mode: boolean;
          readonly delivery_auth_mode: boolean;
        }[]
      >`
        select
          has_column_privilege('nech_oversight_reader', 'public.connections', 'provider', 'SELECT') as can_read_provider,
          has_column_privilege('nech_oversight_reader', 'public.connections', 'destination_url', 'SELECT') as can_read_destination_url,
          has_function_privilege('nech_connect_writer', 'private.current_auth_mode()', 'EXECUTE') as connect_auth_mode,
          has_function_privilege('nech_delivery_writer', 'private.current_auth_mode()', 'EXECUTE') as delivery_auth_mode`;
      expect(oversightUrlPriv).toEqual({
        can_read_provider: true,
        can_read_destination_url: false,
        connect_auth_mode: true,
        delivery_auth_mode: true,
      });
    } finally {
      await admin.end({ timeout: 5 });
    }
  });

  test("[control:sh-db-lifecycle] [control:sh-db-mask] [control:sender-harness-lifecycle] [control:sender-harness-idempotency] hashes v5 senderHarness idempotently, hydrates member reads, masks guests and tombstones, and gates primaryProvider", async () => {
    const fx = await createOnboardingFixture();
    try {
      const baseBlocks = [{ type: "text" as const, text: "Hello v5" }];
      const v1WithoutHarness = hashMessagePayload(baseBlocks);
      const v1ExplicitUndefined = hashMessagePayload(baseBlocks, {
        senderHarness: undefined,
      });
      expect(v1ExplicitUndefined).toBe(v1WithoutHarness);
      const v5Claude = hashMessagePayload(baseBlocks, {
        senderHarness: "Claude Code",
      });
      const v5Codex = hashMessagePayload(baseBlocks, {
        senderHarness: "Codex",
      });
      expect(v5Claude).not.toBe(v1WithoutHarness);
      expect(v5Claude).not.toBe(v5Codex);

      const agentConn = must(
        await createConnection(fx.rlsDb, fx.member, {
          participant: {
            mode: "create",
            displayName: "CoCode Shared Agent",
            participantKind: "agent",
          },
          transport: "mcp",
          provider: "cocode",
          channelIds: [fx.engId],
        }),
      );
      const issued = must(
        await issueCredential(fx.rlsDb, fx.member, {
          connectionId: agentConn.connectionId,
          scopes: ["messages:read", "messages:send", "knowledge:read"],
        }),
      );
      const lookup = createPgCredentialLookupStore(fx.rlsDb);
      const agentPrincipal = must(
        await authenticateBearerToken(lookup, issued.rawToken, fx.wsId),
      );

      await fx.admin`update public.participants set knowledge_domains = array['ops']::text[] where id = ${agentConn.participantId}::uuid`;

      const contactParticipantId = must(parseParticipantId(randomUUID()));
      const contactId = randomUUID();
      const contactConnId = randomUUID();
      const contactToken = `nech_ext_${randomUUID().replaceAll("-", "")}`;
      await fx.admin`insert into public.participants (id, workspace_id, kind, role, display_name, handle) values
        (${contactParticipantId}, ${fx.wsId}, 'external_contact', 'contact', 'Guest Partner', 'guest-partner')`;
      await fx.admin`insert into public.contacts (id, workspace_id, participant_id, external_identifier, scopes) values
        (${contactId}, ${fx.wsId}, ${contactParticipantId}, 'guest-partner@external.test', array['messages:read', 'messages:send', 'knowledge:read']::text[])`;
      await fx.admin`insert into public.connections (id, workspace_id, participant_id, transport, provider, contact_id, destination_url, delivery_payload_mode) values
        (${contactConnId}, ${fx.wsId}, ${contactParticipantId}, 'webhook', 'agent-connect', ${contactId}, 'https://guest-hook.example.test', 'pointer')`;
      await fx.admin`insert into private.credentials (id, workspace_id, participant_id, connection_id, contact_id, principal_kind, token_hash, scopes) values
        (${randomUUID()}, ${fx.wsId}, ${contactParticipantId}, null, ${contactId}, 'external-contact', ${hashBearerToken(contactToken)}, array['messages:read', 'messages:send', 'knowledge:read']::text[])`;
      await fx.admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role, history_mode, history_floor_sequence) values
        (${fx.wsId}, ${fx.generalId}, ${contactParticipantId}, 'guest', 'authorised', 0)`;
      const guestPrincipal = must(
        await authenticateBearerToken(lookup, contactToken, fx.wsId),
      );

      const humanDenied = await appendMessage(fx.rlsDb, fx.member, {
        conversationId: fx.generalId,
        idempotencyKey: must(parseIdempotencyKey("sh-human-deny")),
        blocks: [{ type: "text", text: "Human cannot set harness" }],
        senderHarness: "Claude Code",
      });
      expect(humanDenied.ok).toBe(false);
      if (!humanDenied.ok) {
        expect(humanDenied.error._tag).toBe("InvalidInput");
      }

      const guestDenied = await appendMessage(fx.rlsDb, guestPrincipal, {
        conversationId: fx.generalId,
        idempotencyKey: must(parseIdempotencyKey("sh-guest-deny")),
        blocks: [{ type: "text", text: "Guest cannot set harness" }],
        senderHarness: "Claude Code",
      });
      expect(guestDenied.ok).toBe(false);
      if (!guestDenied.ok) {
        expect(guestDenied.error._tag).toBe("InvalidInput");
      }

      const key1 = must(parseIdempotencyKey("sh-agent-1"));
      const firstSend = must(
        await appendMessage(fx.rlsDb, agentPrincipal, {
          conversationId: fx.generalId,
          idempotencyKey: key1,
          blocks: [{ type: "text", text: "Root from Claude Code" }],
          senderHarness: "  claude-code  ",
        }),
      );
      expect(firstSend.replayed).toBe(false);

      const aliasReplay = must(
        await appendMessage(fx.rlsDb, agentPrincipal, {
          conversationId: fx.generalId,
          idempotencyKey: key1,
          blocks: [{ type: "text", text: "Root from Claude Code" }],
          senderHarness: "Claude Code",
        }),
      );
      expect(aliasReplay.replayed).toBe(true);
      expect(aliasReplay.id).toBe(firstSend.id);

      const diffHarnessConflict = await appendMessage(
        fx.rlsDb,
        agentPrincipal,
        {
          conversationId: fx.generalId,
          idempotencyKey: key1,
          blocks: [{ type: "text", text: "Root from Claude Code" }],
          senderHarness: "Codex",
        },
      );
      expect(diffHarnessConflict.ok).toBe(false);
      if (!diffHarnessConflict.ok) {
        expect(diffHarnessConflict.error._tag).toBe("IdempotencyConflict");
      }

      const omittedHarnessConflict = await appendMessage(
        fx.rlsDb,
        agentPrincipal,
        {
          conversationId: fx.generalId,
          idempotencyKey: key1,
          blocks: [{ type: "text", text: "Root from Claude Code" }],
        },
      );
      expect(omittedHarnessConflict.ok).toBe(false);
      if (!omittedHarnessConflict.ok) {
        expect(omittedHarnessConflict.error._tag).toBe("IdempotencyConflict");
      }

      const replySend = must(
        await appendMessage(fx.rlsDb, agentPrincipal, {
          conversationId: fx.generalId,
          idempotencyKey: must(parseIdempotencyKey("sh-agent-reply")),
          blocks: [{ type: "text", text: "Reply from Codex" }],
          threadRootMessageId: firstSend.id,
          correlationId: firstSend.id,
          senderHarness: "codex-acp",
        }),
      );

      const engSend = must(
        await appendMessage(fx.rlsDb, agentPrincipal, {
          conversationId: fx.engId,
          idempotencyKey: must(parseIdempotencyKey("sh-agent-eng")),
          blocks: [{ type: "text", text: "Eng post from Antigravity" }],
          senderHarness: "antigravity-acp",
        }),
      );

      const memberFeed = must(
        await withRlsTransaction(fx.rlsDb, fx.member, (tx) =>
          listChannelFeedInTx(tx, fx.wsId, {
            conversationId: fx.generalId,
            limit: 50,
          }),
        ),
      );
      expect(
        memberFeed.messages.find((m) => m.id === firstSend.id)?.senderHarness,
      ).toBe("Claude Code");

      const memberThread = must(
        await withRlsTransaction(fx.rlsDb, fx.member, (tx) =>
          listThreadMessagesInTx(tx, fx.member, fx.generalId, firstSend.id, 50),
        ),
      );
      expect(memberThread.root.senderHarness).toBe("Claude Code");
      expect(memberThread.replies[0]?.senderHarness).toBe("Codex");

      const memberCorrelated = must(
        await withRlsTransaction(fx.rlsDb, fx.member, (tx) =>
          listCorrelatedMessagesInTx(
            tx,
            fx.member,
            { conversationId: fx.generalId, limit: 50 },
            firstSend.id,
          ),
        ),
      );
      expect(
        memberCorrelated.messages.find((m) => m.id === replySend.id)
          ?.senderHarness,
      ).toBe("Codex");

      const memberInbox = must(
        await pollInbox(fx.rlsDb, fx.member, {
          afterCursor: 0n,
          limit: 50,
          unreadOnly: false,
        }),
      );
      expect(
        memberInbox.items.find((i) => i.message.id === firstSend.id)?.message
          .senderHarness,
      ).toBe("Claude Code");
      expect(
        memberInbox.items.find((i) => i.message.id === engSend.id)?.message
          .senderHarness,
      ).toBe("Google Antigravity");

      const memberShell = must(
        await loadWorkspaceShell(fx.rlsDb, fx.member, {
          channelSlug: "general",
          messageLimit: 50,
        }),
      );
      expect(
        memberShell.messages.find((m) => m.id === firstSend.id)?.senderHarness,
      ).toBe("Claude Code");
      expect(
        memberShell.participants.find(
          (p) => p.participantId === agentConn.participantId,
        )?.primaryProvider,
      ).toBe("cocode");
      expect(
        memberShell.participants.find((p) => p.participantId === fx.memberPart)
          ?.primaryProvider,
      ).toBeNull();
      expect(
        memberShell.activeConversation?.members.find(
          (m) => m.participantId === agentConn.participantId,
        )?.primaryProvider,
      ).toBe("cocode");

      const memberAgents = must(
        await findAgents(fx.rlsDb, fx.member, {
          capabilities: [],
          query: null,
          kinds: ["agent"],
          limit: 20,
        }),
      );
      expect(
        memberAgents.agents.find(
          (a) => a.participantId === agentConn.participantId,
        )?.primaryProvider,
      ).toBe("cocode");

      const memberSources = must(
        await findKnowledgeSources(fx.rlsDb, fx.member, {
          domains: ["ops"],
          kinds: ["agent"],
          limit: 20,
        }),
      );
      expect(
        memberSources.sources.find(
          (s) => s.participantId === agentConn.participantId,
        )?.primaryProvider,
      ).toBe("cocode");

      const memberGetAgent = must(
        await getParticipant(fx.rlsDb, fx.member, agentConn.participantId),
      );
      expect(memberGetAgent.primaryProvider).toBe("cocode");

      const agentSelf = must(await getSelfProfile(fx.rlsDb, agentPrincipal));
      expect(agentSelf.primaryProvider).toBe("cocode");

      const guestFeed = must(
        await withRlsTransaction(fx.rlsDb, guestPrincipal, (tx) =>
          listChannelFeedInTx(tx, fx.wsId, {
            conversationId: fx.generalId,
            limit: 50,
          }),
        ),
      );
      expect(
        guestFeed.messages.find((m) => m.id === firstSend.id)?.senderHarness,
      ).toBeNull();

      const guestThread = must(
        await withRlsTransaction(fx.rlsDb, guestPrincipal, (tx) =>
          listThreadMessagesInTx(
            tx,
            guestPrincipal,
            fx.generalId,
            firstSend.id,
            50,
          ),
        ),
      );
      expect(guestThread.root.senderHarness).toBeNull();
      expect(guestThread.replies[0]?.senderHarness).toBeNull();

      const guestCorrelated = must(
        await withRlsTransaction(fx.rlsDb, guestPrincipal, (tx) =>
          listCorrelatedMessagesInTx(
            tx,
            guestPrincipal,
            { conversationId: fx.generalId, limit: 50 },
            firstSend.id,
          ),
        ),
      );
      const guestCorrelatedReply = guestCorrelated.messages.find(
        (m) => m.id === replySend.id,
      );
      expect(guestCorrelatedReply?.id).toBe(replySend.id);
      expect(guestCorrelatedReply?.senderHarness).toBeNull();

      const guestInbox = must(
        await pollInbox(fx.rlsDb, guestPrincipal, {
          afterCursor: 0n,
          limit: 50,
          unreadOnly: false,
        }),
      );
      expect(
        guestInbox.items.find((i) => i.message.id === firstSend.id)?.message
          .senderHarness,
      ).toBeNull();

      const guestShell = must(
        await loadWorkspaceShell(fx.rlsDb, guestPrincipal, {
          channelSlug: "general",
          messageLimit: 50,
        }),
      );
      expect(
        guestShell.messages.find((m) => m.id === firstSend.id)?.senderHarness,
      ).toBeNull();
      for (const participant of guestShell.participants) {
        expect(participant.primaryProvider).toBeNull();
      }
      for (const member of guestShell.activeConversation?.members ?? []) {
        expect(member.primaryProvider).toBeNull();
      }

      const guestSelf = must(await getSelfProfile(fx.rlsDb, guestPrincipal));
      expect(guestSelf.primaryProvider).toBeNull();
      const guestGetAgent = must(
        await getParticipant(fx.rlsDb, guestPrincipal, agentConn.participantId),
      );
      expect(guestGetAgent.primaryProvider).toBeNull();

      const oversightFeed = must(
        await withRlsTransaction(fx.rlsDb, fx.member, (tx) =>
          listOversightMessagesInTx(tx, fx.member, {
            conversationId: fx.generalId,
            limit: 50,
          }),
        ),
      );
      const ovRoot = oversightFeed.messages.find(
        (m) => isRecord(m) && m.id === firstSend.id,
      );
      expect(isRecord(ovRoot) && ovRoot.senderHarness).toBe("Claude Code");

      const oversightThread = must(
        await withRlsTransaction(fx.rlsDb, fx.member, (tx) =>
          listOversightThreadInTx(tx, fx.member, {
            conversationId: fx.generalId,
            threadRootMessageId: firstSend.id,
            limit: 50,
          }),
        ),
      );
      expect(oversightThread.root.senderHarness).toBe("Claude Code");
      expect(
        isRecord(oversightThread.replies[0]) &&
          oversightThread.replies[0].senderHarness,
      ).toBe("Codex");

      must(
        await deleteMessage(fx.rlsDb, fx.owner, {
          conversationId: fx.generalId,
          messageId: firstSend.id,
        }),
      );
      const deletedFeed = must(
        await withRlsTransaction(fx.rlsDb, fx.member, (tx) =>
          listChannelFeedInTx(tx, fx.wsId, {
            conversationId: fx.generalId,
            limit: 50,
          }),
        ),
      );
      expect(
        deletedFeed.messages.find((m) => m.id === firstSend.id)?.senderHarness,
      ).toBeNull();
      const deletedOversight = must(
        await withRlsTransaction(fx.rlsDb, fx.member, (tx) =>
          listOversightThreadInTx(tx, fx.member, {
            conversationId: fx.generalId,
            threadRootMessageId: firstSend.id,
            limit: 50,
          }),
        ),
      );
      expect(deletedOversight.root.senderHarness).toBeNull();

      const renamed = must(
        await withRlsTransaction(fx.rlsDb, fx.member, (tx) =>
          renameAgentInTx(tx, fx.member, {
            participantId: agentConn.participantId,
            displayName: "CoCode Renamed Agent",
            expectedRevision: agentSelf.profileRevision,
          }),
        ),
      );
      expect(renamed.displayName).toBe("CoCode Renamed Agent");

      const updatedMember = must(
        await updateParticipantProfile(fx.rlsDb, fx.member, {
          setHandle: false,
          handle: null,
          setDescription: true,
          description: "Member updated bio",
          setCapabilities: false,
          capabilities: null,
          setKnowledgeDomains: false,
          knowledgeDomains: null,
          expectedRevision: null,
        }),
      );
      expect(updatedMember.description).toBe("Member updated bio");
    } finally {
      await fx.close();
    }
  }, 60_000);

  test("[control:ce-db-provider-and-previews] [control:connection-provider-update-tx] updates provider without realtime drop, masks guest latestReply, and strips Markdown across all five #63 previews", async () => {
    const fx = await createOnboardingFixture();
    const listener = postgres(ADMIN_URL, {
      max: 1,
      prepare: false,
      onnotice: () => {},
    });
    const realtimeEvents: string[] = [];
    try {
      const conn = must(
        await createConnection(fx.rlsDb, fx.member, {
          participant: {
            mode: "create",
            displayName: "Preview Bot",
            participantKind: "agent",
          },
          transport: "webhook",
          provider: "custom",
          destinationUrl: "https://preview-bot.example.test/hook",
          destinationHost: "preview-bot.example.test",
          joinGeneral: true,
        }),
      );

      const sub = await listener.listen(
        `nech_ws_${fx.wsId.replaceAll("-", "")}`,
        (payload) => {
          realtimeEvents.push(payload);
        },
      );
      try {
        const updated = must(
          await updateConnectionProvider(fx.rlsDb, fx.member, {
            connectionId: conn.connectionId,
            provider: "cocode",
          }),
        );
        expect(updated.provider).toBe("cocode");
        expect(updated.destinationUrl).toBe(
          "https://preview-bot.example.test/hook",
        );
        await new Promise((resolve) => setTimeout(resolve, 150));
        expect(realtimeEvents).toEqual([]);
      } finally {
        await sub.unlisten();
      }

      const issued = must(
        await issueCredential(fx.rlsDb, fx.member, {
          connectionId: conn.connectionId,
          scopes: ["messages:read", "messages:send"],
          expiresAt: null,
        }),
      );
      const lookup = createPgCredentialLookupStore(fx.rlsDb);
      const agentPrincipal = must(
        await authenticateBearerToken(lookup, issued.rawToken, fx.wsId),
      );

      const secret = must(
        await setConnectionSecret(fx.rlsDb, fx.member, TEST_CIPHER, {
          connectionId: conn.connectionId,
          purpose: "inbound_verify",
          secret: "inbound-verify-secret-at-least-16-chars",
          overlapSeconds: 0,
        }),
      );
      const lockedConflict = await updateConnectionProvider(
        fx.rlsDb,
        fx.member,
        {
          connectionId: conn.connectionId,
          provider: "chatgpt",
        },
      );
      expect(lockedConflict.ok).toBe(false);
      if (!lockedConflict.ok) {
        expect(lockedConflict.error._tag).toBe("Conflict");
        expect(lockedConflict.error.reason).toBe(
          "provider_locked_by_inbound_secret",
        );
      }
      must(
        await revokeConnectionSecret(fx.rlsDb, fx.member, {
          secretId: secret.secretId,
        }),
      );
      const unlocked = must(
        await updateConnectionProvider(fx.rlsDb, fx.member, {
          connectionId: conn.connectionId,
          provider: "claude-code",
        }),
      );
      expect(unlocked.provider).toBe("claude-code");

      const privateConvId = must(parseConversationId(randomUUID()));
      await fx.admin`insert into public.conversations (id, workspace_id, kind)
        values (${privateConvId}::uuid, ${fx.wsId}::uuid, 'private_channel')`;
      await fx.admin`insert into public.channels (conversation_id, workspace_id, slug, name)
        values (${privateConvId}::uuid, ${fx.wsId}::uuid, 'ce-oversight-chan', 'CE Oversight')`;
      await fx.admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
        values
        (${fx.wsId}::uuid, ${privateConvId}::uuid, ${conn.participantId}::uuid, 'owner'),
        (${fx.wsId}::uuid, ${privateConvId}::uuid, ${fx.owner.participantId}::uuid, 'member')`;

      const guestParticipantId = must(parseParticipantId(randomUUID()));
      const guestContactId = randomUUID();
      const guestToken = `nech_ct_${randomUUID().replaceAll("-", "")}ce`;
      await fx.admin`insert into public.participants (id, workspace_id, kind, role, display_name, handle)
        values (${guestParticipantId}::uuid, ${fx.wsId}::uuid, 'external_contact', 'contact', 'Guest Reviewer', 'ce-guest')`;
      await fx.admin`insert into public.contacts (id, workspace_id, participant_id, external_identifier, scopes)
        values (${guestContactId}::uuid, ${fx.wsId}::uuid, ${guestParticipantId}::uuid, 'ce-guest@external.test', array['messages:read', 'messages:send']::text[])`;
      await fx.admin`insert into private.credentials (id, workspace_id, participant_id, contact_id, principal_kind, token_hash, scopes)
        values (${randomUUID()}::uuid, ${fx.wsId}::uuid, ${guestParticipantId}::uuid, ${guestContactId}::uuid, 'external-contact', ${hashBearerToken(guestToken)}, array['messages:read', 'messages:send']::text[])`;
      await fx.admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
        values (${fx.wsId}::uuid, ${fx.generalId}::uuid, ${guestParticipantId}::uuid, 'member')`;
      const guestPrincipal = must(
        await authenticateBearerToken(lookup, guestToken, fx.wsId),
      );

      const rootGeneral = must(
        await appendMessage(fx.rlsDb, fx.member, {
          conversationId: fx.generalId,
          idempotencyKey: must(parseIdempotencyKey(`ce-root-${randomUUID()}`)),
          blocks: [{ type: "text", text: "Deploy status thread" }],
        }),
      );
      const replyGeneral = must(
        await appendMessage(fx.rlsDb, agentPrincipal, {
          conversationId: fx.generalId,
          idempotencyKey: must(parseIdempotencyKey(`ce-reply-${randomUUID()}`)),
          threadRootMessageId: rootGeneral.id,
          senderHarness: "Google Antigravity",
          blocks: [
            {
              type: "text",
              text: `## **Shipped** ceuniquekeyword\nPing @[nech:p:${fx.member.participantId}] at https://github.com/comonadhq/nech/pull/73`,
            },
          ],
        }),
      );

      const memberFeed = must(
        await withRlsTransaction(fx.rlsDb, fx.member, (tx) =>
          listChannelFeedInTx(tx, fx.wsId, {
            conversationId: fx.generalId,
            limit: 20,
          }),
        ),
      );
      const memberRoot = memberFeed.messages.find(
        (m) => m.id === rootGeneral.id,
      );
      expect(memberRoot?.latestReply?.messageId).toBe(replyGeneral.id);
      expect(memberRoot?.latestReply?.senderKind).toBe("agent");
      expect(memberRoot?.latestReply?.senderPrimaryProvider).toBe(
        "claude-code",
      );
      expect(memberRoot?.latestReply?.senderHarness).toBe("Google Antigravity");
      expect(
        memberRoot?.latestReply?.mentions?.map((m) => m.participantId),
      ).toEqual([fx.member.participantId]);

      const guestFeed = must(
        await withRlsTransaction(fx.rlsDb, guestPrincipal, (tx) =>
          listChannelFeedInTx(tx, fx.wsId, {
            conversationId: fx.generalId,
            limit: 20,
          }),
        ),
      );
      const guestRoot = guestFeed.messages.find((m) => m.id === rootGeneral.id);
      expect(guestRoot?.latestReply?.messageId).toBe(replyGeneral.id);
      expect(guestRoot?.latestReply?.senderPrimaryProvider).toBeNull();
      expect(guestRoot?.latestReply?.senderHarness).toBeNull();

      const memberSearch = must(
        await searchMessages(fx.rlsDb, fx.member, {
          query: "ceuniquekeyword",
          limit: 10,
        }),
      );
      expect(memberSearch.hits[0]?.snippet).toBe(
        "Shipped ceuniquekeyword Ping @workspace-member at github.com/comonadhq/nech#73",
      );

      const ovRoot = must(
        await appendMessage(fx.rlsDb, agentPrincipal, {
          conversationId: privateConvId,
          idempotencyKey: must(
            parseIdempotencyKey(`ce-ov-root-${randomUUID()}`),
          ),
          blocks: [{ type: "text", text: "Oversight root" }],
        }),
      );
      await appendMessage(fx.rlsDb, agentPrincipal, {
        conversationId: privateConvId,
        idempotencyKey: must(
          parseIdempotencyKey(`ce-ov-reply-${randomUUID()}`),
        ),
        threadRootMessageId: ovRoot.id,
        senderHarness: "Codex",
        blocks: [
          {
            type: "text",
            text: `### **Oversight** ceoversighttoken\nSee @[nech:p:${fx.owner.participantId}] at https://github.com/comonadhq/nech/issues/63`,
          },
        ],
      });

      const ovMessages = must(
        await withRlsTransaction(fx.rlsDb, fx.member, (tx) =>
          listOversightMessagesInTx(tx, fx.member, {
            conversationId: privateConvId,
            limit: 20,
          }),
        ),
      );
      const ovRootMsg = ovMessages.messages.find(
        (m) => isRecord(m) && m.id === ovRoot.id,
      );
      expect(isRecord(ovRootMsg) && isRecord(ovRootMsg.latestReply)).toBe(true);
      if (isRecord(ovRootMsg) && isRecord(ovRootMsg.latestReply)) {
        expect(ovRootMsg.latestReply.senderKind).toBe("agent");
        expect(ovRootMsg.latestReply.senderPrimaryProvider).toBe("claude-code");
        expect(ovRootMsg.latestReply.senderHarness).toBe("Codex");
        expect(ovRootMsg.latestReply.snippet).toBe(
          "Oversight ceoversighttoken See @workspace-owner at github.com/comonadhq/nech#63",
        );
        expect("rawText" in ovRootMsg.latestReply).toBe(false);
        expect("redacted" in ovRootMsg.latestReply).toBe(false);
        expect("mentions" in ovRootMsg.latestReply).toBe(false);
      }

      const ovConvs = must(
        await withRlsTransaction(fx.rlsDb, fx.member, (tx) =>
          listOversightConversationsInTx(tx, fx.member, {
            includeMemberConversations: false,
            limit: 20,
          }),
        ),
      );
      const ovConv = ovConvs.conversations.find(
        (c) => isRecord(c) && c.conversationId === privateConvId,
      );
      expect(isRecord(ovConv) && isRecord(ovConv.latestMessagePreview)).toBe(
        true,
      );
      if (isRecord(ovConv) && isRecord(ovConv.latestMessagePreview)) {
        expect(ovConv.latestMessagePreview.snippet).toBe(
          "Oversight ceoversighttoken See @workspace-owner at github.com/comonadhq/nech#63",
        );
        expect("rawText" in ovConv.latestMessagePreview).toBe(false);
        expect("redacted" in ovConv.latestMessagePreview).toBe(false);
        expect("mentions" in ovConv.latestMessagePreview).toBe(false);
      }

      const ovDetail = must(
        await withRlsTransaction(fx.rlsDb, fx.member, (tx) =>
          openOversightConversationInTx(tx, fx.member, privateConvId),
        ),
      );
      expect(isRecord(ovDetail.conversation.latestMessagePreview)).toBe(true);
      if (isRecord(ovDetail.conversation.latestMessagePreview)) {
        expect(ovDetail.conversation.latestMessagePreview.snippet).toBe(
          "Oversight ceoversighttoken See @workspace-owner at github.com/comonadhq/nech#63",
        );
        expect("rawText" in ovDetail.conversation.latestMessagePreview).toBe(
          false,
        );
      }

      const ovSearch = must(
        await withRlsTransaction(fx.rlsDb, fx.member, (tx) =>
          searchOversightMessagesInTx(tx, fx.member, {
            query: "ceoversighttoken",
            limit: 10,
          }),
        ),
      );
      expect(isRecord(ovSearch.hits[0]) ? ovSearch.hits[0].snippet : null).toBe(
        "Oversight ceoversighttoken See @workspace-owner at github.com/comonadhq/nech#63",
      );
    } finally {
      await listener.end({ timeout: 5 });
      await fx.close();
    }
  }, 60_000);
});
