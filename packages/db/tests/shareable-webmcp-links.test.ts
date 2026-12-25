import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import {
  authenticateBearerToken,
  authenticateHumanJwt,
  hashBearerToken,
  parseArtefactId,
  parseArtefactVersionId,
  parseIdempotencyKey,
  parseMessageId,
  parseParticipantId,
  type MachinePrincipal,
  type ParticipantPrincipal,
  type ParticipantScope,
  type Result,
} from "@nech/auth";
import { sql } from "drizzle-orm";
import {
  EMPTY_REALTIME_OBJECT_IDS,
  approveContactInTx,
  blockContactInTx,
  createConnection,
  createInvitationInTx,
  createPgCredentialLookupStore,
  getApprovalInTx,
  getArtefact,
  issueCredential,
  listArtefacts,
  listConversationMessages,
  listInvitationsInTx,
  listThreadMessages,
  pollInbox,
  previewInvitation,
  publishArtefactVersion,
  redeemInvitation,
  requestApprovalInTx,
  revokeContactInTx,
  revokeInvitationInTx,
  rotateContactCredentialInTx,
  searchMessages,
  unblockContactInTx,
  verifyRealtimeAccess,
  withApprovalTransaction,
  withRlsTransaction,
} from "@nech/db";
import {
  first,
  fixture,
  hash,
  must,
  type Fixture,
} from "./b17-schema-counts.test";
import { createTestHumanJwtVerifier, signHumanTestJwt } from "./test-env";

const PARAMETER_HASH =
  "44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a";

async function createAgentPrincipal(
  f: Fixture,
  ownerPrincipal: ParticipantPrincipal,
  displayName: string,
  scopes: readonly ParticipantScope[],
  channelIds: readonly Fixture["conv"][] = [f.conv],
): Promise<{
  readonly principal: MachinePrincipal;
  readonly participantId: MachinePrincipal["participantId"];
}> {
  const created = must(
    await createConnection(f.db, ownerPrincipal, {
      participant: {
        mode: "create",
        displayName,
        participantKind: "agent",
      },
      transport: "mcp",
      provider: "claude",
      joinGeneral: false,
      channelIds: [...channelIds],
    }),
  );
  const issued = must(
    await issueCredential(f.db, ownerPrincipal, {
      connectionId: created.connectionId,
      scopes: [...scopes],
      expiresAt: null,
    }),
  );
  const authenticated = must(
    await authenticateBearerToken(
      createPgCredentialLookupStore(f.db),
      issued.rawToken,
      f.ws,
    ),
  );
  if (authenticated.kind !== "machine") {
    throw new Error("expected machine principal");
  }
  return {
    principal: authenticated,
    participantId: authenticated.participantId,
  };
}

