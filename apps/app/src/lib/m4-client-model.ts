import type {
  AdminCancelRequestResponseDto,
  AdminRevokeArtefactResponseDto,
  ArtefactListItemDto,
  ArtefactSummaryDto,
  ArtefactVersionDto,
  CreateHandoffResponseDto,
  CreateRequestResponseDto,
  ExportHandoffResponseDto,
  GetArtefactResponseDto,
  GetHandoffExportResponseDto,
  GetHandoffResponseDto,
  GetRequestStatusResponseDto,
  HandoffExportDto,
  HandoffManifestDto,
  HandoffManifestItemDto,
  HandoffReturnConversationDto,
  HandoffSummaryDto,
  HandoffTransitionDto,
  ListArtefactsResponseDto,
  ListHandoffsResponseDto,
  ListRequestsResponseDto,
  PublishArtefactResponseDto,
  RequestDetailDto,
  RequestResponseDto,
  RequestSummaryDto,
  RequestTransitionDto,
  RevokeArtefactResponseDto,
  TransitionHandoffResponseDto,
  TransitionRequestResponseDto,
} from "@nech/contracts";
import { isRecord } from "./shared";
import { parseStrictStoredBlocks } from "./workspace-shell-model";

export type BadgeTone = "neutral" | "accent" | "success" | "warning" | "danger";

export type RequestStatus = RequestSummaryDto["status"];
export type RequestAction = RequestTransitionDto["action"];
export type ArtefactScanStatus = ArtefactVersionDto["scanStatus"];
export type HandoffStatus = HandoffSummaryDto["status"];
export type HandoffAction = HandoffTransitionDto["action"];
export type HandoffExportStatus = HandoffExportDto["status"];
export type HandoffManifestMemoryEntryDto = NonNullable<
  HandoffManifestDto["memories"]
>[number];
export type MemoryKind = Extract<
  HandoffManifestMemoryEntryDto,
  { readonly redacted: false }
>["kind"];
export type MemoryStatus = Extract<
  HandoffManifestMemoryEntryDto,
  { readonly redacted: false }
>["currentStatus"];

const REQUEST_STATUS_SET: Readonly<Record<RequestStatus, true>> = {
  requested: true,
  accepted: true,
  needs_input: true,
  submitted: true,
  completed: true,
  declined: true,
  failed: true,
  cancelled: true,
  expired: true,
};

const REQUEST_ACTION_SET: Readonly<Record<RequestAction, true>> = {
  create: true,
  accept: true,
  decline: true,
  ask_input: true,
  provide_input: true,
  respond: true,
  complete: true,
  return: true,
  fail: true,
  cancel: true,
  expire: true,
  claim: true,
  release: true,
  lease_expire: true,
};

const SCAN_STATUS_SET: Readonly<Record<ArtefactScanStatus, true>> = {
  pending: true,
  scanning: true,
  clean: true,
  quarantined: true,
  scan_failed: true,
};

const PREVIEW_REASON_SET: Readonly<
  Record<
    Exclude<GetArtefactResponseDto["previewUnavailableReason"], null>,
    true
  >
> = {
  not_ready: true,
  quarantined: true,
  scan_failed: true,
  revoked: true,
  unsupported_mime: true,
  invalid_utf8: true,
  integrity_mismatch: true,
  storage_unavailable: true,
};

const HANDOFF_STATUS_SET: Readonly<Record<HandoffStatus, true>> = {
  open: true,
  accepted: true,
  needs_clarification: true,
  returned: true,
  completed: true,
  declined: true,
  cancelled: true,
};

const HANDOFF_ACTION_SET: Readonly<Record<HandoffAction, true>> = {
  create: true,
  accept: true,
  ask_clarification: true,
  provide_clarification: true,
  return_result: true,
  complete: true,
  decline: true,
  cancel: true,
};

const HANDOFF_EXPORT_STATUS_SET: Readonly<Record<HandoffExportStatus, true>> = {
  pending: true,
  exporting: true,
  ready: true,
  failed: true,
};

const REDACTION_REASON_SET: Readonly<
  Record<"access_lost" | "deleted" | "revoked" | "quarantined", true>
> = {
  access_lost: true,
  deleted: true,
  revoked: true,
  quarantined: true,
};

const MEMORY_KIND_SET: Readonly<Record<MemoryKind, true>> = {
  fact: true,
  decision: true,
  instruction: true,
  preference: true,
  procedure: true,
};

const MEMORY_STATUS_SET: Readonly<Record<MemoryStatus, true>> = {
  proposed: true,
  active: true,
  disputed: true,
  superseded: true,
  archived: true,
};

function isMemoryKind(value: unknown): value is MemoryKind {
  return (
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(MEMORY_KIND_SET, value)
  );
}

function isMemoryStatus(value: unknown): value is MemoryStatus {
  return (
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(MEMORY_STATUS_SET, value)
  );
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function isStringArray(value: unknown): value is readonly string[] {
  return (
    Array.isArray(value) && value.every((item) => typeof item === "string")
  );
}

export function isRequestStatus(value: unknown): value is RequestStatus {
  return (
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(REQUEST_STATUS_SET, value)
  );
}

function isRequestAction(value: unknown): value is RequestAction {
  return (
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(REQUEST_ACTION_SET, value)
  );
}

function isAwaiting(value: unknown): value is "requester" | "assignee" | null {
  return value === null || value === "requester" || value === "assignee";
}

export function isArtefactScanStatus(
  value: unknown,
): value is ArtefactScanStatus {
  return (
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(SCAN_STATUS_SET, value)
  );
}

function isPreviewUnavailableReason(
  value: unknown,
): value is GetArtefactResponseDto["previewUnavailableReason"] {
  return (
    value === null ||
    (typeof value === "string" &&
      Object.prototype.hasOwnProperty.call(PREVIEW_REASON_SET, value))
  );
}

export function isHandoffStatus(value: unknown): value is HandoffStatus {
  return (
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(HANDOFF_STATUS_SET, value)
  );
}

function isHandoffAction(value: unknown): value is HandoffAction {
  return (
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(HANDOFF_ACTION_SET, value)
  );
}

function isHandoffExportStatus(value: unknown): value is HandoffExportStatus {
  return (
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(HANDOFF_EXPORT_STATUS_SET, value)
  );
}

function isRedactionReason(
  value: unknown,
): value is "access_lost" | "deleted" | "revoked" | "quarantined" {
  return (
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(REDACTION_REASON_SET, value)
  );
}

function isConversationKind(
  value: unknown,
): value is HandoffReturnConversationDto["kind"] {
  return (
    value === "public_channel" ||
    value === "private_channel" ||
    value === "dm" ||
    value === "group_dm"
  );
}

function isPositiveInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1;
}

