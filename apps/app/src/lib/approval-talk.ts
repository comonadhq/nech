import type { WaitingItemDto } from "@nech/contracts";
import type { ApprovalCardState } from "./approvals-model";
import { startSentence } from "./participant-name";

export interface ApprovalTalk {
  readonly state: string;
  readonly question: string | null;
  readonly answer: string | null;
}

export interface KnownItem {
  readonly item: WaitingItemDto | undefined;
  readonly isListComplete: boolean;
}

export function describeApprovalTalk(
  card: Pick<
    ApprovalCardState,
    "status" | "requesterParticipantId" | "requiredApproverParticipantId"
  >,
  viewer: string,
  names: { readonly requester: string; readonly approver: string },
  { item, isListComplete }: KnownItem,
): ApprovalTalk | null {
  if (card.status !== "clarification_requested") return null;
  const known = item?.status === "clarification_requested" ? item : undefined;
  const talk = {
    question: known?.question ?? null,
    answer: known?.answer ?? null,
  };
  const isKnown = known !== undefined || isListComplete;
  if (viewer === card.requiredApproverParticipantId && isKnown) {
    if (known === undefined)
      return {
        ...talk,
        state: `Waits for an answer from ${names.requester}. You can decide at any time.`,
      };
    return {
      ...talk,
      state:
        known.answer === null
          ? "Your question has no answer, and nobody can answer it now. You can decide."
          : `${startSentence(names.requester)} answered your question.`,
    };
  }
  if (viewer === card.requesterParticipantId && isKnown)
    return {
      ...talk,
      state:
        known === undefined
          ? `You answered. ${startSentence(names.approver)} decides now.`
          : `${startSentence(names.approver)} asked you a question. Answer in the Thread.`,
    };
  return {
    ...talk,
    state: `There is a question about this Approval to ${names.requester}.`,
  };
}
