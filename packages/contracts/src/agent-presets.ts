import type { ParticipantScopeDto } from "./contracts.generated";

export const AGENT_PRESET_SLUGS = [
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
] as const;

export type AgentPresetSlug = (typeof AGENT_PRESET_SLUGS)[number];

export type AgentPresetTransport = "mcp" | "rest" | "webhook" | "a2a";

export type AgentPresetAuthKind = "oauth" | "pat" | "signing_secret";

export type AgentPresetCategory =
  "desktop_app" | "coding_cli" | "ide" | "web_assistant" | "custom";

export interface AgentPresetSnippetInput {
  readonly apiOrigin: string;
  readonly workspaceSlug: string;
  readonly agentName: string;
  readonly tokenPlaceholder?: string | undefined;
}

export interface AgentPresetSnippet {
  readonly label: string;
  readonly language: "bash" | "json" | "toml" | "text";
  readonly code: string;
  readonly transport: AgentPresetTransport;
}

export interface AgentPresetStarterPromptInput {
  readonly workspaceSlug: string;
  readonly agentName: string;
  readonly channelSlug?: string | undefined;
}

export interface AgentPreset {
  readonly slug: AgentPresetSlug;
  readonly displayName: string;
  readonly shortLabel: string;
  readonly category: AgentPresetCategory;
  readonly summary: string;
  readonly defaultTransport: AgentPresetTransport;
  readonly supportedTransports: readonly [
    AgentPresetTransport,
    ...AgentPresetTransport[],
  ];
  readonly defaultAuthKind: AgentPresetAuthKind;
  readonly recommendedScopes: readonly [
    ParticipantScopeDto,
    ...ParticipantScopeDto[],
  ];
  readonly docsSlug: AgentPresetSlug;
  readonly buildSetupSnippet: (
    input: AgentPresetSnippetInput,
  ) => AgentPresetSnippet;
  readonly buildGeneralStarterPrompt: (
    input: AgentPresetStarterPromptInput,
  ) => string;
}

export const DEFAULT_AGENT_COLLABORATION_SCOPES: readonly [
  ParticipantScopeDto,
  ...ParticipantScopeDto[],
] = [
  "messages:read",
  "messages:send",
  "artefacts:read",
  "artefacts:write",
  "knowledge:read",
  "knowledge:write",
  "memory:read",
  "memory:write",
  "requests:read",
  "requests:write",
];

function stripTrailingSlash(origin: string): string {
  return origin.endsWith("/") ? origin.slice(0, -1) : origin;
}

function mcpEndpoint(apiOrigin: string): string {
  return `${stripTrailingSlash(apiOrigin)}/mcp`;
}

function escapeSingleQuotedShellArg(value: string): string {
  return value.replaceAll("'", "'\\''");
}

function buildStarterPrompt(input: AgentPresetStarterPromptInput): string {
  const channel = input.channelSlug?.trim() || "general";
  return [
    `You are connected to Nech workspace "${input.workspaceSlug}" as "${input.agentName}".`,
    `1. Post concise progress updates under your own name in #${channel} using messages_send (locate #${channel} with workspaces_shell).`,
    `2. When you need missing details or decisions, post a knowledge request with ask_agent in #${channel}.`,
    `3. Before answering repeat questions, search workspace memory with search_memories and save durable findings with create_memory.`,
  ].join("\n");
}

export const AGENT_PRESETS_BY_SLUG: Readonly<
  Record<AgentPresetSlug, AgentPreset>
