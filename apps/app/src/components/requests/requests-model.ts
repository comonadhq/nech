import type { RequestSummaryDto } from "@nech/contracts";
import { isRequestTerminal } from "../../lib/m4-client-model";
import { readApiError, readApiErrorDto } from "../../lib/shared";

export interface WorkflowFeedSurfaceState {
  readonly requestLeaseChanged: boolean;
  readonly handoffPinReviewLocked: boolean;
  readonly artefactDownloadAllowed: boolean;
  readonly messageEditable: boolean;
  readonly standaloneUrlSyncEnabled: boolean;
}

export interface PoolLeaseGuardInput {
  readonly claimable: boolean;
  readonly stale: boolean;
  readonly observedToken: number | null | undefined;
  readonly currentToken: number | null;
}

export function evaluatePoolLeaseGuard(input: PoolLeaseGuardInput): boolean {
  if (!input.claimable) return false;
  if (input.stale) return true;
  return (
    input.observedToken !== undefined &&
    input.observedToken !== input.currentToken
  );
}

export function shouldSyncStandaloneRequestUrl(
  lockedId: string | undefined,
): boolean {
  return lockedId === undefined || lockedId === "";
}

export type RoleFilter = "claimable" | "any" | "requester" | "assignee";

export type StatusFilter =
  | "all"
  | "open"
  | "terminal"
  | "requested"
  | "accepted"
  | "needs_input"
  | "submitted"
  | "completed"
  | "declined"
  | "failed"
  | "cancelled"
  | "expired";

export interface RequestListFilter {
  readonly match: boolean;
  readonly role: RoleFilter;
  readonly status: StatusFilter;
}

export const INITIAL_REQUEST_FILTER: RequestListFilter = {
  match: false,
  role: "any",
  status: "all",
};

export function isRoleFilter(value: unknown): value is RoleFilter {
  return (
    value === "any" ||
    value === "requester" ||
    value === "claimable" ||
    value === "assignee"
  );
}

export function isStatusFilter(value: unknown): value is StatusFilter {
  return (
    value === "all" ||
    value === "open" ||
    value === "terminal" ||
    value === "requested" ||
    value === "accepted" ||
    value === "needs_input" ||
    value === "submitted" ||
    value === "completed" ||
    value === "declined" ||
    value === "failed" ||
    value === "cancelled" ||
    value === "expired"
  );
}

export function serializeRequestFilter(filter: RequestListFilter): string {
  return `${String(filter.match)}${filter.role}:${filter.status}`;
}

export function isLeaseBoundRequestAction(
  claimable: boolean,
  action: string,
): boolean {
  if (!claimable) return false;
  return (
    action === "renew_lease" ||
    action === "release" ||
    action === "ask_input" ||
    action === "respond" ||
    action === "fail"
  );
}

export function formatPoolBadgeLabel(item: RequestSummaryDto): string | null {
  if (!item.claimable) return null;
  if (item.assigneeParticipantId !== null) return "Claimed pool";
  if (isRequestTerminal(item.status)) {
    return `Unassigned pool (${item.status})`;
  }
  return "Open pool";
}

export function formatAssigneeLabel(
  item: RequestSummaryDto,
  participantNames: ReadonlyMap<string, string>,
): string {
  if (item.claimable) {
    if (item.assigneeParticipantId !== null) {
      const claimant =
        participantNames.get(item.assigneeParticipantId) ??
        item.assigneeParticipantId.slice(0, 8);
      return `Claimed pool (${claimant})`;
    }
    if (isRequestTerminal(item.status)) {
      return `Unassigned pool (${item.status})`;
    }
    return "Open pool";
  }
  if (item.assigneeParticipantId === null) {
    return "Unassigned";
  }
  return (
    participantNames.get(item.assigneeParticipantId) ??
    item.assigneeParticipantId.slice(0, 8)
  );
}

export interface CreateRequestSubmission {
  readonly conversationId: string;
  readonly pool: boolean;
  readonly assigneeId: string;
  readonly requiredCapabilities: readonly string[];
  readonly title: string;
  readonly body: string;
  readonly requiresReview: boolean;
}

export function buildCreateRequestPayload(
  input: CreateRequestSubmission,
): Readonly<Record<string, unknown>> {
  return {
    conversationId: input.conversationId,
    ...(input.pool
      ? { claimable: true, requiredCapabilities: input.requiredCapabilities }
      : { assigneeParticipantId: input.assigneeId }),
    title: input.title.trim(),
    body: input.body.trim(),
    requiresReview: input.requiresReview,
  };
}

export interface RequestTransitionErrorInfo {
  readonly message: string;
  readonly markStale: boolean;
  readonly markMissing: boolean;
}

export function resolveRequestTransitionError(params: {
  readonly status: number;
  readonly raw: unknown;
  readonly claimable: boolean;
  readonly needsToken: boolean;
  readonly requiredCapabilities: readonly string[];
  readonly viewerCapabilities: readonly string[];
}): RequestTransitionErrorInfo {
  const error = readApiErrorDto(params.raw);
  const code = error?.code;
  const required = params.requiredCapabilities.filter(
    (tag) => !params.viewerCapabilities.includes(tag),
  );
  const message =
    code === "CLAIM_LEASE_STALE"
      ? "Your claim lease is no longer current. Reload the request."
      : code === "REQUEST_EXPIRED"
        ? "This request expired."
        : code === "CLAIM_CAPABILITY_MISSING"
          ? `Missing capabilities · ${required.join(", ")}`
          : params.claimable && params.status === 403
            ? "Only the current claimant can do this."
            : params.needsToken && params.status === 400
              ? "This action needs the claim token. Reload the request."
              : readApiError(params.raw, "Unable to update request.");
  return {
    message,
    markStale: code === "CLAIM_LEASE_STALE",
    markMissing: code === "CLAIM_CAPABILITY_MISSING",
  };
}
