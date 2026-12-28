import { expect, test } from "bun:test";
import {
  buildBotUpdatePrompt,
  buildChannelIntegrationRules,
  buildMultiProjectRoutingFile,
  buildProjectIntegrationFile,
  buildProjectSetupPrompt,
  DEFAULT_INTEGRATION_CONFIG,
  INTEGRATION_MODES,
  listMissingIntegrationScopes,
} from "@nech/contracts";
import { REFERENCE } from "../apps/web/src/lib/reference.generated";

test("[control:integration-tools] generated instructions use real MCP tools with the right arguments and scopes", () => {
  const tools = new Map(
    REFERENCE.mcpTools.map((tool) => [tool.name, tool] as const),
  );
  for (const mode of INTEGRATION_MODES) {
    const config = { ...DEFAULT_INTEGRATION_CONFIG, mode };
    const project = {
      target: "agents-md",
      workspaceId: "workspace",
      workspaceSlug: "acme",
      conversationId: "channel",
      channelSlug: "launch",
      repository: "acme/launch",
      config,
    } as const;
    const map = { ...project, projects: [project] };
    const scopes = new Set<string>([
      "self",
      ...listMissingIntegrationScopes(config, []),
    ]);
    const bodies = [
      buildChannelIntegrationRules(config),
      buildProjectIntegrationFile({ ...project, fileStyle: "full" }),
      buildMultiProjectRoutingFile(map),
      buildProjectSetupPrompt({ ...project, action: "setup" }),
      buildProjectSetupPrompt({ ...map, action: "upgrade" }),
      buildBotUpdatePrompt({ appName: "Claude", config }),
    ];
    for (const text of bodies) {
      let inputs: object = {};
      for (const [word] of text.matchAll(
        /\bwhoami\b|\b[a-z]+(?:_[a-z]+)+\b|\b[a-z]+(?:[A-Z][a-z]+)+\b/g,
      )) {
        if (word === "external_contact" || word === "scanStatus") continue;
        if (word === "whoami" || word.includes("_")) {
          const tool = tools.get(word);
          if (!tool) throw new Error("Unknown tool " + word);
          expect(tool.scope.filter((scope) => !scopes.has(scope))).toEqual([]);
          inputs =
            "properties" in tool.inputSchema ? tool.inputSchema.properties : {};
        } else {
          expect(Object.keys(inputs)).toContain(word);
        }
      }
    }
  }
});
