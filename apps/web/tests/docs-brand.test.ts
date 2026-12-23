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
import { AgentGuideView } from "../src/components/agent-guide-view";
import { currentDocsHref } from "../src/components/docs-nav";
import { DOCS_GROUPS } from "../src/components/docs/docs-pages";
import { RecipeTabs } from "../src/components/docs/recipe-tabs";
import { REFERENCE } from "../src/lib/reference.generated";
import {
  AGENT_GUIDE_CATALOG,
  AGENT_GUIDES_BY_SLUG,
  type AgentGuide,
} from "../src/lib/agent-guides";
import { serverHtml } from "./server-html";
import { cascadedDeclarations, selectorList, siteRules } from "./site-styles";

const GUIDE_CORDS = {
  claude: "signal",
  "claude-code": "signal",
  codex: "jade",
  muse: "cobalt",
  "muse-code": "cobalt",
  cursor: "marigold",
  "gemini-cli": "cobalt",
  chatgpt: "mist",
  grok: "bone",
  custom: "marigold",
} as const satisfies Record<AgentPresetSlug, string>;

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
      expect(
        html.split(`data-harness-icon="${resolveHarnessIconId(slug)}"`),
      ).toHaveLength(2);
  });

  test("the agent hub shows the logo of each agent on its card", () => {
    const html = renderToStaticMarkup(createElement(AgentsDocsHubPage));
    for (const slug of AGENT_PRESET_SLUGS) {
      const card = html.split(`data-testid="agent-guide-card-${slug}"`)[1];
      expect(card?.split("</li>")[0]).toContain(
        `data-harness-icon="${resolveHarnessIconId(slug)}"`,
      );
    }
  });
});

function guideHtml(guide: AgentGuide): Promise<string> {
  return serverHtml(createElement(AgentGuideView, { guide }));
}

describe("[control:docs-brand-guide] agent guides", () => {
  test.each(AGENT_GUIDE_CATALOG.map((guide) => [guide.slug, guide] as const))(
    "%s opens with its logo in its cord colour and joins its steps with that cord",
    async (slug, guide) => {
      const html = await guideHtml(guide);
      expect(html).toMatch(
        new RegExp(`^<article[^>]* class="docs-cord-${GUIDE_CORDS[slug]}"`),
      );
      const opening = html.slice(0, html.indexOf("<h1"));
      expect(opening).toContain(
        `data-harness-icon="${resolveHarnessIconId(slug)}"`,
      );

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

function withoutSpaces(text: string): string {
  return text
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replace(/\s/g, "");
}

test.each(AGENT_GUIDE_CATALOG)(
  "$slug sets each quoted name as code and keeps every word of its text",
  async (guide) => {
    const prose = (await guideHtml(guide)).replace(/<pre.*?<\/pre>/gs, "");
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
      expect(text).toContain(withoutSpaces(source.replaceAll("`", "")));
    expect(prose).toContain("<code>messages:read</code>");
  },
);

describe("[control:docs-brand-code] code blocks", () => {
  test.each([
    ["quickstarts", createElement(Quickstarts), 2],
    ["shareable links", createElement(ShareableLinks), 1],
    ["communication", createElement(CommunicationPage), 15],
    [
      "a guide",
      createElement(AgentGuideView, {
        guide: AGENT_GUIDES_BY_SLUG["claude-code"],
      }),
      4,
    ],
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
    ...html.matchAll(
      /<button[^>]*data-slot="collapsible-trigger"[^>]*>(.*?)<\/button>/gs,
    ),
  ].map(([, row]) => row ?? "");
}

const apiHtml = await serverHtml(createElement(ApiReference));

describe("[control:docs-brand-reference] reference pages", () => {
  test.each([
    ["GET /v1/participants/me", "self"],
    ["POST /v1/messages", "messages:send"],
    ["POST /v1/memories", "memory:write, memory:read"],
    ["GET /v1/audit", "workspace-admin (owner, admin)"],
    ["GET /v1/deliveries", "human"],
    ["GET /v1/realtime/events", "messages:read"],
    ["POST /v1/realtime/tickets", "bearer token"],
    ["GET /connect/{token}", "no bearer token"],
  ])("the closed row of %s names the access %s", (operation, access) => {
    expect(referenceRows(apiHtml).map(textOf)).toContain(
      `${operation} ${access}`,
    );
  });

  test("each API operation has one coloured method label", () => {
    const methods = Object.values(REFERENCE.openapi.paths).flatMap((path) =>
      Object.keys(path),
    );
    const labels = [
      ...apiHtml.matchAll(
        /class="docs-method docs-method-([a-z]+)">([A-Z]+)</g,
      ),
    ];
    expect(labels.map(([, colour]) => colour)).toEqual(methods);
    expect(labels.map(([, , label]) => label?.toLowerCase())).toEqual(methods);
  });

  test("each closed MCP row shows the scopes that its tool needs", async () => {
    const mcp = referenceRows(
      await serverHtml(createElement(McpReference)),
    ).map(textOf);
    expect(mcp).toEqual(
      REFERENCE.mcpTools.map(
        ({ name, scope }) => `${name} ${scope.join(", ")}`,
      ),
    );
  });

  test("each closed CLI row names the access of its API route", async () => {
    const cli = referenceRows(
      await serverHtml(createElement(CliReference)),
    ).map(textOf);
    expect(cli.map((row) => row.split(" ")[0])).toEqual(
      REFERENCE.cliOperations.map(({ id }) => id),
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
    await guideHtml(AGENT_GUIDES_BY_SLUG.codex),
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
