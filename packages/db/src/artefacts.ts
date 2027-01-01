import { mapQuotaError, type DbFailure } from "./billing";
import {
  parseArtefactId,
  parseArtefactVersionId,
  parseConversationId,
  parseMessageId,
  parseParticipantId,
  parseRequestId,
  parseWorkspaceId,
  type ArtefactId,
  type ArtefactScanWorkerPrincipal,
  type ArtefactVersionId,
  type ConversationId,
  type IdempotencyKey,
  type MessageId,
  type ParticipantId,
  type ParticipantPrincipal,
  type RequestId,
  type Result,
  type WorkspaceId,
  UPLOAD_ADDRESS_OWNER_KINDS,
} from "@nech/auth";
import {
  MAX_ARTEFACT_TITLE_CODE_POINTS,
  UPLOAD_SENDER_KINDS,
  type PictureShape,
  type UploadAddressOwner,
} from "@nech/domain";
import { and, desc, eq, inArray, isNull, sql, type SQL } from "drizzle-orm";
import {
  getInternalRlsClient,
  isRecord,
  parseOptionalDate,
  readPgErrorCode,
  withRlsTransaction,
  type RlsDb,
  type RlsTx,
  type StorageFailure,
} from "./rls";
import { artefacts, artefactVersions } from "./schema/workspaces";

export const DEFAULT_ARTEFACT_LIST_LIMIT = 50;
export const MAX_ARTEFACT_LIST_LIMIT = 100;
export const DEFAULT_DUE_ARTEFACT_WORK_LIMIT = 200;
export const MAX_DUE_ARTEFACT_WORK_LIMIT = 200;

export const ARTEFACT_SCAN_STATUS_VALUES = [
  "pending",
  "scanning",
  "clean",
  "quarantined",
  "scan_failed",
] as const;
export type ArtefactScanStatus = (typeof ARTEFACT_SCAN_STATUS_VALUES)[number];

export type ArtefactScanResultStatus =
  "clean" | "quarantined" | "scan_failed" | "retry";

