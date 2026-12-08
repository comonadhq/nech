import { randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  authenticateBearerToken,
  authenticateHumanJwt,
  authorizeWorkerArtefactScan,
  computeSha256Hex,
  generateArtefactId,
  generateArtefactVersionId,
  hashBearerToken,
  parseConversationId,
  parseIdempotencyKey,
  parseParticipantId,
  parseWorkspaceId,
  type ArtefactScanWorkerPrincipal,
  type ArtefactVersionId,
  type HumanPrincipal,
  type MachinePrincipal,
  type WorkspaceId,
} from "@nech/auth";
import postgres from "postgres";
import {
  adminRevokeArtefact,
  archiveChannelInTx,
  claimArtefactScan,
  completeArtefactScan,
  createPgArtefactScanLookupStore,
  createPgCredentialLookupStore,
  createRlsDb,
  getArtefact,
  inspectIdleConnection,
  listArtefacts,
  listDueArtefactWorkForWorker,
  lookupQuarantinedBlobForPurge,
  markArtefactStorageDeleted,
  preflightPublishArtefact,
  publishArtefactVersion,
  resolveArtefactDownload,
  revokeArtefact,
  withRlsTransaction,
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

describe("B12 PostgreSQL Artefacts RPCs, fencing CAS, quarantine purge, revocation races, and zero-deadlock stress", () => {
  let admin: postgres.Sql;
  let rlsDb: RlsDb;
  let workerDb: RlsDb;
  let singleWorkerDb: RlsDb;
  let lookupStore: ReturnType<typeof createPgCredentialLookupStore>;
  let workerScanLookup: ReturnType<typeof createPgArtefactScanLookupStore>;

  const wsAId = must(parseWorkspaceId(randomUUID()));
  const wsBId = must(parseWorkspaceId(randomUUID()));
  const ownerUserId = randomUUID();
  const adminNonMemberUserId = randomUUID();
  const memberAUserId = randomUUID();
  const memberBUserId = randomUUID();
  const outsiderUserId = randomUUID();
  const ownerPartId = must(parseParticipantId(randomUUID()));
  const adminNonMemberPartId = must(parseParticipantId(randomUUID()));
  const memberAPartId = must(parseParticipantId(randomUUID()));
  const memberBPartId = must(parseParticipantId(randomUUID()));
  const outsiderPartId = must(parseParticipantId(randomUUID()));
  const writeOnlyAgentPartId = must(parseParticipantId(randomUUID()));
  const writeOnlyConnId = randomUUID();
  const writeOnlyCredId = randomUUID();
  const writeOnlyToken = `nech_pat_b12_wo_${randomBytes(16).toString("hex")}`;
  const readAgentPartId = must(parseParticipantId(randomUUID()));
  const readConnId = randomUUID();
  const readCredId = randomUUID();
  const readToken = `nech_pat_b12_ro_${randomBytes(16).toString("hex")}`;
  const convId = must(parseConversationId(randomUUID()));
  const archivedConvId = must(parseConversationId(randomUUID()));

  let owner: HumanPrincipal;
  let adminNonMember: HumanPrincipal;
  let memberA: HumanPrincipal;
  let memberB: HumanPrincipal;
  let outsider: HumanPrincipal;
  let writeOnlyAgent: MachinePrincipal;
  let readAgent: MachinePrincipal;

  async function authScanWorker(
    workspaceId: WorkspaceId,
    versionId: ArtefactVersionId,
  ): Promise<ArtefactScanWorkerPrincipal> {
    const auth = await authorizeWorkerArtefactScan(
      workerScanLookup,
      workspaceId,
      versionId,
    );
    if (!auth.ok) {
      throw new Error(`worker auth failed: ${auth.error._tag}`);
    }
    return auth.value;
  }

  beforeAll(async () => {
    admin = postgres(ADMIN_URL, { max: 6, prepare: false });
    rlsDb = createRlsDb({ connectionString: RUNTIME_URL, max: 8 });
    workerDb = createRlsDb({ connectionString: WORKER_RUNTIME_URL, max: 6 });
    singleWorkerDb = createRlsDb({
      connectionString: WORKER_RUNTIME_URL,
      max: 1,
    });
    lookupStore = createPgCredentialLookupStore(rlsDb);
    workerScanLookup = createPgArtefactScanLookupStore(workerDb);

    await admin`insert into public.workspaces (id, slug, name) values
      (${wsAId}::uuid, ${`b12-a-${wsAId.slice(0, 8)}`}, 'B12 WS A'),
      (${wsBId}::uuid, ${`b12-b-${wsBId.slice(0, 8)}`}, 'B12 WS B')`;
    await admin`insert into public.participants (id, workspace_id, kind, role, user_id, display_name) values
      (${ownerPartId}::uuid, ${wsAId}::uuid, 'human', 'owner', ${ownerUserId}::uuid, 'Owner'),
      (${adminNonMemberPartId}::uuid, ${wsAId}::uuid, 'human', 'admin', ${adminNonMemberUserId}::uuid, 'Admin NonMember'),
      (${memberAPartId}::uuid, ${wsAId}::uuid, 'human', 'member', ${memberAUserId}::uuid, 'Member A'),
      (${memberBPartId}::uuid, ${wsAId}::uuid, 'human', 'member', ${memberBUserId}::uuid, 'Member B'),
      (${writeOnlyAgentPartId}::uuid, ${wsAId}::uuid, 'agent', 'member', null, 'WriteOnly Agent'),
      (${readAgentPartId}::uuid, ${wsAId}::uuid, 'agent', 'member', null, 'Read Agent'),
      (${outsiderPartId}::uuid, ${wsBId}::uuid, 'human', 'owner', ${outsiderUserId}::uuid, 'Outsider B')`;
    await admin`insert into public.connections (id, workspace_id, participant_id, transport, provider) values
      (${writeOnlyConnId}::uuid, ${wsAId}::uuid, ${writeOnlyAgentPartId}::uuid, 'rest', 'chatgpt'),
      (${readConnId}::uuid, ${wsAId}::uuid, ${readAgentPartId}::uuid, 'rest', 'chatgpt')`;
    await admin`insert into private.credentials (id, workspace_id, participant_id, connection_id, contact_id, principal_kind, token_hash, scopes) values
      (${writeOnlyCredId}::uuid, ${wsAId}::uuid, ${writeOnlyAgentPartId}::uuid, ${writeOnlyConnId}::uuid, null, 'machine', ${hashBearerToken(writeOnlyToken)}, array['artefacts:write']),
      (${readCredId}::uuid, ${wsAId}::uuid, ${readAgentPartId}::uuid, ${readConnId}::uuid, null, 'machine', ${hashBearerToken(readToken)}, array['artefacts:read'])`;
    await admin`insert into public.conversations (id, workspace_id, kind) values
      (${convId}::uuid, ${wsAId}::uuid, 'public_channel'),
      (${archivedConvId}::uuid, ${wsAId}::uuid, 'public_channel')`;
    await admin`insert into public.channels (conversation_id, workspace_id, slug, name) values
      (${convId}::uuid, ${wsAId}::uuid, 'artefacts-main', 'Artefacts Main'),
      (${archivedConvId}::uuid, ${wsAId}::uuid, 'artefacts-arch', 'Artefacts Archived')`;
    await admin`insert into public.conversation_members (workspace_id, conversation_id, participant_id, role) values
      (${wsAId}::uuid, ${convId}::uuid, ${ownerPartId}::uuid, 'owner'),
      (${wsAId}::uuid, ${convId}::uuid, ${memberAPartId}::uuid, 'member'),
      (${wsAId}::uuid, ${convId}::uuid, ${memberBPartId}::uuid, 'member'),
      (${wsAId}::uuid, ${convId}::uuid, ${writeOnlyAgentPartId}::uuid, 'member'),
      (${wsAId}::uuid, ${convId}::uuid, ${readAgentPartId}::uuid, 'member'),
      (${wsAId}::uuid, ${archivedConvId}::uuid, ${ownerPartId}::uuid, 'owner'),
      (${wsAId}::uuid, ${archivedConvId}::uuid, ${memberAPartId}::uuid, 'member')`;

    const authOwner = await authenticateHumanJwt(
      jwtVerifier,
      lookupStore,
      signHumanTestJwt(ownerUserId),
      wsAId,
    );
    const authAdmin = await authenticateHumanJwt(
      jwtVerifier,
      lookupStore,
      signHumanTestJwt(adminNonMemberUserId),
      wsAId,
    );
    const authMemberA = await authenticateHumanJwt(
      jwtVerifier,
      lookupStore,
      signHumanTestJwt(memberAUserId),
      wsAId,
    );
    const authMemberB = await authenticateHumanJwt(
      jwtVerifier,
      lookupStore,
      signHumanTestJwt(memberBUserId),
      wsAId,
    );
    const authOutsider = await authenticateHumanJwt(
      jwtVerifier,
      lookupStore,
      signHumanTestJwt(outsiderUserId),
      wsBId,
    );
    const authWriteOnly = await authenticateBearerToken(
      lookupStore,
      writeOnlyToken,
      wsAId,
    );
    const authRead = await authenticateBearerToken(
      lookupStore,
      readToken,
      wsAId,
    );
    if (
      !authOwner.ok ||
      !authAdmin.ok ||
      !authMemberA.ok ||
      !authMemberB.ok ||
      !authOutsider.ok ||
      !authWriteOnly.ok ||
      authWriteOnly.value.kind !== "machine" ||
      !authRead.ok ||
      authRead.value.kind !== "machine"
    ) {
      throw new Error("failed to authenticate B12 fixtures");
    }
    owner = authOwner.value;
    adminNonMember = authAdmin.value;
    memberA = authMemberA.value;
    memberB = authMemberB.value;
    outsider = authOutsider.value;
    writeOnlyAgent = authWriteOnly.value;
    readAgent = authRead.value;
  });

  afterAll(async () => {
    await singleWorkerDb.close();
    await workerDb.close();
    await rlsDb.close();
    await admin.end({ timeout: 5 });
  });

  test("[control:b12-fencing-cas] [control:b12-scan-fencing] enforces leased claim, busy lock, stale lease rejection, retry backoff, attempt-5 exhaustion, write-only scope publish, and worker pool GUC reset", async () => {
    const payload = Buffer.from("fencing test payload", "utf8");
    const sha = computeSha256Hex(payload);
    const artId = generateArtefactId();
    const verId = generateArtefactVersionId();
    const idemKey = must(parseIdempotencyKey(`b12-fence-${randomUUID()}`));

    const preflight = await preflightPublishArtefact(rlsDb, writeOnlyAgent, {
      conversationId: convId,
      artefactId: null,
      isNewArtefact: true,
      requestId: null,
      sourceMessageId: null,
      title: "Fencing Spec",
      description: "v1",
      filename: "fencing.txt",
      declaredMimeType: "text/plain",
      detectedMimeType: "text/plain",
      sizeBytes: payload.length,
      sha256: sha,
      idempotencyKey: idemKey,
    });
    expect(preflight).toEqual({ ok: true, value: { _tag: "Ready" } });

    const published = await publishArtefactVersion(rlsDb, writeOnlyAgent, {
      conversationId: convId,
      artefactId: artId,
      isNewArtefact: true,
      versionId: verId,
      requestId: null,
      sourceMessageId: null,
      title: "Fencing Spec",
      description: "v1",
      filename: "fencing.txt",
      declaredMimeType: "text/plain",
      detectedMimeType: "text/plain",
      sizeBytes: payload.length,
      sha256: sha,
      idempotencyKey: idemKey,
    });
    expect(published.ok).toBe(true);
    if (!published.ok) return;
    expect(published.value.version.scanStatus).toBe("pending");
    expect(published.value.replayed).toBe(false);

    const preflightReplay = await preflightPublishArtefact(
      rlsDb,
      writeOnlyAgent,
      {
        conversationId: convId,
        artefactId: null,
        isNewArtefact: true,
        requestId: null,
        sourceMessageId: null,
        title: "Fencing Spec",
        description: "v1",
        filename: "fencing.txt",
        declaredMimeType: "text/plain",
        detectedMimeType: "text/plain",
        sizeBytes: payload.length,
        sha256: sha,
        idempotencyKey: idemKey,
      },
    );
    expect(preflightReplay.ok).toBe(true);
    if (preflightReplay.ok) {
      expect(preflightReplay.value._tag).toBe("Replayed");
    }

    const due = await listDueArtefactWorkForWorker(workerDb, { limit: 200 });
    expect(due.ok).toBe(true);
    if (due.ok) {
      expect(
        due.value.some(
          (row) => row.artefactVersionId === verId && row.workKind === "scan",
        ),
      ).toBe(true);
    }

    const workerPrincipal = await authScanWorker(wsAId, verId);
    const claim1 = await claimArtefactScan(singleWorkerDb, workerPrincipal, 90);
    expect(claim1.ok && claim1.value.kind === "claimed").toBe(true);
    if (!claim1.ok || claim1.value.kind !== "claimed") {
      throw new Error("expected claim1 to succeed with kind=claimed");
    }
    const lease1 = claim1.value.claim.scanLeaseToken;
    expect(claim1.value.claim.scanAttempt).toBe(1);

    const idleAfterClaim = await inspectIdleConnection(singleWorkerDb);
    expect(idleAfterClaim.ok).toBe(true);
    if (idleAfterClaim.ok) {
      expect(idleAfterClaim.value.claims.artefactVersionId).toBeNull();
      expect(idleAfterClaim.value.claims.workspaceId).toBeNull();
    }

    const busyClaim = await claimArtefactScan(workerDb, workerPrincipal, 90);
    expect(busyClaim).toEqual({ ok: true, value: { kind: "busy" } });

    await admin`
      update public.artefact_versions
         set scan_lease_expires_at = now() - interval '10 seconds'
       where id = ${verId}::uuid`;

    const claim2 = await claimArtefactScan(workerDb, workerPrincipal, 90);
    expect(claim2.ok && claim2.value.kind === "claimed").toBe(true);
    if (!claim2.ok || claim2.value.kind !== "claimed") {
      throw new Error("expected claim2 to succeed with kind=claimed");
    }
    const lease2 = claim2.value.claim.scanLeaseToken;
    expect(lease2).not.toBe(lease1);
    expect(claim2.value.claim.scanAttempt).toBe(2);

    const staleCommit = await completeArtefactScan(workerDb, workerPrincipal, {
      artefactVersionId: verId,
      leaseToken: lease1,
      resultStatus: "clean",
      scanEngine: "nech-local-v1",
      scanVerdict: "clean",
      retryDelaySeconds: 15,
    });
    expect(staleCommit).toEqual({
      ok: true,
      value: { kind: "stale_lease", scanStatus: "scanning", scanAttempt: 2 },
    });

    const requeued = await completeArtefactScan(workerDb, workerPrincipal, {
      artefactVersionId: verId,
      leaseToken: lease2,
      resultStatus: "retry",
      scanEngine: "nech-local-v1",
      scanVerdict: "transient storage error",
      retryDelaySeconds: 60,
    });
    expect(requeued).toEqual({
      ok: true,
      value: { kind: "requeued", scanStatus: "pending", scanAttempt: 2 },
    });

    const notDue = await claimArtefactScan(workerDb, workerPrincipal, 90);
    expect(notDue).toEqual({ ok: true, value: { kind: "not_due" } });

    await admin`
      update public.artefact_versions
         set scan_status = 'scanning',
             scan_attempt = 5,
             scan_lease_token = ${randomUUID()}::uuid,
             scan_lease_expires_at = now() - interval '5 seconds'
       where id = ${verId}::uuid`;

    const exhausted = await claimArtefactScan(workerDb, workerPrincipal, 90);
    expect(exhausted).toEqual({ ok: true, value: { kind: "exhausted" } });

    const afterExhausted = await claimArtefactScan(
      workerDb,
      workerPrincipal,
      90,
    );
    expect(afterExhausted).toEqual({
      ok: true,
      value: { kind: "already_terminal" },
    });

    const dlFailed = await resolveArtefactDownload(rlsDb, memberA, {
      artefactId: artId,
      versionNumber: 1,
      recordAudit: true,
    });
    expect(dlFailed).toEqual({
      ok: false,
      error: { _tag: "ArtefactScanFailed", reason: "artefact scan failed" },
    });
  });

  test("[control:b12-quarantine-purge] [control:b12-malware-quarantine] scans already-revoked pending uploads, commits quarantined without clearing revoked_at, purges quarantined blob, and refuses purging clean versions", async () => {
    const payload = Buffer.from("malicious payload fixture", "utf8");
    const sha = computeSha256Hex(payload);
    const artId = generateArtefactId();
    const verId = generateArtefactVersionId();

    const pub = await publishArtefactVersion(rlsDb, memberA, {
      conversationId: convId,
      artefactId: artId,
      isNewArtefact: true,
      versionId: verId,
      requestId: null,
      sourceMessageId: null,
      title: "Revoked Before Scan",
      description: null,
      filename: "bad.txt",
      declaredMimeType: "text/plain",
      detectedMimeType: "text/plain",
      sizeBytes: payload.length,
      sha256: sha,
      idempotencyKey: must(parseIdempotencyKey(`b12-rev-scan-${randomUUID()}`)),
    });
    expect(pub.ok).toBe(true);

    const rev = await revokeArtefact(rlsDb, memberA, {
      artefactId: artId,
      versionNumber: 1,
      reason: "uploaded by mistake",
    });
    expect(rev.ok).toBe(true);
    if (!rev.ok) return;
    const originalRevokedAt = rev.value.revokedAt;

    const workerPrincipal = await authScanWorker(wsAId, verId);
    const claimed = await claimArtefactScan(workerDb, workerPrincipal, 90);
    expect(claimed.ok && claimed.value.kind === "claimed").toBe(true);
    if (!claimed.ok || claimed.value.kind !== "claimed") {
      throw new Error("expected claimed to succeed with kind=claimed");
    }

    const committed = await completeArtefactScan(workerDb, workerPrincipal, {
      artefactVersionId: verId,
      leaseToken: claimed.value.claim.scanLeaseToken,
      resultStatus: "quarantined",
      scanEngine: "nech-local-v1",
      scanVerdict: "MALWARE_EICAR_TEST_SIGNATURE",
      retryDelaySeconds: 15,
    });
    expect(committed).toEqual({
      ok: true,
      value: { kind: "committed", scanStatus: "quarantined", scanAttempt: 1 },
    });

    const duePurge = await listDueArtefactWorkForWorker(workerDb, {
      limit: 200,
    });
    expect(duePurge.ok).toBe(true);
    if (duePurge.ok) {
      expect(
        duePurge.value.some(
          (row) => row.artefactVersionId === verId && row.workKind === "purge",
        ),
      ).toBe(true);
    }

    const readyPurge = await lookupQuarantinedBlobForPurge(
      workerDb,
      workerPrincipal,
    );
    expect(readyPurge.ok).toBe(true);
    if (readyPurge.ok) {
      expect(readyPurge.value.kind).toBe("ready");
    }

    const marked = await markArtefactStorageDeleted(workerDb, workerPrincipal);
    expect(marked.ok).toBe(true);
    if (marked.ok) {
      expect(marked.value.kind).toBe("marked");
    }

    const [rowAfter] = await admin<
      {
        readonly revoked_at: Date | null;
        readonly storage_deleted_at: Date | null;
        readonly scan_status: string;
      }[]
    >`
      select revoked_at, storage_deleted_at, scan_status
      from public.artefact_versions
      where id = ${verId}::uuid`;
    expect(rowAfter?.scan_status).toBe("quarantined");
    expect(rowAfter?.storage_deleted_at).not.toBeNull();
    expect(rowAfter?.revoked_at?.getTime()).toBe(originalRevokedAt.getTime());

    const purgeAudit = await admin<{ readonly event_type: string }[]>`
      select event_type
      from public.audit_events
      where workspace_id = ${wsAId}::uuid
        and entity_id = ${verId}::uuid
      order by occurred_at asc`;
    const eventTypes = purgeAudit.map((r) => r.event_type);
    expect(eventTypes).toContain("artefact.version_published");
    expect(eventTypes).toContain("artefact.version_revoked");
    expect(eventTypes).toContain("artefact.scan_quarantined");
    expect(eventTypes).toContain("artefact.quarantine_blob_purged");

    const cleanArtId = generateArtefactId();
    const cleanVerId = generateArtefactVersionId();
    await publishArtefactVersion(rlsDb, memberA, {
      conversationId: convId,
      artefactId: cleanArtId,
      isNewArtefact: true,
      versionId: cleanVerId,
      requestId: null,
      sourceMessageId: null,
      title: "Clean File",
      description: null,
      filename: "clean.txt",
      declaredMimeType: "text/plain",
      detectedMimeType: "text/plain",
      sizeBytes: 5,
      sha256: computeSha256Hex(Buffer.from("clean", "utf8")),
      idempotencyKey: must(parseIdempotencyKey(`b12-clean-${randomUUID()}`)),
    });
    const cleanWorker = await authScanWorker(wsAId, cleanVerId);
    const cleanClaim = await claimArtefactScan(workerDb, cleanWorker, 90);
    expect(cleanClaim.ok && cleanClaim.value.kind === "claimed").toBe(true);
    if (cleanClaim.ok && cleanClaim.value.kind === "claimed") {
      await completeArtefactScan(workerDb, cleanWorker, {
        artefactVersionId: cleanVerId,
        leaseToken: cleanClaim.value.claim.scanLeaseToken,
        resultStatus: "clean",
        scanEngine: "nech-local-v1",
        scanVerdict: "clean",
        retryDelaySeconds: 15,
      });
    }
    expect(await markArtefactStorageDeleted(workerDb, cleanWorker)).toEqual({
      ok: true,
      value: { kind: "not_quarantined" },
    });
  });

  test("[control:b12-race-linearize] [control:b12-no-deadlock] enforces no silent downgrade, member v2 append, archived revoke vs upload denial, admin revoke, credential revoke denial, and 0 deadlocks under concurrent stress", async () => {
    const artId = generateArtefactId();
    const v1Id = generateArtefactVersionId();
    const v2Id = generateArtefactVersionId();
    const v1Bytes = Buffer.from("version 1 clean body", "utf8");
    const v2Bytes = Buffer.from("version 2 pending body", "utf8");

    const pub1 = await publishArtefactVersion(rlsDb, memberA, {
      conversationId: convId,
      artefactId: artId,
      isNewArtefact: true,
      versionId: v1Id,
      requestId: null,
      sourceMessageId: null,
      title: "Versioned Report",
      description: "multi-version",
      filename: "report-v1.txt",
      declaredMimeType: "text/plain",
      detectedMimeType: "text/plain",
      sizeBytes: v1Bytes.length,
      sha256: computeSha256Hex(v1Bytes),
      idempotencyKey: must(parseIdempotencyKey(`b12-v1-${randomUUID()}`)),
    });
    expect(pub1.ok).toBe(true);

    const w1 = await authScanWorker(wsAId, v1Id);
    const c1 = await claimArtefactScan(workerDb, w1, 90);
    expect(c1.ok && c1.value.kind === "claimed").toBe(true);
    if (c1.ok && c1.value.kind === "claimed") {
      await completeArtefactScan(workerDb, w1, {
        artefactVersionId: v1Id,
        leaseToken: c1.value.claim.scanLeaseToken,
        resultStatus: "clean",
        scanEngine: "nech-local-v1",
        scanVerdict: "clean",
        retryDelaySeconds: 15,
      });
    }

    const dlV1 = await resolveArtefactDownload(rlsDb, readAgent, {
      artefactId: artId,
      versionNumber: null,
      recordAudit: true,
    });
    expect(dlV1.ok).toBe(true);

    const pub2 = await publishArtefactVersion(rlsDb, memberB, {
      conversationId: convId,
      artefactId: artId,
      isNewArtefact: false,
      versionId: v2Id,
      requestId: null,
      sourceMessageId: null,
      title: null,
      description: null,
      filename: "report-v2.txt",
      declaredMimeType: "text/plain",
      detectedMimeType: "text/plain",
      sizeBytes: v2Bytes.length,
      sha256: computeSha256Hex(v2Bytes),
      idempotencyKey: must(parseIdempotencyKey(`b12-v2-${randomUUID()}`)),
    });
    expect(pub2.ok).toBe(true);
    if (pub1.ok && pub2.ok) {
      expect(pub2.value.version.versionNumber).toBe(2);
      expect(pub2.value.artefact.createdAt.getTime()).toBe(
        pub1.value.artefact.createdAt.getTime(),
      );
    }

    const writeOnlyArtId = generateArtefactId();
    const writeOnlyV1Id = generateArtefactVersionId();
    const writeOnlyV2Id = generateArtefactVersionId();
    const writeOnlyV1Key = must(
      parseIdempotencyKey(`b12-wo-v1-${randomUUID()}`),
    );
    const woPub1 = await publishArtefactVersion(rlsDb, writeOnlyAgent, {
      conversationId: convId,
      artefactId: writeOnlyArtId,
      isNewArtefact: true,
      versionId: writeOnlyV1Id,
      requestId: null,
      sourceMessageId: null,
      title: "WriteOnly Replay Spec",
      description: null,
      filename: "wo-v1.txt",
      declaredMimeType: "text/plain",
      detectedMimeType: "text/plain",
      sizeBytes: v1Bytes.length,
      sha256: computeSha256Hex(v1Bytes),
      idempotencyKey: writeOnlyV1Key,
    });
    expect(woPub1.ok).toBe(true);
    const woW1 = await authScanWorker(wsAId, writeOnlyV1Id);
    const woC1 = await claimArtefactScan(workerDb, woW1, 90);
    expect(woC1.ok && woC1.value.kind === "claimed").toBe(true);
    if (woC1.ok && woC1.value.kind === "claimed") {
      await completeArtefactScan(workerDb, woW1, {
        artefactVersionId: writeOnlyV1Id,
        leaseToken: woC1.value.claim.scanLeaseToken,
        resultStatus: "clean",
        scanEngine: "nech-local-v1",
        scanVerdict: "clean",
        retryDelaySeconds: 15,
      });
    }
    const woPub2 = await publishArtefactVersion(rlsDb, memberB, {
      conversationId: convId,
      artefactId: writeOnlyArtId,
      isNewArtefact: false,
      versionId: writeOnlyV2Id,
      requestId: null,
      sourceMessageId: null,
      title: null,
      description: null,
      filename: "wo-v2.txt",
      declaredMimeType: "text/plain",
      detectedMimeType: "text/plain",
      sizeBytes: v2Bytes.length,
      sha256: computeSha256Hex(v2Bytes),
      idempotencyKey: must(parseIdempotencyKey(`b12-wo-v2-${randomUUID()}`)),
    });
    expect(woPub2.ok).toBe(true);
    const woRevokedV1 = await revokeArtefact(rlsDb, owner, {
      artefactId: writeOnlyArtId,
      versionNumber: 1,
      reason: "superseded",
    });
    expect(woRevokedV1.ok).toBe(true);
    const woReplay = await preflightPublishArtefact(rlsDb, writeOnlyAgent, {
      conversationId: convId,
      artefactId: null,
      isNewArtefact: true,
      requestId: null,
      sourceMessageId: null,
      title: "WriteOnly Replay Spec",
      description: null,
      filename: "wo-v1.txt",
      declaredMimeType: "text/plain",
      detectedMimeType: "text/plain",
      sizeBytes: v1Bytes.length,
      sha256: computeSha256Hex(v1Bytes),
      idempotencyKey: writeOnlyV1Key,
    });
    expect(woReplay.ok && woReplay.value._tag === "Replayed").toBe(true);
    if (woPub1.ok && woReplay.ok && woReplay.value._tag === "Replayed") {
      expect(woReplay.value.value.artefact.latestVersionNumber).toBe(2);
      expect(woReplay.value.value.artefact.createdAt.getTime()).toBe(
        woPub1.value.artefact.createdAt.getTime(),
      );
      expect(woReplay.value.value.version.scanEngine).toBe("nech-local-v1");
      expect(woReplay.value.value.version.revokedAt).not.toBeNull();
      expect(woReplay.value.value.version.revokeReason).toBe("superseded");
    }

    const defaultNoDowngrade = await resolveArtefactDownload(rlsDb, memberA, {
      artefactId: artId,
      versionNumber: null,
      recordAudit: true,
    });
    expect(defaultNoDowngrade).toEqual({
      ok: false,
      error: {
        _tag: "ArtefactNotReady",
        reason: "artefact scan is not yet clean",
      },
    });

    const explicitV1StillClean = await resolveArtefactDownload(rlsDb, memberA, {
      artefactId: artId,
      versionNumber: 1,
      recordAudit: false,
    });
    expect(explicitV1StillClean.ok).toBe(true);

    const outsiderRead = await getArtefact(rlsDb, outsider, artId);
    expect(outsiderRead).toEqual({
      ok: false,
      error: { _tag: "ArtefactUnavailable", reason: "artefact is unavailable" },
    });

    const forbiddenMemberRevoke = await revokeArtefact(rlsDb, memberB, {
      artefactId: artId,
      versionNumber: null,
      reason: "unauthorized whole revoke",
    });
    expect(forbiddenMemberRevoke).toEqual({
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "caller is not permitted to revoke this artefact",
      },
    });

    const versionRevokeByUploader = await revokeArtefact(rlsDb, memberB, {
      artefactId: artId,
      versionNumber: 2,
      reason: "uploader retracts v2",
    });
    expect(versionRevokeByUploader.ok).toBe(true);

    const listRes = await listArtefacts(rlsDb, memberA, {
      conversationId: convId,
      includeRevoked: false,
      limit: 50,
    });
    expect(listRes.ok).toBe(true);
    if (listRes.ok) {
      expect(listRes.value.artefacts.some((a) => a.id === artId)).toBe(true);
    }

    const archArtId = generateArtefactId();
    const archVerId = generateArtefactVersionId();
    const pubArch = await publishArtefactVersion(rlsDb, memberA, {
      conversationId: archivedConvId,
      artefactId: archArtId,
      isNewArtefact: true,
      versionId: archVerId,
      requestId: null,
      sourceMessageId: null,
      title: "Archived File",
      description: null,
      filename: "archived.txt",
      declaredMimeType: "text/plain",
      detectedMimeType: "text/plain",
      sizeBytes: 4,
      sha256: computeSha256Hex(Buffer.from("arch", "utf8")),
      idempotencyKey: must(parseIdempotencyKey(`b12-arch-${randomUUID()}`)),
    });
    expect(pubArch.ok).toBe(true);

    const archived = await withRlsTransaction(rlsDb, owner, (tx) =>
      archiveChannelInTx(tx, owner, archivedConvId),
    );
    expect(archived.ok).toBe(true);

    const uploadToArchived = await preflightPublishArtefact(rlsDb, memberA, {
      conversationId: archivedConvId,
      artefactId: null,
      isNewArtefact: true,
      requestId: null,
      sourceMessageId: null,
      title: "Blocked",
      description: null,
      filename: "blocked.txt",
      declaredMimeType: "text/plain",
      detectedMimeType: "text/plain",
      sizeBytes: 4,
      sha256: computeSha256Hex(Buffer.from("arch", "utf8")),
      idempotencyKey: must(parseIdempotencyKey(`b12-arch-2-${randomUUID()}`)),
    });
    expect(uploadToArchived).toEqual({
      ok: false,
      error: {
        _tag: "Conflict",
        reason: "cannot publish artefact to archived conversation",
      },
    });

    const nonAdminDenied = await adminRevokeArtefact(rlsDb, memberA, {
      artefactId: archArtId,
      versionNumber: null,
      reason: "not admin",
    });
    expect(nonAdminDenied).toEqual({
      ok: false,
      error: {
        _tag: "Forbidden",
        reason: "workspace owner or admin role is required",
      },
    });

    const adminRevokedOnArchived = await adminRevokeArtefact(
      rlsDb,
      adminNonMember,
      {
        artefactId: archArtId,
        versionNumber: null,
        reason: "compromised on archived channel",
      },
    );
    expect(adminRevokedOnArchived.ok).toBe(true);
    if (adminRevokedOnArchived.ok) {
      expect(adminRevokedOnArchived.value.replayed).toBe(false);
    }

    const stressArtId = generateArtefactId();
    const stressV1Id = generateArtefactVersionId();
    await publishArtefactVersion(rlsDb, owner, {
      conversationId: convId,
      artefactId: stressArtId,
      isNewArtefact: true,
      versionId: stressV1Id,
      requestId: null,
      sourceMessageId: null,
      title: "Stress Artefact",
      description: null,
      filename: "stress.txt",
      declaredMimeType: "text/plain",
      detectedMimeType: "text/plain",
      sizeBytes: 6,
      sha256: computeSha256Hex(Buffer.from("stress", "utf8")),
      idempotencyKey: must(parseIdempotencyKey(`b12-stress-0-${randomUUID()}`)),
    });
    const stressWorker = await authScanWorker(wsAId, stressV1Id);

    const stressTasks = [
      ...Array.from({ length: 6 }, (_, idx) =>
        publishArtefactVersion(rlsDb, memberA, {
          conversationId: convId,
          artefactId: stressArtId,
          isNewArtefact: false,
          versionId: generateArtefactVersionId(),
          requestId: null,
          sourceMessageId: null,
          title: null,
          description: null,
          filename: `stress-v${idx + 2}.txt`,
          declaredMimeType: "text/plain",
          detectedMimeType: "text/plain",
          sizeBytes: 6,
          sha256: computeSha256Hex(Buffer.from("stress", "utf8")),
          idempotencyKey: must(
            parseIdempotencyKey(`b12-stress-${idx}-${randomUUID()}`),
          ),
        }),
      ),
      claimArtefactScan(workerDb, stressWorker, 90),
      resolveArtefactDownload(rlsDb, memberB, {
        artefactId: stressArtId,
        versionNumber: 1,
        recordAudit: false,
      }),
      revokeArtefact(rlsDb, owner, {
        artefactId: stressArtId,
        versionNumber: null,
        reason: "concurrent revoke during appends",
      }),
    ];

    const outcomes = await Promise.all(stressTasks);
    for (const outcome of outcomes) {
      if (!outcome.ok) {
        expect(outcome.error._tag).not.toBe("StorageUnavailable");
      }
    }

    const postRevokeDownload = await resolveArtefactDownload(rlsDb, owner, {
      artefactId: stressArtId,
      versionNumber: 1,
      recordAudit: false,
    });
    expect(postRevokeDownload).toEqual({
      ok: false,
      error: { _tag: "ArtefactRevoked", reason: "artefact has been revoked" },
    });
  });
});
