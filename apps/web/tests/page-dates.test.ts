import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  nextDates,
  readRows,
  wordsDigest,
  writePageDates,
  type MainRows,
} from "../../../tooling/page-dates";

import type { Block, ReferenceEntry } from "../src/content/public-document";
import { SAMPLE_RECORD } from "./sample-record";

const TODAY = "2027-01-05";
const row = (path: string, updated: string, words: string) =>
  `  "${path}": { updated: "${updated}", words: "${words}" },`;
const A = "aaaaaaaaaaaaaaaa";
const B = "bbbbbbbbbbbbbbbb";
const C = "cccccccccccccccc";

const main: MainRows = {
  kind: "rows",
  rows: readRows(row("/terms", "2026-12-23", A)),
};

const dateOf = (
  words: string,
  file: readonly string[],
  published: MainRows = main,
) =>
  nextDates({
    words: new Map([["/terms", words]]),
    main: published,
    file: readRows(file.join("\n")),
    today: TODAY,
  }).get("/terms");

const entryWith = (summary: string): ReferenceEntry => ({
  id: "ask_agent",
  name: "ask_agent",
  access: "knowledge:write",
  summary,
  schema: { kind: "inline", value: { type: "object" }, leftToOpenApi: [] },
});

const BLOCK_WITH = {
  prose: (word) => ({ kind: "prose", markdown: `> - ${word}` }),
  code: (word) => ({
    kind: "code",
    label: "Run it",
    language: "bash",
    code: word,
  }),
  rows: (word) => ({
    kind: "rows",
    rows: [{ term: "Term", detail: "Detail", facts: [word] }],
  }),
  pages: (word) => ({
    kind: "pages",
    look: "rows",
    paths: [word === "New" ? "/docs/security" : "/docs/mcp"],
  }),
  steps: (word) => ({
    kind: "steps",
    agent: "claude",
    steps: [{ title: "Add Nech", body: word }],
  }),
  sources: (word) => ({
    kind: "sources",
    sources: [{ mark: "N1", text: word }],
  }),
  changelog: (word) => ({
    kind: "changelog",
    days: [
      {
        date: "2026-12-22",
        changes: [
          {
            id: "rename",
            label: "New",
            title: "Rename a workspace",
            text: "Open the settings.",
            points: [word],
            pullRequest: 60,
          },
        ],
      },
    ],
  }),
  reference: (word) => ({
    kind: "reference",
    markdown: "index",
    entries: [entryWith(word)],
  }),
} satisfies Record<Exclude<Block["kind"], "recipes">, (word: string) => Block>;

describe("[control:public-page-dates] the date of a page", () => {
  test.each([
    [
      "the words of main keep the date of main",
      A,
      [row("/terms", "2026-12-23", A)],
      "2026-12-23",
    ],
    [
      "new words get the date of today",
      B,
      [row("/terms", "2026-12-23", A)],
      TODAY,
    ],
    [
      "a second run on another day keeps the date of the new words",
      B,
      [row("/terms", "2027-01-02", B)],
      "2027-01-02",
    ],
    [
      "an edit that somebody undoes gets the date of main back",
      A,
      [row("/terms", "2027-01-02", B)],
      "2026-12-23",
    ],
    [
      "a merge conflict in the file keeps the date of the words",
      B,
      [
        "<<<<<<< HEAD",
        row("/terms", "2027-01-02", B),
        "=======",
        row("/terms", "2027-01-03", C),
        ">>>>>>> main",
      ],
      "2027-01-02",
    ],
    ["a lost row of the file keeps the date of main", A, [], "2026-12-23"],
  ])("%s", (_name, words, file, updated) => {
    const found = dateOf(words, file);
    expect([found?.updated, found?.words]).toEqual([updated, words]);
  });

  test("with no main to compare, the rows of the file decide", () => {
    const file = [row("/terms", "2026-12-23", A)];
    const noMain = { kind: "no ref" } as const;
    expect(dateOf(A, file, noMain)?.updated).toBe("2026-12-23");
    expect(dateOf(B, file, noMain)?.updated).toBe(TODAY);
  });

  test("the first run keeps the date that each page has on main", () => {
    const file = [row("/terms", "2026-12-23", A)];
    const firstRun = { kind: "first run" } as const;
    expect(dateOf(B, file, firstRun)?.updated).toBe("2026-12-23");
    expect(dateOf(B, [], firstRun)?.updated).toBe(TODAY);
  });

  const digestOf = (...blocks: readonly Block[]) =>
    wordsDigest({ ...SAMPLE_RECORD, blocks });
  const prose = (markdown: string): Block => ({ kind: "prose", markdown });
  const code = (language: "bash" | "text"): Block => ({
    kind: "code",
    label: "Say who you are",
    language,
    code: "nech whoami",
  });
  const reference = (markdown: "index" | "full"): Block => ({
    kind: "reference",
    markdown,
    entries: [entryWith("Ask one question.")],
  });

  test.each([
    [
      "a heading mark or a bold word",
      prose("## Fees\n\nIt is free."),
      prose("### Fees\n\nIt is **free**."),
    ],
    [
      "numbers in place of bullets",
      prose("- One\n- Two"),
      prose("1. One\n2. Two"),
    ],
    [
      "the address of a link",
      prose("Read [the terms](/terms)."),
      prose("Read [the terms](https://example.com/a_(b)_c)."),
    ],
    ["the language of code", code("text"), code("bash")],
    [
      "the form of a reference in the Markdown",
      reference("index"),
      reference("full"),
    ],
  ])("%s moves no date", (_name, before, after) => {
    expect(digestOf(after)).toBe(digestOf(before));
  });

  test.each(Object.entries(BLOCK_WITH))(
    "a new word in a %s block moves the date",
    (_kind, blockWith) => {
      expect(digestOf(blockWith("New"))).not.toBe(digestOf(blockWith("Old")));
    },
  );

  test("a run repairs a file with a merge conflict and moves no other date", () => {
    const path = join(mkdtempSync(join(tmpdir(), "page-dates-")), "dates.ts");
    const published = readFileSync(
      new URL("../src/content/page-dates.generated.ts", import.meta.url),
      "utf8",
    );
    const terms = `"/terms": `;
    writeFileSync(
      path,
      published
        .split("\n")
        .flatMap((line) =>
          line.includes(terms)
            ? [
                "<<<<<<< HEAD",
                row("/terms", "2027-01-02", B),
                "=======",
                line,
                ">>>>>>> main",
              ]
            : [line],
        )
        .join("\n"),
    );
    writePageDates({ path, main: { kind: "no ref" }, today: TODAY });
    expect(readFileSync(path, "utf8")).toBe(published);
  });
});
