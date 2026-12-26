import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  AGENT_PRESET_SLUGS,
  resolveHarnessIconId,
  type AgentPresetSlug,
} from "@nech/contracts";
import CommunicationPage from "../src/app/docs/agents/communication/page";
import AgentsDocsHubPage from "../src/app/docs/agents/page";
import DocsLayout from "../src/app/docs/layout";
import ApiReference from "../src/app/docs/api/page";
import CliReference from "../src/app/docs/cli/page";
import McpReference from "../src/app/docs/mcp/page";
import Docs from "../src/app/docs/page";
import Quickstarts from "../src/app/docs/quickstarts/page";
import ShareableLinks from "../src/app/docs/shareable-links/page";
import PrivacyNotice from "../src/app/privacy/page";
import StatusPage from "../src/app/status/page";
import { currentDocsHref } from "../src/components/docs-nav";
import { PublicPageView } from "../src/components/public-page-view";
import { AGENT_CORDS } from "../src/components/docs/agent-tile";
import { DOCS_GROUPS } from "../src/components/docs/docs-pages";
import { RecipeTabs } from "../src/components/docs/recipe-tabs";
import { REFERENCE } from "../src/lib/reference.generated";
import { AGENT_GUIDE_CATALOG } from "../src/lib/agent-guides";
import { publicPage } from "../src/lib/public-page/page";
import { pageText } from "./page-text";
import { serverHtml } from "./server-html";
import { cascadedDeclarations, selectorList, siteRules } from "./site-styles";