function parseRequestLease(
  raw: unknown,
): RequestSummaryDto["lease"] | undefined {
  if (raw === null) return null;
  if (
    !isRecord(raw) ||
    !isPositiveInt(raw.token) ||
    !isNullableString(raw.expiresAt)
  ) {
    return undefined;
  }
  return {
    token: raw.token,
    expiresAt: raw.expiresAt,
  };
}

export function parseRequestSummary(
  raw: unknown,
): RequestSummaryDto | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.id !== "string" ||
    typeof raw.conversationId !== "string" ||
    typeof raw.requesterParticipantId !== "string" ||
    !isNullableString(raw.assigneeParticipantId) ||
    typeof raw.claimable !== "boolean" ||
    !isStringArray(raw.requiredCapabilities) ||
    typeof raw.title !== "string" ||
    !isRequestStatus(raw.status) ||
    !isAwaiting(raw.awaiting) ||
    typeof raw.requiresReview !== "boolean" ||
    typeof raw.overdue !== "boolean" ||
    typeof raw.correlationId !== "string" ||
    !isNonNegativeInt(raw.transitionCount) ||
    typeof raw.createdAt !== "string" ||
    typeof raw.updatedAt !== "string" ||
    typeof raw.expiresAt !== "string" ||
    !isNullableString(raw.terminalAt)
  ) {
    return undefined;
  }
  const lease = parseRequestLease(raw.lease);
  if (lease === undefined) {
    return undefined;
  }
  return {
    id: raw.id,
    conversationId: raw.conversationId,
    requesterParticipantId: raw.requesterParticipantId,
    assigneeParticipantId: raw.assigneeParticipantId,
    claimable: raw.claimable,
    requiredCapabilities: [...raw.requiredCapabilities],
    lease,
    title: raw.title,
    status: raw.status,
    awaiting: raw.awaiting,
    requiresReview: raw.requiresReview,
    overdue: raw.overdue,
    correlationId: raw.correlationId,
    transitionCount: raw.transitionCount,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
    expiresAt: raw.expiresAt,
    terminalAt: raw.terminalAt,
  };
}

export function parseRequestDetail(raw: unknown): RequestDetailDto | undefined {
  const summary = parseRequestSummary(raw);
  if (
    summary === undefined ||
    !isRecord(raw) ||
    typeof raw.body !== "string" ||
    !isRecord(raw.input)
  ) {
    return undefined;
  }
  return {
    ...summary,
    body: raw.body,
    input: raw.input,
  };
}

function parseRequestTransition(
  raw: unknown,
): RequestTransitionDto | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.id !== "string" ||
    !isNonNegativeInt(raw.seq) ||
    !isRequestAction(raw.action) ||
    (raw.fromStatus !== null && !isRequestStatus(raw.fromStatus)) ||
    !isRequestStatus(raw.toStatus) ||
    (raw.actorKind !== "participant" && raw.actorKind !== "system_worker") ||
    !isNullableString(raw.actorParticipantId) ||
    !isAwaiting(raw.awaitingAfter) ||
    (raw.expiryTrigger !== null &&
      raw.expiryTrigger !== "lazy" &&
      raw.expiryTrigger !== "sweep") ||
    !isNullableString(raw.messageId) ||
    !isNullableString(raw.responseId) ||
    !isNullableString(raw.note) ||
    (raw.leaseToken !== null && !isPositiveInt(raw.leaseToken)) ||
    typeof raw.viaAdmin !== "boolean" ||
    typeof raw.occurredAt !== "string"
  ) {
    return undefined;
  }
  return {
    id: raw.id,
    seq: raw.seq,
    action: raw.action,
    fromStatus: raw.fromStatus,
    toStatus: raw.toStatus,
    actorKind: raw.actorKind,
    actorParticipantId: raw.actorParticipantId,
    awaitingAfter: raw.awaitingAfter,
    expiryTrigger: raw.expiryTrigger,
    leaseToken: raw.leaseToken,
    messageId: raw.messageId,
    responseId: raw.responseId,
    note: raw.note,
    viaAdmin: raw.viaAdmin,
    occurredAt: raw.occurredAt,
  };
}

function parseRequestResponse(raw: unknown): RequestResponseDto | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.id !== "string" ||
    !isNonNegativeInt(raw.attempt) ||
    typeof raw.responderParticipantId !== "string" ||
    typeof raw.text !== "string" ||
    !isRecord(raw.data) ||
    typeof raw.createdAt !== "string"
  ) {
    return undefined;
  }
  return {
    id: raw.id,
    attempt: raw.attempt,
    responderParticipantId: raw.responderParticipantId,
    text: raw.text,
    data: raw.data,
    createdAt: raw.createdAt,
  };
}

export function parseCreateRequestResponse(
  raw: unknown,
): CreateRequestResponseDto | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.messageId !== "string" ||
    typeof raw.sequence !== "string" ||
    typeof raw.replayed !== "boolean"
  ) {
    return undefined;
  }
  const request = parseRequestSummary(raw.request);
  if (request === undefined) return undefined;
  return {
    request,
    messageId: raw.messageId,
    sequence: raw.sequence,
    replayed: raw.replayed,
  };
}

export function parseListRequestsResponse(
  raw: unknown,
): ListRequestsResponseDto | undefined {
  if (
    !isRecord(raw) ||
    !Array.isArray(raw.requests) ||
    typeof raw.hasMore !== "boolean" ||
    !isNullableString(raw.nextCursor)
  ) {
    return undefined;
  }
  const requests: RequestSummaryDto[] = [];
  for (const item of raw.requests) {
    const parsed = parseRequestSummary(item);
    if (parsed === undefined) return undefined;
    requests.push(parsed);
  }
  return {
    requests,
    hasMore: raw.hasMore,
    nextCursor: raw.nextCursor,
  };
}

