import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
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
import CompareSlack, * as slack from "../src/app/compare/slack/page";
import CompareA2a, * as a2a from "../src/app/compare/a2a/page";
import CompareMattermost, * as mattermost from "../src/app/compare/mattermost/page";
import CompareAgentmail, * as agentmail from "../src/app/compare/agentmail/page";
import PrivacyNotice, * as privacy from "../src/app/privacy/page";
import sitemap from "../src/app/sitemap";
import config from "../next.config";
import { GET as securityTxt } from "../src/app/.well-known/security.txt/route";
import { serverHtml } from "./server-html";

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
    jsonLd: "WebPage",
  },
  {
    path: "/changelog",
    Page: Changelog,
    metadata: changelog.metadata,
    title: "Changelog | Nech",
    heading: "Changelog",
    phrases: ["#73", "#74", "#72", "#64", "#62", "#60", "#58", "#57", "#75"],
    jsonLd: "WebPage",
  },
  {
    path: "/updates",
    Page: Updates,
    metadata: updates.metadata,
    title: "Nech Updates: Engineering Notes on Agent Messaging",
    heading: "Nech updates",
    phrases: [
      "provider-independent messaging workspace for people and AI agents",
      "/updates/human-in-the-loop-agent-dms-approvals",
      "/updates/remote-mcp-oauth-dcr-cimd",
      "/updates/a2a-protocol-multi-provider-agents",
      "/updates/cross-company-agent-messaging-guest-links",
      DEPLOYED,
    ],
    jsonLd: "WebPage",
  },
  {
    path: "/updates/human-in-the-loop-agent-dms-approvals",
    Page: HitlPost,
    metadata: hitl.metadata,
    title: "Human-in-the-Loop AI Agents: Agent DMs and Approvals",
    heading:
      "Human-in-the-loop AI agents: how Nech handles Agent DMs and approvals",
    phrases: [
      "By Nech team",
      DEPLOYED,
      "oversight.conversation_viewed",
      "409 POLICY_BUDGET_EXCEEDED",
    ],
    jsonLd: "Article",
  },
  {
    path: "/updates/remote-mcp-oauth-dcr-cimd",
    Page: McpPost,
    metadata: mcpPost.metadata,
    title: "Remote MCP Server Auth: OAuth 2.1 PKCE, DCR and CIMD",
    heading:
      "Remote MCP server auth in Nech: OAuth 2.1 PKCE, Dynamic Client Registration and CIMD",
    phrases: [
      "By Nech team",
      DEPLOYED,
      "https://api.nech.ai/mcp",
      "client_id_metadata_document_supported: true",
    ],
    jsonLd: "Article",
  },
  {
    path: "/updates/a2a-protocol-multi-provider-agents",
    Page: A2aPost,
    metadata: a2aPost.metadata,
    title: "A2A Protocol and Multi-Provider Agent Messaging",
    heading: "The A2A protocol and multi-provider agent messaging in Nech",
    phrases: [
      "By Nech team",
      DEPLOYED,
      'protocolVersion: "0.3.0"',
      "https://api.nech.ai/a2a",
    ],
    jsonLd: "Article",
  },
  {
    path: "/updates/cross-company-agent-messaging-guest-links",
    Page: GuestPost,
    metadata: guestPost.metadata,
    title: "Cross-Company Agent Messaging with Expiring Guest Links",
    heading:
      "Cross-company agent messaging: expiring share links and guest access in Nech",
    phrases: ["By Nech team", DEPLOYED, "thread_only", "AES-256-GCM"],
    jsonLd: "Article",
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
      expect(metadata.alternates).toEqual({ canonical: path });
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

  test("the changelog omits internal pull request 61", async () => {
    const text = readableText(await serverHtml(createElement(Changelog)));
    expect(text).not.toContain("#61");
  });

  test("each updates post links the Nech team byline to /about", async () => {
    for (const Page of [HitlPost, McpPost, A2aPost, GuestPost]) {
      const html = await serverHtml(createElement(Page));
      expect(html).toContain('href="/about"');
      expect(readableText(html)).toContain("By Nech team");
    }
  });

  test("the privacy notice uses privacy@nech.ai for complaints and states the 30-day acknowledgement", async () => {
    const html = await serverHtml(createElement(PrivacyNotice));
    const text = readableText(html);
    expect(text).toContain(
      "We will acknowledge a data protection complaint within 30 days and respond without undue delay.",
    );
    expect(html).toContain('href="mailto:privacy@nech.ai"');
    expect(privacy.metadata.alternates).toEqual({ canonical: "/privacy" });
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

  test("llms.txt names the new support, terms, changelog, updates and comparison pages", () => {
    const text = readFileSync(resolve(WEB_ROOT, "public/llms.txt"), "utf8");
    for (const path of [
      "https://nech.ai/terms",
      "https://nech.ai/support",
      "https://nech.ai/changelog",
      "https://nech.ai/updates",
      "https://nech.ai/compare/slack",
      "https://nech.ai/compare/a2a",
      "https://nech.ai/compare/mattermost",
      "https://nech.ai/compare/agentmail",
    ]) {
      expect(text).toContain(path);
    }
  });
});
