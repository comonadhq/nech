import type { WaitingItemDto } from "@nech/contracts";
import { formatTimeLeft } from "./item-words";

const KIND_WORDS = {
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

function describeNext({ kind, status, side }: WaitingItemDto): string {
  switch (status) {
    case "pending":
      return "Approve or decline";
    case "clarification_requested":
      return side === "asked"
        ? "Your question has an answer. Approve or decline"
        : "Answer the question about your Approval";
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

export function describeItem(
  item: WaitingItemDto,
  nowMs: number,
): ItemDescription {
  const expiry =
    item.closesAt === null
      ? ""
      : `. Expires ${formatTimeLeft(item.closesAt, nowMs)}`;
  return {
    kindWord: KIND_WORDS[item.kind],
    next: `${describeNext(item)}${expiry}`,
  };
}

export function itemPageHref(
  workspaceSlug: string,
  { kind, itemId }: Pick<WaitingItemDto, "kind" | "itemId">,
): string {
  const [page, parameter] = KIND_PAGES[kind];
  return `/w/${workspaceSlug}/${page}?${parameter}=${itemId}`;
}
