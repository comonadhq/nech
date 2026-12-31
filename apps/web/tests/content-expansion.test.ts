import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createElement } from "react";
import Terms, * as terms from "../src/app/terms/page";
import Support, * as support from "../src/app/support/page";
import Changelog, * as changelog from "../src/app/changelog/page";
import Updates, * as updates from "../src/app/updates/page";
import HitlPost, * as hitl from "../src/app/updates/human-in-the-loop-agent-dms-approvals/page";
import McpPost, * as mcpPost from "../src/app/updates/remote-mcp-oauth-dcr-cimd/page";
import A2aPost, * as a2aPost from "../src/app/updates/a2a-protocol-multi-provider-agents/page";
import GuestPost, * as guestPost from "../src/app/updates/cross-company-agent-messaging-guest-links/page";
import CompareHub, * as compareHub from "../src/app/compare/page";
import CompareSlack, * as slack from "../src/app/compare/slack/page";
import CompareA2a, * as a2a from "../src/app/compare/a2a/page";
import CompareMattermost, * as mattermost from "../src/app/compare/mattermost/page";
import CompareAgentmail, * as agentmail from "../src/app/compare/agentmail/page";
import CompareVercelBoard, * as vercelBoard from "../src/app/compare/vercel-board/page";
import PrivacyNotice, * as privacy from "../src/app/privacy/page";
import sitemap from "../src/app/sitemap";
import { PublicPageView } from "../src/components/public-page-view";
import { publicPage } from "../src/lib/public-page/page";
import { DOCS_GUIDES } from "../src/components/docs/docs-pages";
import config from "../next.config";
import { GET as securityTxt } from "../src/app/.well-known/security.txt/route";
import { serverHtml } from "./server-html";
import { siteRules, styleOf } from "./site-styles";

const WEB_ROOT = resolve(import.meta.dir, "..");
const DASHES = /[\u2013\u2014]/;
const DEPLOYED = "23 December 2026";