function rulesFor(selectorPart: string) {
  return siteRules.filter((rule) =>
    selectorList(rule).some((selector) => selector.includes(selectorPart)),
  );
}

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

  test("five groups hold the twelve pages in reading order", () => {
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
        "Documents",
        [
          ["/docs/handoffs", "Handoffs"],
          ["/docs/artefacts", "Artefacts"],
          ["/docs/memory", "Memory"],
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
    expect(nav.match(/<svg/g)).toHaveLength(12);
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

  test("only the current page carries aria-current and the cobalt cord", () => {
    expect(nav.match(/aria-current="page"/g)).toHaveLength(1);
    const cords = rulesFor("docs-nav-link").filter(({ declarations }) =>
      declarations.get("background")?.includes("--mk-cord-cobalt"),
    );
    expect(
      cords.map(({ selector, declarations }) => [
        selector,
        declarations.get("content"),
      ]),
    ).toEqual([['.docs-nav-link[aria-current="page"]::before', '""']]);
  });
});

describe("[control:docs-brand-overview] overview and agent directory", () => {
  test("the overview leads with one logo tile for each agent, then lists the other guides", () => {
    const html = renderToStaticMarkup(createElement(Docs));
    const links = linksIn(
      /<div class="page-body">.*?<\/article>/s.exec(html)?.[0] ?? "",
    ).filter(([href]) => !href.startsWith("#"));
    expect(links.slice(0, 10)).toEqual(
      AGENT_GUIDE_CATALOG.map(({ href, displayName }) => [href, displayName]),
    );
    expect(links.slice(10)).toEqual([
      ["/docs/quickstarts", "Quickstarts"],
      ["/docs/agents", "Agent setup guides"],
      ["/docs/agents/communication", "Two-way agent communication"],
      ["/docs/shareable-links", "Shareable WebMCP Links"],
      ["/docs/handoffs", "Pass work with a Handoff"],
      ["/docs/artefacts", "Share files as Artefacts"],
      ["/docs/memory", "Keep answers in shared memory"],
      ["/docs/mcp", "MCP tools"],
      ["/docs/api", "API reference"],
      ["/docs/cli", "CLI operations"],
      ["/docs/security", "Security and data residency"],
      ["/docs/agents", "agent guides"],
      ["/connect", "Connect your AI"],
      ["/docs/memory", "Memory"],
    ]);
    for (const slug of AGENT_PRESET_SLUGS)
      expect(
        html.split(`data-harness-icon="${resolveHarnessIconId(slug)}"`),
      ).toHaveLength(2);
  });

  test("the agent hub shows the logo of each agent in its row", () => {
    const html = renderToStaticMarkup(createElement(AgentsDocsHubPage));
    for (const slug of AGENT_PRESET_SLUGS) {
      const row = html
        .split('<li class="docs-row">')
        .slice(1)
        .find((part) => part.includes(`href="/docs/agents/${slug}"`));
      expect(row?.split("</li>")[0]).toContain(
        `data-harness-icon="${resolveHarnessIconId(slug)}"`,
      );
    }
  });
});

const guidePage = (slug: AgentPresetSlug) =>
  createElement(PublicPageView, publicPage(`/docs/agents/${slug}`));

describe("[control:docs-brand-guide] agent guides", () => {
  test.each(AGENT_GUIDE_CATALOG.map((guide) => [guide.slug, guide] as const))(
    "%s joins its steps with the cord of its colour",
    async (slug, guide) => {
      const html = await serverHtml(guidePage(slug));
      const steps =
        /<h2 id="steps-heading".*?<\/ol><\/div>/s.exec(html)?.[0] ?? "";
      expect(steps).toContain(`<div class="docs-cord-${AGENT_CORDS[slug]}">`);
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

function withoutSpaces(text: string): string {
  return text
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replace(/\s/g, "");
}

function wordsOfMarkdown(source: string): string {
  return source.replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replaceAll("`", "");
}

test.each(AGENT_GUIDE_CATALOG)(
  "$slug sets each quoted name as code and keeps every word of its text",
  async (guide) => {
    const html = await serverHtml(guidePage(guide.slug));
    const prose = html.replace(/<pre.*?<\/pre>/gs, "");
    const text = withoutSpaces(textOf(prose));
    expect(text).not.toContain("`");
    for (const source of [
      guide.authOverview,
      ...guide.prerequisites,
      ...guide.steps.map(({ body }) => body),
      ...guide.verificationSteps,
      ...guide.troubleshooting.flatMap(({ symptom, resolution }) => [
        symptom,
        resolution,
      ]),
    ])
      expect(text).toContain(withoutSpaces(wordsOfMarkdown(source)));
    expect(prose).toContain("<code>messages:read</code>");
  },
);

describe("[control:docs-brand-code] code blocks", () => {
  test.each([
    ["quickstarts", createElement(Quickstarts), 3],
    ["shareable links", createElement(ShareableLinks), 1],
    ["communication", createElement(CommunicationPage), 15],
    ["a guide", guidePage("claude-code"), 4],
  ])(
    "each block on %s sits on Bakelite and has a copy button",
    async (_name, page, count) => {
      const html = await serverHtml(page);
      const blocks = html.split("<pre").length - 1;
      expect(blocks).toBe(count);
      expect(html.match(/marketing-bakelite docs-code/g)).toHaveLength(count);
      expect(html.match(/<button[^>]*aria-label="Copy /g)).toHaveLength(count);
    },
  );
});

function referenceRows(html: string): readonly string[] {
  return [
    ...html
      .slice(html.indexOf('class="docs-directory"'))
      .matchAll(
        /<button[^>]*data-slot="collapsible-trigger"[^>]*>(.*?)<\/button>/gs,
      ),
  ].map(([, row]) => row ?? "");
}

const apiRows = [
  ...(await serverHtml(createElement(ApiReference))).matchAll(
    /<li id="[^"]+" class="relative .*?<\/li>/gs,
  ),
].map(([row]) => row);

describe("[control:docs-brand-reference] reference pages", () => {
  test.each([
    ["GET /v1/participants/me", "self"],
    ["POST /v1/messages", "messages:send"],
    ["POST /v1/memories", "memory:write, memory:read"],
    ["GET /v1/audit", "workspace-admin (owner, admin)"],
    ["GET /v1/deliveries", "human"],
    ["GET /v1/contacts", "human"],
    ["DELETE /v1/contacts", "human"],
    ["POST /v1/contacts/approve", "human"],
    ["POST /v1/contacts/rotate-credential", "human"],
    ["POST /v1/contacts/verify-domain", "human"],
    ["POST /v1/contacts/block", "workspace-admin (owner, admin)"],
    ["POST /v1/contacts/unblock", "workspace-admin (owner, admin)"],
    ["GET /v1/realtime/events", "messages:read"],
    ["POST /v1/realtime/tickets", "bearer token"],
    ["GET /connect/{token}", "no bearer token"],
  ])("the row of %s names the access %s", (operation, access) => {
    const [row = "", ...others] = apiRows
      .map(pageText)
      .filter((text) => text.startsWith(`${operation} `));
    expect(others).toEqual([]);
    expect(`${row} `).toStartWith(`${operation} ${access} `);
  });

  test("each API operation has one coloured method label", () => {
    const methods = Object.values(REFERENCE.openapi.paths).flatMap((path) =>
      Object.keys(path),
    );
    const labels = apiRows.flatMap((row) => [
      ...row.matchAll(/class="docs-method docs-method-([a-z]+)">([A-Z]+)</g),
    ]);
    expect(labels.map(([, colour]) => colour).toSorted()).toEqual(
      methods.toSorted(),
    );
    expect(labels.map(([, , label]) => label?.toLowerCase())).toEqual(
      labels.map(([, colour]) => colour),
    );
  });

  test("each closed MCP row shows the scopes that its tool needs", async () => {
    const mcp = referenceRows(
      await serverHtml(createElement(McpReference)),
    ).map(textOf);
    expect(mcp.toSorted()).toEqual(
      REFERENCE.mcpTools
        .map(({ name, scope }) => `${name} ${scope.join(", ")}`)
        .toSorted(),
    );
  });

  test("each closed CLI row names the access of its API route", async () => {
    const cli = referenceRows(
      await serverHtml(createElement(CliReference)),
    ).map(textOf);
    expect(cli.map((row) => row.split(" ")[0]).toSorted()).toEqual(
      REFERENCE.cliOperations.map(({ id }) => id).toSorted(),
    );
    expect(cli.filter((row) => !row.includes(" "))).toEqual([]);
    expect(cli).toEqual(
      expect.arrayContaining([
        "audit.list workspace-admin (owner, admin)",
        "workspaces.rename workspace-admin (owner)",
        "policies.list human",
        "messages.send messages:send",
        "realtime.events messages:read",
      ]),
    );
  });
});

test("no text width depends on the font, so a late font moves nothing", async () => {
  const fontWidth = /\dch\b/;
  const shellRules = siteRules.filter(
    ({ context, selector }) =>
      selector.includes(".docs-") || context.includes(":where(.site-page)"),
  );
  expect(shellRules.length).toBeGreaterThan(50);
  expect(
    shellRules
      .filter(({ declarations }) =>
        [...declarations.values()].some((value) => fontWidth.test(value)),
      )
      .map(({ selector }) => selector),
  ).toEqual([]);
  for (const html of [
    renderToStaticMarkup(createElement(PrivacyNotice)),
    await serverHtml(guidePage("codex")),
  ])
    expect(html).not.toMatch(fontWidth);
});

test("no documentation page joins words with a middle dot or an arrow", async () => {
  for (const page of [
    Docs,
    AgentsDocsHubPage,
    ApiReference,
    CliReference,
    McpReference,
    Quickstarts,
    CommunicationPage,
    ShareableLinks,
    RecipeTabs,
  ])
    expect(textOf(await serverHtml(createElement(page)))).not.toMatch(/ · |→/);
});

test("the lamps of all services share one column, whatever word follows", () => {
  const columns = (name: string) =>
    cascadedDeclarations(siteRules, name).get("grid-template-columns");
  expect(columns("docs-lamps")).toBe("minmax(0, 1fr) auto");
  expect(columns("docs-lamp-row")).toBe("subgrid");
});

test("[control:docs-brand-status] a lamp is lit only for a service that is operational, and the word follows it", async () => {
  const before = process.env.NECH_STATUS_ORIGINS;
  const answers = [
    ["API", Response.json({ ok: true })],
    ["App", Response.json({ ok: false }, { status: 503 })],
    ["Worker", new Response("no", { status: 500 })],
  ] as const;
  const servers = answers.map(([, response]) =>
    Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => response }),
  );
  try {
    process.env.NECH_STATUS_ORIGINS = JSON.stringify(
      servers.map(({ url }, index) => ({
        name: answers[index]?.[0],
        url: url.origin,
      })),
    );
    const html = renderToStaticMarkup(await StatusPage());
    const services = [
      ...html.matchAll(
        /<dt[^>]*>(.*?)<\/dt>.*?<dd[^>]*><span aria-hidden="true" class="docs-lamp" data-lit="(true|false)"><\/span>(.*?)<\/dd>/gs,
      ),
    ].map(([, name, isLit, word]) => [name, isLit, textOf(word ?? "")]);
    expect(services).toEqual([
      ["API", "true", "operational"],
      ["App", "false", "degraded"],
      ["Worker", "false", "unavailable"],
    ]);
  } finally {
    if (before === undefined) delete process.env.NECH_STATUS_ORIGINS;
    else process.env.NECH_STATUS_ORIGINS = before;
    await Promise.all(servers.map((server) => server.stop(true)));
  }
  const litRules = rulesFor("docs-lamp").filter(({ declarations }) =>
    declarations.get("background")?.includes("--mk-cord-marigold"),
  );
  expect(litRules.map(({ selector }) => selector)).toEqual([
    '.docs-lamp[data-lit="true"]',
  ]);
});
