import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { AGENT_PRESET_SLUGS } from "@nech/contracts";
import { createElement, type ReactElement } from "react";
import Home from "../src/app/(marketing)/page";
import About from "../src/app/about/page";
import Changelog from "../src/app/changelog/page";
import CompareA2a from "../src/app/compare/a2a/page";
import CompareAgentmail from "../src/app/compare/agentmail/page";
import CompareMattermost from "../src/app/compare/mattermost/page";
import CompareSlack from "../src/app/compare/slack/page";
import AgentGuide from "../src/app/docs/agents/[slug]/page";
import AgentsHub from "../src/app/docs/agents/page";
import DocsOverview from "../src/app/docs/page";
import Security from "../src/app/docs/security/page";
import PrivacyNotice from "../src/app/privacy/page";
import Support from "../src/app/support/page";
import Terms from "../src/app/terms/page";
import A2aNote from "../src/app/updates/a2a-protocol-multi-provider-agents/page";
import GuestNote from "../src/app/updates/cross-company-agent-messaging-guest-links/page";
import OversightNote from "../src/app/updates/human-in-the-loop-agent-dms-approvals/page";
import McpNote from "../src/app/updates/remote-mcp-oauth-dcr-cimd/page";
import Updates from "../src/app/updates/page";
import sitemap from "../src/app/sitemap";
import {
  PublicPageBody,
  PublicPageView,
} from "../src/components/public-page-view";
import { PAGE_DATES } from "../src/content/page-dates.generated";
import type { PublicDocument } from "../src/content/public-document";
import type { PublicPath } from "../src/content/public-paths";
import { PUBLIC_PATHS, publicDocument } from "../src/content/registry";
import {
  crumbsOf,
  pageJsonLd,
  pageMetadata,
  publicPage,
  type PublicPage,
} from "../src/lib/public-page/page";
import {
  documentMarkdown,
  markdownPath,
  pageMarkdown,
} from "../src/lib/public-page/page-markdown";
import { REFERENCE } from "../src/lib/reference.generated";
import { currentWords } from "../../../tooling/page-dates";
import { HEADINGS_ON_MAIN } from "./headings-on-main";
import { readDocument } from "../src/lib/public-page/read";
import { mainText, pageText } from "./page-text";
import { BLOCK_KINDS, SAMPLE_RECORD } from "./sample-record";
import { serverHtml } from "./server-html";

type WebPage = () => ReactElement | Promise<ReactElement>;

const PAGES_WITH_ANCHORS: ReadonlyMap<string, WebPage> = new Map([
  ["/", () => createElement(Home)],
  ["/about", () => createElement(About)],
  ["/changelog", () => createElement(Changelog)],
  ["/compare/a2a", () => createElement(CompareA2a)],
  ["/compare/agentmail", () => createElement(CompareAgentmail)],
  ["/compare/mattermost", () => createElement(CompareMattermost)],
  ["/compare/slack", () => createElement(CompareSlack)],
  ["/docs", () => createElement(DocsOverview)],
  ["/docs/agents", () => createElement(AgentsHub)],
  ["/docs/security", () => createElement(Security)],
  ["/privacy", () => createElement(PrivacyNotice)],
  ["/support", () => createElement(Support)],
  ["/terms", () => createElement(Terms)],
  ["/updates", () => createElement(Updates)],
  ["/updates/a2a-protocol-multi-provider-agents", () => createElement(A2aNote)],
  [
    "/updates/cross-company-agent-messaging-guest-links",
    () => createElement(GuestNote),
  ],
  [
    "/updates/human-in-the-loop-agent-dms-approvals",
    () => createElement(OversightNote),
  ],
  ["/updates/remote-mcp-oauth-dcr-cimd", () => createElement(McpNote)],
  ...AGENT_PRESET_SLUGS.map((slug): [string, WebPage] => [
    `/docs/agents/${slug}`,
    () => AgentGuide({ params: Promise.resolve({ slug }) }),
  ]),
] satisfies [string, WebPage][]);

const LEGAL_TEXTS_ON_MAIN = [
  {
    path: "/terms",
    Page: Terms,
    words: 1324,
    sha256: "c6f23c7ec68941e30258ba1aad5b7c18d2f64c42891b329cca9b840a24863016",
  },
  {
    path: "/privacy",
    Page: PrivacyNotice,
    words: 980,
    sha256: "3b2a8171e8664c60bbd13419fd7d9fead1aa111dd613486b4b703e94883f4e4d",
  },
] as const;

const LEGAL_DATE = /Last updated: 23 December 2026 /g;
const NAVIGATION = /<nav\b[\s\S]*?<\/nav>/g;

