import type { HeldTextDto, WaitingItemDto } from "@nech/contracts";
import {
  nameApproval,
  REMOVED_TEXT,
  showHiddenCharacters,
  showStoredText,
} from "./approval-text";
import { formatShortExpiry } from "./item-words";
import { namePartyFor } from "./sender-person";
import { WORK_KIND_WORDS } from "./work-words";

export const KIND_WORDS = {
  approval: "Approval",
  ...WORK_KIND_WORDS,
  knowledge_request: "Question",
} as const satisfies Readonly<Record<WaitingItemDto["kind"], string>>;

export const HELD_WORDS = {
  answer: "Answer",
  message: "Message",
} as const satisfies Readonly<Record<HeldTextDto["form"], string>>;

const KIND_PAGES = {
  approval: ["work", "approvalId"],
  request: ["work", "requestId"],
  handoff: ["work", "handoffId"],
  knowledge_request: ["knowledge", "knowledgeRequestId"],
} as const satisfies Readonly<
  Record<WaitingItemDto["kind"], readonly [string, string]>
>;

export interface ItemDescription {
  readonly title: string;
  readonly kindWord: string;
  readonly next: string | null;
}

function readConsequences({ kind, about }: WaitingItemDto): string | null {
  return kind !== "approval" ||
    about === null ||
    about === REMOVED_TEXT ||
    about.trim() === ""
    ? null
    : about;
}

function describeChoicesAlone({
  kind,
  status,
  side,
}: Pick<WaitingItemDto, "kind" | "status" | "side">): string {
  switch (status) {
    case "requested":
      return "Decline";
    case "submitted":
    case "returned":
      return "Accept the result";
    case "needs_input":
      return side === "asker" ? "Cancel it" : "Say that it failed";
    case "needs_clarification":
      return side === "asker" ? "Cancel it" : "Decline";
    case "open":
      return kind === "handoff" ? "Accept or decline" : "Answer the question";
    case "pending":
    case "clarification_requested":
      return "Decide";
    default: {
      const unhandled: never = status;
      return unhandled;
    }
  }
}

function describeNext(item: WaitingItemDto): string {
  const { kind, status, side, isPeerGone, answer, from } = item;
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
    return `${from.displayName} left. ${describeChoicesAlone(item)}`;
  switch (status) {
    case "pending":
      return "Approve or decline";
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
  isPeerGone,
}: Pick<WaitingItemDto, "kind" | "status" | "side" | "isPeerGone">): string {
  const canOnlyEnd =
    isPeerGone &&
    kind === "request" &&
    (status === "requested" || status === "needs_input");
  if (canOnlyEnd) return "End it";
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

export function findApprovalsWithEqualWords(
  items: readonly WaitingItemDto[],
): ReadonlySet<string> {
  const idsByWords = new Map<string, string[]>();
  for (const item of items) {
    if (readConsequences(item) === null) continue;
    const name = nameWaitingItem(item);
    idsByWords.set(name, [...(idsByWords.get(name) ?? []), item.itemId]);
  }
  return new Set(
    [...idsByWords.values()].filter((ids) => ids.length > 1).flat(),
  );
}

export function nameWaitingItem({
  kind,
  title,
  about,
}: Pick<WaitingItemDto, "kind" | "title" | "about">): string {
  return kind === "approval"
    ? nameApproval({ action: title, consequences: about })
    : showStoredText(title);
}

export function describeItem(
  item: WaitingItemDto,
  nowMs: number,
): ItemDescription {
  const isPlain = item.status === "pending" && readConsequences(item) !== null;
  const words = [
    item.closesAt === null ? null : formatShortExpiry(item.closesAt, nowMs),
    isPlain ? null : describeNext(item).replace(/\.$/u, ""),
  ].filter((part) => part !== null);
  return {
    title: nameWaitingItem(item),
    kindWord: KIND_WORDS[item.kind],
    next: words.length === 0 ? null : words.join(". "),
  };
}

const THE_CHAT = "the chat";

const isForTheChat = ({ ai, asker }: Pick<HeldTextDto, "ai" | "asker">) =>
  asker.participantId === ai.participantId;

export function nameHeldText(
  held: Pick<HeldTextDto, "form" | "title" | "asker" | "ai">,
): string {
  const { form, title, asker } = held;
  const to = isForTheChat(held) ? THE_CHAT : asker.displayName;
  return showStoredText(title ?? `${HELD_WORDS[form]} to ${to}`);
}

export function describeHeldText(
  held: HeldTextDto,
  nowMs: number,
  viewerParticipantId: string,
): ItemDescription {
  const { form, asker, closesAt } = held;
  const name = isForTheChat(held)
    ? THE_CHAT
    : showHiddenCharacters(namePartyFor(viewerParticipantId, asker));
  return {
    title: nameHeldText(held),
    kindWord: HELD_WORDS[form],
    next: `The ${form} to ${name} waits for your yes. ${formatShortExpiry(closesAt, nowMs)}`,
  };
}

export function itemPageHref(
  workspaceSlug: string,
  { kind, itemId }: Pick<WaitingItemDto, "kind" | "itemId">,
): string {
  const [page, parameter] = KIND_PAGES[kind];
  return `/w/${workspaceSlug}/${page}?${parameter}=${itemId}`;
}
