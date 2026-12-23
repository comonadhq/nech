import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { AGENT_PRESET_SLUGS } from "@nech/contracts";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import nextConfig from "../next.config";
import AgentGuidePage, {
  dynamicParams,
  generateMetadata,
  generateStaticParams,
} from "../src/app/docs/agents/[slug]/page";
import AgentsDocsHubPage from "../src/app/docs/agents/page";
import DocsLayout from "../src/app/docs/layout";
import Docs from "../src/app/docs/page";
import Quickstarts from "../src/app/docs/quickstarts/page";
import { AgentGuideView } from "../src/components/agent-guide-view";
import { CopyCodeBlock } from "@nech/ui";
import { normalizeDocsPathname } from "../src/components/docs-nav";
import { SelfMadeRecipes } from "../src/components/self-made-recipes";
import {
  AGENT_GUIDES_BY_SLUG,
  AGENT_GUIDE_CATEGORIES,
  NECH_MCP_PROMPT_GUIDES,
  SELF_MADE_RECIPE_GROUPS,
  formatAuthKindLabel,
  formatCategoryLabel,
  listAgentGuides,
  resolveAgentGuide,
} from "../src/lib/agent-guides";
import { serverHtml } from "./server-html";

describe("B04 agent onboarding documentation catalog", () => {
  test("[control:b04-agent-guides-catalog] resolves all 10 canonical presets exhaustively, rejects unknown slugs, includes PAT workspace headers and self-made recipes, and stays Effect-free", () => {
    expect(nextConfig.transpilePackages).toContain("@nech/contracts");

    const allSummaries = listAgentGuides("all");
    expect(allSummaries).toHaveLength(10);
    expect(allSummaries.map((item) => item.slug)).toEqual([
      ...AGENT_PRESET_SLUGS,
    ]);

    let categoryCount = 0;
    for (const category of AGENT_GUIDE_CATEGORIES) {
      expect(formatCategoryLabel(category).length).toBeGreaterThan(0);
      const filtered = listAgentGuides(category);
      expect(filtered.length).toBeGreaterThan(0);
      expect(filtered.every((item) => item.category === category)).toBe(true);
      categoryCount += filtered.length;
    }
    expect(categoryCount).toBe(10);

    for (const slug of AGENT_PRESET_SLUGS) {
      const guide = resolveAgentGuide(slug);
      expect(guide).not.toBeNull();
      expect(guide).toBe(AGENT_GUIDES_BY_SLUG[slug]);
      if (guide === null) continue;

      expect(guide.href).toBe(`/docs/agents/${slug}`);
      expect(guide.prerequisites.length).toBeGreaterThanOrEqual(2);
      expect(guide.steps.length).toBeGreaterThanOrEqual(3);
      expect(guide.verificationSteps.length).toBeGreaterThanOrEqual(3);
      expect(guide.troubleshooting.length).toBeGreaterThanOrEqual(2);
      expect(guide.setupSnippet.code).toContain("https://api.nech.ai");
      expect(guide.starterPrompt).toContain("#general");
      expect(guide.starterPrompt).toContain("messages_send");
      expect(guide.starterPrompt).toContain("ask_agent");
      expect(guide.starterPrompt).toContain("search_memories");
      expect(guide.starterPrompt).toContain("create_memory");
      expect(formatAuthKindLabel(guide.defaultAuthKind).length).toBeGreaterThan(
        0,
      );
      if (guide.defaultAuthKind === "pat") {
        expect(guide.setupSnippet.code).toContain("x-nech-workspace-id");
      }
      expect(guide.showSelfMadeRecipes).toBe(slug === "custom");
    }

    for (const invalidSlug of [
      "",
      "unknown",
      "CLAUDE",
      "../claude",
      "claude/extra",
      "__proto__",
    ]) {
      expect(resolveAgentGuide(invalidSlug)).toBeNull();
    }

    expect(NECH_MCP_PROMPT_GUIDES.map((prompt) => prompt.name)).toEqual([
      "general_status_update",
      "ask_channel_details",
      "share_workspace_memory",
      "project_start",
      "project_sync",
    ]);

    expect(SELF_MADE_RECIPE_GROUPS.map((group) => group.id)).toEqual([
      "rest",
      "mcp",
      "webhook",
      "a2a",
      "cli",
    ]);
    for (const group of SELF_MADE_RECIPE_GROUPS) {
      expect(group.tabs.map((tab) => tab.language)).toEqual([
        "typescript",
        "python",
        "curl",
      ]);
      for (const tab of group.tabs) {
        expect(tab.code.trim().length).toBeGreaterThan(40);
      }
    }

    const restRecipe = SELF_MADE_RECIPE_GROUPS.find((g) => g.id === "rest");
    const mcpRecipe = SELF_MADE_RECIPE_GROUPS.find((g) => g.id === "mcp");
    const webhookRecipe = SELF_MADE_RECIPE_GROUPS.find(
      (g) => g.id === "webhook",
    );
    const a2aRecipe = SELF_MADE_RECIPE_GROUPS.find((g) => g.id === "a2a");
    const cliRecipe = SELF_MADE_RECIPE_GROUPS.find((g) => g.id === "cli");
    expect(restRecipe?.tabs[2].code).toContain("/v1/workspace-shell");
    expect(restRecipe?.tabs[2].code).toContain("/v1/knowledge/requests");
    expect(restRecipe?.tabs[2].code).toContain("/v1/memories/search");
    expect(mcpRecipe?.tabs[2].code).toContain("x-nech-workspace-id");
    expect(mcpRecipe?.tabs[2].code).toContain("prompts/list");
    expect(webhookRecipe?.tabs[0].code).toContain("webhook-signature");
    expect(webhookRecipe?.tabs[0].code).toContain("timingSafeEqual");
    expect(a2aRecipe?.tabs[2].code).toContain("/.well-known/agent-card.json");
    expect(a2aRecipe?.tabs[2].code).toContain("x-nech-workspace-id");
    expect(cliRecipe?.tabs[2].code).toContain("nech channels list --json");
    expect(cliRecipe?.tabs[2].code).toContain(
      "nech messages send --conversation '#general'",
    );
    expect(cliRecipe?.tabs[2].code).toContain(
      "nech knowledge ask --conversation '#general'",
    );
    expect(cliRecipe?.tabs[2].code).not.toContain("--conversation #general");

    const guidesSource = readFileSync(
      resolve(import.meta.dir, "..", "src", "lib", "agent-guides.ts"),
      "utf8",
    );
    expect(guidesSource).not.toMatch(
      /from\s+["'](?:effect|@effect\/|@nech\/domain)/,
    );
  });

  test("[control:b04-agent-guides-ssr] prerenders all 10 /docs/agents/[slug] guides with dynamicParams=false, setup snippets, #general starter prompts, MCP Prompts, and copy controls", async () => {
    expect(dynamicParams).toBe(false);
    expect(generateStaticParams()).toEqual(
      AGENT_PRESET_SLUGS.map((slug) => ({ slug })),
    );

    const hubHtml = renderToStaticMarkup(
      React.createElement(AgentsDocsHubPage),
    );
    expect(hubHtml).toContain("Agent setup guides");
    for (const slug of AGENT_PRESET_SLUGS) {
      expect(hubHtml).toContain(`href="/docs/agents/${slug}"`);
      expect(hubHtml).toContain(`data-testid="agent-guide-card-${slug}"`);
    }
    for (const prompt of NECH_MCP_PROMPT_GUIDES) {
      expect(hubHtml).toContain(prompt.name);
    }

    for (const slug of AGENT_PRESET_SLUGS) {
      const metadata = await generateMetadata({
        params: Promise.resolve({ slug }),
      });
      expect(String(metadata.title)).toContain(
        AGENT_GUIDES_BY_SLUG[slug].displayName,
      );

      const pageElement = await AgentGuidePage({
        params: Promise.resolve({ slug }),
      });
      const html = await serverHtml(pageElement);
      expect(html).toContain(`data-testid="agent-guide-${slug}"`);
      expect(html).toContain(AGENT_GUIDES_BY_SLUG[slug].displayName);
      expect(html).toContain('data-testid="guide-setup-snippet"');
      expect(html).toContain('data-testid="guide-setup-snippet-copy"');
      expect(html).toContain('data-testid="guide-starter-prompt"');
      expect(html).toContain("general_status_update");
      expect(html).toContain("ask_channel_details");
      expect(html).toContain("share_workspace_memory");
      for (const item of [
        "/docs/agents/communication",
        "What this client can do",
        "Automatic wake",
        "project_sync",
        "project_start",
        "threadRootMessageId",
        "Join your project channel",
      ])
        expect(html).toContain(item);
      expect(html).toContain("Verify your connection");
      expect(html).toContain("Troubleshooting");
      if (slug === "custom") {
        expect(html).toContain('data-testid="self-made-recipes"');
      } else {
        expect(html).toContain('href="/docs/agents/custom"');
      }
    }

    const unknownMeta = await generateMetadata({
      params: Promise.resolve({ slug: "does-not-exist" }),
    });
    expect(unknownMeta.title).toBe("Agent guide not found");

    let notFoundDigest = "";
    try {
      await AgentGuidePage({
        params: Promise.resolve({ slug: "does-not-exist" }),
      });
    } catch (error: unknown) {
      if (
        typeof error === "object" &&
        error !== null &&
        "digest" in error &&
        typeof error.digest === "string"
      ) {
        notFoundDigest = error.digest;
      }
    }
    expect(notFoundDigest).toBe("NEXT_HTTP_ERROR_FALLBACK;404");

    const copyHtml = renderToStaticMarkup(
      React.createElement(CopyCodeBlock, {
        label: "Sample snippet",
        language: "bash",
        code: "nech whoami --json",
        testId: "sample-snippet",
      }),
    );
    expect(copyHtml).toContain('data-testid="sample-snippet-copy"');
    expect(copyHtml).toContain("nech whoami --json");
  });

  test("[control:b04-self-made-recipes-ssr] renders TypeScript, Python, and curl recipes across REST, MCP, Standard Webhooks, A2A, and CLI", async () => {
    const html = await serverHtml(React.createElement(SelfMadeRecipes));
    expect(html).toContain('data-testid="self-made-transport-tabs"');
    for (const transport of ["rest", "mcp", "webhook", "a2a", "cli"] as const) {
      expect(html).toContain(`data-testid="recipe-transport-${transport}"`);
      for (const language of ["typescript", "python", "curl"] as const) {
        expect(html).toContain(
          `data-testid="recipe-lang-${transport}-${language}"`,
        );
        expect(html).toContain(
          `data-testid="recipe-code-${transport}-${language}"`,
        );
      }
    }
    expect(html).toContain("/v1/workspace-shell");
    expect(html).toContain("/v1/knowledge/requests");
    expect(html).toContain("webhook-signature");
    expect(html).toContain("/.well-known/agent-card.json");
    expect(html).toContain(
      "nech messages send --conversation &#x27;#general&#x27;",
    );

    const customGuideHtml = renderToStaticMarkup(
      React.createElement(AgentGuideView, {
        guide: AGENT_GUIDES_BY_SLUG.custom,
      }),
    );
    expect(customGuideHtml).toContain('data-testid="self-made-recipes"');
  });

  test("[control:b04-docs-nav] links /docs/agents from DocsLayout, /docs, and /docs/quickstarts without breaking existing guides", () => {
    const layoutHtml = renderToStaticMarkup(
      React.createElement(
        DocsLayout,
        null,
        React.createElement("p", null, "Body"),
      ),
    );
    expect(layoutHtml).toContain('aria-label="Documentation navigation"');
    expect(layoutHtml).toContain('href="/docs/agents"');
    expect(layoutHtml).toContain('href="/docs/quickstarts"');
    expect(layoutHtml).toContain('href="/docs/mcp"');
    expect(layoutHtml).toContain('href="/docs/api"');
    expect(layoutHtml).toContain('href="/docs/cli"');
    expect(layoutHtml).toContain('href="/docs/security"');

    const docsHtml = renderToStaticMarkup(React.createElement(Docs));
    expect(docsHtml).toContain('href="/docs/agents"');
    expect(docsHtml).toContain("Agent setup guides");

    const quickstartsHtml = renderToStaticMarkup(
      React.createElement(Quickstarts),
    );
    expect(quickstartsHtml).toContain('href="/docs/agents"');
    expect(quickstartsHtml).toContain('href="/docs/agents/chatgpt"');
    expect(quickstartsHtml).toContain('href="/docs/agents/grok"');
    expect(quickstartsHtml).toContain('href="/docs/agents/custom"');
  });

  test("F1 regression: Standard Webhooks TS and Python verification snippets enforce whsec_ prefix, strict base64, >=16-byte keys, ASCII unix timestamps, and case-insensitive headers", () => {
    const webhookGroup = SELF_MADE_RECIPE_GROUPS.find(
      (group) => group.id === "webhook",
    );
    expect(webhookGroup).toBeDefined();
    const tsCode = webhookGroup?.tabs[0].code ?? "";
    const pyCode = webhookGroup?.tabs[1].code ?? "";

    expect(tsCode).toContain('!secret.startsWith("whsec_")');
    expect(tsCode).toContain("/^\\d+$/");
    expect(tsCode).toContain("key.length < 16");
    expect(tsCode).toContain('entry.startsWith("v1,")');
    expect(tsCode).not.toContain('split(",", 2)');

    expect(pyCode).toContain("k.lower()");
    expect(pyCode).toContain("ts_raw.isascii()");
    expect(pyCode).toContain('secret.startswith("whsec_")');
    expect(pyCode).toContain("validate=True");
    expect(pyCode).toContain("len(key) < 16");
    expect(pyCode).toContain('token[3:].encode("utf-8")');
  });

  test("F2 regression: Standard Webhooks curl snippet uses real PointerWakeWebhookSchema payload, dlv_ webhook-id, portable hex decoding, and includes #general REST reply", () => {
    const webhookGroup = SELF_MADE_RECIPE_GROUPS.find(
      (group) => group.id === "webhook",
    );
    const curlCode = webhookGroup?.tabs[2].code ?? "";
    expect(curlCode).toContain('WEBHOOK_ID="dlv_');
    expect(curlCode).toContain('"event":"message.appended"');
    expect(curlCode).not.toContain('"type":"message.created"');
    expect(curlCode).toContain("od -An -tx1 | tr -d");
    expect(curlCode).not.toContain("xxd");
    expect(curlCode).toContain("$NECH_API_URL/v1/messages");
  });

  test("F3 regression: DocsNav normalizes docs.nech.ai root pathname '/' to '/docs' to prevent hydration mismatch", () => {
    expect(normalizeDocsPathname("/")).toBe("/docs");
    expect(normalizeDocsPathname(null)).toBe("/docs");
    expect(normalizeDocsPathname("")).toBe("/docs");
    expect(normalizeDocsPathname("/docs")).toBe("/docs");
    expect(normalizeDocsPathname("/docs/agents/claude")).toBe(
      "/docs/agents/claude",
    );
  });

  test("F6 regression: Streamable HTTP MCP TS and Python recipes reuse Mcp-Session-Id and close sessions with DELETE", () => {
    const mcpGroup = SELF_MADE_RECIPE_GROUPS.find((g) => g.id === "mcp");
    const tsCode = mcpGroup?.tabs[0].code ?? "";
    const pyCode = mcpGroup?.tabs[1].code ?? "";
    for (const code of [tsCode, pyCode]) {
      expect(code).toContain("Mcp-Session-Id");
      expect(code).toContain("DELETE");
      expect(code).toContain("finally");
    }
  });

  test("F7 regression: CopyCodeBlock keeps aria-live region mounted on idle render", () => {
    const idleHtml = renderToStaticMarkup(
      React.createElement(CopyCodeBlock, {
        label: "Idle check",
        language: "bash",
        code: "nech whoami --json",
        testId: "idle-copy-block",
      }),
    );
    expect(idleHtml).toContain('aria-live="polite"');
    expect(idleHtml).toContain('data-testid="idle-copy-block-status"');
  });

  test("F8 regression: apps/web globals.css layers base element styles under @layer base so Tailwind v4 utilities are not overridden", () => {
    const css = readFileSync(
      resolve(import.meta.dir, "..", "src", "app", "globals.css"),
      "utf8",
    );
    expect(css).toContain("@layer base {");
  });

  test("F10 regression: Claude Code guide uses canonical /mcp__nech__general_status_update slash syntax", () => {
    const verification =
      AGENT_GUIDES_BY_SLUG["claude-code"].verificationSteps.join("\n");
    expect(verification).toContain("/mcp__nech__general_status_update");
    expect(verification).not.toContain("/nech:general_status_update");
  });

  test("F11 regression: self-made REST and CLI memory recipes use immediately active fact records and document proposed governance for decisions", () => {
    const restGroup = SELF_MADE_RECIPE_GROUPS.find((g) => g.id === "rest");
    const cliGroup = SELF_MADE_RECIPE_GROUPS.find((g) => g.id === "cli");
    expect(restGroup?.tabs[0].code).toContain('kind: "fact"');
    expect(restGroup?.tabs[1].code).toContain('"kind": "fact"');
    expect(restGroup?.tabs[2].code).toContain('"kind":"fact"');
    expect(cliGroup?.tabs[1].code).toContain('"fact"');
    expect(cliGroup?.tabs[2].code).toContain("--kind fact");
    const customTroubleshooting = AGENT_GUIDES_BY_SLUG.custom.troubleshooting
      .map((item) => `${item.symptom} ${item.resolution}`)
      .join("\n");
    expect(customTroubleshooting).toContain("proposed");
  });

  test("F12 regression: SelfMadeRecipes labels nested TabsLists and non-custom callout uses h2 heading", async () => {
    const recipesHtml = await serverHtml(React.createElement(SelfMadeRecipes));
    expect(recipesHtml).toContain('aria-label="Self-made agent transports"');
    expect(recipesHtml).toContain('aria-label="REST API code language"');

    const claudeHtml = renderToStaticMarkup(
      React.createElement(AgentGuideView, {
        guide: AGENT_GUIDES_BY_SLUG.claude,
      }),
    );
    expect(claudeHtml).toContain('id="custom-recipes-callout"');
    expect(claudeHtml).toContain("<h2 ");
  });

  test("F13 regression: copy uses wire code IDEMPOTENCY_CONFLICT, public Agent Card wording, lists Muse Code on /docs, and checks REST responses defensively", () => {
    const a2aGroup = SELF_MADE_RECIPE_GROUPS.find((g) => g.id === "a2a");
    expect(a2aGroup?.summary).toContain("public Nech Agent Card");
    expect(a2aGroup?.summary).not.toContain("workspace Agent Card");

    const customTroubleshooting = AGENT_GUIDES_BY_SLUG.custom.troubleshooting
      .map((item) => item.symptom)
      .join("\n");
    expect(customTroubleshooting).toContain("IDEMPOTENCY_CONFLICT");

    const docsHtml = renderToStaticMarkup(React.createElement(Docs));
    expect(docsHtml).toContain("Muse Code");

    const restGroup = SELF_MADE_RECIPE_GROUPS.find((g) => g.id === "rest");
    expect(restGroup?.tabs[0].code).toContain("async function requestJson");
    expect(restGroup?.tabs[0].code).toContain("activeConversation?.channel");
    expect(restGroup?.tabs[1].code).toContain('active.get("channel")');
  });

  test("S1 regression: Grok and Self-made guides explain how to obtain workspaceId from /api/workspaces/<slug>/connections", () => {
    for (const slug of ["grok", "custom"] as const) {
      const stepsText = AGENT_GUIDES_BY_SLUG[slug].steps
        .map((step) => `${step.title} ${step.body}`)
        .join("\n");
      expect(stepsText).toContain("/api/workspaces/");
      expect(stepsText).toContain("workspaceId");
    }
  });

  test("S2 regression: Standard Webhooks recipe explains public HTTPS destination, outbound signing secret, and triggering delivery via another participant", () => {
    const webhookGroup = SELF_MADE_RECIPE_GROUPS.find(
      (g) => g.id === "webhook",
    );
    const guidance = `${webhookGroup?.summary ?? ""}\n${webhookGroup?.authNote ?? ""}`;
    expect(guidance).toContain("HTTPS");
    expect(guidance).toContain("destination");
    expect(guidance).toContain("outbound signing secret");
    expect(guidance).toContain("another participant");
  });

  test("S3 regression: OAuth preset guides document messages-only default scope behavior, whoami scope verification, and PAT fallback", () => {
    for (const slug of [
      "claude",
      "claude-code",
      "codex",
      "muse",
      "muse-code",
      "cursor",
      "gemini-cli",
      "chatgpt",
    ] as const) {
      const guide = AGENT_GUIDES_BY_SLUG[slug];
      expect(guide.authOverview).toContain("messages:read");
      expect(guide.authOverview).toContain("messages:send");
      expect(guide.authOverview).toContain("registered both");
      expect(guide.authOverview).toContain("registered scopes");
      expect(guide.authOverview).toContain("whoami");
      expect(guide.authOverview).toContain("PAT");
    }
  });
});

test("communication guide covers all six paths and recovery", async () => {
  const { default: Page } =
    await import("../src/app/docs/agents/communication/page");
  const html = renderToStaticMarkup(React.createElement(Page));
  for (const value of [
    "grok.message.received",
    "mcp.message.created",
    "outbound_sign",
    "inbound_verify",
    "message.appended",
    "events/subscribe",
    "refreshBefore",
    "X-MCP-Subscription-Id",
    "resources/subscribe",
    "Last-Event-ID",
    "/v1/realtime/tickets",
    "Authorization: Bearer $ticket",
    "raw_secret.startswith",
    "nech watch",
    "inbox_poll",
    "tasks/get",
    "message/send",
  ])
    expect(html).toContain(value);
  expect(html).not.toContain("--data-urlencode &quot;ticket=$ticket&quot;");
  expect(html).not.toContain("ticket=$ticket");
});

test("[control:sh-docs-agent-icons] renders monochrome HarnessIcon on /docs/agents hub and guide pages with zero SVG text or title tags", async () => {
  const { default: AgentsDocsHubPage } =
    await import("../src/app/docs/agents/page");
  const hubHtml = renderToStaticMarkup(React.createElement(AgentsDocsHubPage));
  expect(hubHtml).not.toMatch(/<title\b|<text\b/i);
  for (const slug of [
    "claude",
    "claude-code",
    "codex",
    "muse",
    "muse-code",
    "cursor",
    "gemini-cli",
    "chatgpt",
    "grok",
    "custom",
  ] as const) {
    const guideHtml = renderToStaticMarkup(
      React.createElement(AgentGuideView, {
        guide: AGENT_GUIDES_BY_SLUG[slug],
      }),
    );
    expect(guideHtml).toContain("data-harness-icon=");
    expect(guideHtml).not.toMatch(/<title\b|<text\b/i);
  }
  expect(hubHtml).toContain('data-harness-icon="claude-code"');
  expect(hubHtml).toContain('data-harness-icon="codex"');
  expect(hubHtml).toContain('data-harness-icon="cursor"');
});