export function parseGetRequestStatusResponse(
  raw: unknown,
): GetRequestStatusResponseDto | undefined {
  if (
    !isRecord(raw) ||
    !Array.isArray(raw.transitions) ||
    !Array.isArray(raw.responses) ||
    typeof raw.historyTruncated !== "boolean"
  ) {
    return undefined;
  }
  const request = parseRequestDetail(raw.request);
  if (request === undefined) return undefined;
  const transitions: RequestTransitionDto[] = [];
  for (const item of raw.transitions) {
    const parsed = parseRequestTransition(item);
    if (parsed === undefined) return undefined;
    transitions.push(parsed);
  }
  const responses: RequestResponseDto[] = [];
  for (const item of raw.responses) {
    const parsed = parseRequestResponse(item);
    if (parsed === undefined) return undefined;
    responses.push(parsed);
  }
  return {
    request,
    transitions,
    responses,
    historyTruncated: raw.historyTruncated,
  };
}

export function parseTransitionRequestResponse(
  raw: unknown,
): TransitionRequestResponseDto | undefined {
  if (
    !isRecord(raw) ||
    !isNullableString(raw.messageId) ||
    !isNullableString(raw.responseId) ||
    !isNonNegativeInt(raw.transitionSeq) ||
    typeof raw.replayed !== "boolean"
  ) {
    return undefined;
  }
  const request = parseRequestSummary(raw.request);
  if (request === undefined) return undefined;
  return {
    request,
    messageId: raw.messageId,
    responseId: raw.responseId,
    transitionSeq: raw.transitionSeq,
    replayed: raw.replayed,
  };
}

export function parseAdminCancelRequestResponse(
  raw: unknown,
): AdminCancelRequestResponseDto | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.requestId !== "string" ||
    !isRequestStatus(raw.status) ||
    !isNonNegativeInt(raw.transitionSeq) ||
    typeof raw.replayed !== "boolean"
  ) {
    return undefined;
  }
  return {
    requestId: raw.requestId,
    status: raw.status,
    transitionSeq: raw.transitionSeq,
    replayed: raw.replayed,
  };
}

export function parseArtefactSummary(
  raw: unknown,
): ArtefactSummaryDto | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.id !== "string" ||
    typeof raw.conversationId !== "string" ||
    !isNullableString(raw.requestId) ||
    !isNullableString(raw.sourceMessageId) ||
    typeof raw.title !== "string" ||
    !isNullableString(raw.description) ||
    !isNonNegativeInt(raw.latestVersionNumber) ||
    typeof raw.createdByParticipantId !== "string" ||
    !isNullableString(raw.revokedAt) ||
    !isNullableString(raw.revokedByParticipantId) ||
    !isNullableString(raw.revokeReason) ||
    typeof raw.isRestricted !== "boolean" ||
    typeof raw.createdAt !== "string" ||
    typeof raw.updatedAt !== "string"
  ) {
    return undefined;
  }
  return {
    id: raw.id,
    conversationId: raw.conversationId,
    requestId: raw.requestId,
    sourceMessageId: raw.sourceMessageId,
    title: raw.title,
    description: raw.description,
    latestVersionNumber: raw.latestVersionNumber,
    createdByParticipantId: raw.createdByParticipantId,
    revokedAt: raw.revokedAt,
    revokedByParticipantId: raw.revokedByParticipantId,
    revokeReason: raw.revokeReason,
    isRestricted: raw.isRestricted,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
  };
}

export function parseArtefactVersion(
  raw: unknown,
): ArtefactVersionDto | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.id !== "string" ||
    typeof raw.artefactId !== "string" ||
    !isNonNegativeInt(raw.versionNumber) ||
    typeof raw.filename !== "string" ||
    typeof raw.declaredMimeType !== "string" ||
    typeof raw.detectedMimeType !== "string" ||
    !isNonNegativeInt(raw.sizeBytes) ||
    typeof raw.sha256 !== "string" ||
    !isArtefactScanStatus(raw.scanStatus) ||
    !isNullableString(raw.scanEngine) ||
    !isNullableString(raw.scanVerdict) ||
    !isNullableString(raw.scannedAt) ||
    typeof raw.uploadedByParticipantId !== "string" ||
    !isNullableString(raw.revokedAt) ||
    !isNullableString(raw.revokedByParticipantId) ||
    !isNullableString(raw.revokeReason) ||
    typeof raw.createdAt !== "string" ||
    typeof raw.updatedAt !== "string"
  ) {
    return undefined;
  }
  return {
    id: raw.id,
    artefactId: raw.artefactId,
    versionNumber: raw.versionNumber,
    filename: raw.filename,
    declaredMimeType: raw.declaredMimeType,
    detectedMimeType: raw.detectedMimeType,
    sizeBytes: raw.sizeBytes,
    sha256: raw.sha256,
    scanStatus: raw.scanStatus,
    scanEngine: raw.scanEngine,
    scanVerdict: raw.scanVerdict,
    scannedAt: raw.scannedAt,
    uploadedByParticipantId: raw.uploadedByParticipantId,
    revokedAt: raw.revokedAt,
    revokedByParticipantId: raw.revokedByParticipantId,
    revokeReason: raw.revokeReason,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
  };
}

export function parseArtefactListItem(
  raw: unknown,
): ArtefactListItemDto | undefined {
  const summary = parseArtefactSummary(raw);
  if (summary === undefined || !isRecord(raw)) return undefined;
  const latestVersion =
    raw.latestVersion === null ? null : parseArtefactVersion(raw.latestVersion);
  if (latestVersion === undefined) return undefined;
  return {
    ...summary,
    latestVersion,
  };
}

