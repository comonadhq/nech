import type { DecidePendingAnswerInputDto } from "@nech/contracts";

export interface HeldDraft {
  readonly text: string | null;
  readonly readKey: string | null;
  readonly sending: DecidePendingAnswerInputDto | null;
  readonly unresolved: DecidePendingAnswerInputDto | null;
  readonly refused: {
    readonly code: string | null;
    readonly text: string;
  } | null;
}

export const EMPTY_HELD_DRAFT: HeldDraft = {
  text: null,
  readKey: null,
  sending: null,
  unresolved: null,
  refused: null,
};
