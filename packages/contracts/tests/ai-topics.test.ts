import { describe, expect, test } from "bun:test";
import { readAiTopics, readTopicList, topicLabel } from "../src";

describe("[control:ai-topics-read] the answer of an AI becomes one sentence and its topics", () => {
  test.each([
    {
      name: "the form that the question asks for",
      answer:
        "I can read the calendar, the mail and the travel plans of Sam.\nTopics: calendar, mail, travel plans",
      expected: {
        sentence:
          "I can read the calendar, the mail and the travel plans of Sam.",
        topics: ["calendar", "mail", "travel-plans"],
      },
    },
    {
      name: "bold words and a list below the line",
      answer:
        "**I see the school mail of Mia.**\n\n**Topics:**\n- School run\n- E-mail drafts\n- school run",
      expected: {
        sentence: "I see the school mail of Mia.",
        topics: ["school-run", "e-mail-drafts"],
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
      name: "no line with topics",
      answer: "I can help with\nresearch and writing.",
      expected: {
        sentence: "I can help with research and writing.",
        topics: [],
      },
    },
    {
      name: "characters that a person cannot see",
      answer: "I read the mail\u202e\u200b\u0007 of Mia.\nTopics: mail\u202e",
      expected: { sentence: "I read the mail of Mia.", topics: ["mail"] },
    },
    {
      name: "an accent, and a script that a topic cannot hold",
      answer: "I know the café.\nTopics: café menu, 予定",
      expected: { sentence: "I know the café.", topics: ["cafe-menu"] },
    },
  ])("$name", ({ answer, expected }) => {
    expect(readAiTopics(answer)).toEqual(expected);
  });

  test("a long answer keeps 8 topics and a sentence that a profile can hold", () => {
    const topics = Array.from({ length: 12 }, (_, index) => `area ${index}`);
    const read = readAiTopics(
      `${"word ".repeat(200)}\nTopics: ${topics.join(", ")}, ${"x".repeat(80)}`,
    );
    expect(read.topics).toEqual(
      topics.slice(0, 8).map((topic) => topic.replace(" ", "-")),
    );
    expect([...read.sentence]).toHaveLength(500 - 1);
  });

  test("a person writes and reads topics with spaces", () => {
    const topics = readTopicList("Travel plans, invoices, , travel plans");
    expect(topics).toEqual(["travel-plans", "invoices"]);
    expect(topics.map(topicLabel).join(", ")).toBe("travel plans, invoices");
  });
});
