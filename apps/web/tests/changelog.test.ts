import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createElement } from "react";
import { mergedPullRequests } from "../../../tooling/merged-pull-requests";
import Changelog from "../src/app/changelog/page";
import { CHANGES as ENTRIES } from "../src/content/changelog";
import type {
  ChangeDay,
  IsoDate,
  PublicDocument,
} from "../src/content/public-document";
import { publicDocument } from "../src/content/registry";
import { pageDates } from "../src/lib/public-page/dates";
import { CHANGES_WITHOUT_ENTRY } from "./changes-without-entry";
import { pageText } from "./page-text";
import { serverHtml } from "./server-html";

const DAYS: readonly ChangeDay[] = publicDocument("/changelog").blocks.flatMap(
  (block) => (block.kind === "changelog" ? block.days : []),
);
const CHANGES = DAYS.flatMap(({ date, changes }) =>
  changes.map((change) => ({ ...change, date })),
);
const { GITHUB_EVENT_NAME, GITHUB_REF = "" } = process.env;
const MERGED = mergedPullRequests(
  GITHUB_EVENT_NAME === "merge_group" ? "HEAD" : "origin/main",
);
const DAY_ON_MAIN = new Map(
  MERGED.map(({ number, merged }) => [number, merged]),
);
const OWN_NUMBERS = [...GITHUB_REF.matchAll(/^refs\/pull\/(\d+)\//g)].map(
  ([, number]) => Number(number),
);

const DAY_MS = 86_400_000;
const isNear = (date: string, other: string) =>
  Math.abs(Date.parse(date) - Date.parse(other)) <= DAY_MS;

const SENTENCE_END = /[.?!](?=\s|$)/g;
const COMMIT_PREFIX = /^\w+(?:\([^)]*\))?: /;

const plain = (title: string) =>
  title.replace(COMMIT_PREFIX, "").trim().toLowerCase();

describe("[control:public-changelog] the changelog for people who use Nech", () => {
  test("the days start with the newest and end with 20 December 2026", () => {
    const dates = DAYS.map(({ date }) => date);
    expect(dates).toEqual([...new Set(dates)].sort().reverse());
    expect(dates.at(-1)).toBe("2026-12-20");
  });

  test("the entries and the changes without one stand in the order of their names", () => {
    const ids = ENTRIES.map(({ id }) => id);
    expect(ids).toEqual(ids.toSorted());
    const names = Object.keys(CHANGES_WITHOUT_ENTRY);
    expect(names).toEqual(names.toSorted());
  });

  test("[control:changelog-no-conflict] two branches that each add an entry join without a conflict", async () => {
    const path = join(import.meta.dir, "../src/content/changelog.ts");
    const base = await Bun.file(path).text();
    const folder = mkdtempSync(join(tmpdir(), "changelog-"));
    const withEntry = async (name: string, before: string) => {
      const file = join(folder, name);
      const entry = `  {\n    id: "${before}-${name}",\n    date: "2027-01-01",\n    label: "New",\n    title: "One",\n    text: "Two.",\n    pullRequest: 1,\n  },\n`;
      const place = base.indexOf(`  {\n    id: "${before}"`);
      expect(place).toBeGreaterThan(0);
      await Bun.write(file, base.slice(0, place) + entry + base.slice(place));
      return file;
    };
    const [first, , third] = ENTRIES.map(({ id }) => id);
    const ours = await withEntry("ours", first ?? "");
    const theirs = await withEntry("theirs", third ?? "");
    const { exitCode, stdout } = Bun.spawnSync([
      "git",
      "merge-file",
      "--stdout",
      ours,
      path,
      theirs,
    ]);
    rmSync(folder, { recursive: true });
    expect(exitCode).toBe(0);
    expect(stdout.toString().match(/^ {4}id: /gm)).toHaveLength(
      ENTRIES.length + 2,
    );
  });

  test("a day shows the newest pull request first", () => {
    for (const { changes } of DAYS) {
      const numbers = changes.map(({ pullRequest }) => pullRequest);
      expect(numbers).toEqual(numbers.toSorted((a, b) => b - a));
    }
  });

  test("each entry stands at most one day beside the merge of its pull request", () => {
    const today = OWN_NUMBERS.map(
      (number) => [number, new Date().toISOString().slice(0, 10)] as const,
    );
    const days = new Map([...today, ...DAY_ON_MAIN]);
    expect(
      CHANGES.flatMap(({ pullRequest, date }) => {
        const merged = days.get(pullRequest) ?? date;
        return isNear(merged, date)
          ? []
          : [
              `#${pullRequest} belongs to ${merged}. Move its entry to that day`,
            ];
      }),
    ).toEqual([]);
  });

  test("only the pull request that adds an entry is not on main yet", () => {
    const open = new Set(
      CHANGES.map(({ pullRequest }) => pullRequest).filter(
        (number) => !DAY_ON_MAIN.has(number),
      ),
    );
    expect(
      open.size,
      `Fetch origin/main, or correct a number: ${[...open].join(", ")}`,
    ).toBeLessThanOrEqual(1);
  });

  test("each pull request on main and the one of this run have an entry, or stand on the list of changes without one", () => {
    const known = new Set([
      ...Object.values(CHANGES_WITHOUT_ENTRY),
      ...CHANGES.map(({ pullRequest }) => pullRequest),
    ]);
    expect(
      [...DAY_ON_MAIN.keys(), ...OWN_NUMBERS].filter(
        (number) => !known.has(number),
      ),
      "Write an entry in changelog.ts, or add the number to changes-without-entry.ts",
    ).toEqual([]);
  });

  test("each entry has its own address and shows its pull request one time", async () => {
    const html = await serverHtml(createElement(Changelog));
    const entries = [
      ...html.matchAll(/<article id="([^"]+)"[^>]*>(.*?)<\/article>/gs),
    ].map(([, id, entry = ""]) => ({
      id,
      links: [...entry.matchAll(/href="([^"]+)"/g)]
        .map(([, href = ""]) => href)
        .filter((href) => !href.startsWith("/")),
      numbers: pageText(entry).match(/#\d+/g),
    }));
    expect(entries).toEqual(
      CHANGES.map(({ id, pullRequest }) => ({
        id,
        links: [
          `#${id}`,
          `https://github.com/comonadhq/nech/pull/${pullRequest}`,
        ],
        numbers: [`#${pullRequest}`],
      })),
    );
    expect(new Set(CHANGES.map(({ id }) => id)).size).toBe(CHANGES.length);
  });

  test("no title is the title of a pull request", () => {
    const titles = new Set(MERGED.map(({ title }) => plain(title)));
    expect(CHANGES.filter(({ title }) => titles.has(plain(title)))).toEqual([]);
  });

  test("each entry has one or two sentences and two points at most", () => {
    const long = CHANGES.filter(({ text, points = [] }) => {
      const sentences = text.match(SENTENCE_END)?.length ?? 0;
      return sentences < 1 || sentences > 2 || points.length > 2;
    });
    expect(long).toEqual([]);
  });

  test("the date line names the day of the newest entry, also after a later edit of an old one", () => {
    const dayOf = (date: IsoDate): ChangeDay => ({ date, changes: [] });
    const document: PublicDocument = {
      ...publicDocument("/changelog"),
      blocks: [
        {
          kind: "changelog",
          days: [dayOf("2026-12-24"), dayOf("2026-12-20")],
        },
      ],
    };
    expect(pageDates(document, "2027-01-02")).toEqual([
      { label: "Last change", date: "2026-12-24" },
    ]);
  });
});