export interface ArtefactVersionRecord {
  readonly picture?: PictureShape;
  readonly id: ArtefactVersionId;
  readonly artefactId: ArtefactId;
  readonly versionNumber: number;
  readonly uploadedByParticipantId: ParticipantId;
  readonly filename: string;
  readonly declaredMimeType: string;
  readonly detectedMimeType: string;
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly scanStatus: ArtefactScanStatus;
  readonly scanVerdict: string | null;
  readonly scanEngine: string | null;
  readonly scannedAt: Date | null;
  readonly revokedAt: Date | null;
  readonly revokedByParticipantId: ParticipantId | null;
  readonly revokeReason: string | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface ArtefactSummaryRecord {
  readonly id: ArtefactId;
  readonly conversationId: ConversationId;
  readonly requestId: RequestId | null;
  readonly sourceMessageId: MessageId | null;
  readonly createdByParticipantId: ParticipantId;
  readonly title: string;
  readonly description: string | null;
  readonly latestVersionNumber: number;
  readonly revokedAt: Date | null;
  readonly revokedByParticipantId: ParticipantId | null;
  readonly revokeReason: string | null;
  readonly isRestricted: boolean;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly uploadAddressOwner?: UploadAddressOwner;
}

export interface ArtefactListItemRecord extends ArtefactSummaryRecord {
  readonly latestVersion: ArtefactVersionRecord | null;
  readonly isInUse?: boolean;
}

export interface PublishedArtefactRecord {
  readonly artefact: ArtefactSummaryRecord;
  readonly version: ArtefactVersionRecord;
  readonly replayed: boolean;
}

export interface PreflightPublishArtefactInputRecord {
  readonly conversationId: ConversationId;
  readonly artefactId: ArtefactId | null;
  readonly isNewArtefact: boolean;
  readonly requestId: RequestId | null;
  readonly sourceMessageId: MessageId | null;
  readonly title: string | null;
  readonly description: string | null;
  readonly filename: string;
  readonly declaredMimeType: string;
  readonly detectedMimeType: string;
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly idempotencyKey: IdempotencyKey;
}

export interface PublishArtefactVersionInputRecord extends PreflightPublishArtefactInputRecord {
  readonly artefactId: ArtefactId;
  readonly versionId: ArtefactVersionId;
}

export interface ArtefactPictureShapeInputRecord {
  readonly versionId: ArtefactVersionId;
  readonly width: number;
  readonly height: number;
}

export type PreflightPublishArtefactOutcome =
  | { readonly _tag: "Ready" }
  | { readonly _tag: "Replayed"; readonly value: PublishedArtefactRecord };

export interface ResolvedArtefactDownloadRecord {
  readonly artefactId: ArtefactId;
  readonly versionId: ArtefactVersionId;
  readonly versionNumber: number;
  readonly storageBucket: string;
  readonly storageObjectKey: string;
  readonly filename: string;
  readonly declaredMimeType: string;
  readonly detectedMimeType: string;
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly picturePoints: number | null;
  readonly uploadAddressOwner?: UploadAddressOwner;
}

export interface ArtefactListCursorRecord {
  readonly createdAt: string;
  readonly id: ArtefactId;
}

export interface ListArtefactsQueryRecord {
  readonly conversationId?: ConversationId | undefined;
  readonly requestId?: RequestId | undefined;
  readonly includeRevoked: boolean;
  readonly cursor?: ArtefactListCursorRecord | undefined;
  readonly limit: number;
}

export interface ListArtefactsResultRecord {
  readonly artefacts: readonly ArtefactListItemRecord[];
  readonly hasMore: boolean;
  readonly nextCursor: ArtefactListCursorRecord | null;
}

export interface GetArtefactResultRecord {
  readonly artefact: ArtefactSummaryRecord;
  readonly versions: readonly ArtefactVersionRecord[];
}

export interface RevokeArtefactInputRecord {
  readonly artefactId: ArtefactId;
  readonly versionNumber: number | null;
  readonly reason: string | null;
}

export interface RevokedArtefactRecord {
  readonly artefactId: ArtefactId;
  readonly versionId: ArtefactVersionId | null;
  readonly versionNumber: number | null;
  readonly revokedAt: Date;
  readonly replayed: boolean;
}

export interface DueArtefactWorkTarget {
  readonly workKind: "scan" | "purge";
  readonly workspaceId: WorkspaceId;
  readonly artefactVersionId: ArtefactVersionId;
  readonly dueAt: Date;
  readonly dueAtCursor: string;
}

export interface ListDueArtefactWorkOptions {
  readonly afterDueAt?: string | undefined;
  readonly afterId?: ArtefactVersionId | undefined;
  readonly limit?: number | undefined;
}

export interface ClaimedArtefactScanRecord {
  readonly artefactId: ArtefactId;
  readonly versionNumber: number;
  readonly storageBucket: string;
  readonly storageObjectKey: string;
  readonly filename: string;
  readonly declaredMimeType: string;
  readonly detectedMimeType: string;
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly scanLeaseToken: string;
  readonly scanAttempt: number;
}

export type ClaimArtefactScanResult =
  | { readonly kind: "claimed"; readonly claim: ClaimedArtefactScanRecord }
  | {
      readonly kind:
        | "already_terminal"
        | "not_due"
        | "busy"
        | "not_found"
        | "exhausted"
        | "forbidden";
    };

export interface CompleteArtefactScanInputRecord {
  readonly artefactVersionId: ArtefactVersionId;
  readonly leaseToken: string;
  readonly resultStatus: ArtefactScanResultStatus;
  readonly scanEngine: string;
  readonly scanVerdict: string;
  readonly retryDelaySeconds: number;
}

export interface CompleteArtefactScanResult {
  readonly kind:
    "committed" | "requeued" | "stale_lease" | "not_found" | "invalid_input";
  readonly scanStatus: ArtefactScanStatus | null;
  readonly scanAttempt: number | null;
}

export type LookupQuarantinedBlobResult =
  | {
      readonly kind: "ready";
      readonly storageBucket: string;
      readonly storageObjectKey: string;
    }
  | {
      readonly kind:
        | "busy"
        | "not_found"
        | "not_quarantined"
        | "already_deleted"
        | "forbidden";
    };

export type MarkArtefactStorageDeletedResult =
  | { readonly kind: "marked"; readonly storageDeletedAt: Date }
  | { readonly kind: "already_deleted"; readonly storageDeletedAt: Date }
  | {
      readonly kind: "busy" | "not_found" | "not_quarantined" | "forbidden";
    };

export type ArtefactDbFailure =
  | { readonly _tag: "InvalidInput"; readonly reason: string }
  | { readonly _tag: "Forbidden"; readonly reason: string }
  | { readonly _tag: "ConversationUnavailable"; readonly reason: string }
  | { readonly _tag: "RequestUnavailable"; readonly reason: string }
  | { readonly _tag: "MessageUnavailable"; readonly reason: string }
  | { readonly _tag: "ArtefactUnavailable"; readonly reason: string }
  | {
      readonly _tag: "ArtefactNotReady";
      readonly reason: string;
      readonly scanStatus?: ArtefactScanStatus | undefined;
    }
  | { readonly _tag: "ArtefactQuarantined"; readonly reason: string }
  | { readonly _tag: "ArtefactScanFailed"; readonly reason: string }
  | { readonly _tag: "ArtefactRevoked"; readonly reason: string }
  | { readonly _tag: "IdempotencyConflict"; readonly reason: string }
  | { readonly _tag: "Conflict"; readonly reason: string }
  | DbFailure;

export function isArtefactScanStatus(
  value: unknown,
): value is ArtefactScanStatus {
  return (
    value === "pending" ||
    value === "scanning" ||
    value === "clean" ||
    value === "quarantined" ||
    value === "scan_failed"
  );
}

function parseSafeInt(value: unknown): Result<number, string> {
  if (typeof value === "number" && Number.isSafeInteger(value)) {
    return { ok: true, value };
  }
  if (typeof value === "bigint") {
    const asNumber = Number(value);
    if (Number.isSafeInteger(asNumber) && BigInt(asNumber) === value) {
      return { ok: true, value: asNumber };
    }
  }
  if (typeof value === "string" && /^-?\d+$/.test(value)) {
    const parsed = Number(value);
    if (Number.isSafeInteger(parsed)) {
      return { ok: true, value: parsed };
    }
  }
  return { ok: false, error: "unexpected integer column value" };
}

function parseOptionalString(value: unknown): Result<string | null, string> {
  if (value === null || value === undefined) return { ok: true, value: null };
  if (typeof value === "string") return { ok: true, value };
  return { ok: false, error: "unexpected nullable text column" };
}

function parseRequiredDate(value: unknown): Result<Date, string> {
  const parsed = parseOptionalDate(value);
  if (!parsed.ok || parsed.value === null) {
    return { ok: false, error: "missing required timestamp column" };
  }
  return { ok: true, value: parsed.value };
}

function parseOptionalUuid<T>(
  value: unknown,
  parser: (raw: string) => Result<T, string>,
): Result<T | null, string> {
  if (value === null || value === undefined) return { ok: true, value: null };
  if (typeof value !== "string") {
    return { ok: false, error: "unexpected nullable uuid column" };
  }
  return parser(value);
}

function storageFailure(reason: string): StorageFailure {
  return { _tag: "StorageUnavailable", reason };
}

function parsePublishedRow(
  row: Readonly<Record<string, unknown>>,
  replayed: boolean,
): Result<PublishedArtefactRecord, StorageFailure> {
  if (
    typeof row.artefact_id !== "string" ||
    typeof row.version_id !== "string" ||
    typeof row.conversation_id !== "string" ||
    typeof row.title !== "string" ||
    typeof row.filename !== "string" ||
    typeof row.declared_mime_type !== "string" ||
    typeof row.detected_mime_type !== "string" ||
    typeof row.sha256 !== "string" ||
    typeof row.created_by_participant_id !== "string" ||
    typeof row.uploaded_by_participant_id !== "string" ||
    !isArtefactScanStatus(row.scan_status)
  ) {
    return {
      ok: false,
      error: storageFailure("malformed publish artefact RPC row"),
    };
  }

  const artefactId = parseArtefactId(row.artefact_id);
  const versionId = parseArtefactVersionId(row.version_id);
  const conversationId = parseConversationId(row.conversation_id);
  const requestId = parseOptionalUuid(row.request_id, parseRequestId);
  const sourceMessageId = parseOptionalUuid(
    row.source_message_id,
    parseMessageId,
  );
  const createdBy = parseParticipantId(row.created_by_participant_id);
  const uploadedBy = parseParticipantId(row.uploaded_by_participant_id);
  const versionNumber = parseSafeInt(row.version_number);
  const sizeBytes = parseSafeInt(row.size_bytes);
  const description = parseOptionalString(row.description);
  const scanVerdict = parseOptionalString(row.scan_verdict);
  const scanEngine = parseOptionalString(row.scan_engine);
  const scannedAt = parseOptionalDate(row.scanned_at);
  const createdAt = parseRequiredDate(row.created_at);
  const updatedAt = parseRequiredDate(row.updated_at);
  const latestVersionNumber = parseSafeInt(row.artefact_latest_version_number);
  const artefactRevokedAt = parseOptionalDate(row.artefact_revoked_at);
  const artefactRevokedBy = parseOptionalUuid(
    row.artefact_revoked_by_participant_id,
    parseParticipantId,
  );
  const artefactRevokeReason = parseOptionalString(row.artefact_revoke_reason);
  const artefactCreatedAt = parseRequiredDate(row.artefact_created_at);
  const artefactUpdatedAt = parseRequiredDate(row.artefact_updated_at);
  const versionRevokedAt = parseOptionalDate(row.version_revoked_at);
  const versionRevokedBy = parseOptionalUuid(
    row.version_revoked_by_participant_id,
    parseParticipantId,
  );
  const versionRevokeReason = parseOptionalString(row.version_revoke_reason);

  if (
    !artefactId.ok ||
    !versionId.ok ||
    !conversationId.ok ||
    !requestId.ok ||
    !sourceMessageId.ok ||
    !createdBy.ok ||
    !uploadedBy.ok ||
    !versionNumber.ok ||
    !sizeBytes.ok ||
    !description.ok ||
    !scanVerdict.ok ||
    !scanEngine.ok ||
    !scannedAt.ok ||
    !createdAt.ok ||
    !updatedAt.ok ||
    !latestVersionNumber.ok ||
    !artefactRevokedAt.ok ||
    !artefactRevokedBy.ok ||
    !artefactRevokeReason.ok ||
    !artefactCreatedAt.ok ||
    !artefactUpdatedAt.ok ||
    !versionRevokedAt.ok ||
    !versionRevokedBy.ok ||
    !versionRevokeReason.ok
  ) {
    return {
      ok: false,
      error: storageFailure("corrupt publish artefact RPC fields"),
    };
  }

  return {
    ok: true,
    value: {
      artefact: {
        id: artefactId.value,
        conversationId: conversationId.value,
        requestId: requestId.value,
        sourceMessageId: sourceMessageId.value,
        createdByParticipantId: createdBy.value,
        title: row.title,
        description: description.value,
        latestVersionNumber: latestVersionNumber.value,
        revokedAt: artefactRevokedAt.value,
        revokedByParticipantId: artefactRevokedBy.value,
        revokeReason: artefactRevokeReason.value,
        isRestricted: false,
        createdAt: artefactCreatedAt.value,
        updatedAt: artefactUpdatedAt.value,
      },
      version: {
        id: versionId.value,
        artefactId: artefactId.value,
        versionNumber: versionNumber.value,
        uploadedByParticipantId: uploadedBy.value,
        filename: row.filename,
        declaredMimeType: row.declared_mime_type,
        detectedMimeType: row.detected_mime_type,
        sizeBytes: sizeBytes.value,
        sha256: row.sha256,
        scanStatus: row.scan_status,
        scanVerdict: scanVerdict.value,
        scanEngine: scanEngine.value,
        scannedAt: scannedAt.value,
        revokedAt: versionRevokedAt.value,
        revokedByParticipantId: versionRevokedBy.value,
        revokeReason: versionRevokeReason.value,
        createdAt: createdAt.value,
        updatedAt: updatedAt.value,
      },
      replayed,
    },
  };
}

export function mapPublishOutcomeFailure(outcome: string): ArtefactDbFailure {
  switch (outcome) {
    case "invalid_input":
      return { _tag: "InvalidInput", reason: "invalid artefact publish input" };
    case "forbidden_scope":
      return { _tag: "Forbidden", reason: "missing artefacts:write scope" };
    case "forbidden_principal":
    case "forbidden_credential":
    case "forbidden_connection":
    case "forbidden_contact":
    case "forbidden_participant":
      return { _tag: "Forbidden", reason: "caller principal is not active" };
    case "forbidden_membership":
      return {
        _tag: "ConversationUnavailable",
        reason: "conversation is unavailable",
      };
    case "conversation_archived":
      return {
        _tag: "Conflict",
        reason: "cannot publish artefact to archived conversation",
      };
    case "idempotency_conflict":
      return {
        _tag: "IdempotencyConflict",
        reason: "idempotencyKey already used with different artefact payload",
      };
    case "request_unavailable":
      return { _tag: "RequestUnavailable", reason: "request is unavailable" };
    case "message_unavailable":
      return {
        _tag: "MessageUnavailable",
        reason: "source message is unavailable",
      };
    case "artefact_unavailable":
      return {
        _tag: "ArtefactUnavailable",
        reason: "artefact is unavailable",
      };
    case "artefact_revoked":
      return {
        _tag: "ArtefactRevoked",
        reason: "cannot append version to revoked artefact",
      };
    default:
      return storageFailure(`unexpected publish artefact outcome: ${outcome}`);
  }
}

async function readPublishedRow(
  tx: RlsTx,
  row: Readonly<Record<string, unknown>>,
  replayed: boolean,
): Promise<Result<PublishedArtefactRecord, StorageFailure>> {
  const parsed = parsePublishedRow(row, replayed);
  if (!parsed.ok || row.is_guest !== true) return parsed;
  const { artefact, version } = parsed.value;
  const seen = await tx
    .select({
      filename: artefactVersions.filename,
      updatedAt: artefactVersions.updatedAt,
      versionNumber: artefactVersions.versionNumber,
    })
    .from(artefactVersions)
    .where(eq(artefactVersions.artefactId, artefact.id))
    .orderBy(desc(artefactVersions.versionNumber));
  return {
    ok: true,
    value: {
      ...parsed.value,
      artefact: asReaderSees(artefact, seen[0] ?? version, {
        isGuest: true,
        readsFirstVersion:
          version.versionNumber === 1 || seen.at(-1)?.versionNumber === 1,
      }),
    },
  };
}

export async function preflightPublishArtefactInTx(
  tx: RlsTx,
  input: PreflightPublishArtefactInputRecord,
): Promise<Result<PreflightPublishArtefactOutcome, ArtefactDbFailure>> {
  try {
    const rows = await tx.execute(sql`
      select *, private.current_principal_kind() = 'external-contact' as is_guest
      from private.preflight_publish_artefact_in_tx(
        ${input.conversationId}::uuid,
        ${input.artefactId}::uuid,
        ${input.isNewArtefact}::boolean,
        ${input.requestId}::uuid,
        ${input.sourceMessageId}::uuid,
        ${input.title}::text,
        ${input.description}::text,
        ${input.filename}::text,
        ${input.declaredMimeType}::text,
        ${input.detectedMimeType}::text,
        ${input.sizeBytes}::bigint,
        ${input.sha256}::text,
        ${input.idempotencyKey}::text
      )
    `);
    const first = rows[0];
    if (!isRecord(first) || typeof first.outcome !== "string") {
      return {
        ok: false,
        error: storageFailure(
          "preflight_publish_artefact_in_tx returned no row",
        ),
      };
    }
    if (first.outcome === "ready") {
      return { ok: true, value: { _tag: "Ready" } };
    }
    if (first.outcome === "replayed") {
      const parsed = await readPublishedRow(tx, first, true);
      if (!parsed.ok) return parsed;
      return { ok: true, value: { _tag: "Replayed", value: parsed.value } };
    }
    return { ok: false, error: mapPublishOutcomeFailure(first.outcome) };
  } catch (error) {
    return {
      ok: false,
      error:
        mapQuotaError(error) ??
        storageFailure(
          `preflight_publish_artefact_in_tx failed (${readPgErrorCode(error) ?? "unknown"})`,
        ),
    };
  }
}

export async function preflightPublishArtefact(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  input: PreflightPublishArtefactInputRecord,
): Promise<Result<PreflightPublishArtefactOutcome, ArtefactDbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    preflightPublishArtefactInTx(tx, input),
  );
}

