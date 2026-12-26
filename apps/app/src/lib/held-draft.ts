import type {
  DecidePendingAnswerInputDto,
  ListPendingAnswersResponseDto,
} from "@nech/contracts";

export type LastingYes = DecidePendingAnswerInputDto["always"];

export interface HeldDraft {
  readonly text: string | null;
  readonly questionId: string | null;
  readonly readKey: string | null;
  readonly readers: string | null;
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
  readers: null,
  sending: null,
  unresolved: null,
  refused: null,
  result: null,
};

export const readersKeyOf = (
  readers: ListPendingAnswersResponseDto["items"][number]["readers"],
): string =>
  [
    ...new Set(
      readers.map(({ side, participantId }) =>
        side === "outside" ? participantId : "members",
      ),
    ),
  ]
    .sort()
    .join(" ");

export function changeHeldText(
  draft: HeldDraft,
  text: string | null,
  {
    readKey,
    readers,
    seenKey,
    questionId,
  }: {
    readonly readKey: string;
    readonly readers: string;
    readonly seenKey: string;
    readonly questionId: string | null;
  },
): HeldDraft {
  const isRead = text === null && readKey === seenKey;
  return {
    ...draft,
    text,
    questionId,
    readKey: isRead ? null : readKey,
    readers: isRead ? null : readers,
  };
}

export function startFromEarlierCard(
  drafts: readonly (readonly [string, HeldDraft])[],
  itemId: string,
  questionId: string | null,
  readers: string,
): HeldDraft {
  const earlier = drafts.findLast(
    ([id, draft]) =>
      questionId !== null &&
      id !== itemId &&
      draft.questionId === questionId &&
      draft.result === null,
  )?.[1];
  if (earlier === undefined || earlier.text === null) return EMPTY_HELD_DRAFT;
  const isForSameReaders = earlier.readers === readers;
  return {
    ...EMPTY_HELD_DRAFT,
    text: earlier.text,
    questionId,
    readKey: isForSameReaders ? null : earlier.readKey,
    readers: isForSameReaders ? null : earlier.readers,
  };
}

export const acceptHeldReaders = (
  draft: HeldDraft,
  seenKey: string,
  readers: string,
): HeldDraft => ({
  ...draft,
  readKey: draft.readKey === null ? null : seenKey,
  readers: draft.readKey === null ? null : readers,
  refused: null,
});

export function findLastingYes(
  { sending, unresolved }: Pick<HeldDraft, "sending" | "unresolved">,
  chosen: LastingYes,
): LastingYes {
  const sent = sending ?? unresolved;
  return sent === null ? chosen : sent.always;
}
