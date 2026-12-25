import {
  isWaitingFor,
  resolveWaitingSide,
  turnOfRequest,
  WAITING_STATUSES,
  type GetHandoffResponseDto,
  type GetRequestStatusResponseDto,
  type WaitingFacts,
  type WaitingItemDto,
} from "@nech/contracts";
import { describeParameters, type ApprovalParameter } from "./approval-text";
import { listItemActions, type ItemAction } from "./item-actions";

const DEADLINE_MARGIN_MS = 5 * 60_000;

export function isDeadlineOver(
  { deadlineMs }: Pick<ItemContent, "deadlineMs">,
  nowMs: number,
): boolean {
  return deadlineMs !== null && deadlineMs - nowMs < DEADLINE_MARGIN_MS;
}

export type ItemSection = { readonly label: string } & (
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "data"; readonly data: readonly ApprovalParameter[] }
);

export interface ItemContent {
  readonly version: string;
  readonly sections: readonly ItemSection[];
  readonly actions: readonly ItemAction[];
  readonly leaseToken: number | null;
  readonly deadlineMs: number | null;
}

export function writeText(
  label: string,
  text: string | null | undefined,
): readonly ItemSection[] {
  return text === null || text === undefined || text.trim() === ""
    ? []
    : [{ kind: "text", label, text }];
}

export function writeData(
  label: string,
  data: Readonly<Record<string, unknown>> | undefined,
): readonly ItemSection[] {
  return data === undefined || Object.keys(data).length === 0
    ? []
    : [{ kind: "data", label, data: describeParameters(data) }];
}

export function writeList(
  label: string,
  lines: readonly string[],
): readonly ItemSection[] {
  return writeText(label, lines.map((line) => `• ${line}`).join("\n"));
}

function findActions(
  facts: Omit<
    WaitingFacts,
    "isArchived" | "goneSide" | "isDirectChat" | "kind"
  > & { readonly kind: "request" | "handoff" },
  { conversation, isPeerGone }: WaitingItemDto,
  viewerParticipantId: string,
): readonly ItemAction[] {
  const otherSide =
    facts.askerParticipantId === viewerParticipantId ? "asked" : "asker";
  const whole: WaitingFacts = {
    ...facts,
    isArchived: conversation.archived,
    goneSide: isPeerGone ? otherSide : null,
    isDirectChat: conversation.kind === "dm",
  };
  const side = resolveWaitingSide(whole);
  const status = WAITING_STATUSES.find((known) => known === facts.status);
  const isWaiting = isWaitingFor(whole, {
    participantId: viewerParticipantId,
    observedAtMs: Date.now(),
  });
  return isWaiting && side !== null && status !== undefined
    ? listItemActions({ kind: facts.kind, status, side, isPeerGone })
    : [];
}

export function describeRequestContent(
  { request, responses, transitions }: GetRequestStatusResponseDto,
  item: WaitingItemDto,
  viewerParticipantId: string,
): ItemContent {
  const noteOf = (action: "ask_input" | "return") =>
    transitions
      .filter((step) => step.action === action)
      .toSorted((a, b) => b.seq - a.seq)[0]?.note;
  const result =
    request.status === "requested"
      ? undefined
      : responses.toSorted((a, b) => b.attempt - a.attempt)[0];
  return {
    version: `${request.status}.${request.awaiting}.${request.transitionCount}`,
    leaseToken: request.lease?.token ?? null,
    deadlineMs: Date.parse(request.expiresAt),
    actions: findActions(
      {
        kind: "request",
        status: request.status,
        turn: turnOfRequest(request.awaiting),
        askerParticipantId: request.requesterParticipantId,
        askedParticipantId: request.assigneeParticipantId,
        closesAtMs: request.overdue ? 0 : null,
        isClaimed: request.claimable,
      },
      item,
      viewerParticipantId,
    ),
    sections: [
      ...writeText(
        "Question",
        request.awaiting === "requester" ? noteOf("ask_input") : null,
      ),
      ...writeText(
        "What must change",
        request.awaiting === "assignee" ? noteOf("return") : null,
      ),
      ...writeText("Result", result?.text),
      ...writeData("Data of the result", result?.data),
      ...writeText("Request", request.body),
      ...writeData("Data of the Request", request.input),
    ],
  };
}

export function describeHandoffContent(
  { handoff, items, transitions }: GetHandoffResponseDto,
  item: WaitingItemDto,
  viewerParticipantId: string,
): ItemContent {
  const question = transitions
    .filter((step) => step.action === "ask_clarification")
    .toSorted(
      (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
    )[0]?.note;
  const evidence = items.length + handoff.citations.length;
  return {
    version: `${handoff.status}.${handoff.updatedAt}`,
    leaseToken: null,
    deadlineMs: null,
    actions: findActions(
      {
        kind: "handoff",
        status: handoff.status,
        turn: null,
        askerParticipantId: handoff.senderParticipantId,
        askedParticipantId: handoff.recipientParticipantId,
        closesAtMs: null,
        isClaimed: false,
      },
      item,
      viewerParticipantId,
    ),
    sections: [
      ...writeText(
        "Question",
        handoff.status === "needs_clarification" ? question : null,
      ),
      ...writeText("Result", handoff.resultSummary),
      ...writeText("Objective", handoff.objective),
      ...writeText("Summary", handoff.summary),
      ...writeText("Expected result", handoff.expectedResult),
      ...writeList("Constraints", handoff.constraints),
      ...writeList("Decisions", handoff.decisions),
      ...writeList("Open questions", handoff.openQuestions),
      ...writeText(
        "Evidence",
        evidence === 0
          ? null
          : `${evidence} ${evidence === 1 ? "item" : "items"}. Open the full page to read ${evidence === 1 ? "it" : "them"}.`,
      ),
    ],
  };
}