export async function publishArtefactVersionInTx(
  tx: RlsTx,
  input: PublishArtefactVersionInputRecord,
): Promise<Result<PublishedArtefactRecord, ArtefactDbFailure>> {
  try {
    const rows = await tx.execute(sql`
      select *, private.current_principal_kind() = 'external-contact' as is_guest
      from private.publish_artefact_version_in_tx(
        ${input.artefactId}::uuid,
        ${input.versionId}::uuid,
        ${input.isNewArtefact}::boolean,
        ${input.conversationId}::uuid,
        ${input.requestId}::uuid,
        ${input.sourceMessageId}::uuid,
        ${input.title}::text,
        ${input.description}::text,
        ${input.filename}::text,
        ${input.declaredMimeType}::text,
        ${input.detectedMimeType}::text,
        ${input.sizeBytes}::bigint,
        ${input.sha256}::text,
        ${input.idempotencyKey}::text
      )
    `);
    const first = rows[0];
    if (!isRecord(first) || typeof first.outcome !== "string") {
      return {
        ok: false,
        error: storageFailure("publish_artefact_version_in_tx returned no row"),
      };
    }
    if (first.outcome === "ok") {
      return await readPublishedRow(tx, first, first.replayed === true);
    }
    return { ok: false, error: mapPublishOutcomeFailure(first.outcome) };
  } catch (error) {
    return {
      ok: false,
      error:
        mapQuotaError(error) ??
        storageFailure(
          `publish_artefact_version_in_tx failed (${readPgErrorCode(error) ?? "unknown"})`,
        ),
    };
  }
}

export async function publishArtefactVersion(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  input: PublishArtefactVersionInputRecord,
): Promise<Result<PublishedArtefactRecord, ArtefactDbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    publishArtefactVersionInTx(tx, input),
  );
}

export async function recordArtefactPictureShapeInTx(
  tx: RlsTx,
  input: ArtefactPictureShapeInputRecord,
): Promise<Result<true, ArtefactDbFailure>> {
  try {
    const rows = await tx.execute(sql`
      select outcome
      from private.record_artefact_picture_shape_in_tx(
        ${input.versionId}::uuid,
        ${input.width}::integer,
        ${input.height}::integer
      )
    `);
    const first = rows[0];
    if (!isRecord(first) || typeof first.outcome !== "string") {
      return {
        ok: false,
        error: storageFailure(
          "record_artefact_picture_shape_in_tx returned no row",
        ),
      };
    }
    return first.outcome === "ok"
      ? { ok: true, value: true }
      : { ok: false, error: mapPublishOutcomeFailure(first.outcome) };
  } catch (error) {
    return {
      ok: false,
      error:
        mapQuotaError(error) ??
        storageFailure(
          `record_artefact_picture_shape_in_tx failed (${readPgErrorCode(error) ?? "unknown"})`,
        ),
    };
  }
}

