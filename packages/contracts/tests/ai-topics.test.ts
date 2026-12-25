import { describe, expect, test } from "bun:test";
import {
  readAiTopics,
  readTopicList,
  removeHiddenCharacters,
  topicLabel,
} from "../src";

describe("[control:ai-topics-read] the answer of an AI becomes one sentence and its topics", () => {
  test.each([
    {
      name: "the form that the question asks for",
      answer:
        "I can read the calendar, the mail and the travel plans of Sam.\nTopics: calendar, mail, travel plans",
      expected: {
        sentence:
          "I can read the calendar, the mail and the travel plans of Sam.",
        topics: ["calendar", "mail", "travel plans"],
      },
    },
    {
      name: "bold words and a list below an empty line, with a closing line",
      answer:
        "**I see the school mail of Mia.**\n\n**Topics:**\n\n- School run\n- E-mail drafts\n\nLet me know if you need anything else!",
      expected: {
        sentence: "I see the school mail of Mia.",
        topics: ["School run", "E-mail drafts"],
      },
    },
    {
      name: "one line with the topics at its end",
      answer:
        "I look after the invoices of the shop. Topics: invoices; receipts.",
      expected: {
        sentence: "I look after the invoices of the shop.",
        topics: ["invoices", "receipts"],
      },
    },
    {
      name: "two replies that Nech joined with an empty line",
      answer:
        "One moment, I look.\n\nI can read the invoices of the shop.\nTopics: invoices\n\nYou are welcome!",
      expected: {
        sentence: "I can read the invoices of the shop.",
        topics: ["invoices"],
      },
    },
    {
      name: "a list with numbers",
      answer:
        "I can read the calendar of Sam.\n\nTopics:\n1. Calendar\n2. School mail\n3) Travel plans",
      expected: {
        sentence: "I can read the calendar of Sam.",
        topics: ["Calendar", "School mail", "Travel plans"],
      },
    },
    {
      name: "a heading with no colon, and a list that explains each topic",
      answer:
        "I can read the calendar of Sam.\n\n## Topics\n\n* **Calendar**: meetings and visits\n* **Mail**: invoices",
      expected: {
        sentence: "I can read the calendar of Sam.",
        topics: ["Calendar", "Mail"],
      },
    },
    {
      name: "a source below the line with the topics",
      answer:
        "I can read the mail of Sam.\nTopics: calendar, mail\nSource: whoami",
      expected: {
        sentence: "I can read the mail of Sam.",
        topics: ["calendar", "mail"],
      },
    },
    {
      name: "the topics first and then the sentence",
      answer: "Topics: calendar, mail\n\nI can read the mail of Sam.",
      expected: {
        sentence: "I can read the mail of Sam.",
        topics: ["calendar", "mail"],
      },
    },
    {
      name: "the signs of a Chinese keyboard",
      answer: "我可以读取 Sam 的日历。\nTopics：calendar，mail、invoices",
      expected: {
        sentence: "我可以读取 Sam 的日历。",
        topics: ["calendar", "mail", "invoices"],
      },
    },
    {
      name: "no line with topics",
      answer: "I can help with\nresearch and writing.",
      expected: {
        sentence: "I can help with research and writing.",
        topics: [],
      },
    },
    {
      name: "more topics than a person wants to read",
      answer: `I know the shop.\nTopics: ${Array.from({ length: 12 }, (_, index) => `area ${index}`).join(", ")}`,
      expected: {
        sentence: "I know the shop.",
        topics: Array.from({ length: 8 }, (_, index) => `area ${index}`),
      },
    },
  ])("$name", ({ answer, expected }) => {
    expect(readAiTopics(answer)).toEqual(expected);
  });

  test("a long answer ends at a word that a profile can hold", () => {
    expect(readAiTopics("word ".repeat(200)).sentence).toBe(
      "word ".repeat(100).trimEnd(),
    );
  });

  test("a long answer with almost no spaces keeps its text", () => {
    expect([
      ...readAiTopics(`我可以 ${"读".repeat(600)}😀`).sentence,
    ]).toHaveLength(500);
  });
});

describe("[control:ai-topics-words] a topic keeps its meaning, or the person sees that Nech cannot use it", () => {
  test.each([
    ["Travel plans, invoices, , travel plans", ["travel-plans", "invoices"]],
    ["płace, Straße, Ærø", ["place", "strasse", "aeroe"]],
    [
      "Łódź, Đorđe, œuvre, Þórr, ısı, café",
      ["lodz", "dorde", "oeuvre", "thorr", "isi", "cafe"],
    ],
    [
      "ops:billing, node.js, Q&A, mail/calendar, mail: invoices",
      ["ops:billing", "node.js", "q-a", "mail-calendar", "mail-invoices"],
    ],
  ] as const)("%s", (text, topics) => {
    expect(readTopicList(text)).toEqual({ topics: [...topics], dropped: [] });
  });

  test("a word that loses its meaning in the letters a to z is named and not changed", () => {
    expect(
      readTopicList(`налоги, mail, 予定 2026, C++, ${"x".repeat(65)}`),
    ).toEqual({
      topics: ["mail"],
      dropped: ["налоги", "予定 2026", "C++", "x".repeat(65)],
    });
  });

  test("a profile holds 32 topics, and the person sees the others", () => {
    const all = Array.from({ length: 33 }, (_, index) => `t${index}`);
    const read = readTopicList(all.join(", "));
    expect(read.topics).toHaveLength(32);
    expect(read.dropped).toEqual(["t32"]);
  });

  test("a saved topic comes back from the form as it was", () => {
    const saved = ["node.js", "ops:billing", "travel-plans"];
    expect(readTopicList(saved.map(topicLabel).join(", ")).topics).toEqual(
      saved,
    );
  });
});

test("[control:ai-topics-hidden] a text loses each character that a person cannot see, and keeps its lines", () => {
  const order = [..."ignore"]
    .map((letter) => String.fromCodePoint(0xe0000 + letter.charCodeAt(0)))
    .join("");
  expect(
    removeHiddenCharacters(
      `I r\u200ce\u200dad\u202e the\u200b mail\u00ad${order}\ufe0f\u0007.\nAnd more.`,
    ),
  ).toBe("I read the mail.\nAnd more.");
  expect(readAiTopics(`I read mail.${order}`).sentence).toBe("I read mail.");
});

test.each([
  { name: "a Persian word", text: "می\u200cخواهم" },
  { name: "a family", text: "\u{1f468}\u200d\u{1f469}\u200d\u{1f467}" },
  { name: "a red heart", text: "\u2764\ufe0f" },
])("[control:ai-topics-seen] $name keeps its form", ({ text }) => {
  expect(removeHiddenCharacters(text)).toBe(text);
});
