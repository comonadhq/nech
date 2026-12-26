import type {
  GetAuditEventResponseDto,
  GetRetentionResponseDto,
  ListAuditEventsResponseDto,
  ListWorkspaceExportsResponseDto,
} from "@nech/contracts/schemas";
import {
  complianceRequest,
  parseAuditEvent,
  parseAuditPage,
  parseDeletion,
  parseExportReceipt,
  parseExports,
  parseRetention,
  parseRetentionUpdate,
} from "../../lib/compliance-model";
import type { RetentionValues } from "../../lib/retention-change";

export const ACTIVITY_TABS = [
  "audit",
  "retention",
  "exports",
  "deletion",
] as const;

export type ActivityTab = (typeof ACTIVITY_TABS)[number];

export function isActivityTab(
  value: string | null | undefined,
): value is ActivityTab {
  return (
    value === "audit" ||
    value === "retention" ||
    value === "exports" ||
    value === "deletion"
  );
}

export function complianceBase(workspaceSlug: string): string {
  return "/api/workspaces/" + encodeURIComponent(workspaceSlug) + "/compliance";
}

const READ_TIMEOUT_MS = 15_000;
const WRITE_TIMEOUT_MS = 30_000;

function jsonInit(method: string, body: unknown): RequestInit {
  return {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}

export function fetchComplianceExports(
  workspaceSlug: string,
  signal: AbortSignal,
): Promise<ListWorkspaceExportsResponseDto> {
  return complianceRequest(
    complianceBase(workspaceSlug) + "/exports",
    parseExports,
    {
      signal: AbortSignal.any([signal, AbortSignal.timeout(READ_TIMEOUT_MS)]),
    },
  );
}

export function fetchRetention(
  workspaceSlug: string,
  signal: AbortSignal,
): Promise<GetRetentionResponseDto> {
  return complianceRequest(
    complianceBase(workspaceSlug) + "/retention",
    parseRetention,
    {
      signal: AbortSignal.any([signal, AbortSignal.timeout(READ_TIMEOUT_MS)]),
    },
  );
}

export function saveRetentionWindows(
  workspaceSlug: string,
  values: RetentionValues,
) {
  return complianceRequest(
    complianceBase(workspaceSlug) + "/retention",
    parseRetentionUpdate,
    {
      ...jsonInit("PATCH", values),
      signal: AbortSignal.timeout(WRITE_TIMEOUT_MS),
    },
  );
}

export function createComplianceExport(
  workspaceSlug: string,
  idempotencyKey: string,
) {
  return complianceRequest(
    complianceBase(workspaceSlug) + "/exports",
    parseExportReceipt,
    jsonInit("POST", { idempotencyKey }),
  );
}

export function updateWorkspaceDeletion(
  workspaceSlug: string,
  cancel: boolean,
) {
  return complianceRequest(
    complianceBase(workspaceSlug) + "/deletion",
    parseDeletion,
    {
      ...(cancel ? { method: "DELETE" } : jsonInit("POST", {})),
      signal: AbortSignal.timeout(WRITE_TIMEOUT_MS),
    },
  );
}

export function fetchAuditEventsPage(
  workspaceSlug: string,
  queryString: string,
  cursor?: { readonly id: string; readonly occurredAt: string },
  signal?: AbortSignal,
): Promise<ListAuditEventsResponseDto> {
  const params = new URLSearchParams(queryString);
  if (cursor !== undefined) {
    params.set("afterId", cursor.id);
    params.set("afterOccurredAt", cursor.occurredAt);
  }
  return complianceRequest(
    complianceBase(workspaceSlug) + "/audit?" + params.toString(),
    parseAuditPage,
    { signal: signal ?? null },
  );
}

export function fetchAuditEventDetail(
  workspaceSlug: string,
  auditEventId: string,
  signal?: AbortSignal,
): Promise<GetAuditEventResponseDto> {
  return complianceRequest(
    complianceBase(workspaceSlug) +
      "/audit/" +
      encodeURIComponent(auditEventId),
    parseAuditEvent,
    { signal: signal ?? null },
  );
}