const UPLOAD_ADDRESS_OWNER = sql<unknown>`pg_catalog.jsonb_build_object('name', address.owner_name, 'kind', address.owner_kind)`;

function readUploadAddressOwner(value: unknown): {
  readonly uploadAddressOwner?: UploadAddressOwner;
} {
  if (!isRecord(value) || typeof value.name !== "string") return {};
  const kind = UPLOAD_ADDRESS_OWNER_KINDS.find((known) => known === value.kind);
  return {
    uploadAddressOwner: {
      name: value.name,
      kind: kind === undefined ? null : UPLOAD_SENDER_KINDS[kind],
    },
  };
}

export const resolveArtefactDownloadInTx = (
  tx: RlsTx,
  input: {
    readonly artefactId: ArtefactId;
    readonly versionNumber: number | null;
    readonly recordAudit: boolean;
  },
) =>
  resolveDownloadWith(
    tx,
    sql`
      select file.*, version.picture_width::float8 * version.picture_height as picture_points,
             case when ${input.recordAudit}::boolean and file.version_number = 1 then (select ${UPLOAD_ADDRESS_OWNER} from private.upload_address_owners(array[file.artefact_id]) as address) end as upload_address_owner
      from private.resolve_artefact_download_in_tx(
        ${input.artefactId}::uuid,
        ${input.versionNumber}::integer,
        ${input.recordAudit}::boolean
      ) as file
      left join public.artefact_versions as version on version.id = file.version_id
    `,
  );

export const resolveHeldFileInTx = (
  tx: RlsTx,
  input: {
    readonly pendingAnswerId: string;
    readonly artefactId: ArtefactId;
    readonly versionNumber: number | null;
    readonly recordAudit: boolean;
  },
) =>
  resolveDownloadWith(
    tx,
    sql`
      select * from private.resolve_held_file_in_tx(
        ${input.pendingAnswerId}::uuid,
        ${input.artefactId}::uuid,
        ${input.versionNumber}::integer,
        ${input.recordAudit}::boolean
      )
    `,
  );

async function resolveDownloadWith(
  tx: RlsTx,
  query: SQL,
): Promise<Result<ResolvedArtefactDownloadRecord, ArtefactDbFailure>> {
  try {
    const rows = await tx.execute(query);
    const first = rows[0];
    if (!isRecord(first) || typeof first.outcome !== "string") {
      return {
        ok: false,
        error: storageFailure(
          "resolve_artefact_download_in_tx returned no row",
        ),
      };
    }
    switch (first.outcome) {
      case "ok": {
        if (
          typeof first.artefact_id !== "string" ||
          typeof first.version_id !== "string" ||
          typeof first.storage_bucket !== "string" ||
          typeof first.storage_object_key !== "string" ||
          typeof first.filename !== "string" ||
          typeof first.declared_mime_type !== "string" ||
          typeof first.detected_mime_type !== "string" ||
          typeof first.sha256 !== "string"
        ) {
          return {
            ok: false,
            error: storageFailure("malformed resolve_artefact_download row"),
          };
        }
        const artefactId = parseArtefactId(first.artefact_id);
        const versionId = parseArtefactVersionId(first.version_id);
        const versionNumber = parseSafeInt(first.version_number);
        const sizeBytes = parseSafeInt(first.size_bytes);
        if (
          !artefactId.ok ||
          !versionId.ok ||
          !versionNumber.ok ||
          !sizeBytes.ok
        ) {
          return {
            ok: false,
            error: storageFailure("corrupt resolve_artefact_download fields"),
          };
        }
        return {
          ok: true,
          value: {
            artefactId: artefactId.value,
            versionId: versionId.value,
            versionNumber: versionNumber.value,
            storageBucket: first.storage_bucket,
            storageObjectKey: first.storage_object_key,
            filename: first.filename,
            declaredMimeType: first.declared_mime_type,
            detectedMimeType: first.detected_mime_type,
            sizeBytes: sizeBytes.value,
            sha256: first.sha256,
            picturePoints:
              typeof first.picture_points === "number"
                ? first.picture_points
                : null,
            ...readUploadAddressOwner(first.upload_address_owner),
          },
        };
      }
      case "invalid_input":
        return {
          ok: false,
          error: {
            _tag: "InvalidInput",
            reason: "invalid artefact download input",
          },
        };
      case "forbidden_scope":
        return {
          ok: false,
          error: { _tag: "Forbidden", reason: "missing artefacts:read scope" },
        };
      case "forbidden_credential":
      case "forbidden_connection":
      case "forbidden_contact":
      case "forbidden_participant":
        return {
          ok: false,
          error: {
            _tag: "Forbidden",
            reason: "caller principal is not active",
          },
        };
      case "artefact_unavailable":
        return {
          ok: false,
          error: {
            _tag: "ArtefactUnavailable",
            reason: "artefact is unavailable",
          },
        };
      case "artefact_revoked":
        return {
          ok: false,
          error: {
            _tag: "ArtefactRevoked",
            reason: "artefact has been revoked",
          },
        };
      case "artefact_not_ready":
        return {
          ok: false,
          error: {
            _tag: "ArtefactNotReady",
            reason: "artefact scan is not yet clean",
          },
        };
      case "artefact_quarantined":
        return {
          ok: false,
          error: {
            _tag: "ArtefactQuarantined",
            reason: "artefact is quarantined",
          },
        };
      case "artefact_scan_failed":
        return {
          ok: false,
          error: {
            _tag: "ArtefactScanFailed",
            reason: "artefact scan failed",
          },
        };
      default:
        return {
          ok: false,
          error: storageFailure(
            `unexpected resolve_artefact_download outcome: ${first.outcome}`,
          ),
        };
    }
  } catch (error) {
    return {
      ok: false,
      error:
        mapQuotaError(error) ??
        storageFailure(
          `resolve_artefact_download_in_tx failed (${readPgErrorCode(error) ?? "unknown"})`,
        ),
    };
  }
}

export async function resolveArtefactDownload(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  input: {
    readonly artefactId: ArtefactId;
    readonly versionNumber: number | null;
    readonly recordAudit: boolean;
  },
): Promise<Result<ResolvedArtefactDownloadRecord, ArtefactDbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    resolveArtefactDownloadInTx(tx, input),
  );
}

function parseSelectedVersionRow(row: {
  readonly id: string;
  readonly artefactId: string;
  readonly versionNumber: number;
  readonly uploadedByParticipantId: string;
  readonly filename: string;
  readonly declaredMimeType: string;
  readonly detectedMimeType: string;
  readonly sizeBytes: number | bigint;
  readonly sha256: string;
  readonly scanStatus: string;
  readonly scanVerdict: string | null;
  readonly scanEngine: string | null;
  readonly scannedAt: Date | null;
  readonly revokedAt: Date | null;
  readonly revokedByParticipantId: string | null;
  readonly revokeReason: string | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}): Result<ArtefactVersionRecord, StorageFailure> {
  const id = parseArtefactVersionId(row.id);
  const artefactId = parseArtefactId(row.artefactId);
  const uploadedBy = parseParticipantId(row.uploadedByParticipantId);
  const sizeBytes = parseSafeInt(row.sizeBytes);
  const revokedBy = parseOptionalUuid(
    row.revokedByParticipantId,
    parseParticipantId,
  );
  if (
    !id.ok ||
    !artefactId.ok ||
    !uploadedBy.ok ||
    !sizeBytes.ok ||
    !revokedBy.ok ||
    !isArtefactScanStatus(row.scanStatus)
  ) {
    return {
      ok: false,
      error: storageFailure("corrupt artefact_versions row"),
    };
  }
  return {
    ok: true,
    value: {
      id: id.value,
      artefactId: artefactId.value,
      versionNumber: row.versionNumber,
      uploadedByParticipantId: uploadedBy.value,
      filename: row.filename,
      declaredMimeType: row.declaredMimeType,
      detectedMimeType: row.detectedMimeType,
      sizeBytes: sizeBytes.value,
      sha256: row.sha256,
      scanStatus: row.scanStatus,
      scanVerdict: row.scanVerdict,
      scanEngine: row.scanEngine,
      scannedAt: row.scannedAt,
      revokedAt: row.revokedAt,
      revokedByParticipantId: revokedBy.value,
      revokeReason: row.revokeReason,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    },
  };
}