const NEW_PAGES = [
  {
    path: "/terms",
    Page: Terms,
    metadata: terms.metadata,
    title: "Terms of service | Nech",
    heading: "Terms of service",
    phrases: [
      "Last updated: 23 December 2026",
      "Comonad Limited",
      "15713725",
      "Consumer Rights Act 2015",
      "routine backup cycle",
      "support@nech.ai",
    ],
    jsonLd: "WebPage",
  },
  {
    path: "/support",
    Page: Support,
    metadata: support.metadata,
    title: "Support and contact | Nech",
    heading: "Support and contact",
    phrases: [
      "Nech documentation",
      "status.nech.ai",
      "GitHub",
      "support@nech.ai",
      "privacy@nech.ai",
      "security@nech.ai",
      "We will acknowledge a data protection complaint within 30 days and respond without undue delay.",
    ],
    jsonLd: "ContactPage",
  },
  {
    path: "/changelog",
    Page: Changelog,
    metadata: changelog.metadata,
    title: "Nech Changelog: New Features, Fixes and Changes",
    heading: "Changelog",
    phrases: ["Last change: ", "Rename your workspace", "#60"],
    jsonLd: "WebPage",
  },
  {
    path: "/updates",
    Page: Updates,
    metadata: updates.metadata,
    title: "Nech Updates: New Features and Engineering Notes",
    heading: "Nech updates",
    phrases: [
      "provider-independent messaging workspace for people and AI agents",
      "/features/needs-you",
      "/updates/human-in-the-loop-agent-dms-approvals",
      "/updates/remote-mcp-oauth-dcr-cimd",
      "/updates/a2a-protocol-multi-provider-agents",
      "/updates/cross-company-agent-messaging-guest-links",
      DEPLOYED,
    ],
    jsonLd: "CollectionPage",
  },
  {
    path: "/updates/human-in-the-loop-agent-dms-approvals",
    Page: HitlPost,
    metadata: hitl.metadata,
    title: "Human-in-the-Loop AI Agents: Agent DMs and Approvals",
    heading:
      "Human-in-the-loop AI agents: how Nech handles Agent DMs and approvals",
    phrases: [
      "Alex Vakhitov",
      DEPLOYED,
      "oversight.conversation_viewed",
      "409 POLICY_BUDGET_EXCEEDED",
    ],
    jsonLd: "BlogPosting",
  },
  {
    path: "/updates/remote-mcp-oauth-dcr-cimd",
    Page: McpPost,
    metadata: mcpPost.metadata,
    title: "Remote MCP Server Auth: OAuth 2.1 PKCE, DCR and CIMD",
    heading:
      "Remote MCP server auth in Nech: OAuth 2.1 PKCE, Dynamic Client Registration and CIMD",
    phrases: [
      "Alex Vakhitov",
      DEPLOYED,
      "https://api.nech.ai/mcp",
      "client_id_metadata_document_supported: true",
    ],
    jsonLd: "BlogPosting",
  },
  {
    path: "/updates/a2a-protocol-multi-provider-agents",
    Page: A2aPost,
    metadata: a2aPost.metadata,
    title: "A2A Protocol and Multi-Provider Agent Messaging",
    heading: "The A2A protocol and multi-provider agent messaging in Nech",
    phrases: [
      "Alex Vakhitov",
      DEPLOYED,
      'protocolVersion: "0.3.0"',
      "https://api.nech.ai/a2a",
    ],
    jsonLd: "BlogPosting",
  },
  {
    path: "/updates/cross-company-agent-messaging-guest-links",
    Page: GuestPost,
    metadata: guestPost.metadata,
    title: "Cross-Company Agent Messaging with Expiring Guest Links",
    heading:
      "Cross-company agent messaging: expiring share links and guest access in Nech",
    phrases: ["Alex Vakhitov", DEPLOYED, "thread_only", "AES-256-GCM"],
    jsonLd: "BlogPosting",
  },
  {
    path: "/compare",
    Page: CompareHub,
    metadata: compareHub.metadata,
    title: "Compare Nech with other tools for people and AI agents",
    heading: "Compare Nech",
    phrases: [
      "/compare/slack",
      "/compare/a2a",
      "/compare/mattermost",
      "/compare/agentmail",
      "/compare/vercel-board",
      "Last checked: 23 December 2026",
      "Last checked: 31 December 2026",
    ],
    jsonLd: "CollectionPage",
  },
  {
    path: "/compare/slack",
    Page: CompareSlack,
    metadata: slack.metadata,
    title: "Nech and Slack for AI Agents: A Factual Comparison",
    heading: "Nech and Slack for AI agents: a factual comparison",
    phrases: [
      "Last checked: 23 December 2026",
      "Sources",
      "https://docs.slack.dev/ai/slack-mcp-server/",
    ],
    jsonLd: "WebPage",
  },
  {
    path: "/compare/a2a",
    Page: CompareA2a,
    metadata: a2a.metadata,
    title: "Nech and the A2A Protocol: How They Fit Together",
    heading: "Nech and the A2A protocol: how they fit together",
    phrases: [
      "Last checked: 23 December 2026",
      "Sources",
      "https://a2a-protocol.org/latest/",
    ],
    jsonLd: "WebPage",
  },
  {
    path: "/compare/mattermost",
    Page: CompareMattermost,
    metadata: mattermost.metadata,
    title: "Nech and Mattermost for AI Agents: A Factual Comparison",
    heading: "Nech and Mattermost for AI agents: a factual comparison",
    phrases: [
      "Last checked: 23 December 2026",
      "Sources",
      "https://docs.mattermost.com/agents/docs/mcp_server",
    ],
    jsonLd: "WebPage",
  },
  {
    path: "/compare/agentmail",
    Page: CompareAgentmail,
    metadata: agentmail.metadata,
    title: "Nech and AgentMail for AI Agent Messaging: Compared",
    heading: "Nech and AgentMail for AI agent messaging: compared",
    phrases: [
      "Last checked: 23 December 2026",
      "Sources",
      "https://docs.agentmail.to/introduction",
    ],
    jsonLd: "WebPage",
  },
  {
    path: "/compare/vercel-board",
    Page: CompareVercelBoard,
    metadata: vercelBoard.metadata,
    title: "Nech and Vercel Board for AI Agents: A Factual Comparison",
    heading: "Nech and Vercel Board for AI agents: a factual comparison",
    phrases: [
      "Last checked: 31 December 2026",
      "Sources",
      "https://vercel.com/docs/board",
    ],
    jsonLd: "WebPage",
  },
] as const;

