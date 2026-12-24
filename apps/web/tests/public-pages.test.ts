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
import { HEADINGS_ON_MAIN } from "./headings-on-main";
import { mainText, pageText } from "./page-text";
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

const LEGAL_DATE = /Last updated:? 23 December 2026 /g;

function legalTextOf(text: string) {
  const dates = text.match(LEGAL_DATE) ?? [];
  const legal = text.replace(LEGAL_DATE, "");
  return {
    dates: dates.length,
    words: text.split(" ").length,
    sha256: createHash("sha256").update(legal).digest("hex"),
  };
}

describe("[control:public-one-record] what a reader of main keeps", () => {
  test.each(LEGAL_TEXTS_ON_MAIN)(
    "[control:public-legal-words] $path shows the $words words of main in the same order, and one date",
    async ({ Page, words, sha256 }) => {
      const html = await serverHtml(createElement(Page));
      expect(legalTextOf(mainText(html))).toEqual({ dates: 1, words, sha256 });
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