function parseSelectedArtefactRow(row: {
  readonly id: string;
  readonly conversationId: string;
  readonly requestId: string | null;
  readonly sourceMessageId: string | null;
  readonly createdByParticipantId: string;
  readonly title: string;
  readonly description: string | null;
  readonly latestVersionNumber: number;
  readonly revokedAt: Date | null;
  readonly revokedByParticipantId: string | null;
  readonly revokeReason: string | null;
  readonly restrictedToParticipantId: string | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}): Result<ArtefactSummaryRecord, StorageFailure> {
  const id = parseArtefactId(row.id);
  const conversationId = parseConversationId(row.conversationId);
  const requestId = parseOptionalUuid(row.requestId, parseRequestId);
  const sourceMessageId = parseOptionalUuid(
    row.sourceMessageId,
    parseMessageId,
  );
  const createdBy = parseParticipantId(row.createdByParticipantId);
  const revokedBy = parseOptionalUuid(
    row.revokedByParticipantId,
    parseParticipantId,
  );
  if (
    !id.ok ||
    !conversationId.ok ||
    !requestId.ok ||
    !sourceMessageId.ok ||
    !createdBy.ok ||
    !revokedBy.ok
  ) {
    return {
      ok: false,
      error: storageFailure("corrupt artefacts row"),
    };
  }
  return {
    ok: true,
    value: {
      id: id.value,
      conversationId: conversationId.value,
      requestId: requestId.value,
      sourceMessageId: sourceMessageId.value,
      createdByParticipantId: createdBy.value,
      title: row.title,
      description: row.description,
      latestVersionNumber: row.latestVersionNumber,
      revokedAt: row.revokedAt,
      revokedByParticipantId: revokedBy.value,
      revokeReason: row.revokeReason,
      isRestricted: row.restrictedToParticipantId !== null,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    },
  };
}

export const nameOfFile = (
  title: string,
  filename: string,
  readsFirstVersion: boolean,
): string =>
  readsFirstVersion
    ? title
    : Array.from(filename).slice(0, MAX_ARTEFACT_TITLE_CODE_POINTS).join("");

function asReaderSees(
  artefact: ArtefactSummaryRecord,
  newest: Pick<
    ArtefactVersionRecord,
    "filename" | "updatedAt" | "versionNumber"
  >,
  {
    isGuest,
    readsFirstVersion,
    uploadAddressOwner,
  }: {
    readonly isGuest: boolean;
    readonly readsFirstVersion: boolean;
    readonly uploadAddressOwner?: unknown;
  },
): ArtefactSummaryRecord {
  return {
    ...artefact,
    title: nameOfFile(artefact.title, newest.filename, readsFirstVersion),
    description: readsFirstVersion ? artefact.description : null,
    latestVersionNumber: newest.versionNumber,
    updatedAt: isGuest
      ? (artefact.revokedAt ?? newest.updatedAt)
      : artefact.updatedAt,
    ...(newest.versionNumber > 1
      ? {}
      : readUploadAddressOwner(uploadAddressOwner)),
  };
}

const PUBLIC_ARTEFACT_COLUMNS = {
  id: artefacts.id,
  conversationId: artefacts.conversationId,
  requestId: artefacts.requestId,
  sourceMessageId: artefacts.sourceMessageId,
  createdByParticipantId: artefacts.createdByParticipantId,
  title: artefacts.title,
  description: artefacts.description,
  latestVersionNumber: artefacts.latestVersionNumber,
  revokedAt: artefacts.revokedAt,
  revokedByParticipantId: artefacts.revokedByParticipantId,
  revokeReason: artefacts.revokeReason,
  restrictedToParticipantId: artefacts.restrictedToParticipantId,
  createdAt: artefacts.createdAt,
  updatedAt: artefacts.updatedAt,
};

const idsForSql = (ids: readonly ArtefactId[]) => `{${ids.join(",")}}`;

const ownersOfAddresses = (ids: readonly ArtefactId[]) => ({
  owners: sql`private.upload_address_owners(${idsForSql(ids)}::uuid[]) as address`,
  isOfFile: sql`address.artefact_id = ${artefactVersions.artefactId}`,
});

const PUBLIC_ARTEFACT_VERSION_COLUMNS = {
  id: artefactVersions.id,
  artefactId: artefactVersions.artefactId,
  versionNumber: artefactVersions.versionNumber,
  uploadedByParticipantId: artefactVersions.uploadedByParticipantId,
  filename: artefactVersions.filename,
  declaredMimeType: artefactVersions.declaredMimeType,
  detectedMimeType: artefactVersions.detectedMimeType,
  sizeBytes: artefactVersions.sizeBytes,
  sha256: artefactVersions.sha256,
  scanStatus: artefactVersions.scanStatus,
  scanVerdict: artefactVersions.scanVerdict,
  scanEngine: artefactVersions.scanEngine,
  scannedAt: artefactVersions.scannedAt,
  revokedAt: artefactVersions.revokedAt,
  revokedByParticipantId: artefactVersions.revokedByParticipantId,
  revokeReason: artefactVersions.revokeReason,
  createdAt: artefactVersions.createdAt,
  updatedAt: artefactVersions.updatedAt,
};

