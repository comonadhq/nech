import type { TextBlockDto } from "@nech/contracts";
import { NOT_SENT, type DraftSave } from "./draft-save";
import {
  selectExplicitEditMentions,
  type WebConversationMessage,
} from "./workspace-shell-model";

export interface MessageEditDraft {
  readonly text: string;
  readonly mentions: readonly string[];
  readonly blocks: readonly [TextBlockDto, ...TextBlockDto[]] | null;
  readonly revision: number;
  readonly save: DraftSave;
}

const joinTexts = (blocks: readonly TextBlockDto[]): string =>
  blocks.map(({ text }) => text).join("\n");

export const hasChangedText = (draft: MessageEditDraft | null): boolean =>
  draft !== null && draft.text !== joinTexts(draft.blocks ?? []);

export function startMessageEdit({
  blocks,
  mentions,
  revisionCount,
}: Pick<
  WebConversationMessage,
  "blocks" | "mentions" | "revisionCount"
>): MessageEditDraft {
  const texts = blocks.flatMap((block) =>
    block.type === "text" ? [block] : [],
  );
  const [first, ...rest] = texts;
  return {
    text: joinTexts(texts),
    mentions: selectExplicitEditMentions(mentions),
    blocks: first === undefined ? null : [first, ...rest],
    revision: revisionCount,
    save: NOT_SENT,
  };
}

export function readMessageEdit(
  draft: MessageEditDraft | null,
  message: Parameters<typeof startMessageEdit>[0] &
    Pick<WebConversationMessage, "status">,
): MessageEditDraft | null {
  if (draft === null || message.status === "deleted") return null;
  if (draft.save.kind === "runs" || draft.revision === message.revisionCount)
    return draft;
  const latest = startMessageEdit(message);
  if (!hasChangedText(draft)) return latest;
  return draft.text.trim() === latest.text.trim() ? null : draft;
}
