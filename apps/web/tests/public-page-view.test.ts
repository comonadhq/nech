import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import DocsLayout from "../src/app/docs/layout";
import Security from "../src/app/docs/security/page";
import PrivacyNotice from "../src/app/privacy/page";
import Terms from "../src/app/terms/page";
import {
  PublicPageBody,
  PublicPageView,
} from "../src/components/public-page-view";
import type { PublicDocument } from "../src/content/public-document";
import type { PublicPath } from "../src/content/public-paths";
import { PUBLIC_PATHS, publicDocument } from "../src/content/registry";
import { FRAME_IDS } from "../src/lib/public-page/ids";
import { publicPage, type PublicPage } from "../src/lib/public-page/page";
import { KEPT_HEADING_IDS } from "./kept-heading-ids";
import { readDocument } from "../src/lib/public-page/read";
import { pageText } from "./page-text";
import { SAMPLE_RECORD } from "./sample-record";
import { serverHtml } from "./server-html";

const MCP_NOTE = "/updates/remote-mcp-oauth-dcr-cimd";
const A2A_NOTE = "/updates/a2a-protocol-multi-provider-agents";
const LAST_NOTE = "/updates/needs-you-held-drafts-and-sourced-answers";
const OVERSIGHT_NOTE = "/updates/human-in-the-loop-agent-dms-approvals";

const viewHtml = (page: PublicPage) =>
  serverHtml(createElement(PublicPageView, page));

const KIT_ID = /^ui-sdk-_\w+_-trigger$/;

const partOf = (html: string, part: RegExp) => part.exec(html)?.[0] ?? "";

const textsOf = (html: string, item: RegExp) =>
  [...html.matchAll(item)].map(([, text = ""]) => pageText(text));

function frameOf(html: string) {
  const crumbs = partOf(html, /<nav aria-label="Breadcrumb">.*?<\/nav>/s);
  const facts = partOf(html, /<ul class="page-facts">.*?<\/ul>/s);
  const contents = partOf(html, /<nav [^>]*class="page-contents">.*?<\/nav>/s);
  return {
    crumbs: textsOf(crumbs, /<li>(.*?)<\/li>/gs),
    facts: textsOf(facts, /<li>(.*?)<\/li>/gs),
    contents: [...contents.matchAll(/href="([^"]+)"[^>]*>(.*?)<\/a>/gs)].map(
      ([, href, title = ""]) => [href, pageText(title)],
    ),
    next: pageText(partOf(html, /<nav [^>]*class="page-next">.*?<\/nav>/s)),
    closes: html.includes("Every agent. One line."),
  };
}

const titleStep = (html: string) => /<h1 data-step="(\w+)">/.exec(html)?.[1];

