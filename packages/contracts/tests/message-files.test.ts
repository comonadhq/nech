import { expect, test } from "bun:test";
import {
  nameMessageFiles,
  summarizeAgentReport,
  toPlainMessagePreview,
} from "../src";

const BOB = "00000000-0000-4000-8000-000000000002";
const file = (filename: string) => ({ type: "artefact_ref", filename });
const text = (value: string) => ({ type: "text", text: value });
const preview = (blocks: readonly unknown[], maxCodePoints = 160) =>
  toPlainMessagePreview({
    blocks,
    mentions: [{ participantId: BOB, displayName: "Bob", handle: "bob" }],
    maxCodePoints,
  });

test("[control:message-files-preview] a message without a text shows the name of its one file, or how many files it has", () => {
  expect(preview([file("offer.pdf")])).toBe("offer.pdf");
  expect(preview([text(" \n"), file("offer.pdf")])).toBe("offer.pdf");
  expect(preview([file("offer.pdf"), file("plan.pdf")])).toBe("2 files");
  expect(preview([text("Look"), file("offer.pdf")])).toBe("Look");
  expect(preview([{ type: "redacted" }, file("offer.pdf")])).toBe(
    "Message content redacted.",
  );
  expect(preview([{ type: "request_ref", requestId: BOB }])).toBe("");
  expect(preview([])).toBe("");
});

test("[control:message-files-literal-name] the name of a file is no Markdown, no mention and no hidden character", () => {
  for (const name of [
    "[DONE] **offer** _v2_.pdf",
    `@[nech:p:${BOB}].png`,
    "[bad](javascript:alert(1)).txt",
    "# plan `x`.md",
  ])
    expect(preview([file(name)])).toBe(name);
  expect(preview([file("fdp.\u202Etxt\u0007  a\nb.pdf")])).toBe(
    "fdp.txt a b.pdf",
  );
  expect(preview([file("a-long-name.pdf")], 7)).toBe("a-long…");
});

test("[control:message-files-title] a task and a next step without words take the name of the file", () => {
  expect(summarizeAgentReport({ blocks: [file("offer.pdf")] })).toEqual({
    tag: null,
    stepName: null,
    title: "offer.pdf",
    nextAction: null,
    pullRequest: null,
  });
  expect(
    summarizeAgentReport({ blocks: [text("[DONE]"), file("offer.pdf")] }).title,
  ).toBe("offer.pdf");
  expect(summarizeAgentReport({ blocks: [text("[DONE]")] }).title).toBe(
    "Task without a title",
  );
  expect(nameMessageFiles([text("[DONE]")])).toBe("");
});
