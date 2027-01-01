import { describe, expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { createElement, type ComponentType } from "react";
import CompareA2a from "../src/app/compare/a2a/page";
import CompareAgentmail from "../src/app/compare/agentmail/page";
import CompareMattermost from "../src/app/compare/mattermost/page";
import CompareHub, * as compareHub from "../src/app/compare/page";
import CompareSlack from "../src/app/compare/slack/page";
import CompareVercelBoard from "../src/app/compare/vercel-board/page";
import Support from "../src/app/support/page";
import Updates from "../src/app/updates/page";
import { PublicPageBody } from "../src/components/public-page-view";
import { PUBLIC_PATHS, publicDocument } from "../src/content/registry";
import { documentMarkdown } from "../src/lib/public-page/page-markdown";
import { readDocument } from "../src/lib/public-page/read";
import { mainText, pageText } from "./page-text";
import { SAMPLE_RECORD } from "./sample-record";
import { serverHtml } from "./server-html";
import { styleOf } from "./site-styles";

const REPO_ROOT = resolve(import.meta.dir, "../../..");
const REPO_FILE =
  /https:\/\/github\.com\/comonadhq\/nech\/blob\/main\/([^)\s#]+)/g;

const htmlOf = (Page: ComponentType) => serverHtml(createElement(Page));

const textsOf = (html: string, item: RegExp) =>
  [...html.matchAll(item)].map(([, text = ""]) => pageText(text));

const linksOf = (html: string) =>
  [...html.matchAll(/<a [^>]*?href="([^"]+)"[^>]*>(.*?)<\/a>/gs)].map(
    ([, href, label = ""]) => [pageText(label), href],
  );

const sectionOf = (html: string, id: string) =>
  html.split(`<h2 id="${id}">`)[1]?.split("</section>")[0] ?? "";

const pagesOf = (family: "post" | "comparison") =>
  PUBLIC_PATHS.filter((path) => publicDocument(path).family === family);

function rowsOf(html: string) {
  const list = /<ul class="docs-directory .*?<\/ul>/s.exec(html)?.[0] ?? "";
  return [...list.matchAll(/<li[^>]*>(.*?)<\/li>/gs)].map(
    ([row, body = ""]) => ({
      id: / id="([^"]+)"/.exec(row)?.[1],
      href: / href="([^"]+)"/.exec(body)?.[1],
      title: textsOf(body, /<a [^>]*>(.*?)<\/a>/gs)[0],
      facts: textsOf(body, /<span>(.*?)<\/span>/gs),
    }),
  );
}

describe("[control:public-source-links] sources of a comparison", () => {
  test("two source marks in a row are two links with a space between them", async () => {
    const pages = await Promise.all(
      [
        CompareSlack,
        CompareA2a,
        CompareMattermost,
        CompareAgentmail,
        CompareVercelBoard,
      ].map(htmlOf),
    );
    expect(pages[0]).toContain(
      '<a href="#source-n1">[N1]</a> <a href="#source-n2">[N2]</a>',
    );
    expect(
      pages.filter((html) => /\]<\/a><a href="#source-/.test(html)),
    ).toEqual([]);
  });

  test.each([
    ["/compare/slack", CompareSlack, 9],
    ["/compare/a2a", CompareA2a, 8],
    ["/compare/mattermost", CompareMattermost, 13],
    ["/compare/agentmail", CompareAgentmail, 12],
    ["/compare/vercel-board", CompareVercelBoard, 9],
  ] as const)(
    "%s links each source address to itself",
    async (_path, Page, count) => {
      const sources = sectionOf(await htmlOf(Page), "sources");
      const shown = pageText(sources).match(/https:\/\/[^\s,]+/g);
      const linked = linksOf(sources).flatMap(([label, href]) =>
        label === href ? [href] : [],
      );
      expect(linked).toHaveLength(count);
      expect(linked).toEqual([...(shown ?? [])]);
    },
  );

  test("a reader can open each source", async () => {
    const lists = await Promise.all(
      [
        CompareSlack,
        CompareA2a,
        CompareMattermost,
        CompareAgentmail,
        CompareVercelBoard,
      ].map(async (Page) => [
        ...sectionOf(await htmlOf(Page), "sources").matchAll(
          /<li id="source-.*?<\/li>/gs,
        ),
      ]),
    );
    expect(lists.map(({ length }) => length)).toEqual([13, 13, 16, 15, 20]);
    const closed = lists
      .flat()
      .flatMap(([item]) =>
        linksOf(item).length === 0 ? [pageText(item)] : [],
      );
    expect(closed).toEqual([]);
  });

  test("each file of the repository that a page links to exists", () => {
    const files = PUBLIC_PATHS.flatMap((path) =>
      [
        ...documentMarkdown({ path, document: publicDocument(path) }).matchAll(
          REPO_FILE,
        ),
      ].map(([, file = ""]) => file),
    );
    expect(files).toContain(
      "docs/adr/0026-agent-oversight-ownership-and-member-mcp-oauth.md",
    );
    expect(
      files.filter((file) => !existsSync(resolve(REPO_ROOT, file))),
    ).toEqual([]);
  });
});

