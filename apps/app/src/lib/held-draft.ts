import type { DecidePendingAnswerInputDto } from "@nech/contracts";

export type LastingYes = DecidePendingAnswerInputDto["always"];

export interface HeldDraft {
  readonly text: string | null;
  readonly questionId: string | null;
  readonly readKey: string | null;
  readonly sending: DecidePendingAnswerInputDto | null;
  readonly unresolved: DecidePendingAnswerInputDto | null;
  readonly refused: {
    readonly code: string | null;
    readonly text: string;
  } | null;
  readonly result: {
    readonly words: string;
    readonly text: string | null;
  } | null;
}

export const EMPTY_HELD_DRAFT: HeldDraft = {
  text: null,
  questionId: null,
  readKey: null,
  sending: null,
  unresolved: null,
  refused: null,
  result: null,
};

export function changeHeldText(
  draft: HeldDraft,
  text: string | null,
  {
    readKey,
    seenKey,
    questionId,
  }: {
    readonly readKey: string;
    readonly seenKey: string;
    readonly questionId: string | null;
  },
): HeldDraft {
  const isRead = text === null && readKey === seenKey;
  return { ...draft, text, questionId, readKey: isRead ? null : readKey };
}

export const findTextOfEarlierCard = (
  drafts: readonly (readonly [string, HeldDraft])[],
  itemId: string,
  questionId: string | null,
): string | null =>
  drafts.findLast(
    ([id, draft]) =>
      questionId !== null &&
      id !== itemId &&
      draft.questionId === questionId &&
      draft.result === null,
  )?.[1].text ?? null;

export const acceptHeldReaders = (
  draft: HeldDraft,
  seenKey: string,
): HeldDraft => ({
  ...draft,
  readKey: draft.readKey === null ? null : seenKey,
  refused: null,
});

export function findLastingYes(
  { sending, unresolved }: Pick<HeldDraft, "sending" | "unresolved">,
  chosen: LastingYes,
): LastingYes {
  const sent = sending ?? unresolved;
  return sent === null ? chosen : sent.always;
}