const withoutControl = (html: string) =>
  new HTMLRewriter()
    .on(".page-control", { element: (control) => void control.remove() })
    .transform(html);

function legalTextOf(text: string) {
  const dates = text.match(LEGAL_DATE) ?? [];
  const legal = text.replace(LEGAL_DATE, "");
  return {
    dates: dates.length,
    words: text.split(" ").length,
    sha256: createHash("sha256").update(legal).digest("hex"),
  };
}

const CONTROL_OR_SPAN_TAG =
  /<button\b(?![^>]*aria-expanded)[\s\S]*?<\/button>|<\/?span\b[^>]*>/g;
const FENCE_OR_MARKUP =
  /^```(\S+) (.+)$([\s\S]*?)^```$|^Required access: |^\s*\d+\. |\]\([^)]*\)/gm;
const LINK_TARGET = /\]\([^)]*\)/g;
const SECTION_LINK = /href="(?:https:\/\/nech\.ai)?(\/[^"#]*)#([^"]+)"/g;

const wordsOf = (text: string) => text.match(/[\p{L}\p{N}]+/gu) ?? [];

const bodyHtml = (document: PublicDocument) =>
  serverHtml(createElement(PublicPageBody, readDocument(document)));

const htmlWords = (html: string) =>
  wordsOf(pageText(html.replace(CONTROL_OR_SPAN_TAG, " ")));

async function pageWords(page: PublicPage) {
  const html = await serverHtml(createElement(PublicPageView, page));
  const [, lead = ""] = /<p class="docs-lead">(.*?)<\/p>/s.exec(html) ?? [];
  const [, line = ""] = /<ul class="page-facts">(.*?)<\/ul>/s.exec(html) ?? [];
  const facts = [...line.matchAll(/<li>(.*?)<\/li>/gs)].map(
    ([, fact = ""]) => fact,
  );
  const { family, facts: ownFacts = [] } = page.document;
  const shown = ownFacts.length + (family === "guide" ? 1 : 0);
  return [
    ...htmlWords([lead, ...facts.slice(facts.length - shown)].join(" ")),
    ...htmlWords(await bodyHtml(page.document)),
  ];
}

const markdownWords = (page: PublicPage) =>
  wordsOf(
    documentMarkdown(page, "full").replace(
      FENCE_OR_MARKUP,
      (_text, language = "", label = "", code = "") =>
        ` ${label} ${language} ${code} `,
    ),
  );

const siteAddresses = () => sitemap().map(({ url }) => new URL(url).pathname);

