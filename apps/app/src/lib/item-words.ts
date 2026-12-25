import { formatAge, MINUTE_MS } from "./age";
import type {
  GetApprovalResponseDto,
  HandoffSummaryDto,
  KnowledgeRequestSummaryDto,
  RequestSummaryDto,
} from "@nech/contracts";
import type { BadgeProps } from "@nech/ui";
import { formatUtcDateTime } from "./shared";

export interface StateWords {
  readonly text: string;
  readonly tone: NonNullable<BadgeProps["tone"]>;
}

const NEEDS_INPUT: StateWords = { text: "Needs input", tone: "warning" };
const IN_REVIEW: StateWords = { text: "In review", tone: "warning" };
const IN_PROGRESS: StateWords = { text: "In progress", tone: "accent" };
const REQUESTED: StateWords = { text: "Requested", tone: "accent" };
const DONE: StateWords = { text: "Done", tone: "success" };
const DECLINED: StateWords = { text: "Declined", tone: "danger" };
const EXPIRED: StateWords = { text: "Expired", tone: "neutral" };
const CANCELLED: StateWords = { text: "Cancelled", tone: "neutral" };

export const REQUEST_WORDS = {
  requested: REQUESTED,
  accepted: IN_PROGRESS,
  needs_input: NEEDS_INPUT,
  submitted: IN_REVIEW,
  completed: DONE,
  declined: DECLINED,
  failed: { text: "Failed", tone: "danger" },
  cancelled: CANCELLED,
  expired: EXPIRED,
} as const satisfies Readonly<Record<RequestSummaryDto["status"], StateWords>>;

export const HANDOFF_WORDS = {
  open: REQUESTED,
  accepted: IN_PROGRESS,
  needs_clarification: NEEDS_INPUT,
  returned: IN_REVIEW,
  completed: DONE,
  declined: DECLINED,
  cancelled: CANCELLED,
} as const satisfies Readonly<Record<HandoffSummaryDto["status"], StateWords>>;

export const KNOWLEDGE_WORDS = {
  open: { text: "Waits for an answer", tone: "warning" },
  responded: { text: "Answered", tone: "success" },
  cancelled: CANCELLED,
  expired: EXPIRED,
} as const satisfies Readonly<
  Record<KnowledgeRequestSummaryDto["status"], StateWords>
>;

export const APPROVAL_WORDS = {
  pending: { text: "Waits for a decision", tone: "warning" },
  clarification_requested: { text: "Question asked", tone: "warning" },
  approved: { text: "Approved", tone: "success" },
  declined: DECLINED,
  expired: EXPIRED,
  consumed: { text: "Used", tone: "neutral" },
  cancelled: CANCELLED,
} as const satisfies Readonly<
  Record<GetApprovalResponseDto["status"], StateWords>
>;

const TIME_UNITS = [
  ["day", 86_400_000],
  ["hour", 3_600_000],
  ["minute", 60_000],
] as const;

export function formatShortExpiry(iso: string, nowMs: number): string {
  const leftMs = Date.parse(iso) - nowMs;
  if (leftMs <= 0) return "Expired";
  return leftMs < MINUTE_MS
    ? "Ends in less than a minute"
    : `Ends in ${formatAge(leftMs)}`;
}

export function formatExpiry(iso: string, nowMs: number | null): string {
  if (nowMs === null) return `Expires ${formatUtcDateTime(iso)} UTC`;
  const leftMs = Date.parse(iso) - nowMs;
  if (leftMs <= 0) return "Expired";
  const format = new Intl.RelativeTimeFormat("en-GB", { numeric: "always" });
  for (const [unit, size] of TIME_UNITS)
    if (leftMs >= size)
      return `Expires ${format.format(Math.floor(leftMs / size), unit)}`;
  return "Expires in less than a minute";
}
