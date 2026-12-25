import type { WaitingItemDto } from "@nech/contracts";
import { listItemActions } from "./item-actions";
import { REMOVED_TEXT } from "./approval-text";
import { formatShortExpiry } from "./item-words";

export const KIND_WORDS = {
  approval: "Approval",
  request: "Request",
  handoff: "Handoff",
  knowledge_request: "Question",
} as const satisfies Readonly<Record<WaitingItemDto["kind"], string>>;

const KIND_PAGES = {
  approval: ["approvals", "approvalId"],
  request: ["requests", "requestId"],
  handoff: ["handoffs", "handoffId"],
  knowledge_request: ["knowledge", "knowledgeRequestId"],
} as const satisfies Readonly<
  Record<WaitingItemDto["kind"], readonly [string, string]>
>;

export interface ItemDescription {
  readonly kindWord: string;
  readonly next: string;
}

function joinChoices(labels: readonly string[]): string {
  const [first = "", ...others] = labels;
  return [
    first,
    ...others.map((label) => label.charAt(0).toLowerCase() + label.slice(1)),
  ].join(" or ");
}

function describeNext(item: WaitingItemDto): string {
  const { kind, status, side, isPeerGone, about, answer, from } = item;
  if (status === "clarification_requested") {
    if (side === "asked")
      return answer === null
        ? "Nobody can answer your question. Approve or decline"
        : "Your question has an answer. Approve or decline";
    return isPeerGone
      ? `${from.displayName} left. Cancel the Approval`
      : "Answer the question about your Approval";
  }
  if (isPeerGone && (kind === "request" || kind === "handoff"))
    return `${from.displayName} left. ${joinChoices(listItemActions(item).map(({ label }) => label))}`;
  switch (status) {
    case "pending":
      return about === null || about === REMOVED_TEXT
        ? "Approve or decline"
        : about;
    case "requested":
      return "Accept or decline";
    case "submitted":
      return "Look at the result";
    case "needs_input":
      return side === "asker" ? "Answer the question" : "Change the result";
    case "open":
      return kind === "handoff" ? "Accept or decline" : "Answer the question";
    case "needs_clarification":
      return "Answer the question";
    case "returned":
      return "Look at the result";
    default: {
      const unhandled: never = status;
      return unhandled;
    }
  }
}

export function verbOf({
  kind,
  status,
  side,
}: Pick<WaitingItemDto, "kind" | "status" | "side">): string {
  switch (status) {
    case "pending":
    case "requested":
      return "Decide";
    case "clarification_requested":
      return side === "asked" ? "Decide" : "Answer";
    case "submitted":
    case "returned":
      return "Check";
    case "needs_input":
      return side === "asker" ? "Answer" : "Change";
    case "open":
      return kind === "handoff" ? "Decide" : "Answer";
    case "needs_clarification":
      return "Answer";
    default: {
      const unhandled: never = status;
      return unhandled;
    }
  }
}

export function describeItem(
  item: WaitingItemDto,
  nowMs: number,
): ItemDescription {
  const next = describeNext(item).replace(/\.$/u, "");
  return {
    kindWord: KIND_WORDS[item.kind],
    next:
      item.closesAt === null
        ? next
        : `${formatShortExpiry(item.closesAt, nowMs)}. ${next}`,
  };
}

export function itemPageHref(
  workspaceSlug: string,
  { kind, itemId }: Pick<WaitingItemDto, "kind" | "itemId">,
): string {
  const [page, parameter] = KIND_PAGES[kind];
  return `/w/${workspaceSlug}/${page}?${parameter}=${itemId}`;
}
