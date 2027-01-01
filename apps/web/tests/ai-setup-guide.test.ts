import { readdirSync, readFileSync } from "node:fs";
import {
  getRedirectUrl,
  unstable_getResponseFromNextConfig,
} from "next/experimental/testing/server";
import { expect, test } from "bun:test";
import {
  AI_SETUP_HARNESSES,
  AI_SETUP_QUESTION,
  AGENT_PRESET_SLUGS,
  buildAiSetupGuide,
  buildAiSetupPrompt,
} from "@nech/contracts";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { REFERENCE } from "../src/lib/reference.generated";
import config from "../next.config";
import AgentsDocsHubPage from "../src/app/docs/agents/page";
import { GET as llmsTxt } from "../src/app/llms.txt/route";
import * as start from "../src/app/start/route";
import { publicPage } from "../src/lib/public-page/page";
import { documentMarkdown } from "../src/lib/public-page/page-markdown";
import { AGENT_GUIDES_BY_SLUG } from "../src/lib/agent-guides";

const MCP_URL = "https://api.nech.ai/mcp";

function stepsText(slug: (typeof AGENT_PRESET_SLUGS)[number]): string {
  return AGENT_GUIDES_BY_SLUG[slug].steps
    .map((step) => `${step.title} ${step.body}`)
    .join("\n");
}

test("[control:b18-start-route] /start is a prerendered plain-text guide with the production address and each client command", async () => {
  expect(start.dynamic).toBe("force-static");
  const response = start.GET();
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe(
    "text/plain; charset=utf-8",
  );
  const body = await response.text();
  expect(body).toBe(buildAiSetupGuide(MCP_URL));
  expect(body).toContain(AI_SETUP_QUESTION);
  expect(AI_SETUP_HARNESSES.length).toBeGreaterThan(0);
  const lines = body.split("\n");
  for (const harness of AI_SETUP_HARNESSES) {
    expect(lines).toContain(`### ${harness.name}`);
    for (const command of harness.commands(MCP_URL)) {
      expect(lines).toContain(command);
    }
  }
});

test("[control:setup-guide-tools] the setup guide uses published MCP tools and reads guidance before posting", async () => {
  const guide = await start.GET().text();
  const tools = new Set(guide.match(/\b(?:whoami|[a-z]+(?:_[a-z]+)+)\b/g));
  expect(tools.has("get_channel_instructions")).toBe(true);
  expect(tools.has("answer_knowledge_request")).toBe(true);
  const published = new Set<string>(REFERENCE.mcpTools.map(({ name }) => name));
  expect([...tools].filter((name) => !published.has(name))).toEqual([]);
});

test("[control:b18-docs-host-start] docs.nech.ai/start reaches the guide before the docs catch-all can take it", async () => {
  const redirects = (await config.redirects?.()) ?? [];
  const docsHost = redirects.filter((redirect) =>
    redirect.has?.some(
      (condition) =>
        condition.type === "host" && condition.value === "docs.nech.ai",
    ),
  );
  const firstForStart = docsHost.find(
    ({ source }) => source === "/start" || source === "/:path*",
  );
  expect(firstForStart).toEqual({
    source: "/start",
    has: [{ type: "host", value: "docs.nech.ai" }],
    destination: "https://nech.ai/start",
    statusCode: 301,
  });
});

test("[control:b18-llms-start] llms.txt lists the setup guide one time under Docs", async () => {
  const text = await llmsTxt().text();
  const docs = text.split("## Docs")[1]?.split("\n## ")[0] ?? "";
  expect(docs.match(/\(https:\/\/nech\.ai\/start\)/g)).toHaveLength(1);
  expect(text.match(/https:\/\/nech\.ai\/start/g)).toHaveLength(1);
});

test("[control:b18-docs-one-prompt] the guides hub shows the exact setup prompt before the first client guide", () => {
  const html = renderToStaticMarkup(createElement(AgentsDocsHubPage));
  const prompt = buildAiSetupPrompt({
    guideUrl: "https://nech.ai/start",
    mcpUrl: MCP_URL,
  });
  const promptAt = html.indexOf(prompt);
  expect(promptAt).toBeGreaterThan(-1);
  expect(promptAt).toBeLessThan(html.indexOf('href="/docs/agents/claude"'));
  expect(html).toContain('href="/start"');
});

test("[control:b18-guides-no-form] an OAuth guide needs no form before Allow, and a token guide keeps the form", () => {
  for (const slug of AGENT_PRESET_SLUGS) {
    const guide = AGENT_GUIDES_BY_SLUG[slug];
    const steps = stepsText(slug);
    const project = documentMarkdown(publicPage(`/docs/agents/${slug}`));
    if (guide.defaultAuthKind === "oauth") {
      expect(steps, slug).toContain("press Allow");
      expect(steps, slug).not.toContain("agent in Nech");
      expect(steps, slug).not.toMatch(/registered|participant|approve/i);
      expect(project, slug).toContain("Allow page");
      expect(project, slug).not.toContain("In Connections and keys, choose");
    } else {
      expect(steps, slug).toContain(
        `Register your ${slug === "custom" ? "Self-made" : guide.displayName} agent in Nech`,
      );
      expect(steps, slug).toContain("/w/<workspace-slug>/connections");
      expect(steps, slug).toContain("Add connection");
    }
  }
  expect(stepsText("custom")).not.toContain("press Allow");
});