export async function listArtefactsInTx(
  tx: RlsTx,
  query: ListArtefactsQueryRecord,
): Promise<Result<ListArtefactsResultRecord, ArtefactDbFailure>> {
  const limit = Math.min(
    Math.max(1, query.limit || DEFAULT_ARTEFACT_LIST_LIMIT),
    MAX_ARTEFACT_LIST_LIMIT,
  );

  try {
    const scopeCheck = await tx.execute(
      sql`select private.has_scope('artefacts:read') as allowed, private.is_active_principal() as active,
        private.current_principal_kind() = 'external-contact' as is_guest,
        private.has_scope('messages:read') and private.has_scope('handoffs:read')
          and private.has_scope('knowledge:read') and private.has_scope('requests:read') as reads_each_use`,
    );
    const firstCheck = scopeCheck[0];
    if (!isRecord(firstCheck) || firstCheck.allowed !== true) {
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "missing artefacts:read scope" },
      };
    }
    if (firstCheck.active !== true) {
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "caller principal is not active" },
      };
    }

    const readsEachUse =
      firstCheck.reads_each_use === true && firstCheck.is_guest !== true;
    const conditions: SQL[] = [];
    if (query.conversationId !== undefined) {
      conditions.push(eq(artefacts.conversationId, query.conversationId));
    }
    if (query.requestId !== undefined) {
      conditions.push(eq(artefacts.requestId, query.requestId));
    }
    if (!query.includeRevoked) {
      conditions.push(isNull(artefacts.revokedAt));
    }
    if (query.cursor !== undefined) {
      conditions.push(
        sql`(${artefacts.createdAt}, ${artefacts.id}) < (${query.cursor.createdAt}::timestamptz, ${query.cursor.id}::uuid)`,
      );
    }

    const rows = await tx
      .select({
        ...PUBLIC_ARTEFACT_COLUMNS,
        createdAtCursor: sql<string>`pg_catalog.to_char(${artefacts.createdAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`,
      })
      .from(artefacts)
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(desc(artefacts.createdAt), desc(artefacts.id))
      .limit(limit + 1);

    const hasMore = rows.length > limit;
    const pageRows = hasMore ? rows.slice(0, limit) : rows;
    const summaries: ArtefactSummaryRecord[] = [];
    const cursorStrings: string[] = [];

    for (const row of pageRows) {
      const parsed = parseSelectedArtefactRow(row);
      if (!parsed.ok) return parsed;
      summaries.push(parsed.value);
      cursorStrings.push(row.createdAtCursor);
    }

    const seenByArtefact = new Map<
      ArtefactId,
      {
        readonly newest: ArtefactVersionRecord;
        readonly readsFirstVersion: boolean;
        readonly uploadAddressOwner: unknown;
      }
    >();
    const inUse = new Set<string>();
    if (summaries.length > 0) {
      const ids = summaries.map((item) => item.id);
      const { owners, isOfFile } = ownersOfAddresses(ids);
      const versionRows = await tx
        .selectDistinctOn([artefactVersions.artefactId], {
          ...PUBLIC_ARTEFACT_VERSION_COLUMNS,
          readsFirstVersion: sql<boolean>`min(${artefactVersions.versionNumber}) over (partition by ${artefactVersions.artefactId}) = 1`,
          isInUse: sql<boolean>`${artefactVersions.artefactId} in (select artefact_id from private.artefact_ids_in_use(${idsForSql(ids)}::uuid[]))`,
          uploadAddressOwner: UPLOAD_ADDRESS_OWNER,
        })
        .from(artefactVersions)
        .leftJoin(owners, isOfFile)
        .where(inArray(artefactVersions.artefactId, ids))
        .orderBy(
          artefactVersions.artefactId,
          desc(artefactVersions.versionNumber),
        );

      for (const verRow of versionRows) {
        if (verRow.isInUse) inUse.add(verRow.artefactId);
        const parsedVer = parseSelectedVersionRow(verRow);
        if (!parsedVer.ok) return parsedVer;
        seenByArtefact.set(parsedVer.value.artefactId, {
          newest: parsedVer.value,
          readsFirstVersion: verRow.readsFirstVersion,
          uploadAddressOwner: verRow.uploadAddressOwner,
        });
      }
    }

    const items: ArtefactListItemRecord[] = summaries.map((summary) => {
      const seen = seenByArtefact.get(summary.id);
      const isInUse = readsEachUse ? { isInUse: inUse.has(summary.id) } : {};
      return seen === undefined
        ? { ...summary, latestVersion: null, ...isInUse }
        : {
            ...isInUse,
            ...asReaderSees(summary, seen.newest, {
              isGuest: firstCheck.is_guest === true,
              readsFirstVersion: seen.readsFirstVersion,
              uploadAddressOwner: seen.uploadAddressOwner,
            }),
            latestVersion: seen.newest,
          };
    });

    const lastSummary = summaries[summaries.length - 1];
    const lastCursorStr = cursorStrings[cursorStrings.length - 1];
    const nextCursor: ArtefactListCursorRecord | null =
      hasMore && lastSummary !== undefined && lastCursorStr !== undefined
        ? { createdAt: lastCursorStr, id: lastSummary.id }
        : null;

    return {
      ok: true,
      value: {
        artefacts: items,
        hasMore,
        nextCursor,
      },
    };
  } catch (error) {
    return {
      ok: false,
      error:
        mapQuotaError(error) ??
        storageFailure(
          `listArtefactsInTx failed (${readPgErrorCode(error) ?? "unknown"})`,
        ),
    };
  }
}

export async function listArtefacts(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  query: ListArtefactsQueryRecord,
): Promise<Result<ListArtefactsResultRecord, ArtefactDbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    listArtefactsInTx(tx, query),
  );
}

export async function getArtefactInTx(
  tx: RlsTx,
  artefactId: ArtefactId,
): Promise<Result<GetArtefactResultRecord, ArtefactDbFailure>> {
  try {
    const scopeCheck = await tx.execute(
      sql`select private.has_scope('artefacts:read') as allowed, private.is_active_principal() as active,
        private.current_principal_kind() = 'external-contact' as is_guest`,
    );
    const firstCheck = scopeCheck[0];
    if (!isRecord(firstCheck) || firstCheck.allowed !== true) {
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "missing artefacts:read scope" },
      };
    }
    if (firstCheck.active !== true) {
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "caller principal is not active" },
      };
    }

    const [artRow] = await tx
      .select(PUBLIC_ARTEFACT_COLUMNS)
      .from(artefacts)
      .where(eq(artefacts.id, artefactId))
      .limit(1);

    if (artRow === undefined) {
      return {
        ok: false,
        error: {
          _tag: "ArtefactUnavailable",
          reason: "artefact is unavailable",
        },
      };
    }

    const parsedArt = parseSelectedArtefactRow(artRow);
    if (!parsedArt.ok) return parsedArt;

    const { owners, isOfFile } = ownersOfAddresses([parsedArt.value.id]);
    const verRows = await tx
      .select({
        ...PUBLIC_ARTEFACT_VERSION_COLUMNS,
        width: artefactVersions.pictureWidth,
        height: artefactVersions.pictureHeight,
        uploadAddressOwner: UPLOAD_ADDRESS_OWNER,
      })
      .from(artefactVersions)
      .leftJoin(owners, isOfFile)
      .where(eq(artefactVersions.artefactId, parsedArt.value.id))
      .orderBy(desc(artefactVersions.versionNumber));

    const versions: ArtefactVersionRecord[] = [];
    for (const verRow of verRows) {
      const parsedVer = parseSelectedVersionRow(verRow);
      if (!parsedVer.ok) return parsedVer;
      const { width, height } = verRow;
      versions.push(
        width === null || height === null
          ? parsedVer.value
          : { ...parsedVer.value, picture: { width, height } },
      );
    }

    const newest = versions[0];
    return {
      ok: true,
      value: {
        artefact:
          newest === undefined
            ? parsedArt.value
            : asReaderSees(parsedArt.value, newest, {
                isGuest: firstCheck.is_guest === true,
                readsFirstVersion: versions.at(-1)?.versionNumber === 1,
                uploadAddressOwner: verRows[0]?.uploadAddressOwner,
              }),
        versions,
      },
    };
  } catch (error) {
    return {
      ok: false,
      error:
        mapQuotaError(error) ??
        storageFailure(
          `getArtefactInTx failed (${readPgErrorCode(error) ?? "unknown"})`,
        ),
    };
  }
}

export async function getArtefact(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  artefactId: ArtefactId,
): Promise<Result<GetArtefactResultRecord, ArtefactDbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    getArtefactInTx(tx, artefactId),
  );
}