describe("[control:public-record-view] one record fills the frame", () => {
  test.each([
    {
      path: "/terms",
      page: createElement(Terms),
      crumbs: ["Home", "Terms of service"],
      closes: false,
    },
    {
      path: "/privacy",
      page: createElement(PrivacyNotice),
      crumbs: ["Home", "Privacy notice"],
      closes: false,
    },
    {
      path: "/docs/security",
      page: createElement(PublicPageView, {
        ...publicPage("/docs/security"),
        updated: "2026-12-23",
      }),
      crumbs: ["Home", "Docs", "Security"],
      closes: true,
    },
  ] as const)(
    "$path shows its place, its date and each published section in the contents list",
    async ({ path, page, crumbs, closes }) => {
      expect(frameOf(await serverHtml(page))).toEqual({
        crumbs: [...crumbs],
        facts: [
          path === "/docs/security"
            ? "Last updated: 23 December 2026"
            : "Last updated: 31 December 2026",
        ],
        contents: Object.entries(KEPT_HEADING_IDS[path]).map(([id, title]) => [
          `#${id}`,
          title,
        ]),
        next: "",
        closes,
      });
    },
  );

  test("the security page keeps the docs navigation and has one header and one footer", async () => {
    const html = await serverHtml(
      createElement(DocsLayout, null, createElement(Security)),
    );
    for (const part of [
      'data-testid="docs-subnav"',
      'aria-label="Main navigation"',
      "<footer",
      "<h1",
      'type="application/ld+json"',
    ])
      expect([part, html.split(part).length - 1]).toEqual([part, 1]);
  });

  test("the reader knows each id of the frame, so no part of a record can take one", async () => {
    const { label, title, metaTitle, description } = SAMPLE_RECORD;
    const pages = await Promise.all([
      viewHtml({
        ...publicPage(MCP_NOTE),
        document: {
          family: "post",
          published: "2026-12-23",
          topic: "Oversight",
          label,
          title,
          metaTitle,
          description,
          blocks: [],
        },
      }),
      serverHtml(
        createElement(
          DocsLayout,
          null,
          createElement(PublicPageView, {
            ...publicPage("/docs/mcp"),
            document: { ...publicDocument("/docs/mcp"), blocks: [] },
          }),
        ),
      ),
    ]);
    const ids = pages
      .flatMap((html) =>
        [...html.matchAll(/ id="([^"]+)"/g)].map(([, id = ""]) => id),
      )
      .filter((id) => !KIT_ID.test(id));
    expect(new Set(ids)).toEqual(new Set(FRAME_IDS));
  });

  test("a note shows both its days, its reading time, author and topic, starts with the short answer and leads to the next note", async () => {
    const html = await viewHtml({
      path: MCP_NOTE,
      document: SAMPLE_RECORD,
      updated: "2027-01-02",
    });
    const next = publicDocument(A2A_NOTE);
    expect(frameOf(html)).toEqual({
      crumbs: ["Home", "Updates", "Remote MCP server auth"],
      facts: [
        "Published: 23 December 2026",
        "Last updated: 2 January 2027",
        expect.stringMatching(/^\d+-minute read$/),
        "Alex Vakhitov, Founder",
        "Topic: Oversight",
      ],
      contents: [
        ["#short-answer", "Short answer"],
        ["#compare-the-nech-tool", "Compare the nech tool"],
        ["#facts", "Facts"],
        ["#pages", "Pages"],
        ["#steps", "Steps"],
        ["#22-december-2026", "22 December 2026"],
        ["#reference", "Reference"],
        ["#sources", "Sources"],
        ["#recipes", "Recipes"],
      ],
      next: `Next note ${next.title} ${next.summary}`,
      closes: true,
    });
    expect(html).toContain('<a href="/about">Alex Vakhitov</a>, Founder');
    const order = [
      "Short answer</strong>",
      'class="note-cord',
      "The text starts here.",
    ].map((part) => html.indexOf(part));
    expect(order).not.toContain(-1);
    expect(order).toEqual(order.toSorted((a, b) => a - b));
  });

  test("the last note leads to the first note", async () => {
    const { next } = frameOf(await viewHtml(publicPage(LAST_NOTE)));
    expect(next).toStartWith(
      `Next note ${publicDocument(OVERSIGHT_NOTE).title} `,
    );
  });

  test("a note with the words of its first day shows one date, and its reading time comes from those words", async () => {
    const document: PublicDocument = {
      ...SAMPLE_RECORD,
      blocks: [{ kind: "prose", markdown: "word ".repeat(650) }],
    };
    const html = await viewHtml({
      path: MCP_NOTE,
      document,
      updated: "2026-12-23",
    });
    expect(frameOf(html).facts.slice(0, 2)).toEqual([
      "Published: 23 December 2026",
      "3-minute read",
    ]);
  });

  test("the changelog shows its days in the date rail and has no second list of them", async () => {
    const html = await viewHtml({
      path: "/changelog",
      document: {
        ...publicDocument("/changelog"),
        blocks: SAMPLE_RECORD.blocks.filter(({ kind }) => kind === "changelog"),
      },
      updated: "2026-12-24",
    });
    expect(frameOf(html)).toEqual({
      crumbs: ["Home", "Changelog"],
      facts: ["Last change: 22 December 2026"],
      contents: [],
      next: "",
      closes: true,
    });
    expect(html).toContain('<h2 id="22-december-2026" class="release-date">');
    expect(html.match(/class="release-cord /g)).toHaveLength(1);
  });

  test.each<[PublicPath, string, readonly string[]]>([
    ["/terms", "display", ["Last updated: 2 January 2027"]],
    ["/docs/security", "long", ["Last updated: 2 January 2027"]],
    [
      "/compare/slack",
      "long",
      ["Last checked: 23 December 2026", "Last updated: 2 January 2027"],
    ],
    [
      "/docs/agents/claude",
      "long",
      [
        "Last updated: 2 January 2027",
        "Desktop apps",
        "Default: MCP",
        "OAuth 2.1 PKCE",
        "Supported transports: MCP",
      ],
    ],
  ])(
    "%s has a title in the %s size, its own date and the facts of its record",
    async (path, step, facts) => {
      const html = await viewHtml({
        ...publicPage(path),
        updated: "2027-01-02",
      });
      expect([titleStep(html), frameOf(html).facts]).toEqual([
        step,
        [...facts],
      ]);
    },
  );

  test("each page has a still cord picture, except the home page and the legal pages", async () => {
    const paths = PUBLIC_PATHS.filter((path) => path !== "/");
    const htmls = await Promise.all(
      paths.map((path) => viewHtml(publicPage(path))),
    );
    expect(
      paths.filter(
        (_path, index) => !htmls[index]?.includes("docs-strand-core"),
      ),
    ).toEqual(["/privacy", "/terms", "/dpa", "/subprocessors"]);
  });

  test("a note in the text has the space of a paragraph below it", async () => {
    const html = await serverHtml(
      createElement(
        PublicPageBody,
        readDocument({
          ...SAMPLE_RECORD,
          blocks: [{ kind: "prose", markdown: "> Keep the token private." }],
        }),
      ),
    );
    expect(html).toContain(
      '<blockquote class="docs-note"><p>Keep the token private.</p></blockquote>',
    );
  });

  test("the security page opens with its summary", async () => {
    const html = await viewHtml(publicPage("/docs/security"));
    expect(pageText(partOf(html, /<p class="docs-lead">.*?<\/p>/s))).toBe(
      "See where each service processes workspace data.",
    );
  });

  test("a command in the lead is code, as it is in the Markdown", async () => {
    const html = await viewHtml(publicPage("/docs/cli"));
    expect(partOf(html, /<p class="docs-lead">.*?<\/p>/s)).toContain(
      "<code>nech --help</code>",
    );
  });

  test.each([
    [
      "two paragraphs keeps them apart",
      "- One is here.\n\n  Two is here.",
      "<li><p>One is here.</p><p>Two is here.</p></li>",
    ],
    [
      "one text and a list keeps the text bare",
      "- One is here.\n  - Two is here.",
      '<li>One is here.<ul class="docs-list list-disc"><li>Two is here.</li></ul></li>',
    ],
  ])("a list item with %s", async (_name, markdown, item) => {
    const html = await serverHtml(
      createElement(
        PublicPageBody,
        readDocument({
          ...SAMPLE_RECORD,
          blocks: [{ kind: "prose", markdown }],
        }),
      ),
    );
    expect(html).toContain(`<ul class="docs-list list-disc">${item}</ul>`);
  });

  test.each<[string, readonly PublicPath[], number, boolean]>([
    ["only guides", ["/docs/agents/claude", "/docs/agents/codex"], 2, false],
    ["guides and notes", ["/docs/agents/claude", MCP_NOTE], 0, true],
  ])(
    "a list of %s gives each row the same columns",
    async (_name, paths, tiles, isPlain) => {
      const html = await serverHtml(
        createElement(
          PublicPageBody,
          readDocument({
            ...SAMPLE_RECORD,
            blocks: [{ kind: "pages", look: "rows", paths }],
          }),
        ),
      );
      const list = partOf(html, /<ul class="docs-directory.*?<\/ul>/s);
      expect([
        list.match(/class="docs-tile /g)?.length ?? 0,
        list.includes("docs-directory-plain"),
      ]).toEqual([tiles, isPlain]);
    },
  );

  test("a tool with its schema on the page has the id that a link to it uses", async () => {
    const html = await serverHtml(
      createElement(
        PublicPageBody,
        readDocument({
          ...SAMPLE_RECORD,
          blocks: [
            {
              kind: "reference",
              markdown: "index",
              entries: [
                {
                  id: "ask_agent",
                  name: "ask_agent",
                  access: "knowledge:write",
                  summary: "Ask one question.",
                  schema: { kind: "inline", value: {}, leftToOpenApi: [] },
                },
              ],
            },
          ],
        }),
      ),
    );
    expect(html.match(/ id="ask_agent"/g)).toHaveLength(1);
  });
});
