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

  test("only words count, so a layout or a link address moves no date", () => {
    const words = wordsDigest("## Fees\n\nThe service is [free](/terms) now.");
    expect(wordsDigest("Fees\nThe service is **free** now.")).toBe(words);
    expect(wordsDigest("## Fees\n\nThe service is not free now.")).not.toBe(
      words,
    );
  });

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
