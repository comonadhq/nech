export const MAX_AI_SENTENCE_CODE_POINTS = 500;
const MAX_TOPICS_IN_AN_ANSWER = 8;
const MAX_TOPICS_IN_A_PROFILE = 32;
const MAX_TOPIC_LENGTH = 64;

const HIDDEN_CHARACTERS =
  /\p{Default_Ignorable_Code_Point}|\p{Bidi_Control}|(?![\t\n\r])\p{Cc}/gu;
const TOPICS_HEADING = /(^|[.!?]\s+)[\s>*_#-]*topics[*_\s]*:[*_]*/gim;
const LETTERS_WITH_A_USUAL_FORM: Readonly<Record<string, string>> = {
  ł: "l",
  ß: "ss",
  ø: "oe",
  æ: "ae",
  đ: "d",
  ð: "d",
  ı: "i",
  œ: "oe",
  þ: "th",
};

export interface AiTopics {
  readonly sentence: string;
  readonly topics: readonly string[];
}

export interface TopicList {
  readonly topics: readonly string[];
  readonly dropped: readonly string[];
}

export function removeHiddenCharacters(text: string): string {
  return text.replace(HIDDEN_CHARACTERS, "");
}

function splitTopics(text: string): readonly string[] {
  return text
    .split(/[,;\n]/)
    .map((part) => part.replace(/^[\s>*_#•-]+|[\s*_.!]+$/g, ""))
    .filter((part) => part !== "");
}

function toTopic(word: string): string | null {
  const topic = word
    .toLowerCase()
    .replace(
      /[łßøæđðıœþ]/g,
      (letter) => LETTERS_WITH_A_USUAL_FORM[letter] ?? "",
    )
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .replace(/[\s&/'’"“”()–—-]+/g, "-")
    .replace(/^[._:-]+|[._:-]+$/g, "");
  return /^[a-z0-9._:-]+$/.test(topic) && topic.length <= MAX_TOPIC_LENGTH
    ? topic
    : null;
}

export function readTopicList(text: string): TopicList {
  const topics = new Set<string>();
  const dropped: string[] = [];
  for (const word of splitTopics(removeHiddenCharacters(text))) {
    const topic = toTopic(word);
    if (topic !== null && topics.has(topic)) continue;
    if (topic === null || topics.size === MAX_TOPICS_IN_A_PROFILE) {
      dropped.push(word);
    } else {
      topics.add(topic);
    }
  }
  return { topics: [...topics], dropped };
}

function toSentence(text: string): string {
  const plain = text
    .replace(/\*\*|__/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const codePoints = [...plain];
  if (codePoints.length <= MAX_AI_SENTENCE_CODE_POINTS) return plain;
  const start = codePoints.slice(0, MAX_AI_SENTENCE_CODE_POINTS + 1).join("");
  return start.slice(0, start.lastIndexOf(" ")).trimEnd();
}

function splitParagraphs(text: string): readonly string[] {
  return text.split(/\n\s*\n/).filter((part) => part.trim() !== "");
}

export function readAiTopics(text: string): AiTopics {
  const answer = removeHiddenCharacters(text);
  const heading = [...answer.matchAll(TOPICS_HEADING)].at(-1);
  if (heading === undefined) {
    return { sentence: toSentence(answer), topics: [] };
  }
  const [matched, sentenceEnd = ""] = heading;
  const [list = ""] = splitParagraphs(
    answer.slice(heading.index + matched.length),
  );
  const [aboutTopics = ""] = splitParagraphs(
    answer.slice(0, heading.index) + sentenceEnd,
  ).slice(-1);
  return {
    sentence: toSentence(aboutTopics),
    topics: splitTopics(list).slice(0, MAX_TOPICS_IN_AN_ANSWER),
  };
}

export function topicLabel(topic: string): string {
  return topic.replaceAll("-", " ");
}
