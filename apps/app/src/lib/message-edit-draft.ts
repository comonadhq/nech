import type { TextBlockDto } from "@nech/contracts";

export interface MessageEditDraft {
  readonly text: string;
  readonly mentions: readonly string[];
  readonly blocks: readonly [TextBlockDto, ...TextBlockDto[]] | null;
  readonly revision: number;
}

export const hasChangedText = (draft: MessageEditDraft | null): boolean =>
  draft !== null &&
  draft.text !== (draft.blocks ?? []).map(({ text }) => text).join("\n");
