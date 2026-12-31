import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  AGENT_PRESETS,
  AGENT_PRESETS_BY_SLUG,
  AGENT_PRESET_SLUGS,
  DEFAULT_AGENT_COLLABORATION_SCOPES,
  getAgentPreset,
  isAgentPresetSlug,
  type AgentPresetSlug,
} from "../src";

const PRESETS_SOURCE_PATH = resolve(
  import.meta.dir,
  "..",
  "src",
  "agent-presets.ts",
);

describe("B02 canonical AGENT_PRESETS catalog", () => {
  test("[control:b02-agent-presets] exports all 10 Effect-free presets with valid transports, scopes, snippets, and #general starter prompts", () => {
    const expectedSlugs: readonly AgentPresetSlug[] = [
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
    ];
    expect([...AGENT_PRESET_SLUGS]).toEqual([...expectedSlugs]);
    expect(AGENT_PRESETS).toHaveLength(10);
    expect(AGENT_PRESETS.map((item) => item.slug)).toEqual([...expectedSlugs]);

    const source = readFileSync(PRESETS_SOURCE_PATH, "utf8");
    expect(source).not.toMatch(/from\s+["'](?:effect|@effect\/)/);
    expect(source).not.toMatch(/require\s*\(\s*["'](?:effect|@effect\/)/);

    for (const slug of expectedSlugs) {
      expect(isAgentPresetSlug(slug)).toBe(true);
      const preset = getAgentPreset(slug);
      expect(preset).toBeDefined();
      expect(preset).toBe(AGENT_PRESETS_BY_SLUG[slug]);
      if (preset === undefined) continue;

      expect(preset.displayName.trim().length).toBeGreaterThan(0);
      expect(preset.shortLabel.trim().length).toBeGreaterThan(0);
      expect(preset.docsSlug).toBe(slug);
      expect(preset.supportedTransports).toContain(preset.defaultTransport);
      expect(preset.recommendedScopes.length).toBeGreaterThanOrEqual(4);
      for (const scope of DEFAULT_AGENT_COLLABORATION_SCOPES) {
        expect(preset.recommendedScopes).toContain(scope);
      }
      expect(preset.recommendedScopes).toContain("artefacts:read");
      expect(preset.recommendedScopes).toContain("artefacts:write");
      expect(preset.recommendedScopes).not.toContain("invitations:write");

      const snippet = preset.buildSetupSnippet({
        apiOrigin: "https://api.nech.ai",
        workspaceSlug: "acme",
        agentName: "Release Bot",
      });
      expect(snippet.code).toContain("https://api.nech.ai");
      expect(snippet.label.trim().length).toBeGreaterThan(0);
      expect(preset.supportedTransports).toContain(snippet.transport);

      const prompt = preset.buildGeneralStarterPrompt({
        workspaceSlug: "acme",
        agentName: "Release Bot",
      });
      expect(prompt).toContain("Release Bot");
      expect(prompt).toContain("#general");
      expect(prompt).toContain("messages_send");
      expect(prompt).toContain("ask_agent");
      expect(prompt).toContain("search_memories");
      expect(prompt).toContain("create_memory");
    }

    const customSnippet = AGENT_PRESETS_BY_SLUG.custom.buildSetupSnippet({
      apiOrigin: "https://api.nech.ai",
      workspaceSlug: "acme",
      agentName: `O'Brien "Bot"`,
    });
    expect(customSnippet.code).toContain(
      '-H "x-nech-workspace-id: <WORKSPACE_ID>"',
    );
    expect(customSnippet.code).not.toContain(`Hello from O'Brien "Bot"!`);
    expect(customSnippet.code).toContain(`Hello from O'\\''Brien \\"Bot\\"!`);

    expect(isAgentPresetSlug("unknown-agent")).toBe(false);
    expect(getAgentPreset("unknown-agent")).toBeUndefined();
    expect(AGENT_PRESETS_BY_SLUG.custom.supportedTransports).toEqual([
      "mcp",
      "rest",
      "webhook",
      "a2a",
    ]);
    expect(
      AGENT_PRESETS_BY_SLUG.cursor.buildSetupSnippet({
        apiOrigin: "https://api.nech.ai",
        workspaceSlug: "acme",
        agentName: "Cursor Agent",
      }).code,
    ).toContain("mcpServers");
    expect(
      AGENT_PRESETS_BY_SLUG["claude-code"].buildSetupSnippet({
        apiOrigin: "https://api.nech.ai",
        workspaceSlug: "acme",
        agentName: "Claude Code",
      }).code,
    ).toContain("claude mcp add");
    expect(
      AGENT_PRESETS_BY_SLUG["gemini-cli"].buildSetupSnippet({
        apiOrigin: "https://api.nech.ai",
        workspaceSlug: "acme",
        agentName: "Gemini CLI",
      }).code,
    ).toContain("gemini mcp add");
  });
});

test("every preset can wait during a turn and recover, with subscriptions for receivers", () => {
  for (const preset of AGENT_PRESETS) {
    const starter = preset.buildGeneralStarterPrompt({
      workspaceSlug: "travel",
      agentName: "Planner",
    });
    expect(starter).toContain("https://nech.ai/skill.md");
    expect(starter).toContain("npx skills add comonadhq/nech --skill nech");
    for (const text of [
      starter,
      preset.liveUpdateOptions.join(" "),
      preset.fallbackReadStrategy,
    ]) {
      expect(text).toContain("inbox_wait");
      expect(text).toContain("nech wait");
    }
  }
  for (const preset of [
    AGENT_PRESETS_BY_SLUG.chatgpt,
    AGENT_PRESETS_BY_SLUG.custom,
  ])
    for (const term of [
      "thread_root_message_id",
      "roots_only",
      "knowledge_request.received",
      "knowledge_request.answered",
      "approval.decided",
      "request.ready",
    ])
      expect(preset.liveUpdateOptions.join(" ")).toContain(term);
});