export function parsePublishArtefactResponse(
  raw: unknown,
): PublishArtefactResponseDto | undefined {
  if (!isRecord(raw) || typeof raw.replayed !== "boolean") return undefined;
  const artefact = parseArtefactSummary(raw.artefact);
  const version = parseArtefactVersion(raw.version);
  if (artefact === undefined || version === undefined) return undefined;
  return {
    artefact,
    version,
    replayed: raw.replayed,
  };
}

export function parseListArtefactsResponse(
  raw: unknown,
): ListArtefactsResponseDto | undefined {
  if (
    !isRecord(raw) ||
    !Array.isArray(raw.artefacts) ||
    typeof raw.hasMore !== "boolean" ||
    !isNullableString(raw.nextCursor)
  ) {
    return undefined;
  }
  const artefacts: ArtefactListItemDto[] = [];
  for (const item of raw.artefacts) {
    const parsed = parseArtefactListItem(item);
    if (parsed === undefined) return undefined;
    artefacts.push(parsed);
  }
  return {
    artefacts,
    hasMore: raw.hasMore,
    nextCursor: raw.nextCursor,
  };
}

export function parseGetArtefactResponse(
  raw: unknown,
): GetArtefactResponseDto | undefined {
  if (
    !isRecord(raw) ||
    !Array.isArray(raw.versions) ||
    !isNullableString(raw.content) ||
    (raw.contentEncoding !== null && raw.contentEncoding !== "utf8") ||
    typeof raw.contentTruncated !== "boolean" ||
    (raw.contentVersionNumber !== null &&
      !isNonNegativeInt(raw.contentVersionNumber)) ||
    !isPreviewUnavailableReason(raw.previewUnavailableReason)
  ) {
    return undefined;
  }
  const artefact = parseArtefactSummary(raw.artefact);
  if (artefact === undefined) return undefined;
  const versions: ArtefactVersionDto[] = [];
  for (const item of raw.versions) {
    const parsed = parseArtefactVersion(item);
    if (parsed === undefined) return undefined;
    versions.push(parsed);
  }
  return {
    artefact,
    versions,
    content: raw.content,
    contentEncoding: raw.contentEncoding,
    contentTruncated: raw.contentTruncated,
    contentVersionNumber: raw.contentVersionNumber,
    previewUnavailableReason: raw.previewUnavailableReason,
  };
}

export function parseRevokeArtefactResponse(
  raw: unknown,
): RevokeArtefactResponseDto | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.artefactId !== "string" ||
    !isNullableString(raw.versionId) ||
    (raw.versionNumber !== null && !isNonNegativeInt(raw.versionNumber)) ||
    typeof raw.revokedAt !== "string" ||
    typeof raw.replayed !== "boolean"
  ) {
    return undefined;
  }
  return {
    artefactId: raw.artefactId,
    versionId: raw.versionId,
    versionNumber: raw.versionNumber,
    revokedAt: raw.revokedAt,
    replayed: raw.replayed,
  };
}

export function parseAdminRevokeArtefactResponse(
  raw: unknown,
): AdminRevokeArtefactResponseDto | undefined {
  return parseRevokeArtefactResponse(raw);
}

export function parseHandoffSummary(
  raw: unknown,
): HandoffSummaryDto | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.id !== "string" ||
    typeof raw.workspaceId !== "string" ||
    typeof raw.conversationId !== "string" ||
    !isNullableString(raw.requestId) ||
    typeof raw.senderParticipantId !== "string" ||
    !isNullableString(raw.senderDisplayName) ||
    typeof raw.recipientParticipantId !== "string" ||
    !isNullableString(raw.recipientDisplayName) ||
    !isHandoffStatus(raw.status) ||
    typeof raw.title !== "string" ||
    typeof raw.objective !== "string" ||
    typeof raw.summary !== "string" ||
    typeof raw.expectedResult !== "string" ||
    !isStringArray(raw.decisions) ||
    !isStringArray(raw.constraints) ||
    !isStringArray(raw.openQuestions) ||
    !Array.isArray(raw.citations) ||
    !isNullableString(raw.resultSummary) ||
    !isNullableString(raw.originMessageId) ||
    !isNullableString(raw.latestMessageId) ||
    !isNullableString(raw.closedAt) ||
    typeof raw.createdAt !== "string" ||
    typeof raw.updatedAt !== "string"
  ) {
    return undefined;
  }
  const citations: { readonly label: string; readonly reference: string }[] =
    [];
  for (const item of raw.citations) {
    if (
      !isRecord(item) ||
      typeof item.label !== "string" ||
      typeof item.reference !== "string"
    ) {
      return undefined;
    }
    citations.push({ label: item.label, reference: item.reference });
  }
  return {
    id: raw.id,
    workspaceId: raw.workspaceId,
    conversationId: raw.conversationId,
    requestId: raw.requestId,
    senderParticipantId: raw.senderParticipantId,
    senderDisplayName: raw.senderDisplayName,
    recipientParticipantId: raw.recipientParticipantId,
    recipientDisplayName: raw.recipientDisplayName,
    status: raw.status,
    title: raw.title,
    objective: raw.objective,
    summary: raw.summary,
    expectedResult: raw.expectedResult,
    decisions: raw.decisions,
    constraints: raw.constraints,
    openQuestions: raw.openQuestions,
    citations,
    resultSummary: raw.resultSummary,
    originMessageId: raw.originMessageId,
    latestMessageId: raw.latestMessageId,
    closedAt: raw.closedAt,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
  };
}

function parseHandoffReturnConversation(
  raw: unknown,
): HandoffReturnConversationDto | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.id !== "string" ||
    !isConversationKind(raw.kind) ||
    !isNullableString(raw.slug) ||
    !isNullableString(raw.name)
  ) {
    return undefined;
  }
  return {
    id: raw.id,
    kind: raw.kind,
    slug: raw.slug,
    name: raw.name,
  };
}