function parseRevokeRpcRow(
  row: Readonly<Record<string, unknown>>,
): Result<RevokedArtefactRecord, ArtefactDbFailure> {
  if (typeof row.outcome !== "string") {
    return {
      ok: false,
      error: storageFailure("revoke RPC returned malformed row"),
    };
  }
  switch (row.outcome) {
    case "ok": {
      if (typeof row.artefact_id !== "string") {
        return {
          ok: false,
          error: storageFailure("revoke RPC missing artefact_id"),
        };
      }
      const artefactId = parseArtefactId(row.artefact_id);
      const versionId = parseOptionalUuid(
        row.version_id,
        parseArtefactVersionId,
      );
      const versionNumber =
        row.version_number === null || row.version_number === undefined
          ? ({ ok: true, value: null } as const)
          : parseSafeInt(row.version_number);
      const revokedAt = parseRequiredDate(row.revoked_at);
      if (
        !artefactId.ok ||
        !versionId.ok ||
        !versionNumber.ok ||
        !revokedAt.ok
      ) {
        return {
          ok: false,
          error: storageFailure("corrupt revoke RPC fields"),
        };
      }
      return {
        ok: true,
        value: {
          artefactId: artefactId.value,
          versionId: versionId.value,
          versionNumber: versionNumber.value,
          revokedAt: revokedAt.value,
          replayed: row.replayed === true,
        },
      };
    }
    case "invalid_input":
      return {
        ok: false,
        error: {
          _tag: "InvalidInput",
          reason: "invalid artefact revoke input",
        },
      };
    case "forbidden_scope":
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "missing artefacts:write scope" },
      };
    case "forbidden_credential":
    case "forbidden_connection":
    case "forbidden_contact":
    case "forbidden_participant":
      return {
        ok: false,
        error: { _tag: "Forbidden", reason: "caller principal is not active" },
      };
    case "forbidden":
    case "forbidden_admin":
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason: "workspace owner or admin role is required",
        },
      };
    case "forbidden_actor":
      return {
        ok: false,
        error: {
          _tag: "Forbidden",
          reason: "caller is not permitted to revoke this artefact",
        },
      };
    case "artefact_unavailable":
      return {
        ok: false,
        error: {
          _tag: "ArtefactUnavailable",
          reason: "artefact is unavailable",
        },
      };
    default:
      return {
        ok: false,
        error: storageFailure(`unexpected revoke outcome: ${row.outcome}`),
      };
  }
}

export async function revokeArtefactInTx(
  tx: RlsTx,
  input: RevokeArtefactInputRecord,
): Promise<Result<RevokedArtefactRecord, ArtefactDbFailure>> {
  try {
    const rows = await tx.execute(sql`
      select *
      from private.revoke_artefact_in_tx(
        ${input.artefactId}::uuid,
        ${input.versionNumber}::integer,
        ${input.reason}::text
      )
    `);
    const first = rows[0];
    if (!isRecord(first)) {
      return {
        ok: false,
        error: storageFailure("revoke_artefact_in_tx returned no row"),
      };
    }
    return parseRevokeRpcRow(first);
  } catch (error) {
    return {
      ok: false,
      error:
        mapQuotaError(error) ??
        storageFailure(
          `revoke_artefact_in_tx failed (${readPgErrorCode(error) ?? "unknown"})`,
        ),
    };
  }
}

export async function revokeArtefact(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  input: RevokeArtefactInputRecord,
): Promise<Result<RevokedArtefactRecord, ArtefactDbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    revokeArtefactInTx(tx, input),
  );
}

export async function adminRevokeArtefactInTx(
  tx: RlsTx,
  input: RevokeArtefactInputRecord,
): Promise<Result<RevokedArtefactRecord, ArtefactDbFailure>> {
  try {
    const rows = await tx.execute(sql`
      select *
      from private.admin_revoke_artefact_in_tx(
        ${input.artefactId}::uuid,
        ${input.versionNumber}::integer,
        ${input.reason}::text
      )
    `);
    const first = rows[0];
    if (!isRecord(first)) {
      return {
        ok: false,
        error: storageFailure("admin_revoke_artefact_in_tx returned no row"),
      };
    }
    return parseRevokeRpcRow(first);
  } catch (error) {
    return {
      ok: false,
      error:
        mapQuotaError(error) ??
        storageFailure(
          `admin_revoke_artefact_in_tx failed (${readPgErrorCode(error) ?? "unknown"})`,
        ),
    };
  }
}

export async function adminRevokeArtefact(
  rlsDb: RlsDb,
  principal: ParticipantPrincipal,
  input: RevokeArtefactInputRecord,
): Promise<Result<RevokedArtefactRecord, ArtefactDbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    adminRevokeArtefactInTx(tx, input),
  );
}

export async function listDueArtefactWorkForWorker(
  rlsDb: RlsDb,
  options?: ListDueArtefactWorkOptions,
): Promise<Result<readonly DueArtefactWorkTarget[], StorageFailure>> {
  const client = getInternalRlsClient(rlsDb);
  if (client === undefined) {
    return {
      ok: false,
      error: storageFailure(
        "unrecognized database handle rejected at boundary",
      ),
    };
  }
  const limit = Math.min(
    Math.max(1, options?.limit ?? DEFAULT_DUE_ARTEFACT_WORK_LIMIT),
    MAX_DUE_ARTEFACT_WORK_LIMIT,
  );
  const afterDueAt = options?.afterDueAt ?? null;
  const afterId = options?.afterId ?? null;
  if ((afterDueAt === null) !== (afterId === null)) {
    return {
      ok: false,
      error: storageFailure("invalid due artefact work cursor"),
    };
  }
  try {
    const rows = await client.begin(async (tx) => {
      await tx`set local statement_timeout = '5s'`;
      await tx`set local lock_timeout = '2s'`;
      return tx`
        select
          workspace_id,
          artefact_version_id,
          work_kind,
          sort_at,
          sort_at_cursor
        from private.list_due_artefact_work_for_worker(
          ${afterDueAt}::timestamptz,
          ${afterId}::uuid,
          ${limit}::integer
        )`;
    });

    const items: DueArtefactWorkTarget[] = [];
    for (const row of rows) {
      if (
        !isRecord(row) ||
        typeof row.workspace_id !== "string" ||
        typeof row.artefact_version_id !== "string" ||
        (row.work_kind !== "scan" && row.work_kind !== "purge") ||
        typeof row.sort_at_cursor !== "string"
      ) {
        return {
          ok: false,
          error: storageFailure("malformed list_due_artefact_work row"),
        };
      }
      const workspaceId = parseWorkspaceId(row.workspace_id);
      const versionId = parseArtefactVersionId(row.artefact_version_id);
      const dueAt = parseRequiredDate(row.sort_at);
      if (!workspaceId.ok || !versionId.ok || !dueAt.ok) {
        return {
          ok: false,
          error: storageFailure("corrupt list_due_artefact_work fields"),
        };
      }
      items.push({
        workKind: row.work_kind,
        workspaceId: workspaceId.value,
        artefactVersionId: versionId.value,
        dueAt: dueAt.value,
        dueAtCursor: row.sort_at_cursor,
      });
    }
    return { ok: true, value: items };
  } catch (error) {
    return {
      ok: false,
      error:
        mapQuotaError(error) ??
        storageFailure(
          `list_due_artefact_work_for_worker failed (${readPgErrorCode(error) ?? "unknown"})`,
        ),
    };
  }
}

export async function claimArtefactScanInTx(
  tx: RlsTx,
  artefactVersionId: ArtefactVersionId,
  leaseSeconds: number = 90,
): Promise<Result<ClaimArtefactScanResult, StorageFailure>> {
  try {
    const rows = await tx.execute(sql`
      select *
      from private.claim_artefact_scan_in_tx(
        ${artefactVersionId}::uuid,
        ${leaseSeconds}::integer
      )
    `);
    const first = rows[0];
    if (!isRecord(first) || typeof first.outcome !== "string") {
      return {
        ok: false,
        error: storageFailure("claim_artefact_scan_in_tx returned no row"),
      };
    }
    switch (first.outcome) {
      case "claimed": {
        if (
          typeof first.artefact_id !== "string" ||
          typeof first.storage_bucket !== "string" ||
          typeof first.storage_object_key !== "string" ||
          typeof first.filename !== "string" ||
          typeof first.declared_mime_type !== "string" ||
          typeof first.detected_mime_type !== "string" ||
          typeof first.sha256 !== "string" ||
          typeof first.scan_lease_token !== "string"
        ) {
          return {
            ok: false,
            error: storageFailure("malformed claim_artefact_scan_in_tx row"),
          };
        }
        const artefactId = parseArtefactId(first.artefact_id);
        const versionNumber = parseSafeInt(first.version_number);
        const sizeBytes = parseSafeInt(first.size_bytes);
        const scanAttempt = parseSafeInt(first.scan_attempt);
        if (
          !artefactId.ok ||
          !versionNumber.ok ||
          !sizeBytes.ok ||
          !scanAttempt.ok
        ) {
          return {
            ok: false,
            error: storageFailure("corrupt claim_artefact_scan_in_tx fields"),
          };
        }
        return {
          ok: true,
          value: {
            kind: "claimed",
            claim: {
              artefactId: artefactId.value,
              versionNumber: versionNumber.value,
              storageBucket: first.storage_bucket,
              storageObjectKey: first.storage_object_key,
              filename: first.filename,
              declaredMimeType: first.declared_mime_type,
              detectedMimeType: first.detected_mime_type,
              sizeBytes: sizeBytes.value,
              sha256: first.sha256,
              scanLeaseToken: first.scan_lease_token,
              scanAttempt: scanAttempt.value,
            },
          },
        };
      }
      case "already_terminal":
      case "not_due":
      case "busy":
      case "not_found":
      case "exhausted":
      case "forbidden":
        return { ok: true, value: { kind: first.outcome } };
      default:
        return {
          ok: false,
          error: storageFailure(
            `unexpected claim_artefact_scan outcome: ${first.outcome}`,
          ),
        };
    }
  } catch (error) {
    return {
      ok: false,
      error:
        mapQuotaError(error) ??
        storageFailure(
          `claim_artefact_scan_in_tx failed (${readPgErrorCode(error) ?? "unknown"})`,
        ),
    };
  }
}