async function createHumanMember(
  f: Fixture,
  displayName: string,
  role: "member" | "admin" = "member",
) {
  const userId = randomUUID();
  const participantId = must(parseParticipantId(randomUUID()));
  await f.admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name)
    values (${participantId}, ${f.ws}, 'human', ${role}, ${userId}, ${displayName})`;
  const principal = must(
    await authenticateHumanJwt(
      createTestHumanJwtVerifier(),
      createPgCredentialLookupStore(f.db),
      signHumanTestJwt(userId),
      f.ws,
    ),
  );
  return { participantId, principal };
}

test("[control:sl-atomic-topic] atomic topic and audit notice roll back completely on NB409 policy budget and missing messages:send", () =>
  fixture(async (f) => {
    const agent = await createAgentPrincipal(f, f.human, "Claude Helper", [
      "messages:read",
      "messages:send",
      "invitations:write",
    ]);

    const rawSecret = `nech_inv_atomic_${randomUUID()}`;
    const created = must(
      await f.run(
        (tx) =>
          createInvitationInTx(tx, {
            conversationId: f.conv,
            accessMode: "web_view",
            tokenHash: hashBearerToken(rawSecret),
            scopes: ["messages:read", "messages:send"],
            historyMode: "thread_only",
            selectedRootMessageIds: [],
            topic: "External review thread for Q4 architecture",
            requireApproval: true,
            credentialTtlSeconds: 7200,
            expiresInSeconds: 7200,
            note: "Q4 guest link",
          }),
        agent.principal,
      ),
    );

    const listed = must(
      await f.run((tx) => listInvitationsInTx(tx, new Date()), agent.principal),
    );
    expect(listed).toHaveLength(1);
    const inv = listed[0];
    expect(inv?.id).toBe(created.invitationId);
    expect(inv?.accessMode).toBe("web_view");
    expect(inv?.historyMode).toBe("thread_only");
    expect(inv?.pinnedThreadRootId).not.toBeNull();
    expect(inv?.createdByParticipantId).toBe(agent.participantId);
    expect(inv?.authorizedByParticipantId).toBe(f.owner);
    expect(inv?.hardExpiresAt).not.toBeNull();

    const pinnedRootId = must(
      parseMessageId(String(inv?.pinnedThreadRootId ?? "")),
    );
    const thread = must(
      await listThreadMessages(f.db, f.human, f.conv, pinnedRootId),
    );
    expect(thread.root.blocks).toEqual([
      { type: "text", text: "External review thread for Q4 architecture" },
    ]);
    expect(thread.replies).toHaveLength(1);
    const noticeText = JSON.stringify(thread.replies[0]?.blocks ?? []);
    expect(noticeText).toContain("Risky external Share Link created by");
    expect(noticeText).toContain("Claude Helper");
    expect(noticeText).toContain("Ada");
    expect(noticeText).not.toContain(rawSecret);

    const noMessageScopeAgent = await createAgentPrincipal(
      f,
      f.human,
      "No Write Scope Bot",
      ["messages:read", "invitations:write"],
    );
    const recoveryChannel = await f.channel();
    const beforeCounts = first(
      await f.admin<
        {
          readonly messages: number;
          readonly invitations: number;
          readonly outbox: number;
          readonly audits: number;
          readonly budgets: number;
          readonly last_sequence: number;
        }[]
      >`select
          (select count(*)::int from public.messages where workspace_id = ${f.ws} and conversation_id = ${f.conv}) as messages,
          (select count(*)::int from public.invitations where workspace_id = ${f.ws}) as invitations,
          (select count(*)::int from public.outbox_events where workspace_id = ${f.ws} and conversation_id = ${f.conv}) as outbox,
          (select count(*)::int from public.audit_events where workspace_id = ${f.ws} and event_type = 'invitation.created') as audits,
          (select count(*)::int from private.workflow_budgets where workspace_id = ${f.ws}) as budgets,
          (select last_sequence::int from public.conversations where id = ${f.conv}) as last_sequence`,
    );

    const deniedNoWrite = await f.run(
      (tx) =>
        createInvitationInTx(tx, {
          conversationId: f.conv,
          accessMode: "web_view",
          tokenHash: hash(),
          scopes: ["messages:read"],
          historyMode: "none",
          selectedRootMessageIds: [],
          requireApproval: true,
          credentialTtlSeconds: 3600,
          expiresInSeconds: 3600,
          note: null,
        }),
      noMessageScopeAgent.principal,
    );
    expect(deniedNoWrite).toMatchObject({
      ok: false,
      error: { _tag: "Forbidden", reason: "forbidden" },
    });

    await f.admin`insert into public.policies (
      workspace_id, scope, conversation_id, burst_per_minute, updated_by_participant_id
    ) values (${f.ws}, 'channel', ${f.conv}, 1, ${f.owner})`;

    const budgetAgent = await createAgentPrincipal(
      f,
      f.human,
      "Budget Bot",
      ["messages:read", "messages:send", "invitations:write"],
      [f.conv, recoveryChannel],
    );

    const committedAfterSavepoint = must(
      await withRlsTransaction(f.db, budgetAgent.principal, async (tx) => {
        const failed = await createInvitationInTx(tx, {
          conversationId: f.conv,
          accessMode: "web_view",
          tokenHash: hash(),
          scopes: ["messages:read", "messages:send"],
          historyMode: "thread_only",
          selectedRootMessageIds: [],
          topic: "Topic that must roll back when notice hits NB409",
          requireApproval: true,
          credentialTtlSeconds: 3600,
          expiresInSeconds: 3600,
          note: "Must not persist",
        });
        expect(failed).toMatchObject({
          ok: false,
          error: { _tag: "Conflict", reason: "throttled" },
        });
        const recoveryRows = await tx.execute(
          sql`select outcome, message_id from private.append_message_in_tx(
            ${recoveryChannel}::uuid, ${randomUUID()}, ${hash()},
            '[{"type":"text","text":"independent write after savepoint rollback"}]'::jsonb,
            null::uuid, false, '{}'::uuid[], null, null, null, null, null, null
          )`,
        );
        const recoveryRow = recoveryRows[0];
        if (
          typeof recoveryRow !== "object" ||
          recoveryRow === null ||
          Reflect.get(recoveryRow, "outcome") !== "ok"
        ) {
          throw new Error("expected independent recovery write to commit");
        }
        const okResult: Result<{ readonly recoveryMessageId: string }, never> =
          {
            ok: true,
            value: {
              recoveryMessageId: String(Reflect.get(recoveryRow, "message_id")),
            },
          };
        return okResult;
      }),
    );

    const recoveryFeed = must(
      await listConversationMessages(f.db, f.human, {
        conversationId: recoveryChannel,
        limit: 10,
      }),
    );
    expect(recoveryFeed.messages.map((m) => m.id)).toEqual([
      must(parseMessageId(committedAfterSavepoint.recoveryMessageId)),
    ]);

    const afterCounts = first(
      await f.admin<
        {
          readonly messages: number;
          readonly invitations: number;
          readonly outbox: number;
          readonly audits: number;
          readonly budgets: number;
          readonly last_sequence: number;
        }[]
      >`select
          (select count(*)::int from public.messages where workspace_id = ${f.ws} and conversation_id = ${f.conv}) as messages,
          (select count(*)::int from public.invitations where workspace_id = ${f.ws}) as invitations,
          (select count(*)::int from public.outbox_events where workspace_id = ${f.ws} and conversation_id = ${f.conv}) as outbox,
          (select count(*)::int from public.audit_events where workspace_id = ${f.ws} and event_type = 'invitation.created') as audits,
          (select count(*)::int from private.workflow_budgets where workspace_id = ${f.ws} and correlation_key <> ${committedAfterSavepoint.recoveryMessageId}::uuid) as budgets,
          (select last_sequence::int from public.conversations where id = ${f.conv}) as last_sequence`,
    );
    expect(afterCounts).toEqual(beforeCounts);
  }));

test("[control:sl-agent-mcp-db] agent share links isolate own web_view links, redeem/approve under owner authority, and lock on ownership change", () =>
  fixture(async (f) => {
    const channelOwner = await createHumanMember(f, "Bea");
    const nonManager = await createHumanMember(f, "Carl");
    const ownedChannel = await f.channel();
    await f.admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
      values (${f.ws}, ${ownedChannel}, ${channelOwner.participantId}, 'owner')`;

    const agentA = await createAgentPrincipal(
      f,
      channelOwner.principal,
      "Agent Alpha",
      ["messages:read", "messages:send", "invitations:write"],
      [ownedChannel],
    );
    const agentB = await createAgentPrincipal(
      f,
      channelOwner.principal,
      "Agent Beta",
      ["messages:read", "messages:send", "invitations:write"],
      [ownedChannel],
    );

    const humanApiInv = must(
      await f.run(
        (tx) =>
          createInvitationInTx(tx, {
            conversationId: ownedChannel,
            accessMode: "api",
            tokenHash: hash(),
            scopes: ["messages:read"],
            historyMode: "none",
            selectedRootMessageIds: [],
            requireApproval: true,
            credentialTtlSeconds: null,
            expiresInSeconds: 3600,
            note: "Human API invite",
          }),
        channelOwner.principal,
      ),
    );
    const humanWebViewInv = must(
      await f.run(
        (tx) =>
          createInvitationInTx(tx, {
            conversationId: ownedChannel,
            accessMode: "web_view",
            tokenHash: hash(),
            scopes: ["messages:read"],
            historyMode: "none",
            selectedRootMessageIds: [],
            requireApproval: true,
            credentialTtlSeconds: 7200,
            expiresInSeconds: 7200,
            note: "Human web view invite",
          }),
        channelOwner.principal,
      ),
    );

    expect(
      await f.run(
        (tx) =>
          createInvitationInTx(tx, {
            conversationId: ownedChannel,
            accessMode: "web_view",
            tokenHash: hash(),
            scopes: ["messages:read"],
            historyMode: "none",
            selectedRootMessageIds: [],
            requireApproval: false,
            credentialTtlSeconds: 3600,
            expiresInSeconds: 3600,
            note: null,
          }),
        agentA.principal,
      ),
    ).toMatchObject({
      ok: false,
      error: { _tag: "Forbidden", reason: "agent_approval_required" },
    });

    expect(
      await f.run(
        (tx) =>
          createInvitationInTx(tx, {
            conversationId: ownedChannel,
            accessMode: "api",
            tokenHash: hash(),
            scopes: ["messages:read"],
            historyMode: "none",
            selectedRootMessageIds: [],
            requireApproval: true,
            credentialTtlSeconds: 3600,
            expiresInSeconds: 3600,
            note: null,
          }),
        agentA.principal,
      ),
    ).toMatchObject({
      ok: false,
      error: { _tag: "Forbidden", reason: "forbidden" },
    });

    expect(
      await f.run(
        (tx) =>
          createInvitationInTx(tx, {
            conversationId: ownedChannel,
            accessMode: "web_view",
            tokenHash: hash(),
            scopes: ["messages:read"],
            historyMode: "authorised",
            selectedRootMessageIds: [],
            requireApproval: true,
            credentialTtlSeconds: 3600,
            expiresInSeconds: 3600,
            note: null,
          }),
        agentA.principal,
      ),
    ).toMatchObject({
      ok: false,
      error: { _tag: "InvalidInput", reason: "invalid_input" },
    });

    const tokenA = hash();
    const invA = must(
      await f.run(
        (tx) =>
          createInvitationInTx(tx, {
            conversationId: ownedChannel,
            accessMode: "web_view",
            tokenHash: tokenA,
            scopes: ["messages:read", "messages:send"],
            historyMode: "thread_only",
            selectedRootMessageIds: [],
            topic: "Alpha partner thread",
            requireApproval: true,
            credentialTtlSeconds: 7200,
            expiresInSeconds: 7200,
            note: "Alpha link",
          }),
        agentA.principal,
      ),
    );
    const invB = must(
      await f.run(
        (tx) =>
          createInvitationInTx(tx, {
            conversationId: ownedChannel,
            accessMode: "web_view",
            tokenHash: hash(),
            scopes: ["messages:read"],
            historyMode: "none",
            selectedRootMessageIds: [],
            requireApproval: true,
            credentialTtlSeconds: 7200,
            expiresInSeconds: 7200,
            note: "Beta link",
          }),
        agentB.principal,
      ),
    );

    const listA = must(
      await f.run(
        (tx) => listInvitationsInTx(tx, new Date()),
        agentA.principal,
      ),
    );
    expect(listA.map((row) => row.id)).toEqual([invA.invitationId]);

    expect(
      await f.run(
        (tx) => revokeInvitationInTx(tx, humanApiInv.invitationId),
        agentA.principal,
      ),
    ).toMatchObject({ ok: false, error: { _tag: "Forbidden" } });
    expect(
      await f.run(
        (tx) => revokeInvitationInTx(tx, humanWebViewInv.invitationId),
        agentA.principal,
      ),
    ).toMatchObject({ ok: false, error: { _tag: "Forbidden" } });
    expect(
      await f.run(
        (tx) => revokeInvitationInTx(tx, invB.invitationId),
        agentA.principal,
      ),
    ).toMatchObject({ ok: false, error: { _tag: "Forbidden" } });

    const manifest = must(await previewInvitation(f.db, tokenA));
    expect(manifest.accessMode).toBe("web_view");
    expect(manifest.grant.historyMode).toBe("thread_only");
    expect(manifest.pinnedThreadRootId).not.toBeNull();
    expect(manifest.hardExpiresAt).not.toBeNull();

    const guestToken = `nech_ext_${randomUUID()}`;
    const redeemedRes = await redeemInvitation(f.db, {
      tokenHash: tokenA,
      idempotencyKey: randomUUID(),
      payloadHash: hash(),
      displayName: "Partner Guest",
      handle: "partner-guest",
      externalIdentifier: "guest@partner.example",
      description: null,
      domain: null,
      domainChallenge: null,
      credentialTokenHash: hashBearerToken(guestToken),
      credentialTokenHint: "g123",
    });
    if (!redeemedRes.ok) {
      throw new Error(JSON.stringify(redeemedRes.error));
    }
    const redeemed = redeemedRes.value;
    expect(redeemed.status).toBe("redeemed");
    if (redeemed.status !== "redeemed") throw new Error("expected redeemed");
    expect(redeemed.contact.status).toBe("pending_approval");
    expect(redeemed.contact.accessMode).toBe("web_view");
    expect(redeemed.contact.hardExpiresAt).not.toBeNull();

    must(
      await f.run(
        (tx) => approveContactInTx(tx, redeemed.contact.id),
        channelOwner.principal,
      ),
    );

    const tokenA2 = hash();
    const invA2 = must(
      await f.run(
        (tx) =>
          createInvitationInTx(tx, {
            conversationId: ownedChannel,
            accessMode: "web_view",
            tokenHash: tokenA2,
            scopes: ["messages:read"],
            historyMode: "none",
            selectedRootMessageIds: [],
            requireApproval: true,
            credentialTtlSeconds: 7200,
            expiresInSeconds: 7200,
            note: "Link revoked by ownership transfer",
          }),
        agentA.principal,
      ),
    );
    expect(await previewInvitation(f.db, tokenA2)).toMatchObject({ ok: true });

    await f.admin`update public.participants
      set owner_participant_id = ${nonManager.participantId}
      where workspace_id = ${f.ws} and id = ${agentA.participantId}`;

    expect(await previewInvitation(f.db, tokenA2)).toMatchObject({
      ok: false,
      error: { _tag: "InviteUnavailable", reason: "unavailable" },
    });
    expect(
      await redeemInvitation(f.db, {
        tokenHash: tokenA2,
        idempotencyKey: randomUUID(),
        payloadHash: hash(),
        displayName: "Blocked Guest",
        handle: "blocked-guest",
        externalIdentifier: "blocked@partner.example",
        description: null,
        domain: null,
        domainChallenge: null,
        credentialTokenHash: hash(),
        credentialTokenHint: "b123",
      }),
    ).toMatchObject({
      ok: false,
      error: { _tag: "InviteUnavailable", reason: "unavailable" },
    });
    expect(
      must(
        await f.run(
          (tx) => listInvitationsInTx(tx, new Date()),
          agentA.principal,
        ),
      ),
    ).toEqual([]);
    expect(
      await f.run(
        (tx) => revokeInvitationInTx(tx, invA2.invitationId),
        agentA.principal,
      ),
    ).toMatchObject({ ok: false, error: { _tag: "Forbidden" } });

    const secondOwner = await createHumanMember(f, "Second Owner");
    await f.admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
      values (${f.ws}, ${ownedChannel}, ${secondOwner.participantId}, 'owner')`;

    const lockHeld = Promise.withResolvers<void>();
    let sawBlockedCreate = false;
    const transferTx = f.admin.begin(async (tx) => {
      await tx`select private.lock_agent_access(${f.ws}, ${agentB.participantId})`;
      await tx`select id from public.participants where workspace_id = ${f.ws} and id = ${agentB.participantId} for update`;
      lockHeld.resolve();
      const deadline = performance.now() + 2000;
      while (!sawBlockedCreate && performance.now() < deadline) {
        const [blocked] = await tx<
          { readonly waiting: boolean }[]
        >`select exists(
            select 1
              from pg_locks
             where locktype = 'transactionid'
               and not granted
               and pg_backend_pid() = any(pg_blocking_pids(pid))
          ) as waiting`;
        sawBlockedCreate = blocked?.waiting === true;
      }
      await tx`update public.participants
        set owner_participant_id = ${secondOwner.participantId}
        where workspace_id = ${f.ws} and id = ${agentB.participantId}`;
    });
    await lockHeld.promise;

    const racedCreate = f.run(
      (tx) =>
        createInvitationInTx(tx, {
          conversationId: ownedChannel,
          accessMode: "web_view",
          tokenHash: hash(),
          scopes: ["messages:read", "messages:send"],
          historyMode: "none",
          selectedRootMessageIds: [],
          requireApproval: true,
          credentialTtlSeconds: 7200,
          expiresInSeconds: 7200,
          note: "Must reject owner changed after lock preview",
        }),
      agentB.principal,
    );

    await transferTx;
    expect(sawBlockedCreate).toBe(true);
    expect(await racedCreate).toMatchObject({
      ok: false,
      error: { _tag: "Forbidden", reason: "forbidden" },
    });
  }));

test("[control:sl-thread-only-db] thread_only isolates messages, ordinary replies, writes, artefacts, approvals, search, inbox, and realtime to pinned_thread_root_id", () =>
  fixture(async (f) => {
    const otherRoot = await f.post();
    const pinnedRoot = await f.post();
    const pinnedReplyBefore = await f.post(pinnedRoot.id);
    const otherReply = await f.post(otherRoot.id);

    const pinnedArtefact = must(
      await publishArtefactVersion(f.db, f.human, {
        artefactId: must(parseArtefactId(randomUUID())),
        versionId: must(parseArtefactVersionId(randomUUID())),
        isNewArtefact: true,
        conversationId: f.conv,
        requestId: null,
        sourceMessageId: pinnedReplyBefore.id,
        title: "Pinned Spec",
        description: null,
        filename: "pinned.txt",
        declaredMimeType: "text/plain",
        detectedMimeType: "text/plain",
        sizeBytes: 12,
        sha256: "a".repeat(64),
        idempotencyKey: must(parseIdempotencyKey(randomUUID())),
      }),
    );
    const otherArtefact = must(
      await publishArtefactVersion(f.db, f.human, {
        artefactId: must(parseArtefactId(randomUUID())),
        versionId: must(parseArtefactVersionId(randomUUID())),
        isNewArtefact: true,
        conversationId: f.conv,
        requestId: null,
        sourceMessageId: otherRoot.id,
        title: "Other Spec",
        description: null,
        filename: "other.txt",
        declaredMimeType: "text/plain",
        detectedMimeType: "text/plain",
        sizeBytes: 12,
        sha256: "b".repeat(64),
        idempotencyKey: must(parseIdempotencyKey(randomUUID())),
      }),
    );
    const unattachedArtefact = must(
      await publishArtefactVersion(f.db, f.human, {
        artefactId: must(parseArtefactId(randomUUID())),
        versionId: must(parseArtefactVersionId(randomUUID())),
        isNewArtefact: true,
        conversationId: f.conv,
        requestId: null,
        sourceMessageId: null,
        title: "Channel Unattached Spec",
        description: null,
        filename: "unattached.txt",
        declaredMimeType: "text/plain",
        detectedMimeType: "text/plain",
        sizeBytes: 12,
        sha256: "c".repeat(64),
        idempotencyKey: must(parseIdempotencyKey(randomUUID())),
      }),
    );

    const tokenHash = hash();
    must(
      await f.run((tx) =>
        createInvitationInTx(tx, {
          conversationId: f.conv,
          accessMode: "web_view",
          tokenHash,
          scopes: [
            "messages:read",
            "messages:send",
            "artefacts:read",
            "artefacts:write",
          ],
          historyMode: "thread_only",
          selectedRootMessageIds: [],
          pinnedThreadRootId: pinnedRoot.id,
          requireApproval: true,
          credentialTtlSeconds: 7200,
          expiresInSeconds: 7200,
          note: "Thread-only approval test",
        }),
      ),
    );
    const rawGuestToken = `nech_ext_${randomUUID()}`;
    const redeemedRes = await redeemInvitation(f.db, {
      tokenHash,
      idempotencyKey: randomUUID(),
      payloadHash: hash(),
      displayName: "Scoped Guest",
      handle: "scoped-guest",
      externalIdentifier: "scoped@partner.example",
      description: null,
      domain: null,
      domainChallenge: null,
      credentialTokenHash: hashBearerToken(rawGuestToken),
      credentialTokenHint: "sc01",
    });
    if (!redeemedRes.ok) {
      throw new Error(JSON.stringify(redeemedRes.error));
    }
    const redeemed = redeemedRes.value;
    if (redeemed.status !== "redeemed") throw new Error("expected redeemed");
    must(await f.run((tx) => approveContactInTx(tx, redeemed.contact.id)));

    const guest = must(
      await authenticateBearerToken(
        createPgCredentialLookupStore(f.db),
        rawGuestToken,
        f.ws,
      ),
    );

    const pinnedReplyAfter = await f.post(pinnedRoot.id);
    const futureRoot = await f.post();
    const futureReply = await f.post(futureRoot.id);

    const requester = await createHumanMember(f, "Approval Requester");
    await f.admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role)
      values (${f.ws}, ${f.conv}, ${requester.participantId}, 'member')`;
    const channelApproval = must(
      await withApprovalTransaction(f.db, requester.principal, (tx) =>
        requestApprovalInTx(tx, {
          action: "publish",
          parameters: {},
          parametersSha256: PARAMETER_HASH,
          conversationId: f.conv,
          requiredApproverParticipantId: f.owner,
          reason: "Unrelated root approval",
          consequences: "Outside pinned thread",
          idempotencyKey: randomUUID(),
          expiresInSeconds: null,
        }),
      ),
    );

    const feed = must(
      await listConversationMessages(f.db, guest, {
        conversationId: f.conv,
        limit: 50,
      }),
    );
    expect(feed.messages.map((m) => m.id)).toEqual([pinnedRoot.id]);

    const thread = must(
      await listThreadMessages(f.db, guest, f.conv, pinnedRoot.id),
    );
    expect(thread.root.id).toBe(pinnedRoot.id);
    expect(thread.replies.map((r) => r.id)).toEqual([
      pinnedReplyBefore.id,
      pinnedReplyAfter.id,
    ]);

    expect(
      await listThreadMessages(f.db, guest, f.conv, otherRoot.id),
    ).toMatchObject({ ok: false, error: { _tag: "MessageUnavailable" } });
    expect(
      await listThreadMessages(f.db, guest, f.conv, futureRoot.id),
    ).toMatchObject({ ok: false, error: { _tag: "MessageUnavailable" } });

    const blockedRootWrite = await f.tenant(
      async (tx) =>
        first(
          await tx<
            { outcome: string }[]
          >`select outcome from private.append_message_in_tx(
            ${f.conv}::uuid, ${randomUUID()}, ${hash()}, '[{"type":"text","text":"root escape"}]'::jsonb,
            null::uuid, false, '{}'::uuid[], null, null, null, null, null, null
          )`,
        ).outcome,
      guest,
    );
    expect(blockedRootWrite).toBe("forbidden_membership");

    const blockedOtherReply = await f.tenant(
      async (tx) =>
        first(
          await tx<
            { outcome: string }[]
          >`select outcome from private.append_message_in_tx(
            ${f.conv}::uuid, ${randomUUID()}, ${hash()}, '[{"type":"text","text":"other escape"}]'::jsonb,
            ${futureRoot.id}::uuid, false, '{}'::uuid[], null, null, null, null, null, null
          )`,
        ).outcome,
      guest,
    );
    expect(blockedOtherReply).toBe("forbidden_membership");

    const allowedPinnedReply = await f.tenant(
      async (tx) =>
        first(
          await tx<
            { outcome: string; message_id: string | null }[]
          >`select outcome, message_id from private.append_message_in_tx(
            ${f.conv}::uuid, ${randomUUID()}, ${hash()}, '[{"type":"text","text":"guest reply inside pinned thread"}]'::jsonb,
            ${pinnedRoot.id}::uuid, false, '{}'::uuid[], null, null, null, null, null, null
          )`,
        ),
      guest,
    );
    expect(allowedPinnedReply.outcome).toBe("ok");
    const guestReplyId = must(
      parseMessageId(String(allowedPinnedReply.message_id ?? "")),
    );

    const visibleArtefacts = must(
      await listArtefacts(f.db, guest, {
        conversationId: f.conv,
        includeRevoked: false,
        limit: 20,
      }),
    );
    expect(visibleArtefacts.artefacts.map((item) => item.id)).toEqual([
      pinnedArtefact.artefact.id,
    ]);
    expect(
      await getArtefact(f.db, guest, otherArtefact.artefact.id),
    ).toMatchObject({ ok: false, error: { _tag: "ArtefactUnavailable" } });
    expect(
      await getArtefact(f.db, guest, unattachedArtefact.artefact.id),
    ).toMatchObject({ ok: false, error: { _tag: "ArtefactUnavailable" } });

    expect(
      await withApprovalTransaction(f.db, guest, (tx) =>
        getApprovalInTx(tx, { approvalId: channelApproval.approvalId }),
      ),
    ).toMatchObject({ ok: false, error: { _tag: "ApprovalUnavailable" } });

    const hits = must(
      await searchMessages(f.db, guest, {
        query: "guest",
        conversationId: f.conv,
        limit: 20,
      }),
    );
    expect(hits.hits.map((h) => h.messageId)).toEqual([guestReplyId]);

    const inbox = must(
      await pollInbox(f.db, guest, {
        afterCursor: 0n,
        limit: 20,
        unreadOnly: false,
      }),
    );
    expect(inbox.items.map((item) => item.message.id)).toEqual([
      pinnedReplyAfter.id,
    ]);

    const realtime = must(
      await verifyRealtimeAccess(f.db, guest, [f.conv], {
        ...EMPTY_REALTIME_OBJECT_IDS,
        messageIds: [
          otherRoot.id,
          otherReply.id,
          pinnedRoot.id,
          pinnedReplyBefore.id,
          pinnedReplyAfter.id,
          guestReplyId,
          futureRoot.id,
          futureReply.id,
        ],
        artefactIds: [
          pinnedArtefact.artefact.id,
          otherArtefact.artefact.id,
          unattachedArtefact.artefact.id,
        ],
        approvalIds: [channelApproval.approvalId],
      }),
    );
    expect([...realtime.visible.messageIds].sort()).toEqual(
      [
        pinnedRoot.id,
        pinnedReplyBefore.id,
        pinnedReplyAfter.id,
        guestReplyId,
      ].sort(),
    );
    expect(realtime.visible.artefactIds).toEqual([pinnedArtefact.artefact.id]);
    expect(realtime.visible.approvalIds).toEqual([]);
  }));

