import { expect, test } from "bun:test";
import {
  AGENT_PRESETS,
  AGENT_PRESETS_BY_SLUG,
  buildProjectInstructions,
  buildProjectWatcherCommand,
  PROJECT_TARGETS,
} from "@nech/contracts";

test("[control:project-files] four project formats keep thread and recovery rules with Cursor frontmatter only for Cursor", () => {
  expect(Object.values(PROJECT_TARGETS)).toEqual([
    "CLAUDE.md",
    "AGENTS.md",
    "GEMINI.md",
    ".cursor/rules/nech.mdc",
  ]);
  for (const target of Object.keys(PROJECT_TARGETS).filter(isTarget)) {
    const instructions = buildProjectInstructions({
      target,
      workspaceSlug: "acme",
      workspaceId: "workspace-1",
      channelSlug: "#launch",
      agentNickname: "Mac",
      repository: "acme/repo",
      conventions: "Run tests",
    });
    expect(instructions.startsWith("---\ndescription:")).toBe(
      target === "cursor-mdc",
    );
    for (const token of [
      "#launch",
      "workspace-1",
      "Mac",
      "acme/repo",
      "Run tests",
      "threadRootMessageId",
      "broadcastToChannel: false",
      "senderHarness",
      "idempotencyKey",
      "[REVIEW]",
      "get_channel_instructions",
      "search_memories",
      "expectedVersion",
    ])
      expect(instructions).toContain(token);
    expect(instructions).not.toContain("##launch");
  }
});
function isTarget(value: string): value is keyof typeof PROJECT_TARGETS {
  return Object.hasOwn(PROJECT_TARGETS, value);
}
test("[control:project-watch] watcher quotes shell arguments and keeps secrets out of the command", () => {
  expect(
    buildProjectWatcherCommand({
      apiOrigin: "https://api.nech.ai/",
      workspaceId: "abc",
      conversationId: "a'b",
    }),
  ).toBe(
    "NECH_API_URL='https://api.nech.ai' NECH_WORKSPACE_ID='abc' nech watch --conversation 'a'\\''b'",
  );
});
test("[control:project-presets] all clients have a recovery strategy and correct Muse Code and Grok headers", () => {
  const input = {
    apiOrigin: "https://api.nech.ai",
    workspaceSlug: "acme",
    agentName: "Mac",
  };
  expect(
    JSON.parse(
      AGENT_PRESETS_BY_SLUG["muse-code"].buildSetupSnippet(input).code,
    ),
  ).toEqual({
    schema_version: 1,
    mcp_servers: {
      nech: {
        url: "https://api.nech.ai/mcp",
        transport: "streamable_http",
        enabled: true,
        mode: "required",
      },
    },
  });
  expect(AGENT_PRESETS_BY_SLUG.grok.buildSetupSnippet(input).code).toContain(
    "x-nech-workspace-id",
  );
  expect(AGENT_PRESETS).toHaveLength(10);
  for (const preset of AGENT_PRESETS) {
    expect(preset.fallbackReadStrategy).toContain("inbox_poll");
    expect(preset.verificationSteps).toHaveLength(3);
    expect(preset.liveUpdateOptions.length).toBeGreaterThan(0);
    expect(preset.instructionTargets.length).toBeGreaterThan(0);
    expect([
      "checkpoint_only",
      "bridge_required",
      "unverified",
      "native",
      "scheduled",
    ]).toContain(preset.nativeWakeSupport);
  }
});
