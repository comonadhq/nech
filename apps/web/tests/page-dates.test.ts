import { afterAll, describe, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { gitEnvironment } from "../../../tooling/git-environment";
import {
  DATES_FILE,
  pageWords,
  readRows,
  wordsDigest,
  writePageDates,
} from "../../../tooling/page-dates";
import type {
  Block,
  IsoDate,
  ReferenceEntry,
} from "../src/content/public-document";
import { SAMPLE_RECORD } from "./sample-record";

const TOOL = resolve(import.meta.dir, "../../../tooling/page-dates");
const TODAY = "2027-01-05";
const row = (path: string, updated: string, words: string) =>
  `  "${path}": { updated: "${updated}", words: "${words}" },`;
const A = "aaaaaaaaaaaaaaaa";
const B = "bbbbbbbbbbbbbbbb";
const C = "cccccccccccccccc";

const PUBLISHED = row("/terms", "2026-12-23", A);

const TEST_COMMITTER = [
  "-c",
  "user.name=Test",
  "-c",
  "user.email=test@example.com",
  "-c",
  "commit.gpgsign=false",
];

const folders: string[] = [];

afterAll(() => {
  for (const folder of folders)
    rmSync(folder, { recursive: true, force: true });
});

function temporaryFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), "page-dates-"));
  folders.push(folder);
  return folder;
}

function repositoryWith(
  dates: string,
  main: "holds the file" | "has no file yet" | "is missing",
) {
  const root = temporaryFolder();
  const file = join(root, DATES_FILE);
  const git = (...args: readonly string[]) => {
    const { success, stderr } = Bun.spawnSync(
      ["git", "-C", root, ...TEST_COMMITTER, ...args],
      { env: gitEnvironment() },
    );
    if (!success) throw new Error(stderr.toString());
  };
  const commit = () => {
    git("add", ".");
    git("commit", "--quiet", "--no-verify", "--allow-empty", "-m", "Save");
  };
  mkdirSync(dirname(file), { recursive: true });
  git("init", "--quiet");
  commit();
  writeFileSync(file, dates);
  commit();
  if (main !== "is missing")
    git(
      "update-ref",
      "refs/remotes/origin/main",
      main === "holds the file" ? "HEAD" : "HEAD~1",
    );
  return {
    root,
    commit,
    read: () => readFileSync(file, "utf8"),
    write: (lines: readonly string[]) => writeFileSync(file, lines.join("\n")),
    run: (words: string, today: IsoDate = TODAY) => {
      writePageDates({ root, words: new Map([["/terms", words]]), today });
      return readRows(readFileSync(file, "utf8"));
    },
  };
}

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
  test.each<[string, string, readonly string[], IsoDate]>([
    ["the words of main keep the date of main", A, [PUBLISHED], "2026-12-23"],
    ["new words get the date of today", B, [PUBLISHED], TODAY],
    [
      "a second run on another day keeps the date of the new words",
      B,
      [row("/terms", "2027-01-02", B)],
      "2027-01-02",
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
    const { write, run } = repositoryWith(PUBLISHED, "holds the file");
    write(file);
    expect(run(words)).toEqual([{ path: "/terms", updated, words }]);
  });

  test.each(["holds the file", "has no file yet"] as const)(
    "when main %s, new words get the date of the day, and an undo gives the first date back",
    (main) => {
      const { run } = repositoryWith(PUBLISHED, main);
      expect(run(B, "2027-01-05")).toEqual([
        { path: "/terms", updated: "2027-01-05", words: B },
      ]);
      expect(run(A, "2027-01-06")).toEqual([
        { path: "/terms", updated: "2026-12-23", words: A },
      ]);
    },
  );

  test.each([
    ["has no file yet", "2026-12-24"],
    ["holds the file", "2026-12-23"],
  ] as const)(
    "when main %s, a date that a person corrects reads %s after the next run",
    (main, updated) => {
      const { write, run } = repositoryWith(PUBLISHED, main);
      write([row("/terms", "2026-12-24", A)]);
      expect(run(A)).toEqual([{ path: "/terms", updated, words: A }]);
    },
  );

  test("[control:public-date-undo] an undo of a committed edit gives the date of main back", () => {
    const { run, commit } = repositoryWith(PUBLISHED, "holds the file");
    run(B, "2027-01-05");
    commit();
    expect(run(A, "2027-01-06")).toEqual([
      { path: "/terms", updated: "2026-12-23", words: A },
    ]);
  });

  test("a git variable of a rebase or a hook leads the tool to no other repository", () => {
    const other = repositoryWith(PUBLISHED, "holds the file");
    const { root, read } = repositoryWith(
      row("/terms", "2026-12-20", A),
      "holds the file",
    );
    const { stderr } = Bun.spawnSync(
      [
        process.execPath,
        "-e",
        `const { writePageDates } = await import(${JSON.stringify(TOOL)});
         writePageDates({ root: ${JSON.stringify(root)}, words: new Map([["/terms", "${A}"]]) });`,
      ],
      { env: { ...process.env, GIT_DIR: join(other.root, ".git") } },
    );
    expect(stderr.toString()).toBe("");
    expect(readRows(read())).toEqual([
      { path: "/terms", updated: "2026-12-20", words: A },
    ]);
  });

  test("with no main to compare, the run stops, names the fetch and leaves the file", () => {
    const { run, read } = repositoryWith(PUBLISHED, "is missing");
    expect(() => run(B)).toThrow(
      "git fetch origin main:refs/remotes/origin/main",
    );
    expect(read()).toBe(PUBLISHED);
  });

  test("when git cannot read the folder, the run gives the reason of git and names no fetch", () => {
    const root = temporaryFolder();
    mkdirSync(dirname(join(root, DATES_FILE)), { recursive: true });
    writeFileSync(join(root, DATES_FILE), PUBLISHED);
    expect(() =>
      writePageDates({ root, words: new Map([["/terms", A]]), today: TODAY }),
    ).toThrow(/^git cannot read .*not a git repository/s);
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
  ])(
    "[control:public-date-layout] %s moves no date",
    (_name, before, after) => {
      expect(digestOf(after)).toBe(digestOf(before));
    },
  );

  test.each(Object.entries(BLOCK_WITH))(
    "a new word in a %s block moves the date",
    (_kind, blockWith) => {
      expect(digestOf(blockWith("New"))).not.toBe(digestOf(blockWith("Old")));
    },
  );

  test("a record with a fault stops the run with the address of its page", () => {
    const document = { ...SAMPLE_RECORD, blocks: [prose("Fact [N2]")] };
    expect(() => pageWords("/docs/security", document)).toThrow(
      "/docs/security: No source has the mark N2",
    );
    expect(pageWords("/docs/security", SAMPLE_RECORD)).toBe(
      wordsDigest(SAMPLE_RECORD),
    );
  });

  test("[control:public-date-conflict] a run repairs a file with a merge conflict and moves no other date", () => {
    const published = readFileSync(
      new URL("../src/content/page-dates.generated.ts", import.meta.url),
      "utf8",
    );
    const { root, write, read } = repositoryWith(published, "holds the file");
    write(
      published
        .split("\n")
        .flatMap((line) =>
          line.includes(`"/terms": `)
            ? [
                "<<<<<<< HEAD",
                row("/terms", "2027-01-02", B),
                "=======",
                line,
                ">>>>>>> main",
              ]
            : [line],
        ),
    );
    writePageDates({ root, today: TODAY });
    expect(read()).toBe(published);
  });
});
