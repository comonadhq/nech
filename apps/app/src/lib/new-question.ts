import type { NewWorkMessage } from "./new-work";
import { addTypedTags, describeWrongWord, type TagList } from "./tag-list";

const MAX_DOMAINS = 8;

export interface QuestionDraft {
  readonly conversationId: string;
  readonly participantId: string;
  readonly question: string;
  readonly purpose: string;
  readonly domains: TagList;
  readonly sourcesRequested: boolean;
  readonly followUpAllowed: boolean;
  readonly mayKeepAnswer: boolean;
}

export const hasQuestionText = ({
  question,
  purpose,
  domains,
}: Pick<QuestionDraft, "question" | "purpose" | "domains">): boolean =>
  `${question}${purpose}${domains.typed}`.trim() !== "" ||
  domains.tags.length > 0;

const addDomains = ({ domains }: QuestionDraft) =>
  addTypedTags(domains, MAX_DOMAINS);

export const describeGoneQuestion = (isUnknown: boolean): string =>
  isUnknown
    ? "Your text is gone. Nech does not know if the question arrived. The page Knowledge shows each question that did."
    : "Your text is gone.";

export function findQuestionFormProblem(
  draft: QuestionDraft,
  isDirect: boolean,
): string | null {
  return !isDirect && draft.conversationId === ""
    ? "Select a conversation first."
    : addDomains(draft).problem === null
      ? null
      : `${describeWrongWord("Domains")} Then send your question.`;
}

export function buildQuestionMessage(
  draft: QuestionDraft,
  isDirect: boolean,
): NewWorkMessage {
  return {
    directMessageWith: isDirect ? draft.participantId : null,
    payload: {
      ...(isDirect ? {} : { conversationId: draft.conversationId }),
      recipientParticipantId: draft.participantId,
      question: draft.question,
      purpose: draft.purpose,
      domains: addDomains(draft).tags,
      sourcesRequested: draft.sourcesRequested,
      followUpAllowed: draft.followUpAllowed,
      persistencePreference: draft.mayKeepAnswer ? "thread" : "none",
    },
  };
}