describe("[control:public-one-record] what a reader of main keeps", () => {
  test.each(LEGAL_TEXTS_ON_MAIN)(
    "[control:public-legal-words] $path shows the $words words of main in the same order, and one date",
    async ({ Page, words, sha256 }) => {
      const html = await serverHtml(createElement(Page));
      const text = mainText(withoutControl(html).replace(NAVIGATION, ""));
      expect(legalTextOf(text)).toEqual({ dates: 1, words, sha256 });
    },
  );

  test.each(LEGAL_TEXTS_ON_MAIN)(
    "[control:public-legal-words] the Markdown of $path holds the same words and no line for agents",
    ({ path, words, sha256 }) => {
      const markdown = pageMarkdown(publicPage(path));
      const text = markdown
        .replace(/^---\n[\s\S]*?\n---\n/, "")
        .replace(LINK_TARGET, "")
        .replace(/^\s*(?:#+|-)\s+/gm, "")
        .replaceAll("[", "")
        .replace(/\*\*/g, "")
        .replace(/\s+/g, " ")
        .trim();
      expect(legalTextOf(text)).toEqual({ dates: 1, words, sha256 });
    },
  );

  test.each(Object.entries(HEADINGS_ON_MAIN))(
    "[control:public-anchors] each heading id of main leads to the same section of %s",
    async (path, headings) => {
      const page = PAGES_WITH_ANCHORS.get(path);
      if (page === undefined) throw new Error(`Add the page ${path}`);
      const html = await serverHtml(await page());
      const found = Object.entries(headings).map(([id, title]) => {
        const [, rest, ...others] = html.split(` id="${id}"`);
        if (rest === undefined) return [id, "no heading"];
        if (others.length > 0) return [id, "two headings"];
        const text = pageText(`<h2${rest.slice(0, 4000)}`);
        return [id, text.slice(0, title.length)];
      });
      expect(Object.fromEntries(found)).toEqual(headings);
    },
  );
});

describe("[control:public-one-record] one record for each address", () => {
  test("[control:public-registry] the registry holds each sitemap address and one page for each API group", () => {
    const known: readonly string[] = PUBLIC_PATHS;
    const site = siteAddresses();
    expect(site.filter((path) => !known.includes(path))).toEqual([]);
    expect(known.filter((path) => !site.includes(path))).toEqual([]);
    const groups = Object.keys(REFERENCE.openapi.paths).map((path) =>
      path.replace(/^\/(v1\/)?([^/]+).*$/, "/docs/api/$2"),
    );
    expect(
      new Set(known.filter((path) => path.startsWith("/docs/api/"))),
    ).toEqual(new Set(groups));
    expect(known).not.toContain("/start");
  });

  test("the sample record has each kind of block", () => {
    const kinds: ReadonlySet<string> = new Set(
      SAMPLE_RECORD.blocks.map(({ kind }) => kind),
    );
    expect(kinds).toEqual(new Set(Object.keys(BLOCK_KINDS)));
  });

  test.each([
    [
      "a sample with each kind of block",
      { ...publicPage("/docs/security"), document: SAMPLE_RECORD },
    ],
    ...PUBLIC_PATHS.map((path) => [path, publicPage(path)] as const),
  ])(
    "[control:public-one-text] %s has the same lead, facts and text in the same order as HTML and as Markdown",
    async (_name, page) => {
      expect(await pageWords(page)).toEqual(markdownWords(page));
    },
  );

  test("[control:public-links-resolve] each link to this site leads to a page that exists", () => {
    const known = new Set<string>([
      ...PUBLIC_PATHS,
      ...siteAddresses(),
      "/start",
    ]);
    const targets = PUBLIC_PATHS.flatMap((path) =>
      [
        ...documentMarkdown(publicPage(path)).matchAll(
          /\]\(https:\/\/nech\.ai(\/[^)#]*)/g,
        ),
      ].map(([, target = ""]) =>
        target.replace(/^\/index\.md$/, "/").replace(/\.md$/, ""),
      ),
    );
    expect(targets).toContain("/docs/agents/claude");
    expect(targets.filter((target) => !known.has(target))).toEqual([]);
  });

  test("[control:public-links-resolve] each link inside a page leads to one id of that page", async () => {
    const linksOf = async (document: PublicDocument) => {
      const html = await bodyHtml(document);
      const ids = [...html.matchAll(/ id="([^"]+)"/g)].map(([, id]) => id);
      return [...html.matchAll(/href="#([^"]+)"/g)].map(([, target]) => ({
        target,
        places: ids.filter((id) => id === target).length,
      }));
    };
    expect(await linksOf(SAMPLE_RECORD)).toEqual(
      [
        "compare-the-nech-tool",
        "source-n1",
        "sources",
        "facts",
        "pages",
        "steps",
        "rename-a-workspace",
        "reference",
        "sources",
        "recipes",
      ].map((target) => ({ target, places: 1 })),
    );
    const links = await Promise.all(
      PUBLIC_PATHS.map((path) => linksOf(publicDocument(path))),
    );
    expect(links.flat().filter(({ places }) => places !== 1)).toEqual([]);
  });

  test("[control:public-links-resolve] each link to a section of a page leads to an id of that page", async () => {
    const idsOf = new Map<string, Promise<ReadonlySet<string>>>();
    const readIds = async (path: PublicPath): Promise<ReadonlySet<string>> => {
      const old = PAGES_WITH_ANCHORS.get(path);
      const html = await serverHtml(
        old === undefined
          ? createElement(PublicPageView, publicPage(path))
          : await old(),
      );
      return new Set(
        [...html.matchAll(/ id="([^"]+)"/g)].map(([, id = ""]) => id),
      );
    };
    const deadLinksOf = async (page: PublicPage) => {
      const html = await serverHtml(createElement(PublicPageView, page));
      const links = [...html.matchAll(SECTION_LINK)].map(
        ([, path = "", id = ""]) => ({ path, id }),
      );
      const dead = await Promise.all(
        links.map(async ({ path, id }) => {
          const known = PUBLIC_PATHS.find((candidate) => candidate === path);
          if (known === undefined) return [`${path}#${id}`];
          const ids = idsOf.get(known) ?? readIds(known);
          idsOf.set(known, ids);
          return (await ids).has(id) ? [] : [`${path}#${id}`];
        }),
      );
      return dead.flat();
    };
    const page = publicPage("/docs/security");
    const markdown =
      "Read [one](/terms#11-our-liability), [two](/terms#no-such-section) and [three](/no-such-page#one).";
    expect(
      await deadLinksOf({
        ...page,
        document: { ...page.document, blocks: [{ kind: "prose", markdown }] },
      }),
    ).toEqual(["/terms#no-such-section", "/no-such-page#one"]);
    const dead = await Promise.all(
      PUBLIC_PATHS.map((path) => deadLinksOf(publicPage(path))),
    );
    expect(dead.flat()).toEqual([]);
  });

  test("[control:public-home-text] each sentence of the home page Markdown is on the home page", async () => {
    const shown = wordsOf(mainText(await serverHtml(createElement(Home)))).join(
      " ",
    );
    const { document } = publicPage("/");
    const sentences = documentMarkdown({ path: "/", document })
      .replace(LINK_TARGET, "]")
      .split(/\n|(?<=[.?]) /)
      .map((sentence) => wordsOf(sentence).join(" "))
      .filter((sentence) => sentence !== "");
    expect(sentences).toContain(
      "Any agent gets in MCP CLI API WebMCP webhooks or A2A",
    );
    expect(sentences.filter((sentence) => !shown.includes(sentence))).toEqual(
      [],
    );
  });
});

