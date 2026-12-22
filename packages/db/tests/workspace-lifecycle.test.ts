import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  authenticateBearerToken,
  authenticateHumanJwt,
  hashBearerToken,
  parseIdempotencyKey,
  parseParticipantId,
  parseUserId,
  parseWorkspaceId,
  type HumanPrincipal,
  type ParticipantId,
} from "@nech/auth";
import { parseWorkspaceNaming } from "@nech/contracts";
import { sql } from "drizzle-orm";
import postgres from "postgres";
import {
  addConversationMemberInTx,
  appendMessage,
  appendMessageInTx,
  archiveChannelInTx,
  createChannelInTx,
  createDirectMessageInTx,
  createPgCredentialLookupStore,
  createRlsDb,
  createWorkspaceWithGeneral,
  issueWorkspaceInvite,
  joinPublicChannelInTx,
  leaveConversationInTx,
  listChannelInstructionsInTx,
  listWorkspaceInvitesInTx,
  loadWorkspaceShell,
  previewWorkspaceInvite,
  publishChannelInstructionsInTx,
  redeemWorkspaceInvite,
  renameWorkspaceInTx,
  removeConversationMemberInTx,
  revokeWorkspaceInviteInTx,
  updateChannelInTx,
  updateChannelMemberRoleInTx,
  withRlsTransaction,
  type RlsDb,
} from "../src";
import {
  ADMIN_URL,
  RUNTIME_URL,
  createTestHumanJwtVerifier,
  signHumanTestJwt,
} from "./test-env";

function requireOk<T, E>(
  result:
    | { readonly ok: true; readonly value: T }
    | { readonly ok: false; readonly error: E },
): T {
  if (!result.ok) {
    throw new Error(`expected ok result, got ${JSON.stringify(result.error)}`);
  }
  return result.value;
}

async function waitForLockWaiter(
  admin: postgres.Sql,
  marker: string,
): Promise<boolean> {
  const deadline = Date.now() + 2000;
  while (Date.now() < deadline) {
    const rows = await admin<{ pid: number }[]>`
      select pid
      from pg_stat_activity
      where wait_event_type = 'Lock'
        and query like ${`%${marker}%`}
        and pid <> pg_backend_pid()`;
    if (rows.length > 0) return true;
    await Bun.sleep(5);
  }
  return false;
}

