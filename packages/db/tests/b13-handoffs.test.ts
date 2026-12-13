import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  authenticateBearerToken,
  authenticateHumanJwt,
  authorizeWorkerArtefactScan,
  authorizeWorkerHandoffExport,
  computeSha256Hex,
  generateArtefactId,
  generateArtefactVersionId,
  hashBearerToken,
  parseConversationId,
  parseHandoffExportId,
  parseIdempotencyKey,
  parseParticipantId,
  parseWorkspaceId,
  type ConversationId,
  type HumanPrincipal,
  type MachinePrincipal,
} from "@nech/auth";
import postgres from "postgres";
import {
  adminCancelHandoff,
  appendMessage,
  archiveChannelInTx,
  claimArtefactScan,
  claimHandoffExport,
  completeArtefactScan,
  completeHandoffExport,
  createPgArtefactScanLookupStore,
  createPgCredentialLookupStore,
  createPgHandoffExportLookupStore,
  createRealtimeListener,
  createRlsDb,
  deleteMessage,
  editMessage,
  getArtefact,
  getHandoff,
  getHandoffExport,
  listArtefacts,
  listDueHandoffExportsForWorker,
  listHandoffs,
  listMessageRevisions,
  loadHandoffExportContext,
  parseRealtimeNotification,
  publishArtefactVersion,
  requestHandoffExport,
  resolveArtefactDownload,
  revokeArtefact,
  transitionHandoff,
  createHandoff,
  withRlsTransaction,
  type RealtimeNotification,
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

function must<T>(
  result:
    | { readonly ok: true; readonly value: T }
    | { readonly ok: false; readonly error: string },
): T {
  if (!result.ok) throw new Error(result.error);
  return result.value;
}

describe("B13 PostgreSQL Handoffs RPCs, dual-party checks, access_lost redaction, requester-scoped ZIP exports, message artefact_ref attachments, M4 NOTIFY, and zero-deadlock stress", () => {
  let admin: postgres.Sql;
  let rlsDb: RlsDb;
  let workerDb: RlsDb;
  let lookupStore: ReturnType<typeof createPgCredentialLookupStore>;
  let exportLookup: ReturnType<typeof createPgHandoffExportLookupStore>;
  let scanLookup: ReturnType<typeof createPgArtefactScanLookupStore>;

  const wsAId = must(parseWorkspaceId(randomUUID()));
  const wsBId = must(parseWorkspaceId(randomUUID()));
  const ownerUserId = randomUUID();
  const recipientUserId = randomUUID();
  const thirdMemberUserId = randomUUID();
  const outsiderUserId = randomUUID();

  const ownerPartId = must(parseParticipantId(randomUUID()));
  const recipientPartId = must(parseParticipantId(randomUUID()));
  const thirdMemberPartId = must(parseParticipantId(randomUUID()));
  const outsiderPartId = must(parseParticipantId(randomUUID()));
  const noMsgScopePartId = must(parseParticipantId(randomUUID()));
  const noMsgConnId = randomUUID();
  const noMsgCredId = randomUUID();
  const noMsgToken = `nech_pat_b13_nomsg_${randomBytes(16).toString("hex")}`;

  const returnConvId = must(parseConversationId(randomUUID()));
  const privateSrcConvId = must(parseConversationId(randomUUID()));
  const archivedSrcConvId = must(parseConversationId(randomUUID()));
  const foreignConvId = must(parseConversationId(randomUUID()));

  let owner: HumanPrincipal;
  let recipient: HumanPrincipal;
  let thirdMember: HumanPrincipal;
  let noMsgScopeAgent: MachinePrincipal;

  async function seedCleanArtefact(
    caller: HumanPrincipal,
    conversationId: ConversationId,
    filename: string,
    bodyText: string,
  ) {
    const bytes = Buffer.from(bodyText, "utf8");
    const sha256 = computeSha256Hex(bytes);
    const artId = generateArtefactId();
    const verId = generateArtefactVersionId();
    const pub = await publishArtefactVersion(rlsDb, caller, {
      conversationId,
      artefactId: artId,
      versionId: verId,
      isNewArtefact: true,
      requestId: null,
      sourceMessageId: null,
      title: `Title ${filename}`,
      description: null,
      filename,
      declaredMimeType: "text/plain",
      detectedMimeType: "text/plain",
      sizeBytes: bytes.byteLength,
      sha256,
      idempotencyKey: must(parseIdempotencyKey(`seed-art-${randomUUID()}`)),
    });
    expect(pub.ok).toBe(true);
    if (!pub.ok) throw new Error(pub.error.reason);

    const wPrincipal = await authorizeWorkerArtefactScan(
      scanLookup,
      wsAId,
      pub.value.version.id,
    );
    expect(wPrincipal.ok).toBe(true);
    if (!wPrincipal.ok) throw new Error(wPrincipal.error.reason);

    const claimed = await claimArtefactScan(workerDb, wPrincipal.value, 90);
    expect(claimed.ok).toBe(true);
    if (!claimed.ok || claimed.value.kind !== "claimed") {
      throw new Error("failed to claim artefact scan");
    }
    const completed = await completeArtefactScan(workerDb, wPrincipal.value, {
      artefactVersionId: pub.value.version.id,
      leaseToken: claimed.value.claim.scanLeaseToken,
      resultStatus: "clean",
      scanEngine: "test-av",
      scanVerdict: "clean",
      retryDelaySeconds: 15,
    });
    expect(completed.ok).toBe(true);
    return {
      artefactId: pub.value.artefact.id,
      versionId: pub.value.version.id,
      sha256,
      sizeBytes: bytes.byteLength,
    };
  }

  beforeAll(async () => {
    admin = postgres(ADMIN_URL, { max: 4, prepare: false, onnotice: () => {} });
    rlsDb = createRlsDb({ connectionString: RUNTIME_URL, max: 12 });
    workerDb = createRlsDb({ connectionString: WORKER_RUNTIME_URL, max: 6 });
    lookupStore = createPgCredentialLookupStore(rlsDb);
    exportLookup = createPgHandoffExportLookupStore(workerDb);
    scanLookup = createPgArtefactScanLookupStore(workerDb);

    await admin`insert into public.workspaces (id, slug, name) values
      (${wsAId}::uuid, ${`b13-db-a-${wsAId.slice(0, 8)}`}, 'B13 DB WS A'),
      (${wsBId}::uuid, ${`b13-db-b-${wsBId.slice(0, 8)}`}, 'B13 DB WS B')`;

    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
      (${ownerPartId}::uuid, ${wsAId}::uuid, 'human', 'owner', ${ownerUserId}::uuid, 'Alice Owner'),
      (${recipientPartId}::uuid, ${wsAId}::uuid, 'human', 'member', ${recipientUserId}::uuid, 'Bob Recipient'),
      (${thirdMemberPartId}::uuid, ${wsAId}::uuid, 'human', 'member', ${thirdMemberUserId}::uuid, 'Carol Third'),
      (${noMsgScopePartId}::uuid, ${wsAId}::uuid, 'agent', 'member', null, 'HandoffOnly Agent'),
      (${outsiderPartId}::uuid, ${wsBId}::uuid, 'human', 'owner', ${outsiderUserId}::uuid, 'Dave Outsider')`;

    await admin`insert into public.connections (id, workspace_id, participant_id, transport, provider) values
      (${noMsgConnId}::uuid, ${wsAId}::uuid, ${noMsgScopePartId}::uuid, 'mcp', 'chatgpt')`;

    await admin`insert into private.credentials (id, workspace_id, participant_id, connection_id, principal_kind, token_hash, scopes) values
      (${noMsgCredId}::uuid, ${wsAId}::uuid, ${noMsgScopePartId}::uuid, ${noMsgConnId}::uuid, 'machine', ${hashBearerToken(noMsgToken)}, array['handoffs:read', 'handoffs:write'])`;

    await admin`insert into public.conversations (id, workspace_id, kind) values
      (${returnConvId}::uuid, ${wsAId}::uuid, 'public_channel'),
      (${privateSrcConvId}::uuid, ${wsAId}::uuid, 'private_channel'),
      (${archivedSrcConvId}::uuid, ${wsAId}::uuid, 'private_channel'),
      (${foreignConvId}::uuid, ${wsBId}::uuid, 'public_channel')`;

    await admin`insert into public.channels (conversation_id, workspace_id, slug, name, purpose) values
      (${returnConvId}::uuid, ${wsAId}::uuid, 'general', 'General', 'Return channel'),
      (${privateSrcConvId}::uuid, ${wsAId}::uuid, 'vault', 'Vault', 'Private evidence'),
      (${archivedSrcConvId}::uuid, ${wsAId}::uuid, 'legacy-src', 'Legacy Source', 'Archived source'),
      (${foreignConvId}::uuid, ${wsBId}::uuid, 'general', 'Foreign', 'WS B')`;

    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
      (${wsAId}::uuid, ${returnConvId}::uuid, ${ownerPartId}::uuid, 'owner'),
      (${wsAId}::uuid, ${returnConvId}::uuid, ${recipientPartId}::uuid, 'member'),
      (${wsAId}::uuid, ${returnConvId}::uuid, ${thirdMemberPartId}::uuid, 'member'),
      (${wsAId}::uuid, ${returnConvId}::uuid, ${noMsgScopePartId}::uuid, 'member'),
      (${wsAId}::uuid, ${privateSrcConvId}::uuid, ${ownerPartId}::uuid, 'owner'),
      (${wsAId}::uuid, ${privateSrcConvId}::uuid, ${recipientPartId}::uuid, 'member'),
      (${wsAId}::uuid, ${privateSrcConvId}::uuid, ${noMsgScopePartId}::uuid, 'member'),
      (${wsAId}::uuid, ${archivedSrcConvId}::uuid, ${ownerPartId}::uuid, 'owner'),
      (${wsAId}::uuid, ${archivedSrcConvId}::uuid, ${recipientPartId}::uuid, 'member'),
      (${wsBId}::uuid, ${foreignConvId}::uuid, ${outsiderPartId}::uuid, 'owner')`;

    const ownerAuth = await authenticateHumanJwt(
      jwtVerifier,
      lookupStore,
      signHumanTestJwt(ownerUserId),
      wsAId,
    );
    const recipientAuth = await authenticateHumanJwt(
      jwtVerifier,
      lookupStore,
      signHumanTestJwt(recipientUserId),
      wsAId,
    );
    const thirdAuth = await authenticateHumanJwt(
      jwtVerifier,
      lookupStore,
      signHumanTestJwt(thirdMemberUserId),
      wsAId,
    );
    const noMsgAuth = await authenticateBearerToken(
      lookupStore,
      noMsgToken,
      wsAId,
    );
    if (
      !ownerAuth.ok ||
      !recipientAuth.ok ||
      !thirdAuth.ok ||
      !noMsgAuth.ok ||
      noMsgAuth.value.kind !== "machine"
    ) {
      throw new Error("failed to authenticate B13 DB test principals");
    }
    owner = ownerAuth.value;
    recipient = recipientAuth.value;
    thirdMember = thirdAuth.value;
    noMsgScopeAgent = noMsgAuth.value;
  });

  afterAll(async () => {
    await rlsDb.close();
    await workerDb.close();
    await admin.end({ timeout: 5 });
  });

  test("[control:b13-redaction-safety] enforces dual-party source membership, supports archived read-only source evidence, and applies access_lost-first redaction over deleted/revoked/quarantined", async () => {
    const privMsg = await appendMessage(rlsDb, owner, {
      conversationId: privateSrcConvId,
      idempotencyKey: must(parseIdempotencyKey(`priv-msg-${randomUUID()}`)),
      blocks: [{ type: "text", text: "TOP SECRET PRIVATE EVIDENCE" }],
    });
    expect(privMsg.ok).toBe(true);
    if (!privMsg.ok) return;

    const archMsg = await appendMessage(rlsDb, owner, {
      conversationId: archivedSrcConvId,
      idempotencyKey: must(parseIdempotencyKey(`arch-msg-${randomUUID()}`)),
      blocks: [{ type: "text", text: "Archived evidence line" }],
    });
    expect(archMsg.ok).toBe(true);
    if (!archMsg.ok) return;

    const archivedRes = await withRlsTransaction(rlsDb, owner, (tx) =>
      archiveChannelInTx(tx, owner, archivedSrcConvId),
    );
    expect(archivedRes.ok).toBe(true);

    const privArt = await seedCleanArtefact(
      owner,
      privateSrcConvId,
      "secret-plan.txt",
      "private artefact bytes",
    );

    const rejectedThirdParty = await createHandoff(rlsDb, owner, {
      conversationId: returnConvId,
      recipientParticipantId: thirdMemberPartId,
      requestId: null,
      title: "Must reject non-member recipient",
      objective: "Fail closed",
      summary: "Carol is not in privateSrcConvId",
      expectedResult: "Rejected",
      decisions: [],
      constraints: [],
      openQuestions: [],
      citations: [],
      items: [
        {
          itemKind: "message",
          sourceConversationId: privateSrcConvId,
          messageId: privMsg.value.id,
          note: null,
        },
      ],
      idempotencyKey: must(parseIdempotencyKey(`ho-reject-${randomUUID()}`)),
    });
    expect(rejectedThirdParty.ok).toBe(false);
    if (!rejectedThirdParty.ok) {
      expect(rejectedThirdParty.error).toEqual({
        _tag: "ConversationUnavailable",
        reason: "conversation is unavailable",
      });
    }

    const nonexistentLowConvId = must(
      parseConversationId("00000000-0000-4000-8000-000000000001"),
    );
    const bogusRecipient = must(parseParticipantId(randomUUID()));
    const oracleExistingRecipient = await createHandoff(rlsDb, thirdMember, {
      conversationId: returnConvId,
      recipientParticipantId: bogusRecipient,
      requestId: null,
      title: "Oracle probe existing",
      objective: "Must not reveal private channel existence",
      summary: "Probe",
      expectedResult: "InvalidInput",
      decisions: [],
      constraints: [],
      openQuestions: [],
      citations: [],
      items: [
        {
          itemKind: "message",
          sourceConversationId: privateSrcConvId,
          messageId: privMsg.value.id,
          note: null,
        },
      ],
      idempotencyKey: must(parseIdempotencyKey(`ho-oracle-a-${randomUUID()}`)),
    });
    const oracleMissingRecipient = await createHandoff(rlsDb, thirdMember, {
      conversationId: returnConvId,
      recipientParticipantId: bogusRecipient,
      requestId: null,
      title: "Oracle probe missing",
      objective: "Must match existing private channel response",
      summary: "Probe",
      expectedResult: "InvalidInput",
      decisions: [],
      constraints: [],
      openQuestions: [],
      citations: [],
      items: [
        {
          itemKind: "message",
          sourceConversationId: nonexistentLowConvId,
          messageId: privMsg.value.id,
          note: null,
        },
      ],
      idempotencyKey: must(parseIdempotencyKey(`ho-oracle-b-${randomUUID()}`)),
    });
    expect(oracleExistingRecipient.ok).toBe(false);
    expect(oracleMissingRecipient.ok).toBe(false);
    if (!oracleExistingRecipient.ok && !oracleMissingRecipient.ok) {
      expect(oracleExistingRecipient.error._tag).toBe("InvalidInput");
      expect(oracleMissingRecipient.error).toEqual(
        oracleExistingRecipient.error,
      );
    }

    const oracleArchivedExisting = await createHandoff(rlsDb, owner, {
      conversationId: archivedSrcConvId,
      recipientParticipantId: recipientPartId,
      requestId: null,
      title: "Oracle archived existing",
      objective: "Archived check precedes source existence",
      summary: "Probe",
      expectedResult: "Conflict",
      decisions: [],
      constraints: [],
      openQuestions: [],
      citations: [],
      items: [
        {
          itemKind: "message",
          sourceConversationId: privateSrcConvId,
          messageId: privMsg.value.id,
          note: null,
        },
      ],
      idempotencyKey: must(parseIdempotencyKey(`ho-oracle-c-${randomUUID()}`)),
    });
    const oracleArchivedMissing = await createHandoff(rlsDb, owner, {
      conversationId: archivedSrcConvId,
      recipientParticipantId: recipientPartId,
      requestId: null,
      title: "Oracle archived missing",
      objective: "Archived check matches missing source",
      summary: "Probe",
      expectedResult: "Conflict",
      decisions: [],
      constraints: [],
      openQuestions: [],
      citations: [],
      items: [
        {
          itemKind: "message",
          sourceConversationId: nonexistentLowConvId,
          messageId: privMsg.value.id,
          note: null,
        },
      ],
      idempotencyKey: must(parseIdempotencyKey(`ho-oracle-d-${randomUUID()}`)),
    });
    expect(oracleArchivedExisting.ok).toBe(false);
    expect(oracleArchivedMissing.ok).toBe(false);
    if (!oracleArchivedExisting.ok && !oracleArchivedMissing.ok) {
      expect(oracleArchivedExisting.error._tag).toBe("Conflict");
      expect(oracleArchivedMissing.error).toEqual(oracleArchivedExisting.error);
    }

    const created = await createHandoff(rlsDb, owner, {
      conversationId: returnConvId,
      recipientParticipantId: recipientPartId,
      requestId: null,
      title: "Cross-channel handoff",
      objective: "Transfer evidence from vault and archive",
      summary: "Both Alice and Bob are in vault and archived legacy-src",
      expectedResult: "Bob confirms review",
      decisions: ["Keep vault private"],
      constraints: ["Redact on membership loss"],
      openQuestions: [],
      citations: [],
      items: [
        {
          itemKind: "message",
          sourceConversationId: privateSrcConvId,
          messageId: privMsg.value.id,
          note: "Key finding",
        },
        {
          itemKind: "artefact_version",
          sourceConversationId: privateSrcConvId,
          artefactId: privArt.artefactId,
          artefactVersionId: privArt.versionId,
          note: "Spec file",
        },
        {
          itemKind: "message",
          sourceConversationId: archivedSrcConvId,
          messageId: archMsg.value.id,
          note: "Historical context",
        },
      ],
      idempotencyKey: must(parseIdempotencyKey(`ho-ok-${randomUUID()}`)),
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(created.value.replayed).toBe(false);
    const handoffId = created.value.handoff.id;

    const bobInitial = await getHandoff(rlsDb, recipient, handoffId);
    expect(bobInitial.ok).toBe(true);
    if (!bobInitial.ok) return;
    expect(bobInitial.value.items.every((i) => !i.redacted)).toBe(true);

    const carolView = await getHandoff(rlsDb, thirdMember, handoffId);
    expect(carolView.ok).toBe(true);
    if (!carolView.ok) return;
    for (const item of carolView.value.items) {
      expect(item.redacted).toBe(true);
      if (item.redacted) {
        expect(item.reason).toBe("access_lost");
        expect(item.sourceConversationId).toBeUndefined();
        expect(item.messageId).toBeUndefined();
        expect(item.artefactId).toBeUndefined();
        expect(item.artefactVersionId).toBeUndefined();
      }
    }
    expect(JSON.stringify(carolView.value)).not.toContain(
      "TOP SECRET PRIVATE EVIDENCE",
    );
    expect(JSON.stringify(carolView.value)).not.toContain("secret-plan.txt");

    const noMsgView = await getHandoff(rlsDb, noMsgScopeAgent, handoffId);
    expect(noMsgView.ok).toBe(true);
    if (!noMsgView.ok) return;
    for (const item of noMsgView.value.items) {
      expect(item.redacted).toBe(true);
      if (item.redacted) {
        expect(item.reason).toBe("access_lost");
        expect(item.sourceConversationId).toBeUndefined();
      }
    }

    const delMsg = await deleteMessage(rlsDb, owner, {
      conversationId: privateSrcConvId,
      messageId: privMsg.value.id,
    });
    expect(delMsg.ok).toBe(true);
    const revArt = await revokeArtefact(rlsDb, owner, {
      artefactId: privArt.artefactId,
      versionNumber: null,
      reason: "superseded",
    });
    expect(revArt.ok).toBe(true);

    const bobAfterDeleteAndRevoke = await getHandoff(
      rlsDb,
      recipient,
      handoffId,
    );
    expect(bobAfterDeleteAndRevoke.ok).toBe(true);
    if (!bobAfterDeleteAndRevoke.ok) return;
    const item1 = bobAfterDeleteAndRevoke.value.items[0];
    const item2 = bobAfterDeleteAndRevoke.value.items[1];
    expect(item1?.redacted).toBe(true);
    if (item1?.redacted) {
      expect(item1.reason).toBe("deleted");
      expect(item1.messageId).toBe(privMsg.value.id);
    }
    expect(item2?.redacted).toBe(true);
    if (item2?.redacted) {
      expect(item2.reason).toBe("revoked");
      expect(item2.artefactId).toBe(privArt.artefactId);
    }

    const carolAfterDeleteAndRevoke = await getHandoff(
      rlsDb,
      thirdMember,
      handoffId,
    );
    expect(carolAfterDeleteAndRevoke.ok).toBe(true);
    if (!carolAfterDeleteAndRevoke.ok) return;
    for (const item of carolAfterDeleteAndRevoke.value.items) {
      expect(item.redacted).toBe(true);
      if (item.redacted) {
        expect(item.reason).toBe("access_lost");
        expect(item.sourceConversationId).toBeUndefined();
        expect(item.messageId).toBeUndefined();
        expect(item.artefactId).toBeUndefined();
      }
    }
  });

  test("[control:b13-state-fencing] [control:b13-no-deadlock] executes full 7-state lifecycle, server-built artefact_ref message attachments preserved on text edit, requester-scoped export completion, M4 NOTIFY <= 220B, and 0-deadlock concurrent multi-conversation handoffs", async () => {
    const notifications: { raw: string; parsed: RealtimeNotification }[] = [];
    const listener = await createRealtimeListener({
      connectionString: RUNTIME_URL,
      onNotification: (raw) => {
        const parsed = parseRealtimeNotification(raw);
        if (parsed.ok) {
          notifications.push({ raw, parsed: parsed.value });
        }
      },
    });
    expect(listener.ok).toBe(true);
    if (!listener.ok) return;

    try {
      const cleanArt = await seedCleanArtefact(
        owner,
        returnConvId,
        "report.txt",
        "clean attachment body",
      );

      const attachedMsg = await appendMessage(rlsDb, owner, {
        conversationId: returnConvId,
        idempotencyKey: must(parseIdempotencyKey(`attach-msg-${randomUUID()}`)),
        blocks: [{ type: "text", text: "See attached report" }],
        artefactVersionIds: [cleanArt.versionId],
      });
      expect(attachedMsg.ok).toBe(true);
      if (!attachedMsg.ok) return;

      const conflictAttach = await appendMessage(rlsDb, owner, {
        conversationId: returnConvId,
        idempotencyKey: must(parseIdempotencyKey(`attach-msg-conflict`)),
        blocks: [{ type: "text", text: "First" }],
        artefactVersionIds: [cleanArt.versionId],
      });
      expect(conflictAttach.ok).toBe(true);
      const conflictAttach2 = await appendMessage(rlsDb, owner, {
        conversationId: returnConvId,
        idempotencyKey: must(parseIdempotencyKey(`attach-msg-conflict`)),
        blocks: [{ type: "text", text: "First" }],
      });
      expect(conflictAttach2.ok).toBe(false);
      if (!conflictAttach2.ok) {
        expect(conflictAttach2.error._tag).toBe("IdempotencyConflict");
      }

      const edited = await editMessage(rlsDb, owner, {
        conversationId: returnConvId,
        messageId: attachedMsg.value.id,
        blocks: [{ type: "text", text: "Updated caption text" }],
      });
      expect(edited.ok).toBe(true);
      if (!edited.ok) return;
      expect(edited.value.blocks).toHaveLength(2);
      expect(edited.value.blocks[0]).toEqual({
        type: "text",
        text: "Updated caption text",
      });
      expect(edited.value.blocks[1]?.type).toBe("artefact_ref");

      const revs = await listMessageRevisions(
        rlsDb,
        owner,
        returnConvId,
        attachedMsg.value.id,
      );
      expect(revs.ok).toBe(true);
      if (!revs.ok) return;
      expect(revs.value.revisions[0]?.previousBlocks).toHaveLength(2);
      expect(revs.value.revisions[0]?.previousBlocks[1]?.type).toBe(
        "artefact_ref",
      );

      const created = await createHandoff(rlsDb, owner, {
        conversationId: returnConvId,
        recipientParticipantId: recipientPartId,
        requestId: null,
        title: "Full lifecycle handoff",
        objective: "Walk all states",
        summary: "Summary",
        expectedResult: "Done",
        decisions: [],
        constraints: [],
        openQuestions: [],
        citations: [],
        items: [
          {
            itemKind: "artefact_version",
            sourceConversationId: returnConvId,
            artefactId: cleanArt.artefactId,
            artefactVersionId: cleanArt.versionId,
            note: null,
          },
        ],
        idempotencyKey: must(parseIdempotencyKey(`ho-life-${randomUUID()}`)),
      });
      expect(created.ok).toBe(true);
      if (!created.ok) return;
      const handoffId = created.value.handoff.id;

      const t1 = await transitionHandoff(rlsDb, recipient, {
        handoffId,
        action: "accept",
        note: "On it",
        resultSummary: null,
        idempotencyKey: must(parseIdempotencyKey(`t1-${randomUUID()}`)),
      });
      expect(t1.ok && t1.value.toStatus === "accepted").toBe(true);

      const t2 = await transitionHandoff(rlsDb, recipient, {
        handoffId,
        action: "ask_clarification",
        note: "Confirm window?",
        resultSummary: null,
        idempotencyKey: must(parseIdempotencyKey(`t2-${randomUUID()}`)),
      });
      expect(t2.ok && t2.value.toStatus === "needs_clarification").toBe(true);

      const t3 = await transitionHandoff(rlsDb, owner, {
        handoffId,
        action: "provide_clarification",
        note: "02:00 UTC",
        resultSummary: null,
        idempotencyKey: must(parseIdempotencyKey(`t3-${randomUUID()}`)),
      });
      expect(t3.ok && t3.value.toStatus === "accepted").toBe(true);

      const t4 = await transitionHandoff(rlsDb, recipient, {
        handoffId,
        action: "return_result",
        note: "Completed rollout",
        resultSummary: "All checks green in production",
        idempotencyKey: must(parseIdempotencyKey(`t4-${randomUUID()}`)),
      });
      expect(t4.ok && t4.value.toStatus === "returned").toBe(true);

      const t5 = await transitionHandoff(rlsDb, owner, {
        handoffId,
        action: "complete",
        note: "Verified",
        resultSummary: null,
        idempotencyKey: must(parseIdempotencyKey(`t5-${randomUUID()}`)),
      });
      expect(t5.ok && t5.value.toStatus === "completed").toBe(true);

      const terminalBlocked = await adminCancelHandoff(rlsDb, owner, {
        handoffId,
        reason: "Too late",
        idempotencyKey: must(parseIdempotencyKey(`ac-late-${randomUUID()}`)),
      });
      expect(terminalBlocked.ok).toBe(false);
      if (!terminalBlocked.ok) {
        expect(terminalBlocked.error._tag).toBe("Conflict");
      }

      const listed = await listHandoffs(rlsDb, recipient, {
        conversationId: returnConvId,
        role: "recipient",
        status: "terminal",
        limit: 20,
        cursor: null,
      });
      expect(listed.ok).toBe(true);
      if (listed.ok) {
        expect(listed.value.handoffs.some((h) => h.id === handoffId)).toBe(
          true,
        );
      }

      const expReq = await requestHandoffExport(rlsDb, recipient, {
        handoffId,
        idempotencyKey: must(parseIdempotencyKey(`exp-${randomUUID()}`)),
      });
      expect(expReq.ok).toBe(true);
      if (!expReq.ok) return;
      const exportId = expReq.value.export.id;

      const carolDeniedExport = await getHandoffExport(
        rlsDb,
        thirdMember,
        handoffId,
        exportId,
      );
      expect(carolDeniedExport.ok).toBe(false);
      if (!carolDeniedExport.ok) {
        expect(carolDeniedExport.error._tag).toBe("HandoffExportUnavailable");
      }

      const due = await listDueHandoffExportsForWorker(workerDb, { limit: 50 });
      expect(due.ok).toBe(true);
      if (due.ok) {
        expect(due.value.some((d) => d.handoffExportId === exportId)).toBe(
          true,
        );
      }

      const expWorkerAuth = await authorizeWorkerHandoffExport(
        exportLookup,
        wsAId,
        must(parseHandoffExportId(exportId)),
      );
      expect(expWorkerAuth.ok).toBe(true);
      if (!expWorkerAuth.ok) return;

      const claimed = await claimHandoffExport(
        workerDb,
        expWorkerAuth.value,
        90,
      );
      expect(claimed.ok && claimed.value.kind === "claimed").toBe(true);
      if (!claimed.ok || claimed.value.kind !== "claimed") return;

      const busy = await claimHandoffExport(workerDb, expWorkerAuth.value, 90);
      expect(busy.ok && busy.value.kind === "busy").toBe(true);

      const loadedCtx = await loadHandoffExportContext(
        workerDb,
        expWorkerAuth.value,
        claimed.value.claim.leaseToken,
      );
      expect(loadedCtx.ok && loadedCtx.value.kind === "ok").toBe(true);

      const staleAttempt = await completeHandoffExport(
        workerDb,
        expWorkerAuth.value,
        {
          handoffExportId: exportId,
          leaseToken: randomUUID(),
          resultStatus: "ready",
          artefactId: generateArtefactId(),
          versionId: generateArtefactVersionId(),
          title: "Stale export",
          filename: "handoff.zip",
          manifestSha256: "a".repeat(64),
          archiveSha256: "b".repeat(64),
          archiveSizeBytes: 128,
          redactedItemCount: 0,
          errorReason: null,
          retryDelaySeconds: 15,
        },
      );
      expect(staleAttempt.ok && staleAttempt.value.kind === "stale_lease").toBe(
        true,
      );

      const zipArtId = generateArtefactId();
      const zipVerId = generateArtefactVersionId();
      const committed = await completeHandoffExport(
        workerDb,
        expWorkerAuth.value,
        {
          handoffExportId: exportId,
          leaseToken: claimed.value.claim.leaseToken,
          resultStatus: "ready",
          artefactId: zipArtId,
          versionId: zipVerId,
          title: "Handoff export: Full lifecycle handoff",
          filename: `handoff-${handoffId.slice(0, 8)}.zip`,
          manifestSha256: "c".repeat(64),
          archiveSha256: "d".repeat(64),
          archiveSizeBytes: 256,
          redactedItemCount: 0,
          errorReason: null,
          retryDelaySeconds: 15,
        },
      );
      expect(committed.ok).toBe(true);
      if (!committed.ok) return;
      expect(committed.value.kind).toBe("committed");
      expect(committed.value.status).toBe("ready");
      expect(committed.value.artefactId).toBe(zipArtId);
      expect(committed.value.artefactVersionId).toBe(zipVerId);

      const bobArt = await getArtefact(rlsDb, recipient, zipArtId);
      expect(bobArt.ok).toBe(true);
      const carolArt = await getArtefact(rlsDb, thirdMember, zipArtId);
      expect(carolArt.ok).toBe(false);
      const carolArtList = await listArtefacts(rlsDb, thirdMember, {
        conversationId: returnConvId,
        includeRevoked: true,
        limit: 50,
      });
      expect(carolArtList.ok).toBe(true);
      if (carolArtList.ok) {
        expect(
          carolArtList.value.artefacts.some((a) => a.id === zipArtId),
        ).toBe(false);
      }

      const bobPendingDl = await resolveArtefactDownload(rlsDb, recipient, {
        artefactId: zipArtId,
        versionNumber: null,
        recordAudit: false,
      });
      expect(bobPendingDl.ok).toBe(false);
      if (!bobPendingDl.ok) {
        expect(bobPendingDl.error._tag).toBe("ArtefactNotReady");
      }

      const oppositeMsgA = await appendMessage(rlsDb, owner, {
        conversationId: returnConvId,
        idempotencyKey: must(parseIdempotencyKey(`opp-a-${randomUUID()}`)),
        blocks: [{ type: "text", text: "Conv A evidence" }],
      });
      const oppositeMsgB = await appendMessage(rlsDb, owner, {
        conversationId: privateSrcConvId,
        idempotencyKey: must(parseIdempotencyKey(`opp-b-${randomUUID()}`)),
        blocks: [{ type: "text", text: "Conv B evidence" }],
      });
      expect(oppositeMsgA.ok && oppositeMsgB.ok).toBe(true);
      if (!oppositeMsgA.ok || !oppositeMsgB.ok) return;

      const stressRuns = await Promise.all(
        Array.from({ length: 8 }, (_, idx) => {
          const forward = idx % 2 === 0;
          return createHandoff(rlsDb, forward ? owner : recipient, {
            conversationId: forward ? returnConvId : privateSrcConvId,
            recipientParticipantId: forward ? recipientPartId : ownerPartId,
            requestId: null,
            title: `Stress handoff ${idx}`,
            objective: "Verify 0 deadlocks across opposite convs",
            summary: "Concurrent lock order stress",
            expectedResult: "0 deadlocks",
            decisions: [],
            constraints: [],
            openQuestions: [],
            citations: [],
            items: [
              {
                itemKind: "message",
                sourceConversationId: forward ? privateSrcConvId : returnConvId,
                messageId: forward
                  ? oppositeMsgB.value.id
                  : oppositeMsgA.value.id,
                note: null,
              },
            ],
            idempotencyKey: must(
              parseIdempotencyKey(`stress-ho-${idx}-${randomUUID()}`),
            ),
          });
        }),
      );
      for (const res of stressRuns) {
        expect(res.ok).toBe(true);
      }

      await Bun.sleep(150);
      const m4Notes = notifications.filter(
        (n) =>
          n.parsed.t === "handoff.updated" || n.parsed.t === "artefact.updated",
      );
      expect(m4Notes.length).toBeGreaterThan(0);
      for (const note of m4Notes) {
        expect(Buffer.byteLength(note.raw, "utf8")).toBeLessThanOrEqual(220);
      }
      expect(
        m4Notes.some(
          (n) =>
            n.parsed.t === "artefact.updated" &&
            n.parsed.a === zipArtId &&
            n.parsed.p === recipientPartId,
        ),
      ).toBe(true);
      expect(
        m4Notes.some(
          (n) =>
            n.parsed.t === "handoff.updated" &&
            n.parsed.h === handoffId &&
            n.parsed.p === recipientPartId,
        ),
      ).toBe(true);
      const maxLenKey = must(
        parseIdempotencyKey(`k-${randomUUID()}-${"x".repeat(256 - 39)}`),
      );
      expect(maxLenKey.length).toBe(256);
      const maxLenCreate = await createHandoff(rlsDb, owner, {
        conversationId: returnConvId,
        recipientParticipantId: recipientPartId,
        requestId: null,
        title: "Max key handoff",
        objective: "Accept 256-char idempotency key",
        summary: "Boundary check",
        expectedResult: "Succeeds without 23514",
        decisions: [],
        constraints: [],
        openQuestions: [],
        citations: [],
        items: [],
        idempotencyKey: maxLenKey,
      });
      expect(maxLenCreate.ok).toBe(true);
      const maxLenReplay = await createHandoff(rlsDb, owner, {
        conversationId: returnConvId,
        recipientParticipantId: recipientPartId,
        requestId: null,
        title: "Max key handoff",
        objective: "Accept 256-char idempotency key",
        summary: "Boundary check",
        expectedResult: "Succeeds without 23514",
        decisions: [],
        constraints: [],
        openQuestions: [],
        citations: [],
        items: [],
        idempotencyKey: maxLenKey,
      });
      expect(maxLenReplay.ok).toBe(true);
      if (maxLenCreate.ok && maxLenReplay.ok) {
        expect(maxLenReplay.value.replayed).toBe(true);
        expect(maxLenReplay.value.handoff.id).toBe(
          maxLenCreate.value.handoff.id,
        );
      }
    } finally {
      await listener.value.close();
    }
  });

  test("re-checks live credential scopes and revocation during background ZIP export load and commit", async () => {
    const liveAgentPartId = must(parseParticipantId(randomUUID()));
    const liveConnId = randomUUID();
    const liveCredId = randomUUID();
    const liveToken = `nech_pat_${randomUUID().replace(/-/g, "")}abcdef`;

    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
      (${liveAgentPartId}::uuid, ${wsAId}::uuid, 'agent', 'member', null, 'Live Scope Agent')`;
    await admin`insert into public.connections (id, workspace_id, participant_id, transport, provider) values
      (${liveConnId}::uuid, ${wsAId}::uuid, ${liveAgentPartId}::uuid, 'mcp', 'chatgpt')`;
    await admin`insert into private.credentials (id, workspace_id, participant_id, connection_id, principal_kind, token_hash, scopes) values
      (${liveCredId}::uuid, ${wsAId}::uuid, ${liveAgentPartId}::uuid, ${liveConnId}::uuid, 'machine', ${hashBearerToken(liveToken)}, array['handoffs:read', 'messages:read', 'artefacts:read'])`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
      (${wsAId}::uuid, ${returnConvId}::uuid, ${liveAgentPartId}::uuid, 'member')`;

    const liveAuth = await authenticateBearerToken(
      lookupStore,
      liveToken,
      wsAId,
    );
    expect(liveAuth.ok).toBe(true);
    if (!liveAuth.ok) return;

    const srcMsg = await appendMessage(rlsDb, owner, {
      conversationId: returnConvId,
      idempotencyKey: must(
        parseIdempotencyKey(`live-scope-msg-${randomUUID()}`),
      ),
      blocks: [{ type: "text", text: "LIVE SCOPE SENSITIVE MESSAGE" }],
    });
    expect(srcMsg.ok).toBe(true);
    if (!srcMsg.ok) return;

    const handoffRes = await createHandoff(rlsDb, owner, {
      conversationId: returnConvId,
      recipientParticipantId: liveAgentPartId,
      requestId: null,
      title: "Live scope export test",
      objective: "Verify live credential checks",
      summary: "Summary",
      expectedResult: "Redacted on scope drop",
      decisions: [],
      constraints: [],
      openQuestions: [],
      citations: [],
      items: [
        {
          itemKind: "message",
          sourceConversationId: returnConvId,
          messageId: srcMsg.value.id,
          note: null,
        },
      ],
      idempotencyKey: must(
        parseIdempotencyKey(`live-scope-ho-${randomUUID()}`),
      ),
    });
    expect(handoffRes.ok).toBe(true);
    if (!handoffRes.ok) return;

    const exp1 = await requestHandoffExport(rlsDb, liveAuth.value, {
      handoffId: handoffRes.value.handoff.id,
      idempotencyKey: must(
        parseIdempotencyKey(`live-scope-exp1-${randomUUID()}`),
      ),
    });
    expect(exp1.ok).toBe(true);
    if (!exp1.ok) return;

    await admin`update private.credentials
       set scopes = array['handoffs:read', 'artefacts:read']
     where id = ${liveCredId}::uuid`;

    const wp1 = await authorizeWorkerHandoffExport(
      exportLookup,
      wsAId,
      exp1.value.export.id,
    );
    expect(wp1.ok).toBe(true);
    if (!wp1.ok) return;

    const claim1 = await claimHandoffExport(workerDb, wp1.value, 90);
    expect(claim1.ok && claim1.value.kind === "claimed").toBe(true);
    if (!claim1.ok || claim1.value.kind !== "claimed") return;

    const ctx1 = await loadHandoffExportContext(
      workerDb,
      wp1.value,
      claim1.value.claim.leaseToken,
    );
    expect(ctx1).toMatchObject({ ok: true, value: { kind: "ok" } });
    if (!ctx1.ok || ctx1.value.kind !== "ok") return;
    expect(ctx1.value.context.items[0]).toMatchObject({
      itemKind: "message",
      redacted: true,
      reason: "access_lost",
    });

    await admin`update private.credentials
       set revoked_at = now()
     where id = ${liveCredId}::uuid`;

    const commitRevoked = await completeHandoffExport(workerDb, wp1.value, {
      handoffExportId: exp1.value.export.id,
      leaseToken: claim1.value.claim.leaseToken,
      resultStatus: "ready",
      artefactId: generateArtefactId(),
      versionId: generateArtefactVersionId(),
      title: "Revoked Export",
      filename: "revoked.zip",
      manifestSha256: "a".repeat(64),
      archiveSha256: "b".repeat(64),
      archiveSizeBytes: 128,
      redactedItemCount: 1,
      errorReason: null,
      retryDelaySeconds: 15,
    });
    expect(commitRevoked.ok).toBe(true);
    if (commitRevoked.ok) {
      expect(commitRevoked.value.kind).toBe("requester_access_lost");
      expect(commitRevoked.value.status).toBe("failed");
    }

    await admin`update private.credentials
       set revoked_at = null,
           scopes = array['handoffs:read', 'messages:read', 'artefacts:read']
     where id = ${liveCredId}::uuid`;

    const exp2 = await requestHandoffExport(rlsDb, liveAuth.value, {
      handoffId: handoffRes.value.handoff.id,
      idempotencyKey: must(
        parseIdempotencyKey(`live-scope-exp2-${randomUUID()}`),
      ),
    });
    expect(exp2.ok).toBe(true);
    if (!exp2.ok) return;

    const wp2 = await authorizeWorkerHandoffExport(
      exportLookup,
      wsAId,
      exp2.value.export.id,
    );
    expect(wp2.ok).toBe(true);
    if (!wp2.ok) return;

    const claim2 = await claimHandoffExport(workerDb, wp2.value, 90);
    expect(claim2.ok && claim2.value.kind === "claimed").toBe(true);
    if (!claim2.ok || claim2.value.kind !== "claimed") return;

    const ctx2 = await loadHandoffExportContext(
      workerDb,
      wp2.value,
      claim2.value.claim.leaseToken,
    );
    expect(ctx2).toMatchObject({ ok: true, value: { kind: "ok" } });
    if (!ctx2.ok || ctx2.value.kind !== "ok") return;
    expect(ctx2.value.context.items[0]?.redacted).toBe(false);

    await admin`update private.credentials
       set scopes = array['handoffs:read', 'artefacts:read']
     where id = ${liveCredId}::uuid`;

    const commitScopeDropped = await completeHandoffExport(
      workerDb,
      wp2.value,
      {
        handoffExportId: exp2.value.export.id,
        leaseToken: claim2.value.claim.leaseToken,
        resultStatus: "ready",
        artefactId: generateArtefactId(),
        versionId: generateArtefactVersionId(),
        title: "Dropped Scope Export",
        filename: "dropped.zip",
        manifestSha256: "c".repeat(64),
        archiveSha256: "d".repeat(64),
        archiveSizeBytes: 128,
        redactedItemCount: 0,
        errorReason: null,
        retryDelaySeconds: 15,
        usedMessagesRead: true,
        usedArtefactsRead: false,
      },
    );
    expect(commitScopeDropped.ok).toBe(true);
    if (commitScopeDropped.ok) {
      expect(commitScopeDropped.value.kind).toBe("requester_access_lost");
      expect(commitScopeDropped.value.status).toBe("failed");
    }

    const raceKey = must(parseIdempotencyKey(`export-race-${randomUUID()}`));
    const raceResults = await Promise.all(
      Array.from({ length: 8 }, () =>
        requestHandoffExport(rlsDb, owner, {
          handoffId: handoffRes.value.handoff.id,
          idempotencyKey: raceKey,
        }),
      ),
    );
    for (const res of raceResults) {
      expect(res.ok).toBe(true);
    }
    const okRace = raceResults.filter((r) => r.ok);
    expect(okRace).toHaveLength(8);
    const uniqueExportIds = new Set(okRace.map((r) => r.value.export.id));
    expect(uniqueExportIds.size).toBe(1);
    expect(okRace.filter((r) => !r.value.replayed)).toHaveLength(1);
    expect(okRace.filter((r) => r.value.replayed)).toHaveLength(7);
  });

  test("returns persisted server fields on write-only handoff replay and send-only message edit", async () => {
    const writeOnlyPartId = must(parseParticipantId(randomUUID()));
    const writeOnlyConnId = randomUUID();
    const writeOnlyCredId = randomUUID();
    const writeOnlyToken = `nech_pat_${randomUUID().replace(/-/g, "")}123456`;

    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
      (${writeOnlyPartId}::uuid, ${wsAId}::uuid, 'agent', 'member', null, 'Write Only Agent')`;
    await admin`insert into public.connections (id, workspace_id, participant_id, transport, provider) values
      (${writeOnlyConnId}::uuid, ${wsAId}::uuid, ${writeOnlyPartId}::uuid, 'mcp', 'chatgpt')`;
    await admin`insert into private.credentials (id, workspace_id, participant_id, connection_id, principal_kind, token_hash, scopes) values
      (${writeOnlyCredId}::uuid, ${wsAId}::uuid, ${writeOnlyPartId}::uuid, ${writeOnlyConnId}::uuid, 'machine', ${hashBearerToken(writeOnlyToken)}, array['handoffs:write', 'messages:send', 'artefacts:read'])`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
      (${wsAId}::uuid, ${returnConvId}::uuid, ${writeOnlyPartId}::uuid, 'member')`;

    const writeOnlyAuth = await authenticateBearerToken(
      lookupStore,
      writeOnlyToken,
      wsAId,
    );
    expect(writeOnlyAuth.ok).toBe(true);
    if (!writeOnlyAuth.ok) return;

    const replayKey = must(parseIdempotencyKey(`wo-ho-${randomUUID()}`));
    const woCreate = await createHandoff(rlsDb, writeOnlyAuth.value, {
      conversationId: returnConvId,
      recipientParticipantId: recipientPartId,
      requestId: null,
      title: "Write-only replay test",
      objective: "Preserve closedAt and resultSummary on replay",
      summary: "Summary",
      expectedResult: "Done",
      decisions: [],
      constraints: [],
      openQuestions: [],
      citations: [],
      items: [],
      idempotencyKey: replayKey,
    });
    expect(woCreate.ok).toBe(true);
    if (!woCreate.ok) return;

    const retRes = await transitionHandoff(rlsDb, recipient, {
      handoffId: woCreate.value.handoff.id,
      action: "return_result",
      note: null,
      resultSummary: "Verified write-only result",
      idempotencyKey: must(parseIdempotencyKey(`wo-ret-${randomUUID()}`)),
    });
    expect(retRes.ok).toBe(true);

    const compRes = await transitionHandoff(rlsDb, writeOnlyAuth.value, {
      handoffId: woCreate.value.handoff.id,
      action: "complete",
      note: "Closed",
      resultSummary: null,
      idempotencyKey: must(parseIdempotencyKey(`wo-comp-${randomUUID()}`)),
    });
    expect(compRes.ok).toBe(true);

    const woReplay = await createHandoff(rlsDb, writeOnlyAuth.value, {
      conversationId: returnConvId,
      recipientParticipantId: recipientPartId,
      requestId: null,
      title: "Write-only replay test",
      objective: "Preserve closedAt and resultSummary on replay",
      summary: "Summary",
      expectedResult: "Done",
      decisions: [],
      constraints: [],
      openQuestions: [],
      citations: [],
      items: [],
      idempotencyKey: replayKey,
    });
    expect(woReplay.ok).toBe(true);
    if (woReplay.ok) {
      expect(woReplay.value.replayed).toBe(true);
      expect(woReplay.value.handoff.status).toBe("completed");
      expect(woReplay.value.handoff.resultSummary).toBe(
        "Verified write-only result",
      );
      expect(woReplay.value.handoff.closedAt).not.toBeNull();
    }

    const cleanArt = await seedCleanArtefact(
      owner,
      returnConvId,
      "wo-attach.txt",
      "clean attachment body",
    );
    const woSend = await appendMessage(rlsDb, writeOnlyAuth.value, {
      conversationId: returnConvId,
      idempotencyKey: must(parseIdempotencyKey(`wo-msg-${randomUUID()}`)),
      blocks: [{ type: "text", text: "Initial text" }],
      artefactVersionIds: [cleanArt.versionId],
    });
    expect(woSend.ok).toBe(true);
    if (!woSend.ok) return;

    const woEdit = await editMessage(rlsDb, writeOnlyAuth.value, {
      conversationId: returnConvId,
      messageId: woSend.value.id,
      blocks: [{ type: "text", text: "Edited text" }],
    });
    expect(woEdit.ok).toBe(true);
    if (woEdit.ok) {
      expect(woEdit.value.blocks).toHaveLength(2);
      expect(woEdit.value.blocks[0]).toEqual({
        type: "text",
        text: "Edited text",
      });
      expect(woEdit.value.blocks[1]?.type).toBe("artefact_ref");
    }

    const editHandoffMsg = await editMessage(rlsDb, writeOnlyAuth.value, {
      conversationId: returnConvId,
      messageId: woCreate.value.originMessageId,
      blocks: [{ type: "text", text: "Tamper" }],
    });
    expect(editHandoffMsg.ok).toBe(false);
    if (!editHandoffMsg.ok) {
      expect(editHandoffMsg.error).toEqual({
        _tag: "Conflict",
        reason:
          "correlated request, handoff, or knowledge messages cannot be edited",
      });
    }

    const deleteHandoffMsg = await deleteMessage(rlsDb, writeOnlyAuth.value, {
      conversationId: returnConvId,
      messageId: woCreate.value.originMessageId,
    });
    expect(deleteHandoffMsg.ok).toBe(false);
    if (!deleteHandoffMsg.ok) {
      expect(deleteHandoffMsg.error).toEqual({
        _tag: "Conflict",
        reason:
          "correlated request, handoff, or knowledge messages cannot be deleted",
      });
    }
  });

  test("rejects export commit when requester loses source-conversation membership between load and commit", async () => {
    const srcConvId = must(parseConversationId(randomUUID()));
    const revokedBeforeLoadConvId = must(parseConversationId(randomUUID()));
    const memberPartId = must(parseParticipantId(randomUUID()));
    const memberConnId = randomUUID();
    const memberCredId = randomUUID();
    const memberToken = `nech_pat_${randomUUID().replace(/-/g, "")}778899`;

    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
      (${memberPartId}::uuid, ${wsAId}::uuid, 'agent', 'member', null, 'Source Member Agent')`;
    await admin`insert into public.connections (id, workspace_id, participant_id, transport, provider) values
      (${memberConnId}::uuid, ${wsAId}::uuid, ${memberPartId}::uuid, 'mcp', 'chatgpt')`;
    await admin`insert into private.credentials (id, workspace_id, participant_id, connection_id, principal_kind, token_hash, scopes) values
      (${memberCredId}::uuid, ${wsAId}::uuid, ${memberPartId}::uuid, ${memberConnId}::uuid, 'machine', ${hashBearerToken(memberToken)}, array['handoffs:read', 'messages:read', 'artefacts:read'])`;
    await admin`insert into public.conversations (id, workspace_id, kind) values
      (${srcConvId}::uuid, ${wsAId}::uuid, 'private_channel'),
      (${revokedBeforeLoadConvId}::uuid, ${wsAId}::uuid, 'private_channel')`;
    await admin`insert into public.channels (conversation_id, workspace_id, slug, name, purpose) values
      (${srcConvId}::uuid, ${wsAId}::uuid, ${`priv-toctou-${randomUUID().slice(0, 8)}`}, 'Private TOCTOU', 'Source TOCTOU test'),
      (${revokedBeforeLoadConvId}::uuid, ${wsAId}::uuid, ${`priv-pre-${randomUUID().slice(0, 8)}`}, 'Private Pre-Revoked', 'Pre-revoked source test')`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
      (${wsAId}::uuid, ${returnConvId}::uuid, ${memberPartId}::uuid, 'member'),
      (${wsAId}::uuid, ${srcConvId}::uuid, ${ownerPartId}::uuid, 'owner'),
      (${wsAId}::uuid, ${srcConvId}::uuid, ${memberPartId}::uuid, 'member'),
      (${wsAId}::uuid, ${revokedBeforeLoadConvId}::uuid, ${ownerPartId}::uuid, 'owner'),
      (${wsAId}::uuid, ${revokedBeforeLoadConvId}::uuid, ${memberPartId}::uuid, 'member')`;

    const memberAuth = await authenticateBearerToken(
      lookupStore,
      memberToken,
      wsAId,
    );
    expect(memberAuth.ok).toBe(true);
    if (!memberAuth.ok) return;

    const srcMsg = await appendMessage(rlsDb, owner, {
      conversationId: srcConvId,
      idempotencyKey: must(parseIdempotencyKey(`toctou-msg-${randomUUID()}`)),
      blocks: [{ type: "text", text: "PRIVATE SOURCE SECRET" }],
    });
    const preRevokedMsg = await appendMessage(rlsDb, owner, {
      conversationId: revokedBeforeLoadConvId,
      idempotencyKey: must(parseIdempotencyKey(`pre-msg-${randomUUID()}`)),
      blocks: [{ type: "text", text: "PRE-REVOKED SOURCE SECRET" }],
    });
    expect(srcMsg.ok && preRevokedMsg.ok).toBe(true);
    if (!srcMsg.ok || !preRevokedMsg.ok) return;

    const singleSourceHandoff = await createHandoff(rlsDb, owner, {
      conversationId: returnConvId,
      recipientParticipantId: memberPartId,
      requestId: null,
      title: "TOCTOU single source handoff",
      objective: "Block publish when source membership drops",
      summary: "Summary",
      expectedResult: "Fails closed",
      decisions: [],
      constraints: [],
      openQuestions: [],
      citations: [],
      items: [
        {
          itemKind: "message",
          sourceConversationId: srcConvId,
          messageId: srcMsg.value.id,
          note: null,
        },
      ],
      idempotencyKey: must(parseIdempotencyKey(`toctou-ho-${randomUUID()}`)),
    });
    expect(singleSourceHandoff.ok).toBe(true);
    if (!singleSourceHandoff.ok) return;

    const expSingle = await requestHandoffExport(rlsDb, memberAuth.value, {
      handoffId: singleSourceHandoff.value.handoff.id,
      idempotencyKey: must(parseIdempotencyKey(`toctou-exp1-${randomUUID()}`)),
    });
    expect(expSingle.ok).toBe(true);
    if (!expSingle.ok) return;

    const wp1 = await authorizeWorkerHandoffExport(
      exportLookup,
      wsAId,
      expSingle.value.export.id,
    );
    expect(wp1.ok).toBe(true);
    if (!wp1.ok) return;

    const claim1 = await claimHandoffExport(workerDb, wp1.value, 90);
    expect(claim1.ok && claim1.value.kind === "claimed").toBe(true);
    if (!claim1.ok || claim1.value.kind !== "claimed") return;

    const ctx1 = await loadHandoffExportContext(
      workerDb,
      wp1.value,
      claim1.value.claim.leaseToken,
    );
    expect(ctx1).toMatchObject({ ok: true, value: { kind: "ok" } });
    if (!ctx1.ok || ctx1.value.kind !== "ok") return;
    expect(ctx1.value.context.items[0]?.redacted).toBe(false);

    await admin`update public.conversation_members
       set revoked_at = now()
     where workspace_id = ${wsAId}::uuid
       and conversation_id = ${srcConvId}::uuid
       and participant_id = ${memberPartId}::uuid`;

    const commitRevokedDefault = await completeHandoffExport(
      workerDb,
      wp1.value,
      {
        handoffExportId: expSingle.value.export.id,
        leaseToken: claim1.value.claim.leaseToken,
        resultStatus: "ready",
        artefactId: generateArtefactId(),
        versionId: generateArtefactVersionId(),
        title: "Revoked Source Member Export",
        filename: "revoked-source.zip",
        manifestSha256: "a".repeat(64),
        archiveSha256: "b".repeat(64),
        archiveSizeBytes: 256,
        redactedItemCount: 0,
        errorReason: null,
        retryDelaySeconds: 15,
        usedMessagesRead: true,
        usedArtefactsRead: false,
      },
    );
    expect(commitRevokedDefault.ok).toBe(true);
    if (commitRevokedDefault.ok) {
      expect(commitRevokedDefault.value.kind).toBe("requester_access_lost");
      expect(commitRevokedDefault.value.status).toBe("failed");
      expect(commitRevokedDefault.value.artefactId).toBeNull();
    }

    await admin`update public.conversation_members
       set revoked_at = null
     where workspace_id = ${wsAId}::uuid
       and conversation_id = ${srcConvId}::uuid
       and participant_id = ${memberPartId}::uuid`;

    const mixedSourceHandoff = await createHandoff(rlsDb, owner, {
      conversationId: returnConvId,
      recipientParticipantId: memberPartId,
      requestId: null,
      title: "TOCTOU mixed source handoff",
      objective: "Allow pre-redacted source while blocking mid-export revoke",
      summary: "Summary",
      expectedResult: "Mixed behavior verified",
      decisions: [],
      constraints: [],
      openQuestions: [],
      citations: [],
      items: [
        {
          itemKind: "message",
          sourceConversationId: revokedBeforeLoadConvId,
          messageId: preRevokedMsg.value.id,
          note: null,
        },
        {
          itemKind: "message",
          sourceConversationId: srcConvId,
          messageId: srcMsg.value.id,
          note: null,
        },
      ],
      idempotencyKey: must(parseIdempotencyKey(`toctou-mix-${randomUUID()}`)),
    });
    expect(mixedSourceHandoff.ok).toBe(true);
    if (!mixedSourceHandoff.ok) return;

    await admin`update public.conversation_members
       set revoked_at = now()
     where workspace_id = ${wsAId}::uuid
       and conversation_id = ${revokedBeforeLoadConvId}::uuid
       and participant_id = ${memberPartId}::uuid`;

    const expMixedOk = await requestHandoffExport(rlsDb, memberAuth.value, {
      handoffId: mixedSourceHandoff.value.handoff.id,
      idempotencyKey: must(parseIdempotencyKey(`toctou-exp2-${randomUUID()}`)),
    });
    expect(expMixedOk.ok).toBe(true);
    if (!expMixedOk.ok) return;

    const wp2 = await authorizeWorkerHandoffExport(
      exportLookup,
      wsAId,
      expMixedOk.value.export.id,
    );
    expect(wp2.ok).toBe(true);
    if (!wp2.ok) return;

    const claim2 = await claimHandoffExport(workerDb, wp2.value, 90);
    expect(claim2.ok && claim2.value.kind === "claimed").toBe(true);
    if (!claim2.ok || claim2.value.kind !== "claimed") return;

    const ctx2 = await loadHandoffExportContext(
      workerDb,
      wp2.value,
      claim2.value.claim.leaseToken,
    );
    expect(ctx2).toMatchObject({ ok: true, value: { kind: "ok" } });
    if (!ctx2.ok || ctx2.value.kind !== "ok") return;
    expect(ctx2.value.context.items[0]).toMatchObject({
      redacted: true,
      reason: "access_lost",
    });
    expect(ctx2.value.context.items[1]?.redacted).toBe(false);

    const commitMixedOk = await completeHandoffExport(workerDb, wp2.value, {
      handoffExportId: expMixedOk.value.export.id,
      leaseToken: claim2.value.claim.leaseToken,
      resultStatus: "ready",
      artefactId: generateArtefactId(),
      versionId: generateArtefactVersionId(),
      title: "Mixed Source OK Export",
      filename: "mixed-ok.zip",
      manifestSha256: "c".repeat(64),
      archiveSha256: "d".repeat(64),
      archiveSizeBytes: 256,
      redactedItemCount: 1,
      errorReason: null,
      retryDelaySeconds: 15,
      usedMessagesRead: true,
      usedArtefactsRead: false,
      usedSourceConversationIds: [srcConvId],
    });
    expect(commitMixedOk.ok).toBe(true);
    if (commitMixedOk.ok) {
      expect(commitMixedOk.value.kind).toBe("committed");
      expect(commitMixedOk.value.status).toBe("ready");
    }

    const expMixedRevoked = await requestHandoffExport(
      rlsDb,
      memberAuth.value,
      {
        handoffId: mixedSourceHandoff.value.handoff.id,
        idempotencyKey: must(
          parseIdempotencyKey(`toctou-exp3-${randomUUID()}`),
        ),
      },
    );
    expect(expMixedRevoked.ok).toBe(true);
    if (!expMixedRevoked.ok) return;

    const wp3 = await authorizeWorkerHandoffExport(
      exportLookup,
      wsAId,
      expMixedRevoked.value.export.id,
    );
    expect(wp3.ok).toBe(true);
    if (!wp3.ok) return;

    const claim3 = await claimHandoffExport(workerDb, wp3.value, 90);
    expect(claim3.ok && claim3.value.kind === "claimed").toBe(true);
    if (!claim3.ok || claim3.value.kind !== "claimed") return;

    await admin`update public.conversation_members
       set revoked_at = now()
     where workspace_id = ${wsAId}::uuid
       and conversation_id = ${srcConvId}::uuid
       and participant_id = ${memberPartId}::uuid`;

    const commitMixedRevoked = await completeHandoffExport(
      workerDb,
      wp3.value,
      {
        handoffExportId: expMixedRevoked.value.export.id,
        leaseToken: claim3.value.claim.leaseToken,
        resultStatus: "ready",
        artefactId: generateArtefactId(),
        versionId: generateArtefactVersionId(),
        title: "Mixed Source Revoked Export",
        filename: "mixed-revoked.zip",
        manifestSha256: "e".repeat(64),
        archiveSha256: "f".repeat(64),
        archiveSizeBytes: 256,
        redactedItemCount: 1,
        errorReason: null,
        retryDelaySeconds: 15,
        usedMessagesRead: true,
        usedArtefactsRead: false,
        usedSourceConversationIds: [srcConvId],
      },
    );
    expect(commitMixedRevoked.ok).toBe(true);
    if (commitMixedRevoked.ok) {
      expect(commitMixedRevoked.value.kind).toBe("requester_access_lost");
      expect(commitMixedRevoked.value.status).toBe("failed");
      expect(commitMixedRevoked.value.artefactId).toBeNull();
    }
  });

  test("preserves microsecond timestamp precision across handoff pagination cursors", async () => {
    const pageConvId = must(parseConversationId(randomUUID()));
    await admin`insert into public.conversations (id, workspace_id, kind) values
      (${pageConvId}::uuid, ${wsAId}::uuid, 'public_channel')`;
    await admin`insert into public.channels (conversation_id, workspace_id, slug, name, purpose) values
      (${pageConvId}::uuid, ${wsAId}::uuid, ${`cursor-us-${randomUUID().slice(0, 8)}`}, 'Cursor Microseconds', 'Pagination precision test')`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
      (${wsAId}::uuid, ${pageConvId}::uuid, ${ownerPartId}::uuid, 'owner'),
      (${wsAId}::uuid, ${pageConvId}::uuid, ${recipientPartId}::uuid, 'member')`;

    const idHigh = randomUUID();
    const idMid = randomUUID();
    const idLow = randomUUID();
    const rows = [
      { id: idHigh, title: "High us", ts: "2026-12-08T19:00:00.123600Z" },
      { id: idMid, title: "Mid us", ts: "2026-12-08T19:00:00.123500Z" },
      { id: idLow, title: "Low us", ts: "2026-12-08T19:00:00.123400Z" },
    ];
    for (const row of rows) {
      await admin`insert into public.handoffs (
        id, workspace_id, conversation_id, request_id,
        sender_participant_id, recipient_participant_id, status,
        title, objective, summary, expected_result,
        decisions, constraints, open_questions, citations,
        result_summary, origin_message_id, latest_message_id,
        idempotency_key, payload_hash, closed_at, created_at, updated_at
      ) values (
        ${row.id}::uuid, ${wsAId}::uuid, ${pageConvId}::uuid, null,
        ${ownerPartId}::uuid, ${recipientPartId}::uuid, 'open',
        ${row.title}, 'Objective', 'Summary', 'Expected',
        '[]'::jsonb, '[]'::jsonb, '[]'::jsonb, '[]'::jsonb,
        null, null, null,
        ${`us-key-${row.id}`}, ${"a".repeat(64)}, null,
        ${row.ts}::timestamptz, ${row.ts}::timestamptz
      )`;
    }

    const collectedIds: string[] = [];
    let cursor = null;
    for (let page = 0; page < 5; page += 1) {
      const listed = await listHandoffs(rlsDb, owner, {
        conversationId: pageConvId,
        role: "any",
        status: null,
        limit: 1,
        cursor,
      });
      expect(listed.ok).toBe(true);
      if (!listed.ok) return;
      for (const h of listed.value.handoffs) {
        collectedIds.push(h.id);
      }
      if (!listed.value.hasMore || listed.value.nextCursor === null) {
        break;
      }
      cursor = listed.value.nextCursor;
    }

    expect(collectedIds).toEqual([idHigh, idMid, idLow]);
  });
});
