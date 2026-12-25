export const MAX_AI_SENTENCE_CODE_POINTS = 500;
const MAX_TOPICS_IN_AN_ANSWER = 8;
const MAX_TOPICS_IN_A_PROFILE = 32;
const MAX_TOPIC_LENGTH = 64;

const SHORTEST_CUT_CODE_POINTS = 400;

const SCRIPTS_THAT_JOIN_LETTERS = [
  "Arabic",
  "Bengali",
  "Devanagari",
  "Gujarati",
  "Gurmukhi",
  "Kannada",
  "Malayalam",
  "Mongolian",
  "Oriya",
  "Sinhala",
  "Syriac",
  "Tamil",
  "Telugu",
]
  .map((script) => `\\p{Script=${script}}`)
  .join("");
const JOINER_BETWEEN_LETTERS = `(?<=[${SCRIPTS_THAT_JOIN_LETTERS}])[\\u200c\\u200d](?=[${SCRIPTS_THAT_JOIN_LETTERS}])`;
const JOINER_BETWEEN_EMOJI =
  "(?<=[\\p{Extended_Pictographic}\\p{Emoji_Modifier}\\ufe0f])\\u200d(?=\\p{Extended_Pictographic})";
const LOOK_OF_AN_EMOJI = "(?<=\\p{Extended_Pictographic})\\ufe0f";
const HIDDEN_CHARACTERS = new RegExp(
  `(?!${JOINER_BETWEEN_LETTERS}|${JOINER_BETWEEN_EMOJI}|${LOOK_OF_AN_EMOJI})(?:\\p{Default_Ignorable_Code_Point}|\\p{Bidi_Control}|(?![\\t\\n\\r])\\p{Cc})`,
  "gu",
);
const TOPICS_HEADING =
  /(^|[.!?]\s+)[ \t>*_#-]*topics[*_ \t]*(?:[:：][*_]*|$)/gim;
const LIST_SIGN = /^\s*(?:[>*•-]|\d+[.)])\s+/;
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
    .split(/[,;，、；\n]|(?:^|\s)\d+[.)]\s+/)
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
    .replace(/:(?=\s)/g, "")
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
  const space = codePoints
    .slice(0, MAX_AI_SENTENCE_CODE_POINTS + 1)
    .lastIndexOf(" ");
  return codePoints
    .slice(
      0,
      space < SHORTEST_CUT_CODE_POINTS ? MAX_AI_SENTENCE_CODE_POINTS : space,
    )
    .join("");
}

function splitParagraphs(text: string): readonly string[] {
  return text.split(/\n\s*\n/).filter((part) => part.trim() !== "");
}

interface TopicsPart {
  readonly list: string;
  readonly rest: string;
}

function readTopicsPart(afterHeading: string): TopicsPart {
  const [sameLine = "", ...below] = afterHeading.split("\n");
  if (sameLine.trim() !== "") {
    return { list: sameLine, rest: below.join("\n") };
  }
  const first = below.findIndex((line) => line.trim() !== "");
  if (first === -1) return { list: "", rest: "" };
  const lines = below.slice(first);
  const afterList = lines.findIndex((line) => !LIST_SIGN.test(line));
  const count = afterList === -1 ? lines.length : Math.max(afterList, 1);
  return {
    list: lines
      .slice(0, count)
      .map((line) => line.replace(LIST_SIGN, "").replace(/[:：]\s.*$/, ""))
      .join("\n"),
    rest: lines.slice(count).join("\n"),
  };
}

export function readAiTopics(text: string): AiTopics {
  const answer = removeHiddenCharacters(text);
  const heading = [...answer.matchAll(TOPICS_HEADING)].at(-1);
  if (heading === undefined) {
    return { sentence: toSentence(answer), topics: [] };
  }
  const [matched, sentenceEnd = ""] = heading;
  const { list, rest } = readTopicsPart(
    answer.slice(heading.index + matched.length),
  );
  const before = splitParagraphs(answer.slice(0, heading.index) + sentenceEnd);
  return {
    sentence: toSentence(before.at(-1) ?? splitParagraphs(rest)[0] ?? ""),
    topics: splitTopics(list).slice(0, MAX_TOPICS_IN_AN_ANSWER),
  };
}

export function topicLabel(topic: string): string {
  return topic.replaceAll("-", " ");
}