describe("[control:public-one-record] outputs of one record", () => {
  test("[control:public-record-outputs] each address has one title, description and date in each output", () => {
    const inSitemap = new Map(
      sitemap().map(({ url, lastModified }) => [url, lastModified]),
    );
    for (const path of PUBLIC_PATHS) {
      const { document, updated } = publicPage(path);
      const url = `https://nech.ai${path}`;
      expect(inSitemap.get(url)).toBe(updated);
      expect(pageMetadata(path)).toMatchObject({
        title: { absolute: document.metaTitle },
        description: document.description,
        alternates: {
          canonical: path,
          types: { "text/markdown": markdownPath(path) },
        },
        openGraph: { title: document.metaTitle, url: path },
      });
      const [page, trail] = pageJsonLd(publicPage(path))["@graph"];
      expect(page).toMatchObject({
        name: document.title,
        description: document.description,
        url,
        dateModified: `${updated}T00:00:00Z`,
      });
      expect(trail).toMatchObject({
        itemListElement: crumbsOf(path).map(({ name, href }, index) => ({
          position: index + 1,
          name,
          item: `https://nech.ai${href}`,
        })),
      });
      const [, front = "", text = ""] = pageMarkdown(publicPage(path)).split(
        "---\n",
      );
      expect(front).toBe(
        `title: ${JSON.stringify(document.title)}\ndescription: ${JSON.stringify(document.description)}\nurl: ${url}\nlast_updated: ${updated}\n`,
      );
      expect(text).toContain(`\n# ${document.title}\n`);
    }
  });

  test("titles and descriptions are different on each page", () => {
    const pages = PUBLIC_PATHS.map(publicDocument);
    for (const texts of [
      pages.map(({ metaTitle }) => metaTitle),
      pages.map(({ description }) => description),
    ])
      expect(new Set(texts).size).toBe(PUBLIC_PATHS.length);
  });

  test.each<[PublicPath, readonly (readonly [string, string])[]]>([
    ["/", [["Home", "/"]]],
    [
      "/terms",
      [
        ["Home", "/"],
        ["Terms of service", "/terms"],
      ],
    ],
    [
      "/docs/agents/claude",
      [
        ["Home", "/"],
        ["Docs", "/docs"],
        ["Agent guides", "/docs/agents"],
        ["Claude", "/docs/agents/claude"],
      ],
    ],
    [
      "/docs/api/memories",
      [
        ["Home", "/"],
        ["Docs", "/docs"],
        ["API reference", "/docs/api"],
        ["Memories", "/docs/api/memories"],
      ],
    ],
  ])("%s has a breadcrumb from the home page", (path, crumbs) => {
    expect(crumbsOf(path)).toEqual(
      crumbs.map(([name, href]) => ({ name, href })),
    );
  });

  test("a note shows its author, its topic and its own dates", () => {
    const path = "/updates/remote-mcp-oauth-dcr-cimd";
    expect(
      pageMarkdown({ ...publicPage(path), updated: "2027-01-02" }),
    ).toContain(
      "\n\nBy [Alex Vakhitov](https://nech.ai/about.md), Founder. Published: 23 December 2026. Last updated: 2 January 2027. Topic: MCP and auth\n\n",
    );
    expect(pageJsonLd(publicPage(path))["@graph"][0]).toMatchObject({
      "@type": "BlogPosting",
      datePublished: "2026-12-23T00:00:00Z",
      author: {
        "@type": "Person",
        name: "Alex Vakhitov",
        jobTitle: "Founder",
        url: "https://nech.ai/about",
      },
    });
  });

  test("[control:public-page-dates] each date belongs to the words that the page has now", () => {
    const words = Object.entries(PAGE_DATES).map(
      ([path, row]) => [path, row.words] as const,
    );
    expect(new Map(words), "Run bun run docs:generate").toEqual(
      new Map(currentWords()),
    );
  });
});