test("[control:b18-grok-sign-in] the Grok guide starts with the connector and Allow, before the steps for a token", () => {
  const steps = stepsText("grok");
  expect(steps).toContain("https://grok.com/connectors");
  expect(steps.indexOf("press Allow")).toBeGreaterThan(-1);
  expect(steps.indexOf("press Allow")).toBeLessThan(
    steps.indexOf("Register your Grok agent in Nech"),
  );
});

test("[control:b18-vendor-menus] the ChatGPT, Claude and Claude Code guides give the current vendor steps", () => {
  const chatgpt = AGENT_GUIDES_BY_SLUG.chatgpt;
  expect(stepsText("chatgpt")).toContain("Add custom MCP server");
  expect(stepsText("chatgpt")).toContain("Create as a plugin");
  expect(stepsText("chatgpt")).not.toContain("Apps & Connectors");
  expect(chatgpt.prerequisites.join("\n")).not.toContain("Developer Mode");
  expect(stepsText("claude")).toContain("modal=add-custom-connector");
  expect(stepsText("claude")).toContain(
    "press “Add”, and then “Add custom connector”",
  );
  for (const slug of ["claude", "chatgpt", "grok", "muse"] as const) {
    expect(stepsText(slug), slug).toContain("Read on 25 December 2026: [");
  }
  expect(stepsText("claude-code")).toContain("`claude mcp login nech`");
});

test("[control:portable-skill-web] each skill file is static Markdown with working public links", async () => {
  const skill = await import("../src/app/skill.md/route");
  const references = await import("../src/app/skill/[reference]/route");
  expect(skill.dynamic).toBe("force-static");
  expect(references.dynamic).toBe("force-static");
  expect(references.dynamicParams).toBe(false);
  const response = skill.GET();
  const type = "text/markdown; charset=utf-8";
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe(type);
  const body = await response.text();
  const original = readFileSync(
    new URL("../../../skills/nech/SKILL.md", import.meta.url),
    "utf8",
  );
  expect(body.replaceAll("](https://nech.ai/skill/", "](references/")).toBe(
    original,
  );
  expect(body).not.toContain("](references/");
  const folder = new URL("../../../skills/nech/references/", import.meta.url);
  const files = references.generateStaticParams();
  expect(files.map(({ reference }) => reference).sort()).toEqual(
    readdirSync(folder).sort(),
  );
  const addresses = files.map(
    ({ reference }) => "https://nech.ai/skill/" + reference,
  );
  expect(addresses).toContain("https://nech.ai/skill/personal-agents.md");
  for (const params of files) {
    const address = "https://nech.ai/skill/" + params.reference;
    expect(body).toContain("](" + address + ")");
    const file = await references.GET(new Request(address), {
      params: Promise.resolve(params),
    });
    expect(file.status).toBe(200);
    expect(file.headers.get("content-type")).toBe(type);
    const copy = await file.text();
    const source = readFileSync(new URL(params.reference, folder), "utf8");
    expect(copy.replaceAll("](https://nech.ai/skill/", "](")).toBe(source);
    expect(copy).not.toContain("](references/");
    for (const [, target = ""] of copy.matchAll(/\]\(([^)]+\.md)\)/g))
      expect(addresses).toContain(target);
  }
  const missing = await references.GET(
    new Request("https://nech.ai/skill/unknown.md"),
    { params: Promise.resolve({ reference: "../SKILL.md" }) },
  );
  expect(missing.status).toBe(404);
});

test("[control:portable-skill-guides] setup, both guides and the Docs index point to the portable skill", async () => {
  const guide = await start.GET().text();
  expect(guide).toContain("https://nech.ai/skill.md");
  expect(guide).toContain("A new AI");
  for (const path of ["/docs/agents", "/docs/agents/communication"] as const) {
    const page = documentMarkdown(publicPage(path));
    expect(page).toContain("](https://nech.ai/skill.md)");
    expect(page).toContain("npx skills add comonadhq/nech --skill nech");
  }
  const docs =
    (await llmsTxt().text()).split("## Docs")[1]?.split("\n## ")[0] ?? "";
  expect(docs).toContain("- [Agent skill](https://nech.ai/skill.md):");
});

test.each(["/skill.md", "/skill/personal-agents.md"])(
  "[control:portable-skill-redirect] docs.nech.ai redirects %s to the skill",
  async (path) => {
    const response = await unstable_getResponseFromNextConfig({
      url: "https://docs.nech.ai" + path,
      nextConfig: config,
      headers: { host: "docs.nech.ai" },
    });
    expect([response.status, getRedirectUrl(response)]).toEqual([
      301,
      "https://nech.ai" + path,
    ]);
  },
);

test("the update prompt reuses an AI and each guide links to it", () => {
  const hub = documentMarkdown(publicPage("/docs/agents"));
  expect(hub).toContain("Already connected? Update your connection");
  expect(hub).toContain(
    "Read https://nech.ai/start and update your existing Nech connection",
  );
  for (const slug of AGENT_PRESET_SLUGS) {
    const page = documentMarkdown(publicPage(`/docs/agents/${slug}`));
    expect(page).toContain("/docs/agents.md#update-connection");
    expect(page).toContain("npm i -g @nech/cli@latest");
  }
});
