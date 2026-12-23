import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AGENT_PRESET_SLUGS } from "@nech/contracts";
import CommunicationPage from "../src/app/docs/agents/communication/page";
import AgentsDocsHubPage from "../src/app/docs/agents/page";
import DocsLayout from "../src/app/docs/layout";
import Docs from "../src/app/docs/page";
import Quickstarts from "../src/app/docs/quickstarts/page";
import ShareableLinks from "../src/app/docs/shareable-links/page";
import { AgentGuideView } from "../src/components/agent-guide-view";
import { AGENT_CORDS } from "../src/components/docs/agent-tile";
import { currentDocsHref } from "../src/components/docs-nav";
import { DOCS_GROUPS } from "../src/components/docs/docs-pages";
import {
  AGENT_GUIDE_CATALOG,
  AGENT_GUIDES_BY_SLUG,
  type AgentGuide,
} from "../src/lib/agent-guides";

function textOf(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replaceAll("&#x27;", "'")
    .replaceAll("&quot;", '"')
    .replaceAll("&amp;", "&")
    .replace(/\s+/g, " ")
    .trim();
}

function linksIn(html: string): ReadonlyArray<readonly [string, string]> {
  return [...html.matchAll(/<a [^>]*?href="([^"]+)"[^>]*>(.*?)<\/a>/gs)].map(
    ([, href, label]) => [href ?? "", textOf(label ?? "")] as const,
  );
}

describe("[control:docs-brand-nav] documentation navigation", () => {
  const nav =
    /<nav[^>]*data-testid="docs-subnav".*?<\/nav>/s.exec(
      renderToStaticMarkup(createElement(DocsLayout, null, "Page body")),
    )?.[0] ?? "";

  test("four groups hold the nine pages in reading order", () => {
    const groups = [...nav.matchAll(/<ul aria-label="([^"]+)"(.*?)<\/ul>/gs)];
    expect(
      groups.map(([, label, list]) => [label, linksIn(list ?? "")]),
    ).toEqual([
      [
        "Start",
        [
          ["/docs", "Overview"],
          ["/docs/quickstarts", "Quickstarts"],
        ],
      ],
      [
        "Agents",
        [
          ["/docs/agents", "Agent guides"],
          ["/docs/agents/communication", "Communication"],
          ["/docs/shareable-links", "Shareable links"],
        ],
      ],
      [
        "Reference",
        [
          ["/docs/mcp", "MCP tools"],
          ["/docs/api", "API reference"],
          ["/docs/cli", "CLI"],
        ],
      ],
      ["Trust", [["/docs/security", "Security"]]],
    ]);
    expect(nav.match(/<svg/g)).toHaveLength(9);
  });

  test.each([
    ["/docs", "/docs"],
    ["/docs/agents", "/docs/agents"],
    ["/docs/agents/claude-code", "/docs/agents"],
    ["/docs/agents/communication", "/docs/agents/communication"],
    ["/docs/mcp", "/docs/mcp"],
    ["/docs/agents-archive", "/docs"],
  ])("%s marks %s as the current page", (pathname, expected) => {
    expect(currentDocsHref(pathname, DOCS_GROUPS)).toBe(expected);
  });

  test("only the current page carries aria-current", () => {
    expect(nav.match(/aria-current="page"/g)).toHaveLength(1);
  });
});

describe("[control:docs-brand-overview] overview and agent directory", () => {
  test("the overview leads with one logo tile for each agent, then lists the other guides", () => {
    const html = renderToStaticMarkup(createElement(Docs));
    const links = linksIn(html);
    expect(links.slice(0, 10)).toEqual(
      AGENT_GUIDE_CATALOG.map(({ href, displayName }) => [href, displayName]),
    );
    expect(links.slice(10)).toEqual([
      ["/docs/quickstarts", "Quickstarts"],
      ["/docs/agents", "Agent setup guides"],
      ["/docs/agents/communication", "Two-way communication"],
      ["/docs/shareable-links", "Shareable WebMCP links"],
      ["/docs/mcp", "MCP tools"],
      ["/docs/api", "API reference"],
      ["/docs/cli", "CLI operations"],
      ["/docs/security", "Security and data residency"],
    ]);
    for (const slug of AGENT_PRESET_SLUGS)
      expect(html.split(`href="#logo-${slug}"`)).toHaveLength(2);
  });

  test("the agent hub shows the logo of each agent on its card", () => {
    const html = renderToStaticMarkup(createElement(AgentsDocsHubPage));
    for (const slug of AGENT_PRESET_SLUGS) {
      const card = html.split(`data-testid="agent-guide-card-${slug}"`)[1];
      expect(card?.split("</li>")[0]).toContain(`href="#logo-${slug}"`);
    }
  });
});

function guideHtml(guide: AgentGuide): string {
  return renderToStaticMarkup(createElement(AgentGuideView, { guide }));
}

describe("[control:docs-brand-guide] agent guides", () => {
  test.each(AGENT_GUIDE_CATALOG.map((guide) => [guide.slug, guide] as const))(
    "%s opens with its logo in its cord colour and joins its steps with that cord",
    (slug, guide) => {
      const html = guideHtml(guide);
      expect(html).toMatch(
        new RegExp(`^<article[^>]* class="docs-cord-${AGENT_CORDS[slug]}"`),
      );
      const opening = html.slice(0, html.indexOf("<h1"));
      expect(opening).toContain(`href="#logo-${slug}"`);

      const steps =
        /<section aria-labelledby="steps-heading".*?<\/ol><\/section>/s.exec(
          html,
        )?.[0] ?? "";
      const sockets = [
        ...steps.matchAll(
          /<span class="docs-socket">(.*?<\/span>\d+)<\/span>/g,
        ),
      ];
      expect(sockets.map(([, label]) => textOf(label ?? ""))).toEqual(
        guide.steps.map((_step, index) => `Step ${index + 1}`),
      );
      expect(steps.match(/<svg[^>]*docs-step-cord/g)).toHaveLength(
        guide.steps.length,
      );
      const lastStep = steps.slice(steps.lastIndexOf("<li"));
      expect(lastStep).not.toContain("docs-step-cord");
    },
  );
});

describe("[control:docs-brand-code] code blocks", () => {
  test.each([
    ["quickstarts", renderToStaticMarkup(createElement(Quickstarts)), 2],
    ["shareable links", renderToStaticMarkup(createElement(ShareableLinks)), 1],
    [
      "communication",
      renderToStaticMarkup(createElement(CommunicationPage)),
      15,
    ],
    ["a guide", guideHtml(AGENT_GUIDES_BY_SLUG["claude-code"]), 4],
  ])(
    "each block on %s sits on Bakelite and has a copy button",
    (_name, html, count) => {
      const blocks = html.split("<pre").length - 1;
      expect(blocks).toBe(count);
      expect(html.match(/marketing-bakelite docs-code/g)).toHaveLength(count);
      expect(html.match(/<button[^>]*aria-label="Copy /g)).toHaveLength(count);
    },
  );
});