test("[control:sl-channel-owner-revoke-db] channel owners revoke contacts on owned channels while block/unblock stay admin-only and hard_expires_at caps rotation", () =>
  fixture(async (f) => {
    const channelOwner = await createHumanMember(f, "Owner Member");
    const foreignOwner = await createHumanMember(f, "Foreign Owner");
    const chOwned = await f.channel();
    const chForeign = await f.channel();
    await f.admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
      (${f.ws}, ${chOwned}, ${channelOwner.participantId}, 'owner'),
      (${f.ws}, ${chForeign}, ${foreignOwner.participantId}, 'owner')`;

    const ownedContact = await f.joinContact({
      conversationId: chOwned,
      accessMode: "web_view",
      credentialTtlSeconds: 7200,
      expiresInSeconds: 7200,
      requireApproval: false,
    });
    const foreignContact = await f.joinContact({
      conversationId: chForeign,
      accessMode: "web_view",
      credentialTtlSeconds: 7200,
      expiresInSeconds: 7200,
      requireApproval: false,
    });

    expect(
      await f.run(
        (tx) => blockContactInTx(tx, ownedContact.id, "try block"),
        channelOwner.principal,
      ),
    ).toMatchObject({ ok: false, error: { _tag: "Forbidden" } });

    must(await f.run((tx) => blockContactInTx(tx, ownedContact.id, "admin")));
    expect(
      await f.run(
        (tx) => unblockContactInTx(tx, ownedContact.id),
        channelOwner.principal,
      ),
    ).toMatchObject({ ok: false, error: { _tag: "Forbidden" } });
    must(await f.run((tx) => unblockContactInTx(tx, ownedContact.id)));

    const [hardRow] = await f.admin<
      { readonly hard_expires_at: Date }[]
    >`select hard_expires_at from public.contacts where id = ${ownedContact.id}`;
    const hardExpiresAt = hardRow?.hard_expires_at;
    expect(hardExpiresAt).toBeInstanceOf(Date);

    const rotated = must(
      await f.run(
        (tx) =>
          rotateContactCredentialInTx(tx, ownedContact.id, hash(), "r001"),
        channelOwner.principal,
      ),
    );
    if (hardExpiresAt === undefined || rotated.credentialExpiresAt === null) {
      throw new Error("expected hardExpiresAt and rotated credentialExpiresAt");
    }
    expect(rotated.credentialExpiresAt.getTime()).toBeLessThanOrEqual(
      hardExpiresAt.getTime(),
    );

    expect(
      await f.run(
        (tx) => revokeContactInTx(tx, foreignContact.id, "wrong channel"),
        channelOwner.principal,
      ),
    ).toMatchObject({ ok: false, error: { _tag: "Forbidden" } });

    expect(
      must(
        await f.run(
          (tx) => revokeContactInTx(tx, ownedContact.id, "done"),
          channelOwner.principal,
        ),
      ),
    ).toBe("revoked");

    await f.admin.begin(async (tx) => {
      await tx`set local session_replication_role = 'replica'`;
      await tx`update public.contacts
        set hard_expires_at = now() - interval '5 minutes'
        where workspace_id = ${f.ws} and id = ${foreignContact.id}`;
    });

    expect(
      await f.run(
        (tx) =>
          rotateContactCredentialInTx(tx, foreignContact.id, hash(), "r002"),
        foreignOwner.principal,
      ),
    ).toMatchObject({
      ok: false,
      error: { _tag: "Conflict", reason: "hard_expired" },
    });

    const raceContact = await f.joinContact({
      conversationId: chOwned,
      accessMode: "web_view",
      credentialTtlSeconds: 7200,
      expiresInSeconds: 7200,
      requireApproval: false,
    });
    const [raceHandleRow] = await f.admin<
      { readonly handle: string }[]
    >`select handle from public.participants where id = ${raceContact.participantId}`;
    const raceHandle = raceHandleRow?.handle ?? "support-bot";
    const noticeMentionAgent = await createAgentPrincipal(
      f,
      channelOwner.principal,
      `Bot @${raceHandle}`,
      ["messages:read", "messages:send", "invitations:write"],
      [chOwned],
    );
    const hundredHandleTopic = Array.from(
      { length: 100 },
      (_, idx) => `@m${String(idx).padStart(2, "0")}`,
    ).join(" ");

    const { promise: contactLockReady, resolve: contactLockHeld } =
      Promise.withResolvers<void>();
    const { promise: allowContactUnlock, resolve: releaseContactLock } =
      Promise.withResolvers<void>();
    let blockedBeforeConversationLock = false;

    const holderTx = f.admin.begin(async (tx) => {
      await tx`select 1 from public.contacts where id = ${raceContact.id} for update`;
      contactLockHeld();
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        const waiters = await tx<{ readonly waiting: boolean }[]>`
          select exists (
            select 1
              from pg_locks
             where locktype = 'transactionid'
               and not granted
               and pg_backend_pid() = any(pg_blocking_pids(pid))
          ) as waiting`;
        if (waiters[0]?.waiting === true) {
          await tx`select 1 from public.conversations where id = ${chOwned} for update nowait`;
          blockedBeforeConversationLock = true;
          break;
        }
        await Bun.sleep(15);
      }
      await allowContactUnlock;
    });

    await contactLockReady;
    const noticeCreatePromise = f.run(
      (tx) =>
        createInvitationInTx(tx, {
          conversationId: chOwned,
          accessMode: "web_view",
          tokenHash: hash(),
          scopes: ["messages:read", "messages:send"],
          historyMode: "thread_only",
          selectedRootMessageIds: [],
          topic: hundredHandleTopic,
          requireApproval: true,
          credentialTtlSeconds: 7200,
          expiresInSeconds: 7200,
          note: "100-handle topic + notice mention lock-order check",
        }),
      noticeMentionAgent.principal,
    );
    const waitDeadline = Date.now() + 5000;
    while (!blockedBeforeConversationLock && Date.now() < waitDeadline) {
      await Bun.sleep(15);
    }
    releaseContactLock();
    const [noticeCreateRes] = await Promise.all([
      noticeCreatePromise,
      holderTx,
    ]);
    expect(blockedBeforeConversationLock).toBe(true);
    expect(noticeCreateRes.ok).toBe(true);

    const [raceInviteRes, raceRevokeRes] = await Promise.all([
      f.run(
        (tx) =>
          createInvitationInTx(tx, {
            conversationId: chOwned,
            accessMode: "web_view",
            tokenHash: hash(),
            scopes: ["messages:read", "messages:send"],
            historyMode: "thread_only",
            selectedRootMessageIds: [],
            topic: hundredHandleTopic,
            requireApproval: true,
            credentialTtlSeconds: 7200,
            expiresInSeconds: 7200,
            note: "Mention lock-order race",
          }),
        noticeMentionAgent.principal,
      ),
      f.run(
        (tx) => revokeContactInTx(tx, raceContact.id, "concurrent revoke"),
        channelOwner.principal,
      ),
    ]);
    expect(raceInviteRes.ok).toBe(true);
    expect(raceRevokeRes).toEqual({ ok: true, value: "revoked" });
  }));

test("workspace deletion finalizes cleanly when thread_only invitations and contacts pin messages", () =>
  fixture(async (f) => {
    const pinnedRoot = await f.post();
    const redeemed = await f.joinContact({
      conversationId: f.conv,
      accessMode: "web_view",
      historyMode: "thread_only",
      pinnedThreadRootId: pinnedRoot.id,
      credentialTtlSeconds: 7200,
      expiresInSeconds: 7200,
      requireApproval: false,
    });
    expect(redeemed.id).toBeTruthy();

    const pendingRoot = await f.post();
    must(
      await f.run((tx) =>
        createInvitationInTx(tx, {
          conversationId: f.conv,
          accessMode: "web_view",
          tokenHash: hash(),
          scopes: ["messages:read", "messages:send"],
          historyMode: "thread_only",
          pinnedThreadRootId: pendingRoot.id,
          selectedRootMessageIds: [],
          requireApproval: true,
          credentialTtlSeconds: 7200,
          expiresInSeconds: 7200,
          note: "Pending pinned link",
        }),
      ),
    );

    expect(
      first(
        await f.tenant(
          (tx) =>
            tx<
              { readonly outcome: string }[]
            >`select outcome from private.request_workspace_deletion_in_tx()`,
        ),
      ).outcome,
    ).toBe("scheduled");

    await f.admin`update public.workspaces
      set deletion_scheduled_at = now() - interval '8 days',
          deletion_due_at = now() - interval '1 day'
      where id = ${f.ws}`;

    expect(
      first(
        await f.worker(
          "",
          (tx) =>
            tx<
              { readonly outcome: string }[]
            >`select outcome from private.mark_workspace_storage_purged_in_tx(${f.ws})`,
        ),
      ).outcome,
    ).toBe("marked");

    const finalized = first(
      await f.worker(
        "",
        (tx) =>
          tx<
            { readonly outcome: string; readonly deleted_rows: string | null }[]
          >`select outcome, deleted_rows::text from private.finalize_workspace_deletion_in_tx(${f.ws})`,
      ),
    );
    expect(finalized.outcome).toBe("finalized");
    expect(Number(finalized.deleted_rows)).toBeGreaterThan(0);
  }));