function parseHandoffTransition(
  raw: unknown,
): HandoffTransitionDto | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.id !== "string" ||
    typeof raw.actorParticipantId !== "string" ||
    !isNullableString(raw.actorDisplayName) ||
    !isHandoffAction(raw.action) ||
    (raw.fromStatus !== null && !isHandoffStatus(raw.fromStatus)) ||
    !isHandoffStatus(raw.toStatus) ||
    !isNullableString(raw.note) ||
    !isNullableString(raw.messageId) ||
    typeof raw.viaAdmin !== "boolean" ||
    typeof raw.createdAt !== "string"
  ) {
    return undefined;
  }
  return {
    id: raw.id,
    actorParticipantId: raw.actorParticipantId,
    actorDisplayName: raw.actorDisplayName,
    action: raw.action,
    fromStatus: raw.fromStatus,
    toStatus: raw.toStatus,
    note: raw.note,
    messageId: raw.messageId,
    viaAdmin: raw.viaAdmin,
    createdAt: raw.createdAt,
  };
}

export function parseHandoffExport(raw: unknown): HandoffExportDto | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.id !== "string" ||
    typeof raw.handoffId !== "string" ||
    typeof raw.conversationId !== "string" ||
    typeof raw.requestedByParticipantId !== "string" ||
    !isHandoffExportStatus(raw.status) ||
    raw.schemaVersion !== "nech.handoff.v1" ||
    !isNullableString(raw.artefactId) ||
    !isNullableString(raw.artefactVersionId) ||
    (raw.artefactScanStatus !== null &&
      !isArtefactScanStatus(raw.artefactScanStatus)) ||
    !isNullableString(raw.manifestSha256) ||
    !isNullableString(raw.archiveSha256) ||
    (raw.archiveSizeBytes !== null &&
      !isNonNegativeInt(raw.archiveSizeBytes)) ||
    !isNonNegativeInt(raw.redactedItemCount) ||
    !isNullableString(raw.errorReason) ||
    !isNullableString(raw.completedAt) ||
    typeof raw.createdAt !== "string" ||
    typeof raw.updatedAt !== "string"
  ) {
    return undefined;
  }
  return {
    id: raw.id,
    handoffId: raw.handoffId,
    conversationId: raw.conversationId,
    requestedByParticipantId: raw.requestedByParticipantId,
    status: raw.status,
    schemaVersion: raw.schemaVersion,
    artefactId: raw.artefactId,
    artefactVersionId: raw.artefactVersionId,
    artefactScanStatus: raw.artefactScanStatus,
    manifestSha256: raw.manifestSha256,
    archiveSha256: raw.archiveSha256,
    archiveSizeBytes: raw.archiveSizeBytes,
    redactedItemCount: raw.redactedItemCount,
    errorReason: raw.errorReason,
    completedAt: raw.completedAt,
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
  };
}

function parseHandoffManifestItem(
  raw: unknown,
): HandoffManifestItemDto | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.itemId !== "string" ||
    !isNonNegativeInt(raw.position) ||
    (raw.itemKind !== "message" && raw.itemKind !== "artefact_version") ||
    typeof raw.redacted !== "boolean"
  ) {
    return undefined;
  }
  if (raw.redacted) {
    if (!isRedactionReason(raw.reason)) return undefined;
    if (
      (raw.sourceConversationId !== undefined &&
        typeof raw.sourceConversationId !== "string") ||
      (raw.messageId !== undefined && typeof raw.messageId !== "string") ||
      (raw.artefactId !== undefined && typeof raw.artefactId !== "string") ||
      (raw.artefactVersionId !== undefined &&
        typeof raw.artefactVersionId !== "string")
    ) {
      return undefined;
    }
    return {
      itemId: raw.itemId,
      position: raw.position,
      itemKind: raw.itemKind,
      redacted: true,
      reason: raw.reason,
      ...(raw.sourceConversationId !== undefined
        ? { sourceConversationId: raw.sourceConversationId }
        : {}),
      ...(raw.messageId !== undefined ? { messageId: raw.messageId } : {}),
      ...(raw.artefactId !== undefined ? { artefactId: raw.artefactId } : {}),
      ...(raw.artefactVersionId !== undefined
        ? { artefactVersionId: raw.artefactVersionId }
        : {}),
    };
  }

  if (raw.itemKind === "message") {
    const blocks = parseStrictStoredBlocks(raw.blocks);
    if (
      blocks === undefined ||
      typeof raw.sourceConversationId !== "string" ||
      typeof raw.messageId !== "string" ||
      typeof raw.senderParticipantId !== "string" ||
      typeof raw.senderDisplayName !== "string" ||
      typeof raw.sequence !== "string" ||
      typeof raw.postedAt !== "string" ||
      !isNullableString(raw.note)
    ) {
      return undefined;
    }
    return {
      itemId: raw.itemId,
      position: raw.position,
      itemKind: "message",
      redacted: false,
      sourceConversationId: raw.sourceConversationId,
      messageId: raw.messageId,
      senderParticipantId: raw.senderParticipantId,
      senderDisplayName: raw.senderDisplayName,
      sequence: raw.sequence,
      postedAt: raw.postedAt,
      blocks,
      note: raw.note,
    };
  }

  if (
    typeof raw.sourceConversationId !== "string" ||
    typeof raw.artefactId !== "string" ||
    typeof raw.artefactVersionId !== "string" ||
    !isNonNegativeInt(raw.versionNumber) ||
    typeof raw.title !== "string" ||
    typeof raw.filename !== "string" ||
    typeof raw.declaredMimeType !== "string" ||
    typeof raw.detectedMimeType !== "string" ||
    !isNonNegativeInt(raw.sizeBytes) ||
    typeof raw.sha256 !== "string" ||
    !isNullableString(raw.archivePath) ||
    !isNullableString(raw.note)
  ) {
    return undefined;
  }
  return {
    itemId: raw.itemId,
    position: raw.position,
    itemKind: "artefact_version",
    redacted: false,
    sourceConversationId: raw.sourceConversationId,
    artefactId: raw.artefactId,
    artefactVersionId: raw.artefactVersionId,
    versionNumber: raw.versionNumber,
    title: raw.title,
    filename: raw.filename,
    declaredMimeType: raw.declaredMimeType,
    detectedMimeType: raw.detectedMimeType,
    sizeBytes: raw.sizeBytes,
    sha256: raw.sha256,
    archivePath: raw.archivePath,
    note: raw.note,
  };
}

