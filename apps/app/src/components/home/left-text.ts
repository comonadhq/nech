import type { HeldDraft } from "../../lib/held-draft";
import {
  listUnsentTexts,
  UNSENT_WORDS,
} from "../knowledge/knowledge-answer-form";
import type { DecisionStore } from "./decision-store";

export function findLeftText(
  { heldTexts, questions }: Pick<DecisionStore, "heldTexts" | "questions">,
  itemId: string,
): HeldDraft["result"] {
  const held = heldTexts.read(itemId);
  if (held?.result) return held.result;
  if (held !== undefined && held.text !== null && held.text.trim() !== "") {
    const press = held.sending ?? held.unresolved;
    return {
      words: UNSENT_WORDS[press?.decision === "send" ? "unknown" : "unsent"],
      text: held.text,
    };
  }
  const answer = questions.read(itemId);
  const texts = answer === undefined ? [] : listUnsentTexts(answer);
  return answer === undefined || texts.length === 0
    ? null
    : {
        words:
          UNSENT_WORDS[
            answer.isUnknown || answer.isSending ? "unknown" : "unsent"
          ],
        text: texts.join("\n\n"),
      };
}