describe("packages/db B05 workspace, invite, channel, DM, and instruction lifecycle", () => {
  const admin = postgres(ADMIN_URL, { max: 4, prepare: false });
  const verifier = createTestHumanJwtVerifier();
  let runtimeDb: RlsDb;
  let lookupStore: ReturnType<typeof createPgCredentialLookupStore>;

  beforeAll(() => {
    runtimeDb = createRlsDb({ connectionString: RUNTIME_URL, max: 10 });
    lookupStore = createPgCredentialLookupStore(runtimeDb);
  });

  afterAll(async () => {
    await runtimeDb.close();
    await admin.end({ timeout: 5 });
  });

  async function humanPrincipalFor(
    rawUserId: string,
    rawWorkspaceId: string,
  ): Promise<HumanPrincipal> {
    const wsId = requireOk(parseWorkspaceId(rawWorkspaceId));
    const jwt = signHumanTestJwt(rawUserId);
    const auth = await authenticateHumanJwt(verifier, lookupStore, jwt, wsId);
    return requireOk(auth);
  }

  test("[control:workspace-create-atomic] [control:workspace-create-slug] [control:workspace-create-retry] creates workspace atomically with slug race arbitration, idempotent replay, and owned limit", async () => {
    const user1 = requireOk(parseUserId(randomUUID()));
    const user2 = requireOk(parseUserId(randomUUID()));
    const racedSlug = `race-${randomUUID().slice(0, 8)}`;

    const [first, second] = await Promise.all([
      createWorkspaceWithGeneral(runtimeDb, {
        userId: user1,
        slug: racedSlug,
        name: "Raced One",
        displayName: "Owner One",
        idempotencyKey: "k-ws-1",
      }),
      createWorkspaceWithGeneral(runtimeDb, {
        userId: user2,
        slug: racedSlug,
        name: "Raced Two",
        displayName: "Owner Two",
        idempotencyKey: "k-ws-2",
      }),
    ]);

    const successes = [first, second].filter((item) => item.ok);
    const conflicts = [first, second].filter(
      (item) => !item.ok && item.error._tag === "SlugConflict",
    );
    expect(successes.length).toBe(1);
    expect(conflicts.length).toBe(1);

    const winner = first.ok ? first.value : requireOk(second);
    const winnerUser = first.ok ? user1 : user2;
    const winnerKey = first.ok ? "k-ws-1" : "k-ws-2";
    const winnerName = first.ok ? "Raced One" : "Raced Two";
    expect(winner.replayed).toBe(false);

    const replay = requireOk(
      await createWorkspaceWithGeneral(runtimeDb, {
        userId: winnerUser,
        slug: racedSlug,
        name: winnerName,
        displayName: "Owner Replay",
        idempotencyKey: winnerKey,
      }),
    );
    expect(replay.replayed).toBe(true);
    expect(replay.workspaceId).toBe(winner.workspaceId);

    const mismatch = await createWorkspaceWithGeneral(runtimeDb, {
      userId: winnerUser,
      slug: racedSlug,
      name: "Different Name",
      displayName: "Owner Replay",
      idempotencyKey: winnerKey,
    });
    expect(mismatch.ok).toBe(false);
    if (!mismatch.ok) {
      expect(mismatch.error._tag).toBe("IdempotencyConflict");
    }

    for (const reservedSlug of ["onboarding", "auth", "openapi", "webhooks"]) {
      const reserved = await createWorkspaceWithGeneral(runtimeDb, {
        userId: winnerUser,
        slug: reservedSlug,
        name: "Reserved",
        displayName: "Owner",
      });
      expect(reserved.ok).toBe(false);
      if (!reserved.ok) {
        expect(reserved.error._tag).toBe("InvalidInput");
      }
    }

    const limitUser = requireOk(parseUserId(randomUUID()));
    const capRes = await Promise.all([
      createWorkspaceWithGeneral(runtimeDb, {
        userId: limitUser,
        slug: `cap-a-${randomUUID().slice(0, 8)}`,
        name: "Cap A",
        displayName: "Cap Owner",
        maxOwned: 2,
      }),
      createWorkspaceWithGeneral(runtimeDb, {
        userId: limitUser,
        slug: `cap-b-${randomUUID().slice(0, 8)}`,
        name: "Cap B",
        displayName: "Cap Owner",
        maxOwned: 2,
      }),
      createWorkspaceWithGeneral(runtimeDb, {
        userId: limitUser,
        slug: `cap-c-${randomUUID().slice(0, 8)}`,
        name: "Cap C",
        displayName: "Cap Owner",
        maxOwned: 2,
      }),
    ]);
    expect(capRes.filter((item) => item.ok).length).toBe(2);
    expect(
      capRes.filter((item) => !item.ok && item.error._tag === "LimitReached")
        .length,
    ).toBe(1);
  });

  test("[control:invite-redeem-race] [control:invite-manage-auth] serializes invite redemptions, enforces role ceiling, and invalidates links on issuer demotion", async () => {
    const ownerUser = requireOk(parseUserId(randomUUID()));
    const adminUser = requireOk(parseUserId(randomUUID()));
    const memberAUser = requireOk(parseUserId(randomUUID()));
    const memberBUser = requireOk(parseUserId(randomUUID()));
    const memberCUser = requireOk(parseUserId(randomUUID()));

    const ws = requireOk(
      await createWorkspaceWithGeneral(runtimeDb, {
        userId: ownerUser,
        slug: `inv-${randomUUID().slice(0, 8)}`,
        name: "Invite Space",
        displayName: "Owner",
      }),
    );
    const owner = await humanPrincipalFor(ownerUser, ws.workspaceId);

    const adminInvite = requireOk(
      await issueWorkspaceInvite(runtimeDb, owner, {
        role: "admin",
        expiresInHours: 24,
      }),
    );
    const preview = requireOk(
      await previewWorkspaceInvite(runtimeDb, adminInvite.rawToken),
    );
    expect(preview?.workspaceSlug).toBe(ws.workspaceSlug);
    expect(preview?.role).toBe("admin");

    const adminJoined = requireOk(
      await redeemWorkspaceInvite(runtimeDb, {
        userId: adminUser,
        rawToken: adminInvite.rawToken,
        displayName: "Admin User",
      }),
    );
    expect(adminJoined.role).toBe("admin");
    const adminPrincipal = await humanPrincipalFor(adminUser, ws.workspaceId);

    const adminEscalation = await issueWorkspaceInvite(
      runtimeDb,
      adminPrincipal,
      { role: "admin", expiresInHours: 24 },
    );
    expect(adminEscalation.ok).toBe(false);
    if (!adminEscalation.ok) {
      expect(adminEscalation.error._tag).toBe("Forbidden");
    }

    const raceInvite = requireOk(
      await issueWorkspaceInvite(runtimeDb, adminPrincipal, {
        role: "member",
        expiresInHours: 24,
      }),
    );
    const [raceA, raceB] = await Promise.all([
      redeemWorkspaceInvite(runtimeDb, {
        userId: memberAUser,
        rawToken: raceInvite.rawToken,
        displayName: "Member A",
      }),
      redeemWorkspaceInvite(runtimeDb, {
        userId: memberBUser,
        rawToken: raceInvite.rawToken,
        displayName: "Member B",
      }),
    ]);
    expect([raceA, raceB].filter((item) => item.ok).length).toBe(1);
    expect(
      [raceA, raceB].filter(
        (item) => !item.ok && item.error._tag === "InviteUnavailable",
      ).length,
    ).toBe(1);

    const inv1 = requireOk(
      await issueWorkspaceInvite(runtimeDb, owner, {
        role: "member",
        expiresInHours: 24,
      }),
    );
    const inv2 = requireOk(
      await issueWorkspaceInvite(runtimeDb, owner, {
        role: "member",
        expiresInHours: 24,
      }),
    );
    const [sameUser1, sameUser2] = await Promise.all([
      redeemWorkspaceInvite(runtimeDb, {
        userId: memberCUser,
        rawToken: inv1.rawToken,
        displayName: "Member C",
      }),
      redeemWorkspaceInvite(runtimeDb, {
        userId: memberCUser,
        rawToken: inv2.rawToken,
        displayName: "Member C",
      }),
    ]);
    expect([sameUser1, sameUser2].filter((item) => item.ok).length).toBe(1);
    expect(
      [sameUser1, sameUser2].filter(
        (item) => !item.ok && item.error._tag === "AlreadyMember",
      ).length,
    ).toBe(1);
    const remainingToken = sameUser1.ok ? inv2.rawToken : inv1.rawToken;
    const stillActive = requireOk(
      await previewWorkspaceInvite(runtimeDb, remainingToken),
    );
    expect(stillActive?.workspaceSlug).toBe(ws.workspaceSlug);

    const demotedIssuerInvite = requireOk(
      await issueWorkspaceInvite(runtimeDb, adminPrincipal, {
        role: "member",
        expiresInHours: 24,
      }),
    );
    await admin`update public.participants set role = 'member' where id = ${adminPrincipal.participantId}::uuid`;
    const demotedPreview = requireOk(
      await previewWorkspaceInvite(runtimeDb, demotedIssuerInvite.rawToken),
    );
    expect(demotedPreview).toBeUndefined();
    const demotedRedeem = await redeemWorkspaceInvite(runtimeDb, {
      userId: requireOk(parseUserId(randomUUID())),
      rawToken: demotedIssuerInvite.rawToken,
      displayName: "Late User",
    });
    expect(demotedRedeem.ok).toBe(false);
    if (!demotedRedeem.ok) {
      expect(demotedRedeem.error._tag).toBe("InviteUnavailable");
    }

    const remainingInviteId = sameUser1.ok ? inv2.invite.id : inv1.invite.id;
    const revoked = requireOk(
      await withRlsTransaction(runtimeDb, owner, (tx) =>
        revokeWorkspaceInviteInTx(tx, owner, remainingInviteId),
      ),
    );
    expect(revoked.status).toBe("revoked");

    const listed = requireOk(
      await withRlsTransaction(runtimeDb, owner, (tx) =>
        listWorkspaceInvitesInTx(tx, owner),
      ),
    );
    expect(listed.length).toBeGreaterThanOrEqual(4);
    expect(JSON.stringify(listed)).not.toContain(adminInvite.rawToken);
  });

  test("[control:dm-dedupe-and-private-rls] [control:dm-inactive-pair] [control:group-dm-participants] deduplicates concurrent 1-to-1 DMs, fails closed on revoked pairs, and validates group DMs", async () => {
    const userA = requireOk(parseUserId(randomUUID()));
    const userB = requireOk(parseUserId(randomUUID()));
    const userC = requireOk(parseUserId(randomUUID()));

    const ws = requireOk(
      await createWorkspaceWithGeneral(runtimeDb, {
        userId: userA,
        slug: `dm-${randomUUID().slice(0, 8)}`,
        name: "DM Space",
        displayName: "Alice",
      }),
    );
    const alice = await humanPrincipalFor(userA, ws.workspaceId);

    const invB = requireOk(
      await issueWorkspaceInvite(runtimeDb, alice, {
        role: "member",
        expiresInHours: 24,
      }),
    );
    const invC = requireOk(
      await issueWorkspaceInvite(runtimeDb, alice, {
        role: "member",
        expiresInHours: 24,
      }),
    );
    await redeemWorkspaceInvite(runtimeDb, {
      userId: userB,
      rawToken: invB.rawToken,
      displayName: "Bob",
    });
    await redeemWorkspaceInvite(runtimeDb, {
      userId: userC,
      rawToken: invC.rawToken,
      displayName: "Carol",
    });
    const bob = await humanPrincipalFor(userB, ws.workspaceId);
    const carol = await humanPrincipalFor(userC, ws.workspaceId);

    const contactPartId = randomUUID();
    const contactId = randomUUID();
    const contactCredId = randomUUID();
    const contactToken = `nech_contact_dm_${randomUUID()}`;
    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name)
      values (${contactPartId}::uuid, ${ws.workspaceId}::uuid, 'external_contact', 'contact', null, 'Ext Guest')`;
    await admin`insert into public.contacts (id, workspace_id, participant_id, external_identifier, scopes)
      values (${contactId}::uuid, ${ws.workspaceId}::uuid, ${contactPartId}::uuid, 'ext@example.test', array['messages:read', 'messages:send', 'conversations:write'])`;
    await admin`insert into private.credentials (id, workspace_id, participant_id, contact_id, principal_kind, token_hash, scopes)
      values (${contactCredId}::uuid, ${ws.workspaceId}::uuid, ${contactPartId}::uuid, ${contactId}::uuid, 'external-contact', ${hashBearerToken(contactToken)}, array['messages:read', 'messages:send', 'conversations:write'])`;

    const [dmAB, dmBA] = await Promise.all([
      withRlsTransaction(runtimeDb, alice, (tx) =>
        createDirectMessageInTx(tx, alice, {
          participantIds: [bob.participantId],
        }),
      ),
      withRlsTransaction(runtimeDb, bob, (tx) =>
        createDirectMessageInTx(tx, bob, {
          participantIds: [alice.participantId],
        }),
      ),
    ]);

    const dmAVal = requireOk(dmAB);
    const dmBVal = requireOk(dmBA);
    expect(dmAVal.conversationId).toBe(dmBVal.conversationId);
    expect(dmAVal.kind).toBe("dm");
    expect(dmAVal.memberParticipantIds.length).toBe(2);

    const selfDm = await withRlsTransaction(runtimeDb, alice, (tx) =>
      createDirectMessageInTx(tx, alice, {
        participantIds: [alice.participantId],
      }),
    );
    expect(selfDm.ok).toBe(false);
    if (!selfDm.ok) expect(selfDm.error._tag).toBe("InvalidInput");

    const dupGroup = await withRlsTransaction(runtimeDb, alice, (tx) =>
      createDirectMessageInTx(tx, alice, {
        participantIds: [bob.participantId, bob.participantId],
      }),
    );
    expect(dupGroup.ok).toBe(false);
    if (!dupGroup.ok) expect(dupGroup.error._tag).toBe("InvalidInput");

    const parsedContactPart = requireOk(parseParticipantId(contactPartId));
    const contactDm = await withRlsTransaction(runtimeDb, alice, (tx) =>
      createDirectMessageInTx(tx, alice, {
        participantIds: [parsedContactPart],
      }),
    );
    expect(contactDm.ok).toBe(false);
    if (!contactDm.ok) expect(contactDm.error._tag).toBe("Forbidden");

    const contactPrincipal = requireOk(
      await authenticateBearerToken(lookupStore, contactToken, ws.workspaceId),
    );
    const contactInitiated = await withRlsTransaction(
      runtimeDb,
      contactPrincipal,
      (tx) =>
        createDirectMessageInTx(tx, contactPrincipal, {
          participantIds: [alice.participantId],
        }),
    );
    expect(contactInitiated.ok).toBe(false);
    if (!contactInitiated.ok)
      expect(contactInitiated.error._tag).toBe("Forbidden");

    const groupDm = requireOk(
      await withRlsTransaction(runtimeDb, alice, (tx) =>
        createDirectMessageInTx(tx, alice, {
          participantIds: [bob.participantId, carol.participantId],
        }),
      ),
    );
    expect(groupDm.kind).toBe("group_dm");
    expect(groupDm.memberParticipantIds.length).toBe(3);

    const leaveDm = await withRlsTransaction(runtimeDb, alice, (tx) =>
      leaveConversationInTx(tx, alice, dmAVal.conversationId),
    );
    expect(leaveDm.ok).toBe(false);
    if (!leaveDm.ok) expect(leaveDm.error._tag).toBe("Conflict");

    requireOk(
      await withRlsTransaction(runtimeDb, carol, (tx) =>
        leaveConversationInTx(tx, carol, groupDm.conversationId),
      ),
    );
    const carolShell = await loadWorkspaceShell(runtimeDb, carol, {
      conversationId: groupDm.conversationId,
      messageLimit: 10,
    });
    expect(carolShell.ok).toBe(false);

    requireOk(
      await withRlsTransaction(runtimeDb, alice, (tx) =>
        addConversationMemberInTx(tx, alice, {
          conversationId: groupDm.conversationId,
          participantId: carol.participantId,
        }),
      ),
    );
    const carolReaddedShell = requireOk(
      await loadWorkspaceShell(runtimeDb, carol, {
        conversationId: groupDm.conversationId,
        messageLimit: 10,
      }),
    );
    expect(carolReaddedShell.activeConversation?.kind).toBe("direct_message");

    await admin`update public.participants set revoked_at = now() where id = ${bob.participantId}::uuid`;
    const reopenRevoked = await withRlsTransaction(runtimeDb, alice, (tx) =>
      createDirectMessageInTx(tx, alice, {
        participantIds: [bob.participantId],
      }),
    );
    expect(reopenRevoked.ok).toBe(false);
    if (!reopenRevoked.ok) {
      expect(reopenRevoked.error._tag).toBe("ConversationUnavailable");
    }

    const sendAfterPeerRevoke = await appendMessage(runtimeDb, alice, {
      conversationId: dmAVal.conversationId,
      idempotencyKey: requireOk(parseIdempotencyKey("dm-send-peer-revoked")),
      blocks: [{ type: "text", text: "Must fail after peer revocation" }],
    });
    expect(sendAfterPeerRevoke.ok).toBe(false);
    if (!sendAfterPeerRevoke.ok) {
      expect(sendAfterPeerRevoke.error._tag).toBe("ConversationUnavailable");
    }
  });

  test("[control:channel-public-join] [control:channel-mutation-auth] [control:channel-slug] [control:channel-last-owner] [control:conversation-delete] [control:channel-instructions-publish] enforces channel CRUD, sole-owner race, archive retention, rejoin rules, and serialized instructions", async () => {
    const ownerUser = requireOk(parseUserId(randomUUID()));
    const memberUser = requireOk(parseUserId(randomUUID()));
    const secondOwnerUser = requireOk(parseUserId(randomUUID()));

    const ws = requireOk(
      await createWorkspaceWithGeneral(runtimeDb, {
        userId: ownerUser,
        slug: `chan-${randomUUID().slice(0, 8)}`,
        name: "Channel Space",
        displayName: "Owner",
      }),
    );
    const owner = await humanPrincipalFor(ownerUser, ws.workspaceId);

    const invM = requireOk(
      await issueWorkspaceInvite(runtimeDb, owner, {
        role: "member",
        expiresInHours: 24,
      }),
    );
    const invO = requireOk(
      await issueWorkspaceInvite(runtimeDb, owner, {
        role: "member",
        expiresInHours: 24,
      }),
    );
    await redeemWorkspaceInvite(runtimeDb, {
      userId: memberUser,
      rawToken: invM.rawToken,
      displayName: "Member",
    });
    await redeemWorkspaceInvite(runtimeDb, {
      userId: secondOwnerUser,
      rawToken: invO.rawToken,
      displayName: "Co-Owner",
    });
    const member = await humanPrincipalFor(memberUser, ws.workspaceId);
    const coOwner = await humanPrincipalFor(secondOwnerUser, ws.workspaceId);

    const pubChannel = requireOk(
      await withRlsTransaction(runtimeDb, owner, (tx) =>
        createChannelInTx(tx, owner, {
          slug: "engineering",
          name: "Engineering",
          purpose: "Build Nech",
          kind: "public_channel",
          initialInstructions: "Always link tests.",
        }),
      ),
    );
    expect(pubChannel.instructionVersion).toBe(1);

    const dupSlug = await withRlsTransaction(runtimeDb, member, (tx) =>
      createChannelInTx(tx, member, {
        slug: "engineering",
        name: "Engineering 2",
        purpose: "",
        kind: "private_channel",
      }),
    );
    expect(dupSlug.ok).toBe(false);
    if (!dupSlug.ok) expect(dupSlug.error._tag).toBe("Conflict");

    requireOk(
      await withRlsTransaction(runtimeDb, member, (tx) =>
        joinPublicChannelInTx(tx, member, pubChannel.conversationId),
      ),
    );
    requireOk(
      await withRlsTransaction(runtimeDb, member, (tx) =>
        leaveConversationInTx(tx, member, pubChannel.conversationId),
      ),
    );
    requireOk(
      await withRlsTransaction(runtimeDb, member, (tx) =>
        joinPublicChannelInTx(tx, member, pubChannel.conversationId),
      ),
    );

    requireOk(
      await withRlsTransaction(runtimeDb, owner, (tx) =>
        removeConversationMemberInTx(tx, owner, {
          conversationId: pubChannel.conversationId,
          participantId: member.participantId,
        }),
      ),
    );
    const blockedRejoin = await withRlsTransaction(runtimeDb, member, (tx) =>
      joinPublicChannelInTx(tx, member, pubChannel.conversationId),
    );
    expect(blockedRejoin.ok).toBe(false);
    if (!blockedRejoin.ok) expect(blockedRejoin.error._tag).toBe("Forbidden");

    requireOk(
      await withRlsTransaction(runtimeDb, owner, (tx) =>
        addConversationMemberInTx(tx, owner, {
          conversationId: pubChannel.conversationId,
          participantId: coOwner.participantId,
          role: "owner",
        }),
      ),
    );
    const [leaveA, leaveB] = await Promise.all([
      withRlsTransaction(runtimeDb, owner, (tx) =>
        leaveConversationInTx(tx, owner, pubChannel.conversationId),
      ),
      withRlsTransaction(runtimeDb, coOwner, (tx) =>
        leaveConversationInTx(tx, coOwner, pubChannel.conversationId),
      ),
    ]);
    expect([leaveA, leaveB].filter((item) => item.ok).length).toBe(1);
    expect(
      [leaveA, leaveB].filter(
        (item) => !item.ok && item.error._tag === "Conflict",
      ).length,
    ).toBe(1);

    const remainingOwner: ParticipantId = leaveA.ok
      ? coOwner.participantId
      : owner.participantId;
    const remainingPrincipal = leaveA.ok ? coOwner : owner;

    const privChannel = requireOk(
      await withRlsTransaction(runtimeDb, member, (tx) =>
        createChannelInTx(tx, member, {
          slug: "member-secret",
          name: "Member Secret",
          purpose: "Private notes",
          kind: "private_channel",
        }),
      ),
    );
    const blindOwnerEdit = await withRlsTransaction(runtimeDb, owner, (tx) =>
      updateChannelInTx(tx, owner, {
        conversationId: privChannel.conversationId,
        name: "Snooped",
      }),
    );
    expect(blindOwnerEdit.ok).toBe(false);
    if (!blindOwnerEdit.ok) expect(blindOwnerEdit.error._tag).toBe("Forbidden");

    requireOk(
      await withRlsTransaction(runtimeDb, owner, (tx) =>
        joinPublicChannelInTx(tx, owner, pubChannel.conversationId),
      ),
    );
    const [instA, instB] = await Promise.all([
      withRlsTransaction(runtimeDb, owner, (tx) =>
        publishChannelInstructionsInTx(tx, owner, {
          conversationId: pubChannel.conversationId,
          body: "Version A instruction body.",
        }),
      ),
      withRlsTransaction(runtimeDb, owner, (tx) =>
        publishChannelInstructionsInTx(tx, owner, {
          conversationId: pubChannel.conversationId,
          body: "Version B instruction body.",
        }),
      ),
    ]);
    const vA = requireOk(instA);
    const vB = requireOk(instB);
    expect([vA.version, vB.version].sort((x, y) => x - y)).toEqual([2, 3]);

    const history = requireOk(
      await withRlsTransaction(runtimeDb, owner, (tx) =>
        listChannelInstructionsInTx(tx, owner, pubChannel.conversationId),
      ),
    );
    expect(history.versions.map((item) => item.version)).toEqual([3, 2, 1]);

    requireOk(
      await withRlsTransaction(runtimeDb, owner, (tx) =>
        appendMessageInTx(tx, owner, {
          conversationId: pubChannel.conversationId,
          idempotencyKey: requireOk(parseIdempotencyKey("pre-archive-1")),
          blocks: [{ type: "text", text: "Retained before archive" }],
        }),
      ),
    );

    const archiveGeneral = await withRlsTransaction(runtimeDb, owner, (tx) =>
      archiveChannelInTx(tx, owner, ws.defaultConversationId),
    );
    expect(archiveGeneral.ok).toBe(false);
    if (!archiveGeneral.ok) expect(archiveGeneral.error._tag).toBe("Conflict");

    const archived = requireOk(
      await withRlsTransaction(runtimeDb, remainingPrincipal, (tx) =>
        archiveChannelInTx(tx, remainingPrincipal, pubChannel.conversationId),
      ),
    );
    expect(archived.archivedAt).not.toBeNull();
    expect(remainingOwner).toBe(remainingPrincipal.participantId);

    const sendAfterArchive = await withRlsTransaction(runtimeDb, owner, (tx) =>
      appendMessageInTx(tx, owner, {
        conversationId: pubChannel.conversationId,
        idempotencyKey: requireOk(parseIdempotencyKey("post-archive-1")),
        blocks: [{ type: "text", text: "Blocked after archive" }],
      }),
    );
    expect(sendAfterArchive.ok).toBe(false);
    if (!sendAfterArchive.ok) {
      expect(sendAfterArchive.error._tag).toBe("ConversationUnavailable");
    }

    const shellAfterArchive = requireOk(
      await loadWorkspaceShell(runtimeDb, owner, {
        channelSlug: "engineering",
        messageLimit: 10,
      }),
    );
    expect(shellAfterArchive.messages.length).toBe(1);
    expect(shellAfterArchive.viewer.canSend).toBe(false);

    requireOk(
      await withRlsTransaction(runtimeDb, member, (tx) =>
        addConversationMemberInTx(tx, member, {
          conversationId: privChannel.conversationId,
          participantId: coOwner.participantId,
        }),
      ),
    );
    const promoted = requireOk(
      await withRlsTransaction(runtimeDb, member, (tx) =>
        updateChannelMemberRoleInTx(tx, member, {
          conversationId: privChannel.conversationId,
          participantId: coOwner.participantId,
          role: "owner",
        }),
      ),
    );
    expect(promoted.memberParticipantIds).toContain(coOwner.participantId);

    await admin`update public.participants set revoked_at = now() where id = ${coOwner.participantId}::uuid`;
    const soleOwnerLeaveAfterRevoke = await withRlsTransaction(
      runtimeDb,
      member,
      (tx) => leaveConversationInTx(tx, member, privChannel.conversationId),
    );
    expect(soleOwnerLeaveAfterRevoke.ok).toBe(false);
    if (!soleOwnerLeaveAfterRevoke.ok) {
      expect(soleOwnerLeaveAfterRevoke.error._tag).toBe("Conflict");
    }

    const soleOwnerDemoteAfterRevoke = await withRlsTransaction(
      runtimeDb,
      member,
      (tx) =>
        updateChannelMemberRoleInTx(tx, member, {
          conversationId: privChannel.conversationId,
          participantId: member.participantId,
          role: "member",
        }),
    );
    expect(soleOwnerDemoteAfterRevoke.ok).toBe(false);
    if (!soleOwnerDemoteAfterRevoke.ok) {
      expect(soleOwnerDemoteAfterRevoke.error._tag).toBe("Conflict");
    }

    const soleOwnerRemoveAfterRevoke = await withRlsTransaction(
      runtimeDb,
      member,
      (tx) =>
        removeConversationMemberInTx(tx, member, {
          conversationId: privChannel.conversationId,
          participantId: member.participantId,
        }),
    );
    expect(soleOwnerRemoveAfterRevoke.ok).toBe(false);
    if (!soleOwnerRemoveAfterRevoke.ok) {
      expect(soleOwnerRemoveAfterRevoke.error._tag).toBe("Conflict");
    }
  });

  test("serializes concurrent appendMessage and member removal without AB-BA deadlock", async () => {
    const ownerUser = requireOk(parseUserId(randomUUID()));
    const memberUser = requireOk(parseUserId(randomUUID()));
    const ws = requireOk(
      await createWorkspaceWithGeneral(runtimeDb, {
        userId: ownerUser,
        slug: `lock-${randomUUID().slice(0, 8)}`,
        name: "Lock Order WS",
        displayName: "Owner",
      }),
    );
    const owner = await humanPrincipalFor(ownerUser, ws.workspaceId);
    const inv = requireOk(
      await issueWorkspaceInvite(runtimeDb, owner, {
        role: "member",
        expiresInHours: 24,
      }),
    );
    requireOk(
      await redeemWorkspaceInvite(runtimeDb, {
        userId: memberUser,
        rawToken: inv.rawToken,
        displayName: "Member",
      }),
    );
    const member = await humanPrincipalFor(memberUser, ws.workspaceId);

    let markLocked: (() => void) | undefined;
    let releaseRemoval: (() => void) | undefined;
    const lockedReady = new Promise<void>((resolve) => {
      markLocked = resolve;
    });
    const removalTask = withRlsTransaction(runtimeDb, owner, async (tx) => {
      await tx.execute(
        sql`select id
          from public.conversations
          where workspace_id = ${owner.workspaceId}::uuid
            and id = ${ws.defaultConversationId}::uuid
          for update`,
      );
      markLocked?.();
      await new Promise<void>((resolve) => {
        releaseRemoval = resolve;
      });
      return removeConversationMemberInTx(tx, owner, {
        conversationId: ws.defaultConversationId,
        participantId: member.participantId,
      });
    });

    await lockedReady;
    const sendTask = appendMessage(runtimeDb, member, {
      conversationId: ws.defaultConversationId,
      idempotencyKey: requireOk(parseIdempotencyKey("deadlock-order-1")),
      blocks: [{ type: "text", text: "Must serialize without deadlock" }],
    });
    expect(await waitForLockWaiter(admin, "append_message_in_tx")).toBe(true);
    releaseRemoval?.();

    const [removalResult, sendResult] = await Promise.all([
      removalTask,
      sendTask,
    ]);
    expect(removalResult.ok).toBe(true);
    expect(sendResult).toEqual({
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "participant is not an active conversation member",
      },
    });
  });

  test("serializes channel archive against concurrent instruction publish", async () => {
    const ownerUser = requireOk(parseUserId(randomUUID()));
    const ws = requireOk(
      await createWorkspaceWithGeneral(runtimeDb, {
        userId: ownerUser,
        slug: `arch-${randomUUID().slice(0, 8)}`,
        name: "Archive Race WS",
        displayName: "Owner",
      }),
    );
    const owner = await humanPrincipalFor(ownerUser, ws.workspaceId);
    const channel = requireOk(
      await withRlsTransaction(runtimeDb, owner, (tx) =>
        createChannelInTx(tx, owner, {
          slug: "archive-race",
          name: "Archive Race",
          purpose: "Test archive lock",
          kind: "public_channel",
        }),
      ),
    );

    let archiveRan: (() => void) | undefined;
    let releaseArchive: (() => void) | undefined;
    const archiveReady = new Promise<void>((resolve) => {
      archiveRan = resolve;
    });
    const archiveTask = withRlsTransaction(runtimeDb, owner, async (tx) => {
      const archived = await archiveChannelInTx(
        tx,
        owner,
        channel.conversationId,
      );
      archiveRan?.();
      await new Promise<void>((resolve) => {
        releaseArchive = resolve;
      });
      return archived;
    });

    await archiveReady;
    let publishCompletedWhileArchiveOpen = false;
    const publishTask = withRlsTransaction(runtimeDb, owner, (tx) =>
      publishChannelInstructionsInTx(tx, owner, {
        conversationId: channel.conversationId,
        body: "Must wait for archive and fail closed",
      }),
    ).then((result) => {
      publishCompletedWhileArchiveOpen = true;
      return result;
    });

    const waitedOnConversationLock = await waitForLockWaiter(
      admin,
      "public.channels ch",
    );
    const completedBeforeCommit = publishCompletedWhileArchiveOpen;
    releaseArchive?.();

    const [archiveResult, publishResult] = await Promise.all([
      archiveTask,
      publishTask,
    ]);
    expect(archiveResult.ok).toBe(true);
    expect(waitedOnConversationLock).toBe(true);
    expect(completedBeforeCommit).toBe(false);
    expect(publishResult.ok).toBe(false);
    if (!publishResult.ok) {
      expect(publishResult.error._tag).toBe("ConversationUnavailable");
    }
  });

  test("serializes concurrent publishChannelInstructions and member removal without AB-BA deadlock", async () => {
    const ownerUser = requireOk(parseUserId(randomUUID()));
    const adminUser = requireOk(parseUserId(randomUUID()));
    const ws = requireOk(
      await createWorkspaceWithGeneral(runtimeDb, {
        userId: ownerUser,
        slug: `inst-lock-${randomUUID().slice(0, 8)}`,
        name: "Instruction Lock Order WS",
        displayName: "Owner",
      }),
    );
    const owner = await humanPrincipalFor(ownerUser, ws.workspaceId);
    const inv = requireOk(
      await issueWorkspaceInvite(runtimeDb, owner, {
        role: "admin",
        expiresInHours: 24,
      }),
    );
    requireOk(
      await redeemWorkspaceInvite(runtimeDb, {
        userId: adminUser,
        rawToken: inv.rawToken,
        displayName: "Admin",
      }),
    );
    const wsAdmin = await humanPrincipalFor(adminUser, ws.workspaceId);
    const channel = requireOk(
      await withRlsTransaction(runtimeDb, owner, (tx) =>
        createChannelInTx(tx, owner, {
          slug: "inst-race",
          name: "Instruction Race",
          purpose: "Test instruction lock order",
          kind: "public_channel",
        }),
      ),
    );
    requireOk(
      await withRlsTransaction(runtimeDb, wsAdmin, (tx) =>
        joinPublicChannelInTx(tx, wsAdmin, channel.conversationId),
      ),
    );

    let markLocked: (() => void) | undefined;
    let releaseRemoval: (() => void) | undefined;
    const lockedReady = new Promise<void>((resolve) => {
      markLocked = resolve;
    });
    const removalTask = withRlsTransaction(runtimeDb, owner, async (tx) => {
      await tx.execute(
        sql`select id
          from public.conversations
          where workspace_id = ${owner.workspaceId}::uuid
            and id = ${channel.conversationId}::uuid
          for update`,
      );
      markLocked?.();
      await new Promise<void>((resolve) => {
        releaseRemoval = resolve;
      });
      return removeConversationMemberInTx(tx, owner, {
        conversationId: channel.conversationId,
        participantId: wsAdmin.participantId,
      });
    });

    await lockedReady;
    const publishTask = withRlsTransaction(runtimeDb, wsAdmin, (tx) =>
      publishChannelInstructionsInTx(tx, wsAdmin, {
        conversationId: channel.conversationId,
        body: "Must serialize with removal without deadlock",
      }),
    );
    expect(await waitForLockWaiter(admin, "public.channels ch")).toBe(true);
    releaseRemoval?.();

    const [removalResult, publishResult] = await Promise.all([
      removalTask,
      publishTask,
    ]);
    expect(removalResult.ok).toBe(true);
    expect(publishResult).toEqual({
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "participant is not an active channel member",
      },
    });
  });

  test("serializes direct RLS channel_instruction_versions insert against concurrent channel archive", async () => {
    const ownerUser = requireOk(parseUserId(randomUUID()));
    const ws = requireOk(
      await createWorkspaceWithGeneral(runtimeDb, {
        userId: ownerUser,
        slug: `rls-inst-${randomUUID().slice(0, 8)}`,
        name: "Direct RLS Instruction Race WS",
        displayName: "Owner",
      }),
    );
    const owner = await humanPrincipalFor(ownerUser, ws.workspaceId);
    const channel = requireOk(
      await withRlsTransaction(runtimeDb, owner, (tx) =>
        createChannelInTx(tx, owner, {
          slug: "rls-inst-race",
          name: "RLS Inst Race",
          purpose: "Test direct RLS insert lock",
          kind: "public_channel",
        }),
      ),
    );

    let archiveRan: (() => void) | undefined;
    let releaseArchive: (() => void) | undefined;
    const archiveReady = new Promise<void>((resolve) => {
      archiveRan = resolve;
    });
    const archiveTask = withRlsTransaction(runtimeDb, owner, async (tx) => {
      const archived = await archiveChannelInTx(
        tx,
        owner,
        channel.conversationId,
      );
      archiveRan?.();
      await new Promise<void>((resolve) => {
        releaseArchive = resolve;
      });
      return archived;
    });

    await archiveReady;
    let directInsertCompletedWhileArchiveOpen = false;
    const directInsertTask = withRlsTransaction<true, string>(
      runtimeDb,
      owner,
      async (tx) => {
        try {
          await tx.execute(
            sql`insert into public.channel_instruction_versions
              (workspace_id, conversation_id, version, body, author_participant_id)
              values (
                ${owner.workspaceId}::uuid,
                ${channel.conversationId}::uuid,
                1,
                'Direct RLS insert racing archive',
                ${owner.participantId}::uuid
              )`,
          );
          return { ok: true, value: true };
        } catch (error) {
          return {
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          };
        }
      },
    ).then((result) => {
      directInsertCompletedWhileArchiveOpen = true;
      return result;
    });

    const waitedOnLock = await waitForLockWaiter(
      admin,
      "channel_instruction_versions",
    );
    const completedBeforeCommit = directInsertCompletedWhileArchiveOpen;
    releaseArchive?.();

    const [archiveResult, directInsertResult] = await Promise.all([
      archiveTask,
      directInsertTask,
    ]);
    expect(archiveResult.ok).toBe(true);
    expect(waitedOnLock).toBe(true);
    expect(completedBeforeCommit).toBe(false);
    expect(directInsertResult.ok).toBe(false);
  });

  test("preserves channel instructions and messages for external contacts when author leaves shared channels", async () => {
    const ownerUser = requireOk(parseUserId(randomUUID()));
    const adminUser = requireOk(parseUserId(randomUUID()));
    const ws = requireOk(
      await createWorkspaceWithGeneral(runtimeDb, {
        userId: ownerUser,
        slug: `ext-hist-${randomUUID().slice(0, 8)}`,
        name: "External History WS",
        displayName: "Owner",
      }),
    );
    const owner = await humanPrincipalFor(ownerUser, ws.workspaceId);
    const inv = requireOk(
      await issueWorkspaceInvite(runtimeDb, owner, {
        role: "admin",
        expiresInHours: 24,
      }),
    );
    requireOk(
      await redeemWorkspaceInvite(runtimeDb, {
        userId: adminUser,
        rawToken: inv.rawToken,
        displayName: "Departing Admin",
      }),
    );
    const departingAdmin = await humanPrincipalFor(adminUser, ws.workspaceId);

    const guestPartId = randomUUID();
    const guestContactId = randomUUID();
    const guestCredId = randomUUID();
    const guestToken = `nech_ext_hist_${randomUUID()}`;
    await admin`insert into public.participants (id, workspace_id, kind, role, display_name)
      values (${guestPartId}::uuid, ${ws.workspaceId}::uuid, 'external_contact', 'contact', 'External Guest')`;
    await admin`insert into public.contacts (id, workspace_id, participant_id, external_identifier, scopes)
      values (${guestContactId}::uuid, ${ws.workspaceId}::uuid, ${guestPartId}::uuid, ${`ext-hist-${guestPartId.slice(0, 8)}@external.test`}, array['messages:read', 'messages:send'])`;
    await admin`insert into private.credentials (id, workspace_id, participant_id, contact_id, principal_kind, token_hash, scopes)
      values (${guestCredId}::uuid, ${ws.workspaceId}::uuid, ${guestPartId}::uuid, ${guestContactId}::uuid, 'external-contact', ${hashBearerToken(guestToken)}, array['messages:read', 'messages:send'])`;

    const channel = requireOk(
      await withRlsTransaction(runtimeDb, owner, (tx) =>
        createChannelInTx(tx, owner, {
          slug: "guest-room",
          name: "Guest Room",
          purpose: "External collaboration",
          kind: "private_channel",
        }),
      ),
    );
    requireOk(
      await withRlsTransaction(runtimeDb, owner, (tx) =>
        addConversationMemberInTx(tx, owner, {
          conversationId: channel.conversationId,
          participantId: departingAdmin.participantId,
        }),
      ),
    );
    requireOk(
      await withRlsTransaction(runtimeDb, owner, (tx) =>
        addConversationMemberInTx(tx, owner, {
          conversationId: channel.conversationId,
          participantId: requireOk(parseParticipantId(guestPartId)),
        }),
      ),
    );

    requireOk(
      await withRlsTransaction(runtimeDb, departingAdmin, (tx) =>
        publishChannelInstructionsInTx(tx, departingAdmin, {
          conversationId: channel.conversationId,
          body: "Keep guest instructions visible after author leaves.",
        }),
      ),
    );

    requireOk(
      await withRlsTransaction(runtimeDb, departingAdmin, (tx) =>
        leaveConversationInTx(tx, departingAdmin, channel.conversationId),
      ),
    );
    requireOk(
      await withRlsTransaction(runtimeDb, departingAdmin, (tx) =>
        leaveConversationInTx(tx, departingAdmin, ws.defaultConversationId),
      ),
    );

    const guestPrincipal = requireOk(
      await authenticateBearerToken(lookupStore, guestToken, ws.workspaceId),
    );
    const instructions = requireOk(
      await withRlsTransaction(runtimeDb, guestPrincipal, (tx) =>
        listChannelInstructionsInTx(tx, guestPrincipal, channel.conversationId),
      ),
    );
    expect(instructions.versions.length).toBe(1);
    expect(instructions.latest?.body).toBe(
      "Keep guest instructions visible after author leaves.",
    );
    expect(instructions.latest?.authorDisplayName).toBe("Workspace Admin");
  });

  test("[control:workspace-naming-parity] TypeScript parseWorkspaceNaming and PostgreSQL private.workspace_naming_rejection agree on corpus and seeded random inputs", async () => {
    const corpus: readonly {
      readonly slug?: string;
      readonly name?: string;
    }[] = [
      { slug: "alex", name: "Alex" },
      { slug: "slack-migration", name: "Slack Migration" },
      { slug: "scunthorpe", name: "Scunthorpe Essex" },
      { slug: "f-ag", name: "F AG" },
      { slug: "c-lit", name: "C Lit" },
      { slug: "  API-Create-1234  ", name: "  Created Via API  " },
      { slug: "api", name: "Valid Name" },
      { slug: "connect", name: "Valid Name" },
      { slug: "guest", name: "Valid Name" },
      { slug: "oauth", name: "Valid Name" },
      { slug: "well-known", name: "Valid Name" },
      { slug: "nech", name: "Valid Name" },
      { slug: "nech-support", name: "Valid Name" },
      { slug: "comonad", name: "Valid Name" },
      { slug: "slack", name: "Valid Name" },
      { slug: "open-ai", name: "Valid Name" },
      { slug: "fuck", name: "Valid Name" },
      { slug: "team-shit", name: "Valid Name" },
      { slug: "f-u-c-k", name: "Valid Name" },
      { slug: "a", name: "Valid Name" },
      { slug: "w", name: "Valid Name" },
      { slug: "a".repeat(64), name: "Valid Name" },
      { slug: "-alex", name: "Valid Name" },
      { slug: "alex-", name: "Valid Name" },
      { slug: "alex--team", name: "Valid Name" },
      { slug: "valid-slug", name: "Nech" },
      { slug: "valid-slug", name: "Nech Support" },
      { slug: "valid-slug", name: "Slack" },
      { slug: "valid-slug", name: "Open AI" },
      { slug: "valid-slug", name: "Fuck Corp" },
      { slug: "valid-slug", name: "F U C K" },
      { slug: "valid-slug", name: "Support Desk" },
      { slug: "valid-slug", name: "Straße Øresund Łódź İstanbul ıslak" },
      { slug: "valid-slug", name: "Slàck" },
      { slug: "valid-slug", name: "Sla\u0301ck" },
      { slug: "valid-slug", name: "Team 👨‍👩‍👧‍👦" },
      { slug: "valid-slug", name: "🏡".repeat(61) },
      { slug: "valid-slug", name: "🏡".repeat(120) },
      { slug: "valid-slug", name: "🏡".repeat(121) },
      { slug: "valid-slug", name: "" },
      { slug: "valid-slug", name: "   " },
      { slug: "valid-slug", name: "\u200D" },
      { slug: "valid-slug", name: "Acme\u0007Corp" },
      { slug: "valid-slug", name: "Acme\nCorp" },
      { slug: "valid-slug", name: "Acme\u200BCorp" },
      { slug: "valid-slug", name: "Acme\u202ECorp" },
      { slug: "valid-slug", name: "Acme\uFEFFCorp" },
    ];

    const seededInputs: { readonly slug?: string; readonly name?: string }[] = [
      ...corpus,
    ];
    let state = 0x51a7c0de;
    const nextRand = (): number => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state;
    };
    const slugPieces = [
      "al",
      "ex",
      "team",
      "slack",
      "api",
      "nech",
      "shit",
      "-",
      "99",
      "x",
    ];
    const namePieces = [
      "Alex",
      "Café",
      "Straße",
      "Slack",
      "Migration",
      "Nech",
      "Ops",
      " ",
      "🏡",
      "\u0007",
    ];
    for (let i = 0; i < 60; i += 1) {
      const slug = [0, 1, 2]
        .map(() => slugPieces[nextRand() % slugPieces.length])
        .join(nextRand() % 2 === 0 ? "-" : "");
      const name = [0, 1]
        .map(() => namePieces[nextRand() % namePieces.length])
        .join(" ");
      seededInputs.push({ slug, name });
    }

    for (const sample of seededInputs) {
      const tsResult = parseWorkspaceNaming(sample);
      const expected = tsResult.ok ? null : tsResult.rejection;
      const rows = await admin<{ rejection: string | null }[]>`
        select private.workspace_naming_rejection(
          ${sample.slug ?? null}::text,
          ${sample.name ?? null}::text
        ) as rejection
      `;
      expect(rows[0]?.rejection).toBe(expected);
    }
  });

  test("[control:workspace-rename-auth] [control:workspace-rename-races] [control:workspace-create-replay] enforces owner rename, write locks, changed-fields legacy edits, audit integrity, race safety, and post-rename create replay", async () => {
    const ownerUserId = requireOk(parseUserId(randomUUID()));
    const adminUserId = requireOk(parseUserId(randomUUID()));
    const otherUserId = requireOk(parseUserId(randomUUID()));
    const createKey = `k-replay-${randomUUID().slice(0, 8)}`;
    const originalSlug = `make-test-${randomUUID().slice(0, 6)}`;
    const newSlug = `alex-${randomUUID().slice(0, 6)}`;

    const ws = requireOk(
      await createWorkspaceWithGeneral(runtimeDb, {
        userId: ownerUserId,
        slug: originalSlug,
        name: "Make Test",
        displayName: "Owner",
        idempotencyKey: createKey,
      }),
    );
    const owner = await humanPrincipalFor(ownerUserId, ws.workspaceId);

    const adminInvite = requireOk(
      await issueWorkspaceInvite(runtimeDb, owner, {
        role: "admin",
        expiresInHours: 24,
      }),
    );
    requireOk(
      await redeemWorkspaceInvite(runtimeDb, {
        userId: adminUserId,
        rawToken: adminInvite.rawToken,
        displayName: "Workspace Admin",
      }),
    );
    const adminPrincipal = await humanPrincipalFor(adminUserId, ws.workspaceId);

    const adminDenied = await withRlsTransaction(
      runtimeDb,
      adminPrincipal,
      (tx) => renameWorkspaceInTx(tx, { slug: newSlug, name: "Alex" }),
    );
    expect(adminDenied.ok).toBe(false);
    if (!adminDenied.ok) expect(adminDenied.error._tag).toBe("Forbidden");

    const blockedRename = await withRlsTransaction(runtimeDb, owner, (tx) =>
      renameWorkspaceInTx(tx, { slug: "slack", name: "Alex" }),
    );
    expect(blockedRename.ok).toBe(false);
    if (!blockedRename.ok)
      expect(blockedRename.error._tag).toBe("InvalidInput");

    const renamed = requireOk(
      await withRlsTransaction(runtimeDb, owner, (tx) =>
        renameWorkspaceInTx(tx, { slug: newSlug, name: "Alex" }),
      ),
    );
    expect(renamed).toEqual({
      workspaceId: ws.workspaceId,
      workspaceSlug: newSlug,
      workspaceName: "Alex",
      unchanged: false,
    });

    const unchangedRetry = requireOk(
      await withRlsTransaction(runtimeDb, owner, (tx) =>
        renameWorkspaceInTx(tx, { slug: newSlug, name: "Alex" }),
      ),
    );
    expect(unchangedRetry.unchanged).toBe(true);

    const auditRows = await admin<
      { event_type: string; metadata: Record<string, unknown> }[]
    >`
      select event_type, metadata
        from public.audit_events
       where workspace_id = ${ws.workspaceId}
         and event_type = 'workspace.updated'
    `;
    expect(auditRows.length).toBe(1);
    expect(auditRows[0]?.metadata).toEqual({
      previous_slug: originalSlug,
      slug: newSlug,
      changed_fields: ["slug", "name"],
    });

    const claimedOldSlug = requireOk(
      await createWorkspaceWithGeneral(runtimeDb, {
        userId: otherUserId,
        slug: originalSlug,
        name: "Claimed By Other",
        displayName: "Other Owner",
      }),
    );
    expect(claimedOldSlug.workspaceSlug).toBe(originalSlug);

    const replayedAfterRename = requireOk(
      await createWorkspaceWithGeneral(runtimeDb, {
        userId: ownerUserId,
        slug: originalSlug,
        name: "Make Test",
        displayName: "Owner",
        idempotencyKey: createKey,
      }),
    );
    expect(replayedAfterRename.replayed).toBe(true);
    expect(replayedAfterRename.workspaceId).toBe(ws.workspaceId);
    expect(replayedAfterRename.workspaceSlug).toBe(newSlug);
    expect(replayedAfterRename.workspaceName).toBe("Alex");

    const raceSlug = `race-rn-${randomUUID().slice(0, 6)}`;
    const otherOwner = await humanPrincipalFor(
      otherUserId,
      claimedOldSlug.workspaceId,
    );
    const [raceA, raceB] = await Promise.all([
      withRlsTransaction(runtimeDb, owner, (tx) =>
        renameWorkspaceInTx(tx, { slug: raceSlug }),
      ),
      withRlsTransaction(runtimeDb, otherOwner, (tx) =>
        renameWorkspaceInTx(tx, { slug: raceSlug }),
      ),
    ]);
    expect([raceA, raceB].filter((item) => item.ok).length).toBe(1);
    expect(
      [raceA, raceB].filter(
        (item) => !item.ok && item.error._tag === "SlugConflict",
      ).length,
    ).toBe(1);

    const legacyWsId = requireOk(parseWorkspaceId(randomUUID()));
    const legacyOwnerUserId = requireOk(parseUserId(randomUUID()));
    const legacySlug = `leg--${randomUUID().slice(0, 6)}`;
    await admin`
      insert into public.workspaces (id, slug, name)
      values (${legacyWsId}, ${legacySlug}, 'Legacy Workspace')
    `;
    await admin`
      insert into public.participants (workspace_id, kind, role, user_id, display_name)
      values (${legacyWsId}, 'human', 'owner', ${legacyOwnerUserId}, 'Legacy Owner')
    `;
    const legacyOwner = await humanPrincipalFor(legacyOwnerUserId, legacyWsId);

    const legacyNameOnly = requireOk(
      await withRlsTransaction(runtimeDb, legacyOwner, (tx) =>
        renameWorkspaceInTx(tx, {
          slug: legacySlug,
          name: "Clean Display Name",
        }),
      ),
    );
    expect(legacyNameOnly).toEqual({
      workspaceId: legacyWsId,
      workspaceSlug: legacySlug,
      workspaceName: "Clean Display Name",
      unchanged: false,
    });

    await admin`
      update public.workspaces
         set deletion_scheduled_at = now(),
             deletion_due_at = now() + interval '7 days',
             deletion_requested_by_participant_id = ${legacyOwner.participantId}
       where id = ${legacyWsId}
    `;
    const lockedRename = await withRlsTransaction(
      runtimeDb,
      legacyOwner,
      (tx) => renameWorkspaceInTx(tx, { name: "Blocked By Deletion" }),
    );
    expect(lockedRename.ok).toBe(false);
    if (!lockedRename.ok) {
      expect(lockedRename.error._tag).toBe("QuotaExceeded");
    }
  });
});
