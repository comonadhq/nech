import type { WaitingItemDto } from "@nech/contracts";
import type { ApprovalCardState, DecisionPayload } from "./approvals-model";
import { nameWhoLeft, startSentence } from "./participant-name";

const MENTION =
  /@\[nech:p:([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\]/giu;

export interface ApprovalTalk {
  readonly state: string;
  readonly question: string | null;
  readonly answer: string | null;
  readonly isAnswerCut: boolean;
}

export interface KnownItem {
  readonly item: WaitingItemDto | undefined;
  readonly isListComplete: boolean;
}

export type RequesterPlace = "here" | "away" | "removed";

export function findRequesterPlace(
  card: Pick<ApprovalCardState, "requesterParticipantId"> | undefined,
  {
    viewer,
    isKnown,
    isInWorkspace,
    isAway,
  }: {
    readonly viewer: string;
    readonly isKnown: boolean;
    readonly isInWorkspace: (participantId: string) => boolean;
    readonly isAway: boolean;
  },
): RequesterPlace {
  if (card === undefined || !isKnown) return "here";
  const { requesterParticipantId: requester } = card;
  if (requester !== viewer && !isInWorkspace(requester)) return "removed";
  return isAway ? "away" : "here";
}

export function showMentions(
  text: string,
  nameOf: (participantId: string) => string,
): string {
  return text.replace(
    MENTION,
    (_token, participantId: string) => `@${nameOf(participantId)}`,
  );
}

export function describeApprovalTalk(
  card: Pick<
    ApprovalCardState,
    "status" | "requesterParticipantId" | "requiredApproverParticipantId"
  >,
  viewer: string,
  nameOf: (participantId: string) => string,
  { item, isListComplete }: KnownItem,
): ApprovalTalk | null {
  if (card.status !== "clarification_requested") return null;
  const known = item?.status === "clarification_requested" ? item : undefined;
  const requester = nameOf(card.requesterParticipantId);
  const approver = nameOf(card.requiredApproverParticipantId);
  const write = (text: string | null | undefined) =>
    text === null || text === undefined ? null : showMentions(text, nameOf);
  const talk = {
    question: write(known?.question),
    answer: write(known?.answer),
    isAnswerCut: known?.isAnswerCut === true,
  };
  if (viewer === card.requiredApproverParticipantId) {
    if (known !== undefined)
      return {
        ...talk,
        state:
          known.answer === null
            ? "Your question has no answer, and nobody can answer it now. You can decide."
            : `${startSentence(requester)} answered your question.`,
      };
    if (isListComplete)
      return {
        ...talk,
        state: `Waits for an answer from ${requester}. You can decide at any time.`,
      };
  }
  if (viewer !== card.requesterParticipantId)
    return {
      ...talk,
      state: `There is a question about this Approval to ${requester}.`,
    };
  if (known === undefined)
    return {
      ...talk,
      state: `There is a question about this Approval. ${startSentence(approver)} can decide at any time.`,
    };
  return {
    ...talk,
    state: known.isPeerGone
      ? `${startSentence(approver)} left. Nobody can decide this Approval, and you can cancel it.`
      : `${startSentence(approver)} asked you a question. Answer in the Thread.`,
  };
}

export function describeDecision(
  decision: DecisionPayload["decision"],
  action: string,
  requester: string,
  place: RequesterPlace,
): string {
  const name = startSentence(requester);
  switch (decision) {
    case "approve":
      return {
        here: `Approved ${action}. ${name} can do this once.`,
        away: `Approved ${action}. ${name} is not in this chat now, and can do this once after a return.`,
        removed: `Approved ${action}. ${nameWhoLeft(requester)} left and cannot use it.`,
      }[place];
    case "decline":
      return place === "here"
        ? `Declined ${action}. ${name} gets a Message.`
        : `Declined ${action}.`;
    case "request_clarification":
      return `Question about ${action} sent. ${name} gets a Message.`;
    default: {
      const unhandled: never = decision;
      return unhandled;
    }
  }
}
