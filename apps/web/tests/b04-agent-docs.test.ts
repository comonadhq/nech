import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { AGENT_PRESET_SLUGS } from "@nech/contracts";
import nextConfig from "../next.config";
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
      "nech messages send --conversation #general",
    );

    const guidesSource = readFileSync(
      resolve(import.meta.dir, "..", "src", "lib", "agent-guides.ts"),
      "utf8",
    );
    expect(guidesSource).not.toMatch(
      /from\s+["'](?:effect|@effect\/|@nech\/domain)/,
    );
  });
});
