import type * as Contract from "@nech/contracts/schemas";
import { UUID_PATTERN } from "./return-url";
import { isRecord } from "./shared";
import { fetchWorkspaceApi } from "./workspace-fetch";

const text = (value: unknown) => typeof value === "string";
const uuid = (value: unknown) =>
  typeof value === "string" && UUID_PATTERN.test(value);
export const utcTime = (value: unknown) =>
  typeof value === "string" &&
  /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z$/.test(value) &&
  Number.isFinite(Date.parse(value));
const date = (value: unknown) => value === null || utcTime(value);
const number = (value: unknown) =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
const bool = (value: unknown) => typeof value === "boolean";
function model<T>(fields: Record<keyof T, (value: unknown) => boolean>) {
  function matches(value: unknown): value is T {
    return (
      isRecord(value) &&
      Object.keys(value).length === Object.keys(fields).length &&
      Object.entries<(value: unknown) => boolean>(fields).every(
        ([key, check]) => check(value[key]),
      )
    );
  }
  return (value: unknown) => (matches(value) ? value : undefined);
}
export const parseAuditEvent = model<Contract.GetAuditEventResponseDto>({
  auditEventId: uuid,
  actorKind: text,
  actorParticipantId: (v) => v === null || uuid(v),
  entityType: text,
  entityId: uuid,
  eventType: text,
  metadata: isRecord,
  occurredAt: utcTime,
});
export const parseAuditPage = model<Contract.ListAuditEventsResponseDto>({
  events: (v) => Array.isArray(v) && v.every(parseAuditEvent),
  nextCursor: (v) =>
    v === null || (isRecord(v) && uuid(v.id) && utcTime(v.occurredAt)),
});
export const retentionFields = {
  revokedBlobRetentionDays: number,
  deletedMessageRetentionDays: number,
  auditRetentionDays: number,
  aiUsageRetentionDays: number,
};
export const deletionFields = {
  deletionScheduledAt: date,
  deletionDueAt: date,
};
export const parseDeletion =
  model<Contract.RequestWorkspaceDeletionResponseDto>(deletionFields);
export const parseRetentionUpdate = model<Contract.UpdateRetentionResponseDto>({
  ...retentionFields,
  plan: text,
});
export const parseRetention = model<Contract.GetRetentionResponseDto>({
  ...retentionFields,
  ...deletionFields,
  viewerIsOwner: bool,
  plan: text,
  bounds: (v) =>
    isRecord(v) &&
    Object.keys(retentionFields).every((key) => {
      const pair = v[key];
      return Boolean(retentionBound(pair));
    }),
});
export const parseExport = model<Contract.GetWorkspaceExportResponseDto>({
  exportId: uuid,
  requestedByParticipantId: uuid,
  status: text,
  createdAt: utcTime,
  expiresAt: date,
  completedAt: date,
  errorCode: (v) => v === null || text(v),
  sha256: (v) =>
    v === null || (typeof v === "string" && /^[a-f0-9]{64}$/.test(v)),
  binaryBytes: (v) => v === null || number(v),
  sizeBytes: (v) => v === null || number(v),
  binariesTruncated: bool,
});
export const parseExports = model<Contract.ListWorkspaceExportsResponseDto>({
  exports: (v) => Array.isArray(v) && v.every(parseExport),
});
export const parseExportReceipt =
  model<Contract.CreateWorkspaceExportResponseDto>({
    exportId: uuid,
    createdAt: utcTime,
    expiresAt: date,
    status: text,
    replayed: bool,
  });
export const parseRedaction = model<Contract.RedactCorrelatedResponseDto>({
  messageId: uuid,
  kind: text,
  entityType: text,
  entityId: uuid,
  alreadyRedacted: bool,
  redactedAt: utcTime,
  redactedMessageCount: number,
});
export const reasons = [
  "personal_data",
  "confidential",
  "legal_request",
  "other",
];
export function detailFields(event: Contract.GetAuditEventResponseDto) {
  return Object.entries(event).map(([key, value]) => ({
    key,
    value: typeof value === "string" ? value : JSON.stringify(value),
  }));
}
export function retentionBound(value: unknown) {
  if (
    !isRecord(value) ||
    typeof value.min !== "number" ||
    typeof value.max !== "number" ||
    !number(value.min) ||
    !number(value.max) ||
    value.min > value.max
  )
    return undefined;
  return { min: value.min, max: value.max };
}
export async function complianceRequest<T>(
  url: string,
  parse: (v: unknown) => T | undefined,
  options?: RequestInit,
) {
  const response = await fetchWorkspaceApi(url, {
    ...options,
    cache: "no-store",
  });
  const value: unknown = await response.json();
  if (!response.ok)
    throw Error(
      isRecord(value) &&
        isRecord(value.error) &&
        typeof value.error.message === "string"
        ? value.error.message
        : "Compliance request failed",
    );
  const result = parse(value);
  if (result === undefined) throw Error("Invalid compliance response");
  return result;
}