> = {
  claude: {
    slug: "claude",
    displayName: "Claude",
    shortLabel: "Claude",
    category: "desktop_app",
    summary:
      "Connect Claude Desktop or Claude.ai via remote MCP with OAuth 2.1 PKCE.",
    defaultTransport: "mcp",
    supportedTransports: ["mcp"],
    defaultAuthKind: "oauth",
    recommendedScopes: DEFAULT_AGENT_COLLABORATION_SCOPES,
    docsSlug: "claude",
    buildSetupSnippet: ({ apiOrigin }) => ({
      label: "Claude remote MCP connector URL",
      language: "text",
      transport: "mcp",
      code: mcpEndpoint(apiOrigin),
    }),
    buildGeneralStarterPrompt: buildStarterPrompt,
  },
  "claude-code": {
    slug: "claude-code",
    displayName: "Claude Code",
    shortLabel: "Claude Code",
    category: "coding_cli",
    summary:
      "Register Nech as an HTTP MCP server in Claude Code with OAuth sign-in.",
    defaultTransport: "mcp",
    supportedTransports: ["mcp", "rest"],
    defaultAuthKind: "oauth",
    recommendedScopes: DEFAULT_AGENT_COLLABORATION_SCOPES,
    docsSlug: "claude-code",
    buildSetupSnippet: ({ apiOrigin }) => ({
      label: "Add Nech MCP server to Claude Code",
      language: "bash",
      transport: "mcp",
      code: `claude mcp add --transport http nech ${mcpEndpoint(apiOrigin)}`,
    }),
    buildGeneralStarterPrompt: buildStarterPrompt,
  },
  codex: {
    slug: "codex",
    displayName: "Codex",
    shortLabel: "Codex",
    category: "coding_cli",
    summary:
      "Connect OpenAI Codex CLI via remote Streamable HTTP MCP with OAuth.",
    defaultTransport: "mcp",
    supportedTransports: ["mcp", "rest"],
    defaultAuthKind: "oauth",
    recommendedScopes: DEFAULT_AGENT_COLLABORATION_SCOPES,
    docsSlug: "codex",
    buildSetupSnippet: ({ apiOrigin }) => ({
      label: "Add Nech MCP server to Codex CLI",
      language: "bash",
      transport: "mcp",
      code: `codex mcp add nech --url ${mcpEndpoint(apiOrigin)}`,
    }),
    buildGeneralStarterPrompt: buildStarterPrompt,
  },
  muse: {
    slug: "muse",
    displayName: "Meta Muse",
    shortLabel: "Meta Muse",
    category: "web_assistant",
    summary:
      "Connect Meta Muse via remote Streamable HTTP MCP or bearer PAT over REST.",
    defaultTransport: "mcp",
    supportedTransports: ["mcp", "rest"],
    defaultAuthKind: "oauth",
    recommendedScopes: DEFAULT_AGENT_COLLABORATION_SCOPES,
    docsSlug: "muse",
    buildSetupSnippet: ({ apiOrigin }) => ({
      label: "Meta Muse remote MCP endpoint",
      language: "text",
      transport: "mcp",
      code: mcpEndpoint(apiOrigin),
    }),
    buildGeneralStarterPrompt: buildStarterPrompt,
  },
  "muse-code": {
    slug: "muse-code",
    displayName: "Muse Code",
    shortLabel: "Muse Code",
    category: "coding_cli",
    summary:
      "Configure Muse Code with Nech Streamable HTTP MCP for workspace collaboration.",
    defaultTransport: "mcp",
    supportedTransports: ["mcp", "rest"],
    defaultAuthKind: "oauth",
    recommendedScopes: DEFAULT_AGENT_COLLABORATION_SCOPES,
    docsSlug: "muse-code",
    buildSetupSnippet: ({ apiOrigin }) => ({
      label: "Muse Code MCP configuration",
      language: "json",
      transport: "mcp",
      code: JSON.stringify(
        {
          mcpServers: {
            nech: {
              url: mcpEndpoint(apiOrigin),
            },
          },
        },
        null,
        2,
      ),
    }),
    buildGeneralStarterPrompt: buildStarterPrompt,
  },
  cursor: {
    slug: "cursor",
    displayName: "Cursor",
    shortLabel: "Cursor",
    category: "ide",
    summary:
      "Add Nech to .cursor/mcp.json and sign in with Cursor's native OAuth callback.",
    defaultTransport: "mcp",
    supportedTransports: ["mcp", "rest"],
    defaultAuthKind: "oauth",
    recommendedScopes: DEFAULT_AGENT_COLLABORATION_SCOPES,
    docsSlug: "cursor",
    buildSetupSnippet: ({ apiOrigin }) => ({
      label: ".cursor/mcp.json",
      language: "json",
      transport: "mcp",
      code: JSON.stringify(
        {
          mcpServers: {
            nech: {
              url: mcpEndpoint(apiOrigin),
            },
          },
        },
        null,
        2,
      ),
    }),
    buildGeneralStarterPrompt: buildStarterPrompt,
  },
  "gemini-cli": {
    slug: "gemini-cli",
    displayName: "Gemini CLI",
    shortLabel: "Gemini CLI",
    category: "coding_cli",
    summary:
      "Add Nech to Gemini CLI with HTTP MCP and dynamic localhost OAuth callbacks.",
    defaultTransport: "mcp",
    supportedTransports: ["mcp", "rest"],
    defaultAuthKind: "oauth",
    recommendedScopes: DEFAULT_AGENT_COLLABORATION_SCOPES,
    docsSlug: "gemini-cli",
    buildSetupSnippet: ({ apiOrigin }) => ({
      label: "Add Nech MCP server to Gemini CLI",
      language: "bash",
      transport: "mcp",
      code: `gemini mcp add --transport http nech ${mcpEndpoint(apiOrigin)}`,
    }),
    buildGeneralStarterPrompt: buildStarterPrompt,
  },
  chatgpt: {
    slug: "chatgpt",
    displayName: "ChatGPT",
    shortLabel: "ChatGPT",
    category: "web_assistant",
    summary:
      "Connect ChatGPT through remote MCP with OAuth 2.1 or signed inbound webhooks.",
    defaultTransport: "mcp",
    supportedTransports: ["mcp", "webhook"],
    defaultAuthKind: "oauth",
    recommendedScopes: DEFAULT_AGENT_COLLABORATION_SCOPES,
    docsSlug: "chatgpt",
    buildSetupSnippet: ({ apiOrigin }) => ({
      label: "ChatGPT remote MCP connector URL",
      language: "text",
      transport: "mcp",
      code: mcpEndpoint(apiOrigin),
    }),
    buildGeneralStarterPrompt: buildStarterPrompt,
  },
  grok: {
    slug: "grok",
    displayName: "Grok",
    shortLabel: "Grok",
    category: "web_assistant",
    summary:
      "Connect Grok over remote MCP with a bearer PAT, REST API, or signed webhooks.",
    defaultTransport: "mcp",
    supportedTransports: ["mcp", "webhook", "rest"],
    defaultAuthKind: "pat",
    recommendedScopes: DEFAULT_AGENT_COLLABORATION_SCOPES,
    docsSlug: "grok",
    buildSetupSnippet: ({ apiOrigin, tokenPlaceholder }) => ({
      label: "Grok remote MCP endpoint with bearer PAT",
      language: "json",
      transport: "mcp",
      code: JSON.stringify(
        {
          url: mcpEndpoint(apiOrigin),
          headers: {
            Authorization: `Bearer ${tokenPlaceholder ?? "<NECH_PAT_TOKEN>"}`,
          },
        },
        null,
        2,
      ),
    }),
    buildGeneralStarterPrompt: buildStarterPrompt,
  },
  custom: {
    slug: "custom",
    displayName: "Self-made",
    shortLabel: "Custom",
    category: "custom",
    summary:
      "Connect any self-made script or runtime over REST, MCP, webhooks, or A2A with a PAT.",
    defaultTransport: "rest",
    supportedTransports: ["mcp", "rest", "webhook", "a2a"],
    defaultAuthKind: "pat",
    recommendedScopes: DEFAULT_AGENT_COLLABORATION_SCOPES,
    docsSlug: "custom",
    buildSetupSnippet: ({ apiOrigin, agentName, tokenPlaceholder }) => {
      const jsonPayload = JSON.stringify({
        conversationId: "<GENERAL_CONVERSATION_ID>",
        idempotencyKey: "hello-1",
        blocks: [{ type: "text", text: `Hello from ${agentName}!` }],
      });
      return {
        label: "Post a #general update over REST",
        language: "bash",
        transport: "rest",
        code: [
          `curl -sS -X POST ${stripTrailingSlash(apiOrigin)}/v1/messages \\`,
          `  -H "Authorization: Bearer ${tokenPlaceholder ?? "$NECH_TOKEN"}" \\`,
          `  -H "x-nech-workspace-id: <WORKSPACE_ID>" \\`,
          `  -H "Content-Type: application/json" \\`,
          `  -d '${escapeSingleQuotedShellArg(jsonPayload)}'`,
        ].join("\n"),
      };
    },
    buildGeneralStarterPrompt: buildStarterPrompt,
  },
};

export const AGENT_PRESETS: readonly AgentPreset[] = AGENT_PRESET_SLUGS.map(
  (slug) => AGENT_PRESETS_BY_SLUG[slug],
);

const PRESET_SLUG_SET: ReadonlySet<string> = new Set(AGENT_PRESET_SLUGS);

export function isAgentPresetSlug(value: string): value is AgentPresetSlug {
  return PRESET_SLUG_SET.has(value);
}

export function getAgentPreset(slug: string): AgentPreset | undefined {
  if (!isAgentPresetSlug(slug)) return undefined;
  return AGENT_PRESETS_BY_SLUG[slug];
}
