import { expect, test } from "bun:test";
import {
  parseMessageId,
  parseConversationId,
  parseParticipantId,
} from "@nech/auth";
import { Schema } from "effect";
import {
  PLAN_IDS,
  toDeliveryMessageWireRecord,
  type RetentionWindows,
  type RedactedBlock,
  type StoredBlock,
  isArtefactVersionDownloadable,
  retentionBounds,
  clampRetention,
  DEFAULT_RETENTION_WINDOWS,
  isPurgeDue,
  redactBlocks,
  RedactedBlockSchema,
  StoredBlockSchema,
  EXPORT_ENTITIES,
  buildExportManifest,
  MAX_EXPORT_BINARY_BYTES,
  isExcludedExportKey,
} from "../src";

test("[control:b23-retention-bounds] each plan clamps at the nearest endpoint", () => {
  let seed = 17;
  for (const plan of PLAN_IDS) {
    const bounds = retentionBounds(plan);
    const keys = [
      "revokedBlobRetentionDays",
      "deletedMessageRetentionDays",
      "aiUsageRetentionDays",
      "auditRetentionDays",
    ] satisfies Array<keyof RetentionWindows>;
    expect(clampRetention(DEFAULT_RETENTION_WINDOWS, plan)).toEqual(
      DEFAULT_RETENTION_WINDOWS,
    );
    for (let i = 0; i < 300; i++) {
      seed = (seed * 48271) % 2147483647;
      const n = (seed % 3000) - 100;
      const windows = {
        revokedBlobRetentionDays: n,
        deletedMessageRetentionDays: n,
        aiUsageRetentionDays: n,
        auditRetentionDays: n,
      };
      const actual = clampRetention(windows, plan);
      expect(clampRetention(actual, plan)).toEqual(actual);
      for (const key of keys) {
        const basic = plan === "personal" || plan === "beta";
        const min =
          key === "auditRetentionDays"
            ? 365
            : key === "aiUsageRetentionDays"
              ? 30
              : basic
                ? 7
                : 1;
        const max =
          key === "auditRetentionDays"
            ? basic
              ? 365
              : 2555
            : basic
              ? 90
              : 365;
        expect(bounds[key]).toEqual([min, max]);
        expect(actual[key]).toBe(Math.min(max, Math.max(n, min)));
      }
    }
  }
  const day = 86400000;
  const now = Date.UTC(2026, 2, 2);
  for (const kind of ["blob", "tombstone"] satisfies Array<
    "blob" | "tombstone"
  >) {
    expect(isPurgeDue(kind, now - day, now, 1)).toBe(true);
    expect(isPurgeDue(kind, now - day + 1, now, 1)).toBe(false);
  }
  expect(isPurgeDue("ai_usage", now - day, now, 0)).toBe(false);
  expect(isPurgeDue("ai_usage", now - 2 * day, now, 2)).toBe(false);
  expect(isPurgeDue("ai_usage", now - 2 * day - 1, now, 2)).toBe(true);
  expect(isPurgeDue("audit", 0, now, 0)).toBe(false);
});

test("[control:b23-redacted-block] scrub content and retain the correlation reference", () => {
  const ref = {
    type: "knowledge_ref",
    action: "ask",
    status: "open",
    knowledgeRequestId: "12345678-1234-4234-8234-123456789012",
    outcome: null,
  } satisfies Extract<StoredBlock, { type: "knowledge_ref" }>;
  const block: RedactedBlock = {
    type: "redacted",
    reason: "correlated_redaction",
  };
  expect(redactBlocks([{ type: "text", text: "private" }, ref])).toEqual([
    block,
    ref,
  ]);
  expect(Schema.decodeUnknownSync(RedactedBlockSchema)(block)).toEqual(block);
  expect(Schema.decodeUnknownSync(StoredBlockSchema)(block)).toEqual(block);
  const id = parseMessageId(ref.knowledgeRequestId);
  const conversation = parseConversationId(ref.knowledgeRequestId);
  const sender = parseParticipantId(ref.knowledgeRequestId);
  if (!id.ok || !conversation.ok || !sender.ok)
    throw new Error("Invalid fixture ID");
  const blocks = redactBlocks([{ type: "text", text: "private" }, ref]);
  const wire = toDeliveryMessageWireRecord({
    status: "live",
    kind: "knowledge_request",
    blocks,
    id: id.value,
    conversationId: conversation.value,
    senderParticipantId: sender.value,
    senderDisplayName: "Alex",
    sequence: 1n,
    requestId: null,
    knowledgeRequestId: ref.knowledgeRequestId,
    correlationId: null,
    causationId: null,
    postedAt: new Date(0),
    threadRootMessageId: null,
    broadcastToChannel: false,
    replyCount: 0,
    latestReplyAt: null,
    revisionCount: 0,
    editedAt: null,
    deletedAt: null,
    mentions: [],
  });
  expect(wire.status).toBe("redacted");
  expect(wire.blocks).toEqual([block, ref]);
  expect(redactBlocks([{ type: "text", text: "approval" }])).toEqual([block]);
  for (const parent of [true, false])
    expect(
      isArtefactVersionDownloadable(parent ? new Date(0) : null, {
        scanStatus: "clean",
        revokedAt: parent ? null : new Date(0),
        storageDeletedAt: new Date(0),
      }),
    ).toEqual({ downloadable: false, code: "ARTEFACT_REVOKED" });
});

test("[control:b23-export-manifest] include the exact version prefix", () => {
  expect(new Set(EXPORT_ENTITIES).size).toBe(34);
  const entry = { artefactId: "a", filename: "f", sha256: "s" };
  const artefacts = [
    { ...entry, versionId: "c", sizeBytes: 1 },
    { ...entry, versionId: "a", sizeBytes: MAX_EXPORT_BINARY_BYTES - 1 },
    { ...entry, versionId: "b", sizeBytes: 2 },
  ];
  const manifest = buildExportManifest({
    workspaceId: "w",
    exportId: "e",
    createdAt: "t",
    requestedByParticipantId: "p",
    entities: [],
    artefacts,
  });
  expect(manifest.artefacts.map((x) => [x.versionId, x.truncated])).toEqual([
    ["a", false],
    ["b", true],
    ["c", true],
  ]);
  for (const key of [
    "access_token",
    "hash",
    "secret",
    "challenge",
    "idempotency",
    "search_vector_extra",
    "code_value",
    "storage_bucket",
    "storage_object_key",
    "ciphertext",
    "iv",
    "auth_tag",
    "key_id",
    "dm_pair_key",
    "lease_expires_at",
    "scan_lease_expires_at",
    "frozen_email_body",
  ])
    expect(isExcludedExportKey(key)).toBe(true);
  expect(isExcludedExportKey("sha256")).toBe(false);
});
