import type { GetApprovalResponseDto } from "@nech/contracts";
import { nameApproval, showHiddenCharacters } from "./approval-text";
import type { ApprovalStatus } from "./approvals-model";
import { formatShortTime } from "./work-words";

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;

export const APPROVAL_GROUP_WORDS = {
  needs_you: "Needs you",
  waits_for_others: "Waits for other people",
  decided: "Decided",
} as const;
export type ApprovalGroupId = keyof typeof APPROVAL_GROUP_WORDS;

export const APPROVAL_ANSWERS = {
  pending: "No answer yet",
  clarification_requested: "Question asked",
  approved: "Yes",
  consumed: "Yes, and used",
  declined: "No",
  expired: "Time is over",
  cancelled: "Cancelled",
} as const satisfies Readonly<Record<ApprovalStatus, string>>;

export interface ApprovalRow {
  readonly itemId: string;
  readonly group: ApprovalGroupId;
  readonly status: ApprovalStatus;
  readonly title: string;
  readonly quietText: string | null;
  readonly requesterId: string;
  readonly approverId: string;
  readonly conversationId: string;
  readonly changedAt: string;
  readonly expiresAt: string;
}

export interface ApprovalGroup {
  readonly group: ApprovalGroupId;
  readonly count: number;
  readonly rows: readonly ApprovalRow[];
}

export interface ApprovalFilters {
  readonly chat: string | null;
  readonly holder: string | null;
  readonly starter: string | null;
  readonly answer: ApprovalStatus | null;
  readonly waitsFor: string | null;
}

export interface ApprovalReader {
  readonly viewerId: string;
  readonly nowMs: number;
  readonly isWaitingForViewer: (approvalId: string) => boolean;
}

const isUndecided = (status: ApprovalStatus): boolean =>
  status === "pending" || status === "clarification_requested";

function findWaitsFor({
  status,
  requesterParticipantId,
  requiredApproverParticipantId,
}: GetApprovalResponseDto): string {
  return status === "clarification_requested"
    ? requesterParticipantId
    : requiredApproverParticipantId;
}

function findGroup(
  approval: GetApprovalResponseDto,
  { viewerId, nowMs, isWaitingForViewer }: ApprovalReader,
): ApprovalGroupId {
  const isOpen =
    isUndecided(approval.status) && Date.parse(approval.expiresAt) > nowMs;
  if (!isOpen) return "decided";
  return findWaitsFor(approval) === viewerId ||
    isWaitingForViewer(approval.approvalId)
    ? "needs_you"
    : "waits_for_others";
}

export function toApprovalRow(
  approval: GetApprovalResponseDto,
  reader: ApprovalReader,
): ApprovalRow {
  const { action, status } = approval;
  const title = nameApproval(approval);
  const exactAction = showHiddenCharacters(action);
  const isOver =
    isUndecided(status) && Date.parse(approval.expiresAt) <= reader.nowMs;
  return {
    itemId: approval.approvalId,
    group: findGroup(approval, reader),
    status: isOver ? "expired" : status,
    title,
    quietText: title === exactAction ? null : exactAction,
    requesterId: approval.requesterParticipantId,
    approverId: approval.requiredApproverParticipantId,
    conversationId: approval.conversationId,
    changedAt: approval.terminalAt ?? approval.decidedAt ?? approval.createdAt,
    expiresAt: approval.expiresAt,
  };
}

export function groupApprovals(
  approvals: readonly GetApprovalResponseDto[],
  filters: ApprovalFilters,
  reader: ApprovalReader,
): readonly ApprovalGroup[] {
  const { chat, holder, starter, answer, waitsFor } = filters;
  const isWanted = (wanted: string | null, value: string) =>
    wanted === null || wanted === value;
  const rows = approvals
    .filter(
      (approval) =>
        waitsFor === null ||
        (isUndecided(approval.status) && findWaitsFor(approval) === waitsFor) ||
        (waitsFor === reader.viewerId &&
          reader.isWaitingForViewer(approval.approvalId)),
    )
    .map((approval) => toApprovalRow(approval, reader))
    .filter(
      (row) =>
        isWanted(chat, row.conversationId) &&
        isWanted(holder, row.approverId) &&
        isWanted(starter, row.requesterId) &&
        isWanted(answer, row.status) &&
        (waitsFor === null || row.group !== "decided"),
    )
    .toSorted((a, b) => b.changedAt.localeCompare(a.changedAt));
  return (["needs_you", "waits_for_others", "decided"] as const).map(
    (group) => {
      const own = rows.filter((row) => row.group === group);
      return { group, count: own.length, rows: own };
    },
  );
}

export interface ApprovalAnswer {
  readonly text: string;
  readonly kind: "yes" | "ends" | "other";
  readonly isUrgent: boolean;
}

export function describeAnswer(
  { status, expiresAt, group }: ApprovalRow,
  nowMs: number,
): ApprovalAnswer {
  const leftMs = Date.parse(expiresAt) - nowMs;
  if (group !== "decided" && leftMs <= DAY_MS)
    return {
      kind: "ends",
      text: `ends in ${formatShortTime(leftMs)}`,
      isUrgent: leftMs <= HOUR_MS,
    };
  return {
    kind: status === "approved" || status === "consumed" ? "yes" : "other",
    text: APPROVAL_ANSWERS[status],
    isUrgent: false,
  };
}

export function findNextApprovalEndMs(
  groups: readonly ApprovalGroup[],
  nowMs: number,
): number | null {
  const ends = groups
    .flatMap(({ rows }) => rows)
    .filter(({ group }) => group !== "decided")
    .map(({ expiresAt }) => Date.parse(expiresAt))
    .filter((atMs) => atMs > nowMs);
  return ends.length === 0 ? null : Math.min(...ends);
}