export function parseHandoffManifestMemory(
  raw: unknown,
): HandoffManifestMemoryEntryDto | undefined {
  if (!isRecord(raw) || typeof raw.redacted !== "boolean") {
    return undefined;
  }
  const keys = Object.keys(raw);
  if (raw.redacted) {
    if (
      keys.length !== 4 ||
      typeof raw.memoryItemId !== "string" ||
      !isPositiveInt(raw.position) ||
      raw.position > 20 ||
      raw.reason !== "access_lost"
    ) {
      return undefined;
    }
    return {
      memoryItemId: raw.memoryItemId,
      position: raw.position,
      redacted: true,
      reason: "access_lost",
    };
  }
  if (
    keys.length !== 17 ||
    typeof raw.memoryItemId !== "string" ||
    !isPositiveInt(raw.position) ||
    raw.position > 20 ||
    typeof raw.id !== "string" ||
    typeof raw.title !== "string" ||
    !isPositiveInt(raw.version) ||
    !isMemoryKind(raw.kind) ||
    (raw.scope !== "conversation" && raw.scope !== "workspace") ||
    !isNullableString(raw.conversationId) ||
    (raw.scope === "conversation" && raw.conversationId === null) ||
    (raw.scope === "workspace" && raw.conversationId !== null) ||
    !isNullableString(raw.summary) ||
    !isNullableString(raw.body) ||
    !isStringArray(raw.tags) ||
    !isStringArray(raw.knowledgeDomains) ||
    typeof raw.versionCreatedAt !== "string" ||
    !isMemoryStatus(raw.currentStatus) ||
    !isPositiveInt(raw.currentVersion) ||
    !isNullableString(raw.note)
  ) {
    return undefined;
  }
  return {
    memoryItemId: raw.memoryItemId,
    position: raw.position,
    redacted: false,
    id: raw.id,
    title: raw.title,
    version: raw.version,
    kind: raw.kind,
    scope: raw.scope,
    conversationId: raw.conversationId,
    summary: raw.summary,
    body: raw.body,
    tags: [...raw.tags],
    knowledgeDomains: [...raw.knowledgeDomains],
    versionCreatedAt: raw.versionCreatedAt,
    currentStatus: raw.currentStatus,
    currentVersion: raw.currentVersion,
    note: raw.note,
  };
}

function parseHandoffManifest(raw: unknown): HandoffManifestDto | undefined {
  if (
    !isRecord(raw) ||
    raw.schemaVersion !== "nech.handoff.v1" ||
    !Array.isArray(raw.items) ||
    !Array.isArray(raw.transitions) ||
    !isNonNegativeInt(raw.redactedItemCount)
  ) {
    return undefined;
  }
  const handoff = parseHandoffSummary(raw.handoff);
  const returnConversation = parseHandoffReturnConversation(
    raw.returnConversation,
  );
  if (handoff === undefined || returnConversation === undefined) {
    return undefined;
  }
  const items: HandoffManifestItemDto[] = [];
  for (const item of raw.items) {
    const parsed = parseHandoffManifestItem(item);
    if (parsed === undefined) return undefined;
    items.push(parsed);
  }
  const transitions: HandoffTransitionDto[] = [];
  for (const item of raw.transitions) {
    const parsed = parseHandoffTransition(item);
    if (parsed === undefined) return undefined;
    transitions.push(parsed);
  }
  let memories: readonly HandoffManifestMemoryEntryDto[] | undefined;
  if (raw.memories !== undefined) {
    if (!Array.isArray(raw.memories) || raw.memories.length > 20) {
      return undefined;
    }
    const parsedMemories: HandoffManifestMemoryEntryDto[] = [];
    for (const mem of raw.memories) {
      const parsed = parseHandoffManifestMemory(mem);
      if (parsed === undefined) return undefined;
      parsedMemories.push(parsed);
    }
    memories = parsedMemories;
  }
  return {
    schemaVersion: "nech.handoff.v1",
    handoff,
    returnConversation,
    items,
    transitions,
    redactedItemCount: raw.redactedItemCount,
    ...(memories !== undefined ? { memories } : {}),
  };
}

export function parseCreateHandoffResponse(
  raw: unknown,
): CreateHandoffResponseDto | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.originMessageId !== "string" ||
    typeof raw.messageSequence !== "string" ||
    !isNonNegativeInt(raw.inboxCount) ||
    typeof raw.replayed !== "boolean"
  ) {
    return undefined;
  }
  const handoff = parseHandoffSummary(raw.handoff);
  if (handoff === undefined) return undefined;
  return {
    handoff,
    originMessageId: raw.originMessageId,
    messageSequence: raw.messageSequence,
    inboxCount: raw.inboxCount,
    replayed: raw.replayed,
  };
}

export function parseListHandoffsResponse(
  raw: unknown,
): ListHandoffsResponseDto | undefined {
  if (
    !isRecord(raw) ||
    !Array.isArray(raw.handoffs) ||
    typeof raw.hasMore !== "boolean" ||
    !isNullableString(raw.nextCursor)
  ) {
    return undefined;
  }
  const handoffs: HandoffSummaryDto[] = [];
  for (const item of raw.handoffs) {
    const parsed = parseHandoffSummary(item);
    if (parsed === undefined) return undefined;
    handoffs.push(parsed);
  }
  return {
    handoffs,
    hasMore: raw.hasMore,
    nextCursor: raw.nextCursor,
  };
}

export function parseGetHandoffResponse(
  raw: unknown,
): GetHandoffResponseDto | undefined {
  if (
    !isRecord(raw) ||
    !Array.isArray(raw.items) ||
    !Array.isArray(raw.transitions) ||
    !Array.isArray(raw.exports) ||
    typeof raw.markdown !== "string"
  ) {
    return undefined;
  }
  const handoff = parseHandoffSummary(raw.handoff);
  const returnConversation = parseHandoffReturnConversation(
    raw.returnConversation,
  );
  const manifest = parseHandoffManifest(raw.manifest);
  if (
    handoff === undefined ||
    returnConversation === undefined ||
    manifest === undefined
  ) {
    return undefined;
  }
  const items: HandoffManifestItemDto[] = [];
  for (const item of raw.items) {
    const parsed = parseHandoffManifestItem(item);
    if (parsed === undefined) return undefined;
    items.push(parsed);
  }
  const transitions: HandoffTransitionDto[] = [];
  for (const item of raw.transitions) {
    const parsed = parseHandoffTransition(item);
    if (parsed === undefined) return undefined;
    transitions.push(parsed);
  }
  const exportsList: HandoffExportDto[] = [];
  for (const item of raw.exports) {
    const parsed = parseHandoffExport(item);
    if (parsed === undefined) return undefined;
    exportsList.push(parsed);
  }
  return {
    handoff,
    returnConversation,
    items,
    transitions,
    exports: exportsList,
    manifest,
    markdown: raw.markdown,
  };
}

