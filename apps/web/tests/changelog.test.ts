import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import Changelog from "../src/app/changelog/page";
import type {
  ChangeDay,
  IsoDate,
  PublicDocument,
} from "../src/content/public-document";
import { publicDocument } from "../src/content/registry";
import { pageDates } from "../src/lib/public-page/dates";
import { MERGED_PULL_REQUESTS } from "./merged-pull-requests.generated";
import { pageText } from "./page-text";
import { serverHtml } from "./server-html";

const NOT_NOTICED_BY_A_USER = [
  50, 55, 61, 74, 75, 76, 79, 82, 84, 89, 91, 97, 114, 123, 126, 129, 139, 148,
  150, 151, 159, 165, 198, 210, 232, 233, 240, 242,
];

const DAYS: readonly ChangeDay[] = publicDocument("/changelog").blocks.flatMap(
  (block) => (block.kind === "changelog" ? block.days : []),
);
const CHANGES = DAYS.flatMap(({ date, changes }) =>
  changes.map((change) => ({ ...change, date })),
);
const DAY_ON_MAIN = new Map(
  MERGED_PULL_REQUESTS.map(({ number, merged }) => [number, merged]),
);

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

  test("each entry stands on the day when its pull request merged", () => {
    expect(
      CHANGES.flatMap(({ pullRequest, date }) => {
        const merged = DAY_ON_MAIN.get(pullRequest) ?? date;
        return merged === date
          ? []
          : [`#${pullRequest} merged on ${merged}. Move its entry to that day`];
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
      `Run docs:generate, or correct a number: ${[...open].join(", ")}`,
    ).toBeLessThanOrEqual(1);
  });

  test("each pull request on main has an entry or stands on the list of changes that a user does not notice", () => {
    const known = new Set([
      ...NOT_NOTICED_BY_A_USER,
      ...CHANGES.map(({ pullRequest }) => pullRequest),
    ]);
    expect(
      [...DAY_ON_MAIN.keys()].filter((number) => !known.has(number)),
      "Write an entry in changelog.ts, or add the number to NOT_NOTICED_BY_A_USER",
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
    const titles = new Set(
      MERGED_PULL_REQUESTS.map(({ title }) => plain(title)),
    );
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
