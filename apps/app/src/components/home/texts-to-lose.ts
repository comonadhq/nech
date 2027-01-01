import type { ItemMemory } from "../../lib/item-memory";
import { hasChangedText } from "../../lib/message-edit-draft";
import { hasQuestionText } from "../../lib/new-question";
import type { KnowledgeDraft } from "../knowledge/knowledge-answer-form";
import { hasUnsavedText } from "../people/profile-draft";
import type { DecisionStore } from "./decision-store";

export type LostText =
  | "a message"
  | "a question"
  | "an answer"
  | "a reply"
  | "a change to a message"
  | "the instructions of a channel"
  | "a text of your AI that you changed"
  | "a note for an approval"
  | "a new request"
  | "work to pass on"
  | "a change to a profile"
  | "the topics of an AI";

const isWritten = (...texts: readonly (string | null)[]): boolean =>
  texts.some((text) => text !== null && text.trim() !== "");

const isAnswerWritten = (draft: KnowledgeDraft): boolean =>
  isWritten(
    draft.answer,
    draft.note,
    draft.uncertaintiesText,
    draft.asOfDate,
  ) || draft.sources.length > 0;

const hasSome = <Draft>(
  memory: ItemMemory<Draft>,
  isOne: (draft: Draft) => boolean,
): boolean => memory.entries().some(([, draft]) => isOne(draft));

export function listTextsToLose(store: DecisionStore): readonly LostText[] {
  const texts: readonly (readonly [LostText, boolean])[] = [
    [
      "a question",
      hasSome(store.newQuestions, ({ draft }) => hasQuestionText(draft)) ||
        hasSome(
          store.profiles,
          (draft) => draft.kind === "ask" && hasUnsavedText(draft),
        ),
    ],
    ["an answer", hasSome(store.questions, isAnswerWritten)],
    ["a reply", hasSome(store.replies, (text) => isWritten(text))],
    ["a change to a message", hasSome(store.edits, hasChangedText)],
    ["the instructions of a channel", store.instructions.entries().length > 0],
    [
      "a text of your AI that you changed",
      hasSome(store.heldTexts, ({ text }) => isWritten(text)),
    ],
    [
      "a note for an approval",
      hasSome(store.approvals, ({ note }) => isWritten(note)),
    ],
    [
      "a new request",
      hasSome(
        store.newRequests,
        ({ draft }) =>
          isWritten(draft.title, draft.details, draft.typedCapability) ||
          draft.capabilities.length > 0,
      ),
    ],
    [
      "work to pass on",
      hasSome(
        store.newHandoffs,
        ({ draft }) =>
          isWritten(
            draft.title,
            draft.summary,
            draft.objective,
            draft.expectedResult,
            draft.decisions,
            draft.constraints,
          ) || draft.files.length + draft.facts.length > 0,
      ),
    ],
    [
      "a change to a profile",
      hasSome(
        store.profiles,
        (draft) => draft.kind === "profile" && hasUnsavedText(draft),
      ),
    ],
  ];
  return texts.flatMap(([text, isThere]) => (isThere ? [text] : []));
}

export const describeLostTexts = (texts: readonly LostText[]): string =>
  `You did not send or save ${new Intl.ListFormat("en-GB").format(new Set(texts))}. When you sign out, Nech deletes what you wrote.`;