export function parseTransitionHandoffResponse(
  raw: unknown,
): TransitionHandoffResponseDto | undefined {
  if (
    !isRecord(raw) ||
    typeof raw.handoffId !== "string" ||
    typeof raw.transitionId !== "string" ||
    !isHandoffStatus(raw.fromStatus) ||
    !isHandoffStatus(raw.toStatus) ||
    !isNullableString(raw.messageId) ||
    !isNullableString(raw.messageSequence) ||
    !isNonNegativeInt(raw.inboxCount) ||
    !isNullableString(raw.closedAt) ||
    typeof raw.updatedAt !== "string" ||
    typeof raw.replayed !== "boolean"
  ) {
    return undefined;
  }
  return {
    handoffId: raw.handoffId,
    transitionId: raw.transitionId,
    fromStatus: raw.fromStatus,
    toStatus: raw.toStatus,
    messageId: raw.messageId,
    messageSequence: raw.messageSequence,
    inboxCount: raw.inboxCount,
    closedAt: raw.closedAt,
    updatedAt: raw.updatedAt,
    replayed: raw.replayed,
  };
}

export function parseExportHandoffResponse(
  raw: unknown,
): ExportHandoffResponseDto | undefined {
  if (!isRecord(raw) || typeof raw.replayed !== "boolean") return undefined;
  const parsedExport = parseHandoffExport(raw.export);
  if (parsedExport === undefined) return undefined;
  return {
    export: parsedExport,
    replayed: raw.replayed,
  };
}

export function parseGetHandoffExportResponse(
  raw: unknown,
): GetHandoffExportResponseDto | undefined {
  if (!isRecord(raw)) return undefined;
  const parsedExport = parseHandoffExport(raw.export);
  if (parsedExport === undefined) return undefined;
  return {
    export: parsedExport,
  };
}

