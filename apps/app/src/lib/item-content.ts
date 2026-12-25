import {
  findWaitingSide,
  isWaitingFor,
  turnOfRequest,
  WAITING_STATUSES,
  type GetHandoffResponseDto,
  type GetRequestStatusResponseDto,
  type WaitingFacts,
} from "@nech/contracts";
import { listItemActions, type ItemAction } from "./item-actions";

export interface ItemSection {
  readonly label: string;
  readonly text: string;
}

export interface ItemContent {
  readonly sections: readonly ItemSection[];
  readonly actions: readonly ItemAction[];
  readonly leaseToken: number | null;
}

function findActions(
  facts: WaitingFacts & { readonly kind: "request" | "handoff" },
  viewerParticipantId: string,
): readonly ItemAction[] {
  const side = findWaitingSide(facts);
  const status = WAITING_STATUSES.find((known) => known === facts.status);
  const isWaiting = isWaitingFor(facts, {
    participantId: viewerParticipantId,
    observedAtMs: Date.now(),
  });
  return isWaiting && side !== null && status !== undefined
    ? listItemActions({ kind: facts.kind, status, side })
    : [];
}

function sectionsWithText(
  entries: readonly (readonly [string, string | null | undefined])[],
): readonly ItemSection[] {
  return entries.flatMap(([label, text]) =>
    text === null || text === undefined || text.trim() === ""
      ? []
      : [{ label, text }],
  );
}

export function describeRequestContent(
  { request, responses, transitions }: GetRequestStatusResponseDto,
  viewerParticipantId: string,
): ItemContent {
  const noteOf = (action: "ask_input" | "return") =>
    transitions
      .filter((step) => step.action === action)
      .toSorted((a, b) => b.seq - a.seq)[0]?.note;
  const result = responses.toSorted((a, b) => b.attempt - a.attempt)[0]?.text;
  return {
    leaseToken: request.lease?.token ?? null,
    actions: findActions(
      {
        kind: "request",
        status: request.status,
        turn: turnOfRequest(request.awaiting),
        askerParticipantId: request.requesterParticipantId,
        askedParticipantId: request.assigneeParticipantId,
        closesAtMs: request.overdue ? 0 : null,
        isArchived: false,
        isPeerGone: false,
        isDirectChat: false,
      },
      viewerParticipantId,
    ),
    sections: sectionsWithText([
      [
        "Question",
        request.awaiting === "requester" ? noteOf("ask_input") : null,
      ],
      [
        "What must change",
        request.awaiting === "assignee" ? noteOf("return") : null,
      ],
      ["Result", request.status === "requested" ? null : result],
      ["Request", request.body],
    ]),
  };
}

export function describeHandoffContent(
  { handoff, transitions }: GetHandoffResponseDto,
  viewerParticipantId: string,
): ItemContent {
  const question = transitions
    .filter((step) => step.action === "ask_clarification")
    .toSorted(
      (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt),
    )[0]?.note;
  return {
    leaseToken: null,
    actions: findActions(
      {
        kind: "handoff",
        status: handoff.status,
        turn: null,
        askerParticipantId: handoff.senderParticipantId,
        askedParticipantId: handoff.recipientParticipantId,
        closesAtMs: null,
        isArchived: false,
        isPeerGone: false,
        isDirectChat: false,
      },
      viewerParticipantId,
    ),
    sections: sectionsWithText([
      ["Question", handoff.status === "needs_clarification" ? question : null],
      ["Result", handoff.resultSummary],
      ["Objective", handoff.objective],
      ["Summary", handoff.summary],
      ["Expected result", handoff.expectedResult],
      ["Open questions", handoff.openQuestions.join("\n")],
    ]),
  };
}