export async function claimArtefactScan(
  rlsDb: RlsDb,
  principal: ArtefactScanWorkerPrincipal,
  leaseSeconds: number = 90,
): Promise<Result<ClaimArtefactScanResult, DbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    claimArtefactScanInTx(tx, principal.artefactVersionId, leaseSeconds),
  );
}

export async function completeArtefactScanInTx(
  tx: RlsTx,
  input: CompleteArtefactScanInputRecord,
): Promise<Result<CompleteArtefactScanResult, StorageFailure>> {
  try {
    const rows = await tx.execute(sql`
      select *
      from private.complete_artefact_scan_in_tx(
        ${input.artefactVersionId}::uuid,
        ${input.leaseToken}::uuid,
        ${input.resultStatus}::text,
        ${input.scanEngine}::text,
        ${input.scanVerdict}::text,
        ${input.retryDelaySeconds}::integer
      )
    `);
    const first = rows[0];
    if (!isRecord(first) || typeof first.outcome !== "string") {
      return {
        ok: false,
        error: storageFailure("complete_artefact_scan_in_tx returned no row"),
      };
    }
    const scanStatus = isArtefactScanStatus(first.scan_status)
      ? first.scan_status
      : null;
    const scanAttempt =
      first.scan_attempt === null || first.scan_attempt === undefined
        ? null
        : (() => {
            const parsed = parseSafeInt(first.scan_attempt);
            return parsed.ok ? parsed.value : null;
          })();
    switch (first.outcome) {
      case "committed":
      case "requeued":
      case "stale_lease":
      case "not_found":
      case "invalid_input":
        return {
          ok: true,
          value: {
            kind: first.outcome,
            scanStatus,
            scanAttempt,
          },
        };
      default:
        return {
          ok: false,
          error: storageFailure(
            `unexpected complete_artefact_scan outcome: ${first.outcome}`,
          ),
        };
    }
  } catch (error) {
    return {
      ok: false,
      error:
        mapQuotaError(error) ??
        storageFailure(
          `complete_artefact_scan_in_tx failed (${readPgErrorCode(error) ?? "unknown"})`,
        ),
    };
  }
}

export async function completeArtefactScan(
  rlsDb: RlsDb,
  principal: ArtefactScanWorkerPrincipal,
  input: CompleteArtefactScanInputRecord,
): Promise<Result<CompleteArtefactScanResult, DbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    completeArtefactScanInTx(tx, input),
  );
}

export async function lookupQuarantinedBlobForPurgeInTx(
  tx: RlsTx,
  artefactVersionId: ArtefactVersionId,
): Promise<Result<LookupQuarantinedBlobResult, StorageFailure>> {
  try {
    const rows = await tx.execute(sql`
      select *
      from private.lookup_quarantined_blob_for_purge_in_tx(
        ${artefactVersionId}::uuid
      )
    `);
    const first = rows[0];
    if (!isRecord(first) || typeof first.outcome !== "string") {
      return {
        ok: false,
        error: storageFailure(
          "lookup_quarantined_blob_for_purge_in_tx returned no row",
        ),
      };
    }
    switch (first.outcome) {
      case "ready":
        if (
          typeof first.storage_bucket !== "string" ||
          typeof first.storage_object_key !== "string"
        ) {
          return {
            ok: false,
            error: storageFailure("malformed quarantined blob lookup row"),
          };
        }
        return {
          ok: true,
          value: {
            kind: "ready",
            storageBucket: first.storage_bucket,
            storageObjectKey: first.storage_object_key,
          },
        };
      case "busy":
      case "not_found":
      case "not_quarantined":
      case "already_deleted":
      case "forbidden":
        return { ok: true, value: { kind: first.outcome } };
      default:
        return {
          ok: false,
          error: storageFailure(
            `unexpected lookup_quarantined_blob outcome: ${first.outcome}`,
          ),
        };
    }
  } catch (error) {
    return {
      ok: false,
      error:
        mapQuotaError(error) ??
        storageFailure(
          `lookup_quarantined_blob_for_purge_in_tx failed (${readPgErrorCode(error) ?? "unknown"})`,
        ),
    };
  }
}

export async function lookupQuarantinedBlobForPurge(
  rlsDb: RlsDb,
  principal: ArtefactScanWorkerPrincipal,
): Promise<Result<LookupQuarantinedBlobResult, DbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    lookupQuarantinedBlobForPurgeInTx(tx, principal.artefactVersionId),
  );
}

export async function markArtefactStorageDeletedInTx(
  tx: RlsTx,
  artefactVersionId: ArtefactVersionId,
): Promise<Result<MarkArtefactStorageDeletedResult, StorageFailure>> {
  try {
    const rows = await tx.execute(sql`
      select *
      from private.mark_artefact_storage_deleted_in_tx(
        ${artefactVersionId}::uuid
      )
    `);
    const first = rows[0];
    if (!isRecord(first) || typeof first.outcome !== "string") {
      return {
        ok: false,
        error: storageFailure(
          "mark_artefact_storage_deleted_in_tx returned no row",
        ),
      };
    }
    switch (first.outcome) {
      case "marked":
      case "already_deleted": {
        const deletedAt = parseRequiredDate(first.storage_deleted_at);
        if (!deletedAt.ok) {
          return {
            ok: false,
            error: storageFailure("corrupt storage_deleted_at timestamp"),
          };
        }
        return {
          ok: true,
          value: {
            kind: first.outcome,
            storageDeletedAt: deletedAt.value,
          },
        };
      }
      case "busy":
      case "not_found":
      case "not_quarantined":
      case "forbidden":
        return { ok: true, value: { kind: first.outcome } };
      default:
        return {
          ok: false,
          error: storageFailure(
            `unexpected mark_artefact_storage_deleted outcome: ${first.outcome}`,
          ),
        };
    }
  } catch (error) {
    return {
      ok: false,
      error:
        mapQuotaError(error) ??
        storageFailure(
          `mark_artefact_storage_deleted_in_tx failed (${readPgErrorCode(error) ?? "unknown"})`,
        ),
    };
  }
}

export async function markArtefactStorageDeleted(
  rlsDb: RlsDb,
  principal: ArtefactScanWorkerPrincipal,
): Promise<Result<MarkArtefactStorageDeletedResult, DbFailure>> {
  return withRlsTransaction(rlsDb, principal, (tx) =>
    markArtefactStorageDeletedInTx(tx, principal.artefactVersionId),
  );
}