export function formatByteSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MiB`;
}

export function formatUtcDateTime(iso: string | null): string {
  if (iso === null) return "None";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return new Intl.DateTimeFormat("en-GB", {
    year: "numeric",
    month: "short",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "UTC",
    hour12: false,
  }).format(date);
}

export function requestStatusTone(status: RequestStatus): BadgeTone {
  switch (status) {
    case "completed":
      return "success";
    case "requested":
    case "accepted":
    case "submitted":
      return "accent";
    case "needs_input":
      return "warning";
    case "declined":
    case "failed":
    case "expired":
      return "danger";
    case "cancelled":
      return "neutral";
    default: {
      const unhandled: never = status;
      return unhandled;
    }
  }
}

export function artefactScanTone(
  status: ArtefactScanStatus,
  revoked: boolean,
): BadgeTone {
  if (revoked) return "danger";
  switch (status) {
    case "clean":
      return "success";
    case "pending":
    case "scanning":
      return "warning";
    case "quarantined":
    case "scan_failed":
      return "danger";
    default: {
      const unhandled: never = status;
      return unhandled;
    }
  }
}

export function handoffStatusTone(status: HandoffStatus): BadgeTone {
  switch (status) {
    case "completed":
      return "success";
    case "open":
    case "accepted":
    case "returned":
      return "accent";
    case "needs_clarification":
      return "warning";
    case "declined":
      return "danger";
    case "cancelled":
      return "neutral";
    default: {
      const unhandled: never = status;
      return unhandled;
    }
  }
}

export function handoffExportTone(status: HandoffExportStatus): BadgeTone {
  switch (status) {
    case "ready":
      return "success";
    case "pending":
    case "exporting":
      return "warning";
    case "failed":
      return "danger";
    default: {
      const unhandled: never = status;
      return unhandled;
    }
  }
}

export function memoryStatusTone(status: MemoryStatus): BadgeTone {
  switch (status) {
    case "active":
      return "success";
    case "disputed":
      return "warning";
    case "superseded":
    case "archived":
    case "proposed":
      return "neutral";
    default: {
      const unhandled: never = status;
      return unhandled;
    }
  }
}

export interface AttachableArtefactOption {
  readonly artefactId: string;
  readonly versionId: string;
  readonly versionNumber: number;
  readonly title: string;
  readonly filename: string;
  readonly sizeBytes: number;
  readonly detectedMimeType: string;
}

export function filterAttachableCleanArtefacts(
  items: readonly ArtefactListItemDto[],
): readonly AttachableArtefactOption[] {
  const out: AttachableArtefactOption[] = [];
  for (const item of items) {
    if (item.revokedAt !== null || item.isRestricted) continue;
    const latest = item.latestVersion;
    if (
      latest === null ||
      latest.revokedAt !== null ||
      latest.scanStatus !== "clean"
    ) {
      continue;
    }
    out.push({
      artefactId: item.id,
      versionId: latest.id,
      versionNumber: latest.versionNumber,
      title: item.title,
      filename: latest.filename,
      sizeBytes: latest.sizeBytes,
      detectedMimeType: latest.detectedMimeType,
    });
  }
  return out;
}

export function isRequestTerminal(status: RequestStatus): boolean {
  return (
    status === "completed" ||
    status === "declined" ||
    status === "failed" ||
    status === "cancelled" ||
    status === "expired"
  );
}

export function isHandoffTerminal(status: HandoffStatus): boolean {
  return (
    status === "completed" || status === "declined" || status === "cancelled"
  );
}

export function parseNewlineItems(raw: string): readonly string[] {
  return raw
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);
}

export interface LatestRequestGuard {
  readonly begin: () => { readonly seq: number; readonly signal: AbortSignal };
  readonly isCurrent: (seq: number) => boolean;
  readonly abort: () => void;
}

export function createLatestRequestGuard(): LatestRequestGuard {
  let seq = 0;
  let controller: AbortController | null = null;
  return {
    begin: () => {
      controller?.abort();
      seq += 1;
      controller = new AbortController();
      return { seq, signal: controller.signal };
    },
    isCurrent: (candidate) =>
      candidate === seq && controller !== null && !controller.signal.aborted,
    abort: () => {
      seq += 1;
      controller?.abort();
      controller = null;
    },
  };
}

export interface SelectionDetailGuard {
  readonly select: (id: string | null) => void;
  readonly currentId: () => string | null;
  readonly beginFor: (
    targetId: string,
  ) => { readonly seq: number; readonly signal: AbortSignal } | null;
  readonly isCurrentFor: (seq: number, targetId: string) => boolean;
  readonly matchesSelection: (targetId: string) => boolean;
  readonly abort: () => void;
}

export function createSelectionDetailGuard(
  initialSelectedId: string | null,
): SelectionDetailGuard {
  const inner = createLatestRequestGuard();
  let selectedId = initialSelectedId;
  return {
    select: (id) => {
      selectedId = id;
      inner.abort();
    },
    currentId: () => selectedId,
    beginFor: (targetId) => {
      if (selectedId === null || selectedId !== targetId) {
        return null;
      }
      return inner.begin();
    },
    isCurrentFor: (seq, targetId) =>
      selectedId !== null && selectedId === targetId && inner.isCurrent(seq),
    matchesSelection: (targetId) =>
      selectedId !== null && selectedId === targetId,
    abort: () => {
      inner.abort();
    },
  };
}

export function resolveActiveDetail<T>(
  detail: T | null,
  selectedId: string | null,
  readId: (value: T) => string,
): T | null {
  if (detail === null || selectedId === null) return null;
  return readId(detail) === selectedId ? detail : null;
}

export interface BoundListCursor {
  readonly cursor: string;
  readonly filterKey: string;
}

export interface FilterListGuard<F> {
  readonly setFilter: (next: F) => string;
  readonly currentFilter: () => F;
  readonly currentKey: () => string;
  readonly beginFor: (filter: F) => {
    readonly seq: number;
    readonly signal: AbortSignal;
    readonly filterKey: string;
  } | null;
  readonly isCurrentFor: (seq: number, filterKey: string) => boolean;
  readonly abort: () => void;
}

export function createFilterListGuard<F>(
  initialFilter: F,
  serializeFilter: (filter: F) => string,
): FilterListGuard<F> {
  const inner = createLatestRequestGuard();
  let current = initialFilter;
  let currentKey = serializeFilter(initialFilter);
  return {
    setFilter: (next) => {
      current = next;
      currentKey = serializeFilter(next);
      inner.abort();
      return currentKey;
    },
    currentFilter: () => current,
    currentKey: () => currentKey,
    beginFor: (filter) => {
      const filterKey = serializeFilter(filter);
      if (filterKey !== currentKey) {
        return null;
      }
      const started = inner.begin();
      return { seq: started.seq, signal: started.signal, filterKey };
    },
    isCurrentFor: (seq, filterKey) =>
      filterKey === currentKey && inner.isCurrent(seq),
    abort: () => {
      inner.abort();
    },
  };
}

export function resolveCursorForFilter(
  bound: BoundListCursor | null,
  currentFilterKey: string,
): string | null {
  if (bound === null || bound.filterKey !== currentFilterKey) {
    return null;
  }
  return bound.cursor;
}

export function mergePaginatedItemsById<T extends { readonly id: string }>(
  existing: readonly T[],
  incoming: readonly T[],
): readonly T[] {
  if (incoming.length === 0) return existing;
  const merged: T[] = [];
  const indexById = new Map<string, number>();
  for (const item of existing) {
    indexById.set(item.id, merged.length);
    merged.push(item);
  }
  for (const item of incoming) {
    const existingIdx = indexById.get(item.id);
    if (existingIdx !== undefined) {
      merged[existingIdx] = item;
    } else {
      indexById.set(item.id, merged.length);
      merged.push(item);
    }
  }
  return merged;
}

export interface PendingSubmissionKey {
  readonly signature: string;
  readonly key: string;
}

export function resolveSubmissionKey(
  pending: PendingSubmissionKey | null,
  signature: string,
  generate: () => string,
): PendingSubmissionKey {
  if (pending !== null && pending.signature === signature) {
    return pending;
  }
  return { signature, key: generate() };
}

export function isAmbiguousSubmissionStatus(status: number | null): boolean {
  if (status === null) return true;
  return status === 408 || status === 429 || status >= 500;
}

export interface AssigneeRequestActions {
  readonly canAccept: boolean;
  readonly canDecline: boolean;
  readonly canRespond: boolean;
  readonly canAskInput: boolean;
  readonly canFail: boolean;
}

export function getAssigneeRequestActions(
  status: RequestStatus,
): AssigneeRequestActions {
  return {
    canAccept: status === "requested",
    canDecline: status === "requested",
    canRespond: status === "accepted" || status === "needs_input",
    canAskInput: status === "accepted",
    canFail: status === "accepted" || status === "needs_input",
  };
}

export interface RecipientHandoffActions {
  readonly canAccept: boolean;
  readonly canAskClarification: boolean;
  readonly canReturnResult: boolean;
  readonly canDecline: boolean;
}

export function getRecipientHandoffActions(
  status: HandoffStatus,
): RecipientHandoffActions {
  return {
    canAccept: status === "open",
    canAskClarification: status === "open" || status === "accepted",
    canReturnResult:
      status === "open" ||
      status === "accepted" ||
      status === "needs_clarification",
    canDecline:
      status === "open" ||
      status === "accepted" ||
      status === "needs_clarification",
  };
}

export function realtimeStatusBadgeTone(
  status: string,
  revoked: boolean,
): BadgeTone {
  if (revoked || status === "revoked") return "danger";
  if (status === "connected") return "success";
  return "neutral";
}