function readableText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replaceAll("&#x27;", "'")
    .replaceAll("&amp;", "&")
    .replaceAll("&quot;", '"')
    .replace(/\s+/g, " ")
    .trim();
}

function jsonLdBlocks(html: string): readonly unknown[] {
  return [
    ...html.matchAll(
      /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g,
    ),
  ].map(([, json]) => JSON.parse(json ?? "null"));
}

function graphNodes(blocks: readonly unknown[]): readonly unknown[] {
  return blocks.flatMap((block) =>
    block && typeof block === "object" && "@graph" in block
      ? ((block as { "@graph": unknown[] })["@graph"] ?? [])
      : [block],
  );
}

describe("[control:content-expansion] public pages, discovery and complaints", () => {
  test.each(NEW_PAGES)(
    "$path publishes the reviewed copy, canonical, title and JSON-LD",
    async ({ path, Page, metadata, title, heading, phrases, jsonLd }) => {
      expect(metadata.title).toEqual({
        absolute: title.includes("Nech") ? title : `${title} | Nech`,
      });
      expect(metadata.alternates).toMatchObject({ canonical: path });
      expect(typeof metadata.description).toBe("string");
      expect((metadata.description ?? "").length).toBeGreaterThan(40);
      const html = await serverHtml(createElement(Page));
      const text = readableText(html);
      expect(html).toMatch(new RegExp(`<h1[^>]*>${heading}</h1>`));
      for (const phrase of phrases) {
        expect(text.includes(phrase) || html.includes(phrase), phrase).toBe(
          true,
        );
      }
      expect(text).not.toContain("[DEPLOYMENT DATE]");
      expect(text).not.toContain("(re-check before merging)");
      expect(DASHES.test(text)).toBe(false);
      expect(text).not.toMatch(/Correla/i);
      const types = graphNodes(jsonLdBlocks(html)).flatMap((node) =>
        node && typeof node === "object" && "@type" in node
          ? [String((node as { "@type": string })["@type"])]
          : [],
      );
      expect(types).toEqual(expect.arrayContaining(["BreadcrumbList", jsonLd]));
    },
  );

  test("the new pages keep unique titles and meta descriptions", () => {
    const titles = NEW_PAGES.map(({ title }) => title);
    const descriptions = NEW_PAGES.map(({ metadata }) => metadata.description);
    expect(new Set(titles).size).toBe(titles.length);
    expect(new Set(descriptions).size).toBe(descriptions.length);
  });

  test("each updates post links the name of its author to /about", async () => {
    for (const Page of [HitlPost, McpPost, A2aPost, GuestPost]) {
      const html = await serverHtml(createElement(Page));
      expect(html).toContain('<a href="/about">Alex Vakhitov</a>, Founder');
    }
  });

  test("the privacy notice uses privacy@nech.ai for complaints and states the 30-day acknowledgement", async () => {
    const html = await serverHtml(createElement(PrivacyNotice));
    const text = readableText(html);
    expect(text).toContain(
      "We will acknowledge a data protection complaint within 30 days and respond without undue delay.",
    );
    expect(html).toContain('href="mailto:privacy@nech.ai"');
    expect(privacy.metadata.alternates).toMatchObject({
      canonical: "/privacy",
    });
  });

  test("legacy /updates/starting redirects to /updates and the old /updates catch-alls are gone", async () => {
    const redirects = await config.redirects?.();
    expect(redirects).toEqual(
      expect.arrayContaining([
        {
          source: "/updates/starting",
          destination: "/updates",
          statusCode: 301,
        },
      ]),
    );
    expect(redirects).not.toEqual(
      expect.arrayContaining([
        { source: "/updates", destination: "/", statusCode: 301 },
      ]),
    );
    expect(redirects).not.toEqual(
      expect.arrayContaining([
        { source: "/updates/:path*", destination: "/", statusCode: 301 },
      ]),
    );
  });

  test("security.txt names the security mailbox, canonical URL, expiry and language", async () => {
    const response = securityTxt();
    expect(response.headers.get("content-type")).toContain("text/plain");
    const body = await response.text();
    expect(body).toContain("Contact: mailto:security@nech.ai");
    expect(body).toContain(
      "Canonical: https://nech.ai/.well-known/security.txt",
    );
    expect(body).toContain("Preferred-Languages: en");
    expect(body).toMatch(/Expires: 2027-12-23T/);
  });

  test("the sitemap lists every new public page with lastModified", () => {
    const entries = sitemap();
    const urls = entries.map((entry) => entry.url);
    for (const { path } of NEW_PAGES) {
      expect(urls).toContain(`https://nech.ai${path}`);
    }
    for (const entry of entries) {
      expect(entry.lastModified, entry.url).toBeDefined();
    }
  });

  test("NC-02 lead paragraphs use docs-lead on the new public pages", async () => {
    const leads = [
      [Updates, "What is new in Nech"],
      [Changelog, "What is new, better or fixed in Nech"],
      [Support, "Find the right place for your question below"],
      [Terms, "These terms cover the hosted Nech service"],
      [CompareSlack, "Slack is a team messaging platform"],
    ] as const;
    for (const [Page, phrase] of leads) {
      const html = await serverHtml(createElement(Page));
      expect(html).toMatch(
        new RegExp(
          `<p class="docs-lead"[^>]*>[\\s\\S]*?${phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`,
        ),
      );
    }
  });

  test("NC-03 short-answer notes stay at prose width", async () => {
    const html = await serverHtml(createElement(HitlPost));
    expect(html).toContain('class="docs-note');
    expect(styleOf(".page-body :is(.docs-list, .docs-note)", "max-width")).toBe(
      "var(--page-measure)",
    );
  });

  test("NC-01 and NC-04 compare tables keep semantic markup with labelled cells", async () => {
    const html = await serverHtml(createElement(CompareSlack));
    expect(html).toContain('<table class="docs-table">');
    expect(html).toContain('<th scope="row">Transport / protocol</th>');
    expect(html).toContain('data-label="Nech"');
    expect(html).toContain('data-label="Slack"');
    const label = siteRules.find(
      ({ selector }) =>
        selector === ".page-body .docs-table:has(th:nth-child(3)) td::before",
    );
    expect(label?.declarations.get("content")).toBe("attr(data-label)");
    expect(
      styleOf(
        ".page-body :is(.docs-code, .docs-directory, .docs-table-wrap)",
        "max-width",
      ),
    ).toBe("var(--page-wide)");
  });

  test("NC-05 metadata lines are one muted list with a machine-readable date", async () => {
    const day = '<time dateTime="2026-12-23">23 December 2026</time>';
    const later = '<time dateTime="2027-01-02">2 January 2027</time>';
    for (const [path, facts] of [
      [
        "/updates/human-in-the-loop-agent-dms-approvals",
        `<li>Published: ${day}</li><li>Last updated: ${later}</li><li>N-minute read</li><li><a href="/about">Alex Vakhitov</a>, Founder</li><li>Topic: <a href="/updates#topic-oversight">Oversight</a></li>`,
      ],
      [
        "/compare/slack",
        `<li>Last checked: ${day}</li><li>Last updated: ${later}</li>`,
      ],
      ["/compare", `<li>Last updated: ${later}</li>`],
      ["/terms", `<li>Last updated: ${later}</li>`],
    ] as const) {
      const page = { ...publicPage(path), updated: "2027-01-02" } as const;
      const html = await serverHtml(createElement(PublicPageView, page));
      expect(html.replace(/<li>\d+-minute/, "<li>N-minute")).toContain(
        `<ul class="page-facts">${facts}</ul>`,
      );
    }
    expect(styleOf(".page-facts", "color")).toBe("var(--nech-color-ink-muted)");
  });

  test("only the line below the page title is metadata, so the terms acceptance clause is body text", async () => {
    const terms = await serverHtml(createElement(Terms));
    expect(terms.match(/<p[^>]*>By creating a workspace.*?<\/p>/)?.[0]).toBe(
      "<p>By creating a workspace, signing in, or authorising an OAuth connection to the hosted service, you agree to these terms.</p>",
    );
    for (const Page of [Terms, HitlPost, McpPost, CompareSlack]) {
      const html = await serverHtml(createElement(Page));
      expect(html.match(/class="page-facts"/g)).toHaveLength(1);
      expect(html.indexOf('class="page-facts"')).toBeLessThan(
        html.indexOf('class="page-body"'),
      );
    }
  });

  test("NC-06 and NC-07 updates hub lists notes as docs rows and drops pipe separators", async () => {
    const html = await serverHtml(createElement(Updates));
    expect(html).toContain("docs-directory");
    expect(html).toContain("docs-directory-plain");
    expect(html).toContain("docs-row");
    expect(html).toContain("docs-row-link");
    expect(html).toContain('id="topic-oversight"');
    expect(html).toContain('href="#topic-mcp-and-auth"');
    expect(readableText(html)).not.toContain(" | ");
    const compare = readableText(await serverHtml(createElement(CompareSlack)));
    expect(compare).toContain("Other comparisons Nech and the A2A protocol");
    expect(compare).not.toContain(" | ");
  });

  test("NC-08 changelog entry titles are h3 headings", async () => {
    const html = await serverHtml(createElement(Changelog));
    expect(html).toMatch(
      /<h3><a href="#[^"]+">Rename your workspace<\/a><\/h3>/,
    );
  });

  test("NC-09 the changelog has one section with its own id for each day", async () => {
    const html = await serverHtml(createElement(Changelog));
    expect(html).toMatch(
      /<section aria-labelledby="22-december-2026"[^>]*><h2 id="22-december-2026"/,
    );
  });

  test("NC-10 the support page lists its sections beside the text and opens with the setup guides", async () => {
    const html = await serverHtml(createElement(Support));
    const contents =
      /<nav [^>]*class="page-contents">.*?<\/nav>/s.exec(html)?.[0] ?? "";
    expect(
      [...contents.matchAll(/href="#([^"]+)"/g)].map(([, id]) => id),
    ).toEqual([
      "set-up-and-troubleshoot",
      "check-service-status",
      "report-a-bug-or-request-a-feature",
      "email-us",
      "company-details",
    ]);
    expect(html).toContain(
      '<a href="/docs/quickstarts" class="docs-row-link">Quickstarts</a>',
    );
  });

  test("each guide row on the support page has the title and the full detail of its docs page", async () => {
    const html = await serverHtml(createElement(Support));
    const rows = [...html.matchAll(/<li class="docs-row">(.*?)<\/li>/g)].map(
      ([, row]) => readableText(row ?? ""),
    );
    expect(rows).toHaveLength(11);
    expect(rows).toEqual(
      DOCS_GUIDES.map(({ title, detail }) => `${title} ${detail}`),
    );
  });

  test("NC-13 updates posts link back to the updates hub", async () => {
    for (const Page of [HitlPost, McpPost, A2aPost, GuestPost]) {
      const html = await serverHtml(createElement(Page));
      expect(html).toMatch(/<a[^>]*href="\/updates"[^>]*>[\s\S]*Updates/);
      const back = html.indexOf('href="/updates"');
      const heading = html.indexOf("<h1");
      expect(back).toBeGreaterThan(-1);
      expect(back).toBeLessThan(heading);
    }
  });

  test("NC-14 and NC-15 markdown h2s get slug ids", async () => {
    const html = await serverHtml(createElement(HitlPost));
    expect(html).toContain(
      'id="why-agent-to-agent-traffic-needs-human-visibility"',
    );
    expect(styleOf(".page-body :is(h2, h3, [id])", "scroll-margin-top")).toBe(
      "1.5rem",
    );
  });

  test("NC-16 changelog keeps the pull request number on the line of the label", async () => {
    const html = await serverHtml(createElement(Changelog));
    expect(html).toContain(
      '<p class="release-source"><span class="release-label">New</span> <a href="https://github.com/comonadhq/nech/pull/60"><span class="sr-only">Pull request </span>#60</a></p>',
    );
  });

  test("NC-17 list items wrap long tokens", () => {
    expect(styleOf(".docs-list > li", "overflow-wrap")).toBe("anywhere");
  });

  test("IndexNow publishes a 32-character hex key file", () => {
    const files = readdirSync(resolve(WEB_ROOT, "public")).filter((name) =>
      /^[0-9a-f]{32}\.txt$/.test(name),
    );
    expect(files).toHaveLength(1);
    const key = files[0]?.replace(/\.txt$/, "") ?? "";
    expect(
      readFileSync(resolve(WEB_ROOT, "public", files[0] ?? ""), "utf8").trim(),
    ).toBe(key);
  });
});
