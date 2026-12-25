export const MAX_AI_TOPICS = 8;
export const MAX_AI_SENTENCE_CODE_POINTS = 500;
const MAX_TOPIC_LENGTH = 64;

const HIDDEN_CHARACTERS =
  /[\p{Bidi_Control}\u200b\u2060\ufeff]|(?![\t\n\r])\p{Cc}/gu;
const TOPICS_HEADING = /(^|[.!?]\s+)[\s>*_#-]*topics[*_\s]*:[*_]*/gim;

export interface AiTopics {
  readonly sentence: string;
  readonly topics: readonly string[];
}

function toTopic(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function toSentence(text: string): string {
  const plain = text
    .replace(/\*\*|__/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return [...plain].slice(0, MAX_AI_SENTENCE_CODE_POINTS).join("").trimEnd();
}

export function readTopicList(text: string): readonly string[] {
  const topics = text
    .split(/[,;\n]/)
    .map(toTopic)
    .filter((topic) => topic !== "" && topic.length <= MAX_TOPIC_LENGTH);
  return [...new Set(topics)].slice(0, MAX_AI_TOPICS);
}

export function readAiTopics(text: string): AiTopics {
  const answer = text.replace(HIDDEN_CHARACTERS, "");
  const heading = [...answer.matchAll(TOPICS_HEADING)].at(-1);
  if (heading === undefined) {
    return { sentence: toSentence(answer), topics: [] };
  }
  const [matched, sentenceEnd = ""] = heading;
  return {
    sentence: toSentence(answer.slice(0, heading.index) + sentenceEnd),
    topics: readTopicList(answer.slice(heading.index + matched.length)),
  };
}

export function topicLabel(topic: string): string {
  return topic.replaceAll("-", " ");
}