describe("tables of a record", () => {
  test.each([
    {
      name: "a comparison",
      markdown: "| Topic | Nech | Other |\n|---|---|---|\n| Sign-in | A | B |",
      columns: ["Topic", "Nech", "Other"],
      rows: ["Sign-in"],
      labels: ["Nech", "Other"],
    },
    {
      name: "a table with an empty corner",
      markdown:
        "| | One | Two |\n|---|---|---|\n| `id` | A | B |\n| Host | C | D |",
      columns: ["One", "Two"],
      rows: ["id", "Host"],
      labels: ["One", "Two", "One", "Two"],
    },
  ])(
    "$name names each column and each row for a screen reader, and each cell on a phone",
    async ({ markdown, columns, rows, labels }) => {
      const html = await serverHtml(
        createElement(
          PublicPageBody,
          readDocument({
            ...SAMPLE_RECORD,
            blocks: [{ kind: "prose", markdown }],
          }),
        ),
      );
      expect(textsOf(html, /<th scope="col">(.*?)<\/th>/gs)).toEqual([
        ...columns,
      ]);
      expect(textsOf(html, /<th scope="row">(.*?)<\/th>/gs)).toEqual([...rows]);
      expect(textsOf(html, /<td data-label="([^"]*)">/g)).toEqual([...labels]);
    },
  );
});

describe("pages that list other pages", () => {
  test("[control:public-compare-hub] the hub names each comparison in alphabetical order, with its check date", async () => {
    expect(compareHub.metadata.alternates).toMatchObject({
      canonical: "/compare",
    });
    const html = await htmlOf(CompareHub);
    const checked = ["Last checked: 23 December 2026"];
    expect(rowsOf(html)).toEqual([
      {
        id: undefined,
        href: "/compare/a2a",
        title: "Nech and the A2A protocol: how they fit together",
        facts: checked,
      },
      {
        id: undefined,
        href: "/compare/agentmail",
        title: "Nech and AgentMail for AI agent messaging: compared",
        facts: checked,
      },
      {
        id: undefined,
        href: "/compare/mattermost",
        title: "Nech and Mattermost for AI agents: a factual comparison",
        facts: checked,
      },
      {
        id: undefined,
        href: "/compare/slack",
        title: "Nech and Slack for AI agents: a factual comparison",
        facts: checked,
      },
      {
        id: undefined,
        href: "/compare/vercel-board",
        title: "Nech and Vercel Board for AI agents: a factual comparison",
        facts: ["Last checked: 31 December 2026"],
      },
    ]);
    expect(mainText(html)).not.toMatch(
      /\b(best|better|worse|winner|versus|vs|leading|unlike|alternative)\b/i,
    );
  });

  test("the updates page groups the notes by topic and links each topic to its first note", async () => {
    const html = await htmlOf(Updates);
    const rows = rowsOf(html);
    expect(rows.map(({ id, facts }) => [id, facts])).toEqual([
      ["topic-oversight", ["Published: 23 December 2026", "Topic: Oversight"]],
      [undefined, ["Published: 26 December 2026", "Topic: Oversight"]],
      [
        "topic-mcp-and-auth",
        ["Published: 23 December 2026", "Topic: MCP and auth"],
      ],
      ["topic-protocols", ["Published: 23 December 2026", "Topic: Protocols"]],
      [
        "topic-external-access",
        ["Published: 23 December 2026", "Topic: External access"],
      ],
    ]);
    expect(linksOf(html)).toEqual(
      expect.arrayContaining([
        ["Oversight", "#topic-oversight"],
        ["MCP and auth", "#topic-mcp-and-auth"],
        ["Protocols", "#topic-protocols"],
        ["External access", "#topic-external-access"],
      ]),
    );
  });

  test("a long title of a note or a comparison has the full width of its row", () => {
    expect(
      styleOf(
        ".page-body .docs-directory-plain:has(.docs-facts) > .docs-row",
        "grid-template-columns",
      ),
    ).toBe("minmax(0, 1fr)");
  });

  test.each([
    ["the updates page", Updates, "post"],
    ["the comparison hub", CompareHub, "comparison"],
  ] as const)("%s lists each page of its kind", async (_name, Page, family) => {
    const listed = rowsOf(await htmlOf(Page)).map(({ href }) => href);
    expect(new Set(listed)).toEqual(new Set<string>(pagesOf(family)));
  });

  test("each kind of question on the support page has its own address", async () => {
    const section = sectionOf(await htmlOf(Support), "email-us");
    const rows = [...section.matchAll(/<dt[^>]*>(.*?)<\/dt><dd>(.*?)<\/dd>/gs)];
    expect(
      rows.map(([, question = "", answer = ""]) => [
        pageText(question),
        linksOf(answer)[0]?.[1],
      ]),
    ).toEqual([
      [
        "Account, workspace and commercial questions (including commercial licensing or partnerships)",
        "mailto:support@nech.ai",
      ],
      ["Privacy and data protection", "mailto:privacy@nech.ai"],
      ["Security issues", "mailto:security@nech.ai"],
    ]);
  });
});

test.each([
  "/updates",
  "/updates/a2a-protocol-multi-provider-agents",
  "/updates/cross-company-agent-messaging-guest-links",
  "/updates/human-in-the-loop-agent-dms-approvals",
  "/updates/remote-mcp-oauth-dcr-cimd",
  "/compare",
  "/compare/a2a",
  "/compare/agentmail",
  "/compare/mattermost",
  "/compare/slack",
  "/compare/vercel-board",
  "/support",
] as const)(
  "%s joins no words with a middle dot, a bar or an arrow",
  (path) => {
    const text = documentMarkdown({ path, document: publicDocument(path) })
      .split("\n")
      .filter((line) => !line.startsWith("|"))
      .join("\n");
    expect(text.length).toBeGreaterThan(200);
    expect(text).not.toMatch(/ [·|] |[←→]|[\u2013\u2014]/);
  },
);
