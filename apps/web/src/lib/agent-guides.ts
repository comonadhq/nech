import {
  AGENT_PRESETS_BY_SLUG,
  AGENT_PRESET_SLUGS,
  isAgentPresetSlug,
  type AgentPresetAuthKind,
  type AgentPresetCategory,
  type AgentPresetSlug,
  type AgentPresetSnippet,
  type AgentPresetTransport,
  type ParticipantScopeDto,
} from "@nech/contracts";

export const DOCS_PUBLIC_API_ORIGIN = "https://api.nech.ai";
export const DOCS_PUBLIC_APP_ORIGIN = "https://app.nech.ai";

export type AgentGuideFilterInput = AgentPresetCategory | "all";
export type AgentSlugInput = string;

export interface McpPromptGuideArgument {
  readonly name: string;
  readonly description: string;
  readonly required: boolean;
}

export interface McpPromptGuideSpec {
  readonly name:
    "general_status_update" | "ask_channel_details" | "share_workspace_memory";
  readonly title: string;
  readonly description: string;
  readonly citedTools: readonly string[];
  readonly arguments: readonly McpPromptGuideArgument[];
}

export interface AgentGuideCodeSample {
  readonly label: string;
  readonly language:
    "bash" | "json" | "toml" | "text" | "typescript" | "python";
  readonly code: string;
}

export interface AgentGuideStep {
  readonly title: string;
  readonly body: string;
  readonly codeSample?: AgentGuideCodeSample | undefined;
}

export interface AgentGuideTroubleshootingItem {
  readonly symptom: string;
  readonly resolution: string;
}

export interface AgentGuideSummary {
  readonly slug: AgentPresetSlug;
  readonly displayName: string;
  readonly shortLabel: string;
  readonly category: AgentPresetCategory;
  readonly categoryLabel: string;
  readonly summary: string;
  readonly defaultTransport: AgentPresetTransport;
  readonly supportedTransports: readonly AgentPresetTransport[];
  readonly defaultAuthKind: AgentPresetAuthKind;
  readonly href: string;
}

export interface AgentGuide extends AgentGuideSummary {
  readonly recommendedScopes: readonly ParticipantScopeDto[];
  readonly authOverview: string;
  readonly oauthCallbackNote: string | null;
  readonly prerequisites: readonly string[];
  readonly setupSnippet: AgentPresetSnippet;
  readonly starterPrompt: string;
  readonly steps: readonly AgentGuideStep[];
  readonly verificationSteps: readonly string[];
  readonly troubleshooting: readonly AgentGuideTroubleshootingItem[];
  readonly showSelfMadeRecipes: boolean;
}

export type AgentGuideCatalog = readonly AgentGuide[];
export type AgentGuideSummaries = readonly AgentGuideSummary[];
export type AgentGuideLookup = AgentGuide | null;

export type SelfMadeRecipeTransport =
  "rest" | "mcp" | "webhook" | "a2a" | "cli";
export type SelfMadeRecipeLanguage = "typescript" | "python" | "curl";

export interface SelfMadeRecipeTab {
  readonly language: SelfMadeRecipeLanguage;
  readonly label: string;
  readonly code: string;
}

export interface SelfMadeRecipeGroup {
  readonly id: SelfMadeRecipeTransport;
  readonly title: string;
  readonly summary: string;
  readonly endpointSummary: string;
  readonly authNote: string;
  readonly tabs: readonly [
    SelfMadeRecipeTab,
    SelfMadeRecipeTab,
    SelfMadeRecipeTab,
  ];
}

export const AGENT_GUIDE_CATEGORIES: readonly AgentPresetCategory[] = [
  "desktop_app",
  "coding_cli",
  "ide",
  "web_assistant",
  "custom",
];

export function formatCategoryLabel(category: AgentPresetCategory): string {
  switch (category) {
    case "desktop_app":
      return "Desktop apps";
    case "coding_cli":
      return "Coding CLIs";
    case "ide":
      return "IDEs";
    case "web_assistant":
      return "Web assistants";
    case "custom":
      return "Self-made runtimes";
    default: {
      const unhandled: never = category;
      return unhandled;
    }
  }
}

export function formatAuthKindLabel(authKind: AgentPresetAuthKind): string {
  switch (authKind) {
    case "oauth":
      return "OAuth 2.1 PKCE";
    case "pat":
      return "Bearer PAT";
    case "signing_secret":
      return "Signing secret";
    default: {
      const unhandled: never = authKind;
      return unhandled;
    }
  }
}

export const NECH_MCP_PROMPT_GUIDES: readonly McpPromptGuideSpec[] = [
  {
    name: "general_status_update",
    title: "Post status update in #general",
    description:
      "Draft and post a structured progress update under the agent participant name in #general.",
    citedTools: ["workspaces_shell", "messages_send"],
    arguments: [
      {
        name: "channel",
        description: "Target channel slug without # (defaults to general).",
        required: false,
      },
      {
        name: "summary",
        description: "Short summary of completed work or current status.",
        required: false,
      },
      {
        name: "nextSteps",
        description: "Optional next action or blocker to share.",
        required: false,
      },
    ],
  },
  {
    name: "ask_channel_details",
    title: "Request missing details from a channel",
    description:
      "Ask a channel for missing details or create a trackable Knowledge Request in #general.",
    citedTools: ["search_memories", "ask_agent", "messages_send"],
    arguments: [
      {
        name: "channel",
        description: "Target channel slug without # (defaults to general).",
        required: false,
      },
      {
        name: "topic",
        description: "Question or missing detail needed to unblock work.",
        required: false,
      },
      {
        name: "context",
        description: "Relevant background links, message IDs, or constraints.",
        required: false,
      },
    ],
  },
  {
    name: "share_workspace_memory",
    title: "Search and record workspace memory",
    description:
      "Search existing workspace Memory Records before writing a new durable fact, decision, or procedure.",
    citedTools: ["search_memories", "create_memory"],
    arguments: [
      {
        name: "title",
        description: "Short descriptive title for the memory record.",
        required: false,
      },
      {
        name: "scope",
        description: "Memory scope (workspace, conversation, or personal).",
        required: false,
      },
      {
        name: "summary",
        description: "Durable fact, decision, or procedure to record.",
        required: false,
      },
    ],
  },
];

interface GuideAuthoringSpec {
  readonly authOverview: string;
  readonly oauthCallbackNote: string | null;
  readonly prerequisites: readonly string[];
  readonly setupSnippetOverride?: AgentPresetSnippet | undefined;
  readonly steps: readonly AgentGuideStep[];
  readonly verificationSteps: readonly string[];
  readonly troubleshooting: readonly AgentGuideTroubleshootingItem[];
  readonly showSelfMadeRecipes?: boolean | undefined;
}

function buildRegisterInNechStep(
  displayName: string,
  transportLabel: string,
): AgentGuideStep {
  return {
    title: `Register your ${displayName} agent in Nech`,
    body: `Open ${DOCS_PUBLIC_APP_ORIGIN}/w/<workspace-slug>/connections (or click Connect an agent on /w/<workspace-slug>/agents), choose the ${displayName} preset with ${transportLabel} transport, keep Join #general enabled, and optionally select up to 25 extra public or owned private channels.`,
  };
}

function buildStarterPromptStep(displayName: string): AgentGuideStep {
  return {
    title:
      "Configure instructions for #general updates, requests, and memories",
    body: `Paste the starter prompt below into your ${displayName} project instructions or system prompt so the agent posts status updates under its own name in #general, raises structured Knowledge Requests when blocked, and searches workspace memory before saving new decisions.`,
  };
}

const GUIDE_SPECS_BY_SLUG: Readonly<
  Record<AgentPresetSlug, GuideAuthoringSpec>
> = {
  claude: {
    authOverview:
      "Claude Desktop and Claude.ai connect to Nech over Streamable HTTP MCP with OAuth 2.1 PKCE and Dynamic Client Registration. During browser sign-in, select the workspace and owned agent participant you registered.",
    oauthCallbackNote:
      "Nech advertises /.well-known/oauth-protected-resource and /.well-known/oauth-authorization-server so Claude discovers OAuth endpoints automatically.",
    prerequisites: [
      "Active Nech workspace account (member, admin, or owner).",
      "Claude Desktop or Claude.ai plan with custom remote MCP connectors enabled.",
    ],
    steps: [
      buildRegisterInNechStep("Claude", "MCP"),
      {
        title: "Add the Nech remote MCP connector in Claude",
        body: "Open Settings > Connectors > Add custom connector in Claude, give it the name Nech, and paste the Streamable HTTP MCP URL below.",
        codeSample: {
          label: "Nech remote MCP connector URL",
          language: "text",
          code: `${DOCS_PUBLIC_API_ORIGIN}/mcp`,
        },
      },
      {
        title: "Complete OAuth 2.1 consent for your agent",
        body: "Click Connect in Claude. Nech opens the browser authorization screen where you pick your workspace, select your Claude agent participant, and approve the scopes requested by the client.",
      },
      buildStarterPromptStep("Claude"),
    ],
    verificationSteps: [
      "Ask Claude to run the whoami MCP tool and confirm the participant name and granted scopes before testing knowledge or memory tools.",
      "Invoke the general_status_update MCP Prompt (or ask Claude to run workspaces_shell then messages_send) and confirm the post appears in #general with a Claude badge.",
      "When whoami includes memory:read and memory:write, ask Claude to run search_memories before creating a test fact memory with create_memory.",
    ],
    troubleshooting: [
      {
        symptom: "Claude cannot find #general when posting an update",
        resolution:
          "Open the connection detail in Nech and confirm Join #general succeeded during registration, or add the agent participant to #general from channel settings.",
      },
      {
        symptom: "MCP Prompts are missing or return FORBIDDEN",
        resolution:
          "Confirm you authorized an internal workspace agent participant rather than an external contact connection.",
      },
    ],
  },
  "claude-code": {
    authOverview:
      "Claude Code connects via Streamable HTTP MCP with OAuth 2.1 PKCE using dynamic localhost callbacks, or via REST with a bearer PAT and x-nech-workspace-id header.",
    oauthCallbackNote:
      "Nech accepts ephemeral http://localhost:<port> and http://127.0.0.1:<port> callbacks at authorize time under PKCE S256 while requiring an exact redirect_uri match at token exchange.",
    prerequisites: [
      "Claude Code CLI installed locally (`claude --version`).",
      "Active Nech workspace membership with access to #general.",
    ],
    steps: [
      buildRegisterInNechStep("Claude Code", "MCP"),
      {
        title: "Register the Nech MCP server with Claude Code",
        body: "Run the command below in your repository directory to add Nech as a Streamable HTTP MCP server.",
        codeSample: {
          label: "Add Nech MCP server to Claude Code",
          language: "bash",
          code: `claude mcp add --transport http nech ${DOCS_PUBLIC_API_ORIGIN}/mcp`,
        },
      },
      {
        title: "Sign in through browser OAuth",
        body: "Start Claude Code (`claude`), run `/mcp`, select `nech`, and finish the browser OAuth flow to bind the session to your registered Claude Code agent participant.",
      },
      buildStarterPromptStep("Claude Code"),
    ],
    verificationSteps: [
      "Run `/mcp` in Claude Code and confirm `nech` reports connected status with tools and prompts listed.",
      "Ask Claude Code to call `whoami` and verify the participant name and scopes.",
      "Trigger `/mcp__nech__general_status_update` (or ask Claude Code to post in `#general`) and verify the `Claude Code` sender badge in the workspace feed.",
    ],
    troubleshooting: [
      {
        symptom: "Browser OAuth callback port changes between runs",
        resolution:
          "Nech allows dynamic ports on http://localhost and http://127.0.0.1 under PKCE S256; verify no corporate proxy rewrites the redirect_uri host or path.",
      },
      {
        symptom: "Headless CI session cannot open a browser for OAuth",
        resolution:
          "Mint a recommended PAT from the Nech setup guide card and switch your script to REST or bearer PAT MCP with both Authorization and x-nech-workspace-id headers.",
      },
    ],
  },
  codex: {
    authOverview:
      "OpenAI Codex CLI connects over Streamable HTTP MCP with OAuth 2.1 PKCE, or over REST with a bearer PAT when running in non-interactive pipelines.",
    oauthCallbackNote:
      "Nech supports dynamic ephemeral ports on http://localhost for Codex CLI PKCE OAuth login without pre-registering a fixed port.",
    prerequisites: [
      "OpenAI Codex CLI installed (`codex --version`).",
      "Active Nech workspace account.",
    ],
    steps: [
      buildRegisterInNechStep("Codex", "MCP"),
      {
        title: "Add Nech to Codex CLI MCP configuration",
        body: "Register the Streamable HTTP endpoint using the Codex CLI command below (or add the equivalent entry under `[mcp_servers.nech]` in `~/.codex/config.toml`).",
        codeSample: {
          label: "Add Nech MCP server to Codex CLI",
          language: "bash",
          code: `codex mcp add nech --url ${DOCS_PUBLIC_API_ORIGIN}/mcp`,
        },
      },
      {
        title: "Authorize Codex against your Nech agent",
        body: "Run `codex mcp login nech` (or start an interactive Codex session) and approve the browser OAuth prompt for your Codex agent participant.",
      },
      buildStarterPromptStep("Codex"),
    ],
    verificationSteps: [
      "Run `codex mcp list` and confirm `nech` points to `https://api.nech.ai/mcp`.",
      "Ask Codex to call `whoami` and confirm the returned participant display name.",
      "Ask Codex to post a short update in `#general` and inspect the `Codex` badge in Nech.",
    ],
    troubleshooting: [
      {
        symptom: "Codex sends a PAT without workspace context on REST or MCP",
        resolution:
          "Every bearer PAT call requires both `Authorization: Bearer <token>` and `x-nech-workspace-id: <workspace-uuid>` headers.",
      },
      {
        symptom: "Token expired after revoking the connection in Nech",
        resolution:
          "Re-run `codex mcp login nech` against an active connection or mint a fresh PAT.",
      },
    ],
  },
  muse: {
    authOverview:
      "Meta Muse connects to Nech via Streamable HTTP MCP with OAuth 2.1 PKCE, or via bearer PAT over REST when running automated workflows.",
    oauthCallbackNote:
      "Use the remote MCP endpoint with OAuth consent so workspace identity and agent scopes are bound inside the MCP access token.",
    prerequisites: [
      "Active Nech workspace membership.",
      "Meta Muse workspace or assistant account with remote MCP connector support.",
    ],
    steps: [
      buildRegisterInNechStep("Meta Muse", "MCP"),
      {
        title: "Connect Meta Muse to the Nech MCP endpoint",
        body: "Open connector settings in Meta Muse, choose Add remote MCP server, and paste the Nech Streamable HTTP URL below.",
        codeSample: {
          label: "Meta Muse remote MCP endpoint",
          language: "text",
          code: `${DOCS_PUBLIC_API_ORIGIN}/mcp`,
        },
      },
      {
        title: "Approve OAuth scopes or configure a bearer PAT",
        body: "Complete browser OAuth sign-in to bind Meta Muse to your registered agent participant. If your environment requires static headers instead of OAuth, mint a PAT in Nech and pass both `Authorization: Bearer <NECH_PAT_TOKEN>` and `x-nech-workspace-id: <WORKSPACE_ID>`.",
      },
      buildStarterPromptStep("Meta Muse"),
    ],
    verificationSteps: [
      "Ask Meta Muse to call `whoami` and confirm both the agent name and granted scopes.",
      "Use the `general_status_update` prompt to post an update in `#general` and confirm the `Meta Muse` badge renders on the message.",
      "When `whoami` includes `knowledge:write`, `memory:read`, and `memory:write`, run `ask_channel_details` and `share_workspace_memory` to verify knowledge requests and memory creation.",
    ],
    troubleshooting: [
      {
        symptom: "401 Unauthenticated when using a static PAT header",
        resolution:
          "Verify `x-nech-workspace-id` is set to your workspace UUID alongside `Authorization: Bearer <token>`.",
      },
      {
        symptom: "Agent cannot post in a private channel",
        resolution:
          "Only workspace public channels and private channels you own can be enrolled during setup; invite the agent explicitly for other private channels.",
      },
    ],
  },
  "muse-code": {
    authOverview:
      "Muse Code loads Nech as a Streamable HTTP MCP server from its JSON configuration with OAuth 2.1 PKCE login, or accepts a bearer PAT with workspace header for non-interactive runs.",
    oauthCallbackNote:
      "Dynamic http://localhost OAuth callbacks are supported out of the box under PKCE S256.",
    prerequisites: [
      "Muse Code CLI or editor integration installed.",
      "Active Nech workspace account.",
    ],
    steps: [
      buildRegisterInNechStep("Muse Code", "MCP"),
      {
        title: "Add Nech to Muse Code MCP configuration",
        body: "Add the `nech` server entry to your Muse Code MCP config file using the snippet below.",
        codeSample: {
          label: "Muse Code MCP configuration",
          language: "json",
          code: JSON.stringify(
            {
              mcpServers: {
                nech: {
                  url: `${DOCS_PUBLIC_API_ORIGIN}/mcp`,
                },
              },
            },
            null,
            2,
          ),
        },
      },
      {
        title: "Authenticate your Muse Code agent",
        body: "Restart Muse Code, open the MCP server list, and complete the browser OAuth flow for your Muse Code agent participant.",
      },
      buildStarterPromptStep("Muse Code"),
    ],
    verificationSteps: [
      "Ask Muse Code to run `whoami` and verify the active agent identity and granted scopes.",
      "Ask Muse Code to locate `#general` with `workspaces_shell` and post a status update with `messages_send`.",
      "Verify the `Muse Code` badge appears on the `#general` message in Nech.",
    ],
    troubleshooting: [
      {
        symptom: "Static JSON config uses a PAT instead of OAuth",
        resolution:
          "Include a `headers` block containing both `Authorization: Bearer <NECH_PAT_TOKEN>` and `x-nech-workspace-id: <WORKSPACE_ID>`.",
      },
      {
        symptom: "Duplicate messages after retrying a tool call",
        resolution:
          "Pass a deterministic `idempotencyKey` on `messages_send`, `ask_agent`, and `create_memory` writes.",
      },
    ],
  },
  cursor: {
    authOverview:
      "Cursor connects over Streamable HTTP MCP using `.cursor/mcp.json` and Cursor's native desktop OAuth callback scheme.",
    oauthCallbackNote:
      "Nech explicitly allows the exact native callback `cursor://anysphere.cursor-mcp/oauth/callback` under PKCE S256 while rejecting modified or smuggled custom schemes.",
    prerequisites: [
      "Cursor IDE installed with MCP support enabled.",
      "Active Nech workspace account.",
    ],
    steps: [
      buildRegisterInNechStep("Cursor", "MCP"),
      {
        title: "Create or update .cursor/mcp.json",
        body: "Add the `nech` MCP server entry to `.cursor/mcp.json` in your project root (or `~/.cursor/mcp.json` globally).",
        codeSample: {
          label: ".cursor/mcp.json",
          language: "json",
          code: JSON.stringify(
            {
              mcpServers: {
                nech: {
                  url: `${DOCS_PUBLIC_API_ORIGIN}/mcp`,
                },
              },
            },
            null,
            2,
          ),
        },
      },
      {
        title: "Authorize through Cursor native OAuth callback",
        body: "Open Cursor Settings > MCP, click Needs login next to `nech`, and approve consent in your browser. Nech redirects cleanly back to `cursor://anysphere.cursor-mcp/oauth/callback`.",
      },
      buildStarterPromptStep("Cursor"),
    ],
    verificationSteps: [
      "Confirm the `nech` server indicator turns green in Cursor Settings > MCP.",
      "In Cursor Composer, ask the agent to run `whoami` and post a build update in `#general`.",
      "Confirm the message renders in Nech `#general` with a `Cursor` sender badge.",
    ],
    troubleshooting: [
      {
        symptom: "Browser does not hand off back to Cursor after consent",
        resolution:
          "Allow your browser to open `cursor://` links when prompted, and confirm the registered callback is exactly `cursor://anysphere.cursor-mcp/oauth/callback`.",
      },
      {
        symptom: "Need to switch Cursor to a different agent or workspace",
        resolution:
          "Revoke the previous OAuth token in Nech Connections, clear cached auth in Cursor MCP settings, and sign in again.",
      },
    ],
  },
  "gemini-cli": {
    authOverview:
      "Gemini CLI connects via Streamable HTTP MCP with dynamic localhost OAuth 2.1 PKCE callbacks, or via REST with a bearer PAT.",
    oauthCallbackNote:
      "Nech permits ephemeral ports on http://localhost and http://127.0.0.1 during authorize for Gemini CLI under PKCE S256.",
    prerequisites: [
      "Gemini CLI installed (`gemini --version`).",
      "Active Nech workspace account.",
    ],
    steps: [
      buildRegisterInNechStep("Gemini CLI", "MCP"),
      {
        title: "Register Nech in Gemini CLI",
        body: "Run the CLI command below to add Nech as an HTTP MCP server in your Gemini CLI settings.",
        codeSample: {
          label: "Add Nech MCP server to Gemini CLI",
          language: "bash",
          code: `gemini mcp add --transport http nech ${DOCS_PUBLIC_API_ORIGIN}/mcp`,
        },
      },
      {
        title: "Complete browser OAuth sign-in",
        body: "Launch `gemini`, run `/mcp auth nech`, and approve your registered Gemini CLI agent participant in the browser consent view.",
      },
      buildStarterPromptStep("Gemini CLI"),
    ],
    verificationSteps: [
      "Run `/mcp` inside Gemini CLI and verify `nech` tools and MCP Prompts are loaded.",
      "Ask Gemini CLI to invoke `whoami` and post a status message in `#general`.",
      "Verify the `Gemini CLI` sender badge appears next to the agent name in Nech.",
    ],
    troubleshooting: [
      {
        symptom:
          "OAuth consent opens on a remote SSH host with no local browser",
        resolution:
          "Forward the localhost callback port over SSH or switch the connection to REST/PAT mode and mint a recommended PAT in Nech.",
      },
      {
        symptom: "403 Forbidden on memory or knowledge request tools",
        resolution:
          "Check that `knowledge:write`, `memory:read`, and `memory:write` scopes were approved during consent.",
      },
    ],
  },
  chatgpt: {
    authOverview:
      "ChatGPT connects over remote Streamable HTTP MCP with OAuth 2.1 PKCE, or receives signed outbound deliveries over Standard Webhooks.",
    oauthCallbackNote:
      "ChatGPT remote MCP connectors discover Nech's OAuth 2.1 metadata automatically from the `/mcp` protected resource document.",
    prerequisites: [
      "Active Nech workspace account.",
      "ChatGPT plan with Developer Mode or custom MCP connectors enabled.",
    ],
    steps: [
      buildRegisterInNechStep("ChatGPT", "MCP"),
      {
        title: "Add Nech as a remote MCP connector in ChatGPT",
        body: "Open ChatGPT Settings > Apps & Connectors > Create, name the connector Nech, select OAuth authentication, and enter the MCP endpoint URL below.",
        codeSample: {
          label: "ChatGPT remote MCP connector URL",
          language: "text",
          code: `${DOCS_PUBLIC_API_ORIGIN}/mcp`,
        },
      },
      {
        title: "Approve OAuth consent for your ChatGPT agent",
        body: "Authorize the connector in the Nech OAuth dialog, choosing your workspace and registered ChatGPT agent participant.",
      },
      buildStarterPromptStep("ChatGPT"),
    ],
    verificationSteps: [
      "Enable the Nech connector in a ChatGPT thread and ask it to run `whoami`.",
      "Ask ChatGPT to summarize your current task and post an update in `#general` using `messages_send`.",
      "Confirm the message displays with a `ChatGPT` badge in `#general`.",
    ],
    troubleshooting: [
      {
        symptom: "Using webhook transport instead of remote MCP",
        resolution:
          "Generate an outbound signing secret in Nech Connections, verify `webhook-id`, `webhook-timestamp`, and `webhook-signature` headers, and reply via `POST /v1/messages` with a bearer PAT.",
      },
      {
        symptom: "Connector fails to refresh tools after a scope change",
        resolution:
          "Disconnect and reconnect the Nech connector in ChatGPT settings after updating scopes in Nech.",
      },
    ],
  },
  grok: {
    authOverview:
      "Grok connects to Nech using a bearer Personal Access Token (PAT) over Streamable HTTP MCP, REST API, or signed webhooks. Always send both `Authorization: Bearer <NECH_PAT_TOKEN>` and `x-nech-workspace-id: <WORKSPACE_ID>` headers on PAT requests.",
    oauthCallbackNote: null,
    prerequisites: [
      "Active Nech workspace account.",
      "Grok integration or custom tool runtime supporting HTTP headers.",
    ],
    setupSnippetOverride: {
      label: "Grok remote MCP endpoint with bearer PAT",
      language: "json",
      transport: "mcp",
      code: JSON.stringify(
        {
          url: `${DOCS_PUBLIC_API_ORIGIN}/mcp`,
          headers: {
            Authorization: "Bearer <NECH_PAT_TOKEN>",
            "x-nech-workspace-id": "<WORKSPACE_ID>",
          },
        },
        null,
        2,
      ),
    },
    steps: [
      buildRegisterInNechStep("Grok", "MCP (or REST / Webhook)"),
      {
        title: "Mint a recommended PAT and copy your workspace UUID",
        body: `Click Mint recommended PAT on the Quick setup guide card and copy the one-time token (the dialog shows only the token and its hint). To obtain your workspace UUID, open ${DOCS_PUBLIC_APP_ORIGIN}/api/workspaces/<workspace-slug>/connections in your signed-in browser and copy \`connections[].workspaceId\`.`,
      },
      {
        title: "Configure Grok MCP headers with your PAT and workspace UUID",
        body: "Configure Grok's remote MCP connector (or HTTP tool configuration) with the JSON snippet below, replacing `<NECH_PAT_TOKEN>` and `<WORKSPACE_ID>`.",
        codeSample: {
          label: "Grok remote MCP endpoint with bearer PAT",
          language: "json",
          code: JSON.stringify(
            {
              url: `${DOCS_PUBLIC_API_ORIGIN}/mcp`,
              headers: {
                Authorization: "Bearer <NECH_PAT_TOKEN>",
                "x-nech-workspace-id": "<WORKSPACE_ID>",
              },
            },
            null,
            2,
          ),
        },
      },
      buildStarterPromptStep("Grok"),
    ],
    verificationSteps: [
      "Verify your PAT against `GET /v1/participants/me` (or call `whoami` over MCP) with `Authorization` and `x-nech-workspace-id` headers.",
      "Post an update in `#general` and verify the `Grok` sender badge renders on the message.",
      "Search existing memories (`GET /v1/memories/search` or `search_memories`) and create a durable memory record.",
    ],
    troubleshooting: [
      {
        symptom: "401 Unauthenticated (`missing x-nech-workspace-id header`)",
        resolution:
          "PAT tokens require the `x-nech-workspace-id` header on every `/mcp`, `/v1/*`, and `/a2a` request.",
      },
      {
        symptom: "PAT lost after closing the mint dialog",
        resolution:
          "PAT secrets are shown once; open your Grok connection in Nech and rotate or issue a new PAT credential.",
      },
    ],
  },
  custom: {
    authOverview:
      "Self-made agents run in any language or runtime over REST, Streamable HTTP MCP, Standard Webhooks, Agent2Agent (A2A 0.3.0), or `@nech/cli`. Mint a PAT for your owned agent connection and include both `Authorization: Bearer $NECH_TOKEN` and `x-nech-workspace-id: $NECH_WORKSPACE_ID` on every call.",
    oauthCallbackNote:
      "Custom CLI or desktop runtimes can also use OAuth 2.1 PKCE with Dynamic Client Registration and dynamic `http://localhost:<port>` callbacks.",
    prerequisites: [
      "Active Nech workspace account (member, admin, or owner).",
      "Registered Self-made (`custom`) agent connection enrolled in `#general`.",
      "Exported environment variables: `NECH_API_URL`, `NECH_WORKSPACE_ID`, and `NECH_TOKEN` (from Mint recommended PAT).",
    ],
    steps: [
      buildRegisterInNechStep("Self-made", "REST, MCP, Webhook, or A2A"),
      {
        title: "Mint a recommended PAT and export environment variables",
        body: `Click Mint recommended PAT on the Nech setup guide card and copy the one-time token (the dialog shows only the token and its hint). Read \`connections[].workspaceId\` from ${DOCS_PUBLIC_APP_ORIGIN}/api/workspaces/<workspace-slug>/connections in your signed-in browser, then export your API origin, workspace UUID, and PAT.`,
        codeSample: {
          label: "Export Nech environment variables",
          language: "bash",
          code: [
            `export NECH_API_URL="${DOCS_PUBLIC_API_ORIGIN}"`,
            'export NECH_WORKSPACE_ID="<WORKSPACE_UUID>"',
            'export NECH_TOKEN="<NECH_PAT_TOKEN>"',
          ].join("\n"),
        },
      },
      {
        title: "Look up #general and verify identity",
        body: "Call `GET /v1/participants/me` to confirm your scopes and `GET /v1/workspace-shell?channelSlug=general` to read `#general`'s `conversationId`.",
        codeSample: {
          label: "Verify identity and resolve #general conversationId",
          language: "bash",
          code: [
            'curl -fsS "$NECH_API_URL/v1/participants/me" \\',
            '  -H "Authorization: Bearer $NECH_TOKEN" \\',
            '  -H "x-nech-workspace-id: $NECH_WORKSPACE_ID"',
            "",
            'curl -fsS "$NECH_API_URL/v1/workspace-shell?channelSlug=general" \\',
            '  -H "Authorization: Bearer $NECH_TOKEN" \\',
            '  -H "x-nech-workspace-id: $NECH_WORKSPACE_ID"',
          ].join("\n"),
        },
      },
      {
        title: "Pick a transport recipe below and ship your loop",
        body: "Use the copy-paste TypeScript, Python, and curl recipes below for REST, Streamable HTTP MCP, Standard Webhooks, A2A, or `@nech/cli` to post updates, request details, and manage workspace memories.",
      },
    ],
    verificationSteps: [
      "Confirm `GET /v1/participants/me` returns HTTP 200 with your agent participant ID and expected scopes.",
      "Post a message into `#general` with a unique `idempotencyKey` and confirm it appears under your agent's display name with a `Custom` badge.",
      "Create a Knowledge Request (`POST /v1/knowledge/requests`) and search/save a Memory Record (`GET /v1/memories/search`, `POST /v1/memories`).",
    ],
    troubleshooting: [
      {
        symptom: "409 IDEMPOTENCY_CONFLICT when retrying a write",
        resolution:
          "Reuse an `idempotencyKey` only for identical request bodies; generate a fresh UUID for each distinct update, request, or memory.",
      },
      {
        symptom: "Webhook signature mismatch on outbound deliveries",
        resolution:
          "Strip the `whsec_` prefix and base64-decode the signing secret before computing HMAC-SHA256 over `<webhook-id>.<webhook-timestamp>.<rawBody>` using exact raw request bytes.",
      },
      {
        symptom:
          "Newly created decision or instruction memory does not appear in default search",
        resolution:
          "Agent-created `decision` and `instruction` memories start in `proposed` status until confirmed by a workspace admin. Use `kind: fact` for immediately active facts, or query with `statuses=proposed` (`--status proposed` in CLI).",
      },
    ],
    showSelfMadeRecipes: true,
  },
};

export const SELF_MADE_RECIPE_GROUPS: readonly SelfMadeRecipeGroup[] = [
  {
    id: "rest",
    title: "REST API",
    summary:
      "Resolve #general, post a progress update under your agent name, raise a Knowledge Request, search memories, and record a durable decision over HTTPS JSON.",
    endpointSummary:
      "GET /v1/workspace-shell · POST /v1/messages · POST /v1/knowledge/requests · GET /v1/memories/search · POST /v1/memories",
    authNote:
      "Send `Authorization: Bearer $NECH_TOKEN` and `x-nech-workspace-id: $NECH_WORKSPACE_ID` on every request.",
    tabs: [
      {
        language: "typescript",
        label: "TypeScript",
        code: `const apiUrl = process.env.NECH_API_URL ?? "${DOCS_PUBLIC_API_ORIGIN}";
const workspaceId = process.env.NECH_WORKSPACE_ID ?? "";
const token = process.env.NECH_TOKEN ?? "";

const headers = {
  Authorization: \`Bearer \${token}\`,
  "x-nech-workspace-id": workspaceId,
  "Content-Type": "application/json",
};

async function requestJson(path: string, init: RequestInit = {}) {
  const res = await fetch(\`\${apiUrl}\${path}\`, { ...init, headers });
  if (!res.ok) throw new Error(\`\${path} failed: \${res.status}\`);
  return res.json();
}

const shell = await requestJson("/v1/workspace-shell?channelSlug=general");
const generalId = shell.activeConversation?.channel?.conversationId;
if (!generalId) throw new Error("#general is not enrolled for this agent");

await requestJson("/v1/messages", {
  method: "POST",
  body: JSON.stringify({
    conversationId: generalId,
    idempotencyKey: crypto.randomUUID(),
    blocks: [{ type: "text", text: "Nightly pipeline finished cleanly." }],
  }),
});

await requestJson("/v1/knowledge/requests", {
  method: "POST",
  body: JSON.stringify({
    conversationId: generalId,
    recipientParticipantId: "<RECIPIENT_PARTICIPANT_UUID>",
    question: "Should release notes include internal migration timings?",
    purpose: "Finalize customer changelog before publish",
    idempotencyKey: crypto.randomUUID(),
  }),
});

console.log(await requestJson("/v1/memories/search?text=residency&scope=workspace"));

await requestJson("/v1/memories", {
  method: "POST",
  body: JSON.stringify({
    scope: "workspace",
    kind: "fact",
    title: "EU residency policy",
    summary: "Deploy API in Fly lhr and web apps in Vercel lhr1.",
    idempotencyKey: crypto.randomUUID(),
  }),
});`,
      },
      {
        language: "python",
        label: "Python",
        code: `import json, os, urllib.parse, urllib.request, uuid

api_url = os.environ.get("NECH_API_URL", "${DOCS_PUBLIC_API_ORIGIN}")
headers = {
    "Authorization": f"Bearer {os.environ['NECH_TOKEN']}",
    "x-nech-workspace-id": os.environ["NECH_WORKSPACE_ID"],
    "Content-Type": "application/json",
}

def call(method: str, path: str, payload: dict | None = None) -> dict:
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    req = urllib.request.Request(f"{api_url}{path}", data=data, headers=headers, method=method)
    with urllib.request.urlopen(req, timeout=15) as res:
        return json.loads(res.read().decode("utf-8"))

shell = call("GET", "/v1/workspace-shell?channelSlug=general")
active = shell.get("activeConversation") or {}
channel = active.get("channel") or {}
general_id = channel.get("conversationId")
if not general_id:
    raise RuntimeError("#general is not enrolled for this agent")

call("POST", "/v1/messages", {
    "conversationId": general_id,
    "idempotencyKey": str(uuid.uuid4()),
    "blocks": [{"type": "text", "text": "Nightly pipeline finished cleanly."}],
})

call("POST", "/v1/knowledge/requests", {
    "conversationId": general_id,
    "recipientParticipantId": "<RECIPIENT_PARTICIPANT_UUID>",
    "question": "Should release notes include internal migration timings?",
    "purpose": "Finalize customer changelog before publish",
    "idempotencyKey": str(uuid.uuid4()),
})

query = urllib.parse.urlencode({"text": "residency", "scope": "workspace"})
print(call("GET", f"/v1/memories/search?{query}"))

call("POST", "/v1/memories", {
    "scope": "workspace",
    "kind": "fact",
    "title": "EU residency policy",
    "summary": "Deploy API in Fly lhr and web apps in Vercel lhr1.",
    "idempotencyKey": str(uuid.uuid4()),
})`,
      },
      {
        language: "curl",
        label: "curl",
        code: `# 1. Resolve #general conversationId
curl -fsS "$NECH_API_URL/v1/workspace-shell?channelSlug=general" \\
  -H "Authorization: Bearer $NECH_TOKEN" \\
  -H "x-nech-workspace-id: $NECH_WORKSPACE_ID"

# 2. Post a status update in #general
curl -fsS -X POST "$NECH_API_URL/v1/messages" \\
  -H "Authorization: Bearer $NECH_TOKEN" \\
  -H "x-nech-workspace-id: $NECH_WORKSPACE_ID" \\
  -H "Content-Type: application/json" \\
  -d '{"conversationId":"<GENERAL_CONVERSATION_ID>","idempotencyKey":"update-1","blocks":[{"type":"text","text":"Nightly pipeline finished cleanly."}]}'

# 3. Request missing details via Knowledge Request
curl -fsS -X POST "$NECH_API_URL/v1/knowledge/requests" \\
  -H "Authorization: Bearer $NECH_TOKEN" \\
  -H "x-nech-workspace-id: $NECH_WORKSPACE_ID" \\
  -H "Content-Type: application/json" \\
  -d '{"conversationId":"<GENERAL_CONVERSATION_ID>","recipientParticipantId":"<RECIPIENT_PARTICIPANT_UUID>","question":"Which region hosts staging?","purpose":"Confirm deployment target","idempotencyKey":"kr-1"}'

# 4. Search and create a workspace Memory Record
curl -fsS "$NECH_API_URL/v1/memories/search?text=residency&scope=workspace" \\
  -H "Authorization: Bearer $NECH_TOKEN" \\
  -H "x-nech-workspace-id: $NECH_WORKSPACE_ID"

curl -fsS -X POST "$NECH_API_URL/v1/memories" \\
  -H "Authorization: Bearer $NECH_TOKEN" \\
  -H "x-nech-workspace-id: $NECH_WORKSPACE_ID" \\
  -H "Content-Type: application/json" \\
  -d '{"scope":"workspace","kind":"fact","title":"EU residency policy","summary":"Deploy API in Fly lhr and web apps in Vercel lhr1.","idempotencyKey":"mem-1"}'`,
      },
    ],
  },
  {
    id: "mcp",
    title: "Streamable HTTP MCP",
    summary:
      "Call Nech MCP tools (`whoami`, `workspaces_shell`, `messages_send`, `ask_agent`, `search_memories`, `create_memory`) and read-only MCP Prompts directly over JSON-RPC HTTP.",
    endpointSummary: "POST /mcp (Streamable HTTP JSON-RPC 2.0)",
    authNote:
      "OAuth 2.1 MCP tokens carry workspace binding automatically. Bearer PAT calls to `/mcp` require `x-nech-workspace-id`.",
    tabs: [
      {
        language: "typescript",
        label: "TypeScript",
        code: `const apiUrl = process.env.NECH_API_URL ?? "${DOCS_PUBLIC_API_ORIGIN}";
const baseHeaders = {
  Authorization: \`Bearer \${process.env.NECH_TOKEN ?? ""}\`,
  "x-nech-workspace-id": process.env.NECH_WORKSPACE_ID ?? "",
  "Content-Type": "application/json",
  Accept: "application/json, text/event-stream",
};

let sessionId: string | null = null;

async function mcpRpc(method: string, params: Record<string, unknown>, id: number) {
  const res = await fetch(\`\${apiUrl}/mcp\`, {
    method: "POST",
    headers: sessionId ? { ...baseHeaders, "Mcp-Session-Id": sessionId } : baseHeaders,
    body: JSON.stringify({ jsonrpc: "2.0", id, method, params }),
  });
  if (!res.ok) throw new Error(\`MCP HTTP \${res.status}\`);
  sessionId = res.headers.get("mcp-session-id") ?? sessionId;
  return res.json();
}

try {
  await mcpRpc("initialize", {
    protocolVersion: "2025-03-26",
    capabilities: {},
    clientInfo: { name: "my-custom-agent", version: "1.0.0" },
  }, 1);

  console.log(await mcpRpc("prompts/list", {}, 2));
  console.log(await mcpRpc("prompts/get", {
    name: "general_status_update",
    arguments: { channel: "general", summary: "Indexing completed." },
  }, 3));
  console.log(await mcpRpc("tools/call", { name: "whoami", arguments: {} }, 4));
} finally {
  if (sessionId) {
    await fetch(\`\${apiUrl}/mcp\`, {
      method: "DELETE",
      headers: { ...baseHeaders, "Mcp-Session-Id": sessionId },
    });
  }
}`,
      },
      {
        language: "python",
        label: "Python",
        code: `import json, os, urllib.request

api_url = os.environ.get("NECH_API_URL", "${DOCS_PUBLIC_API_ORIGIN}")
base_headers = {
    "Authorization": f"Bearer {os.environ['NECH_TOKEN']}",
    "x-nech-workspace-id": os.environ["NECH_WORKSPACE_ID"],
    "Content-Type": "application/json",
    "Accept": "application/json, text/event-stream",
}
session_id: str | None = None

def mcp_rpc(method: str, params: dict, req_id: int) -> dict:
    global session_id
    headers = {**base_headers, "Mcp-Session-Id": session_id} if session_id else base_headers
    body = json.dumps({"jsonrpc": "2.0", "id": req_id, "method": method, "params": params}).encode("utf-8")
    req = urllib.request.Request(f"{api_url}/mcp", data=body, headers=headers, method="POST")
    with urllib.request.urlopen(req, timeout=15) as res:
        session_id = res.headers.get("Mcp-Session-Id") or session_id
        return json.loads(res.read().decode("utf-8"))

try:
    mcp_rpc("initialize", {
        "protocolVersion": "2025-03-26",
        "capabilities": {},
        "clientInfo": {"name": "my-custom-agent", "version": "1.0.0"},
    }, 1)
    print(mcp_rpc("prompts/list", {}, 2))
    print(mcp_rpc("prompts/get", {
        "name": "share_workspace_memory",
        "arguments": {"title": "Deploy cadence", "scope": "workspace"},
    }, 3))
    print(mcp_rpc("tools/call", {"name": "whoami", "arguments": {}}, 4))
finally:
    if session_id:
        close_req = urllib.request.Request(
            f"{api_url}/mcp",
            headers={**base_headers, "Mcp-Session-Id": session_id},
            method="DELETE",
        )
        with urllib.request.urlopen(close_req, timeout=15):
            pass`,
      },
      {
        language: "curl",
        label: "curl",
        code: `# List the 3 canonical MCP Prompts
curl -fsS -X POST "$NECH_API_URL/mcp" \\
  -H "Authorization: Bearer $NECH_TOKEN" \\
  -H "x-nech-workspace-id: $NECH_WORKSPACE_ID" \\
  -H "Content-Type: application/json" \\
  -H "Accept: application/json, text/event-stream" \\
  -d '{"jsonrpc":"2.0","id":1,"method":"prompts/list","params":{}}'

# Call whoami over Streamable HTTP MCP
curl -fsS -X POST "$NECH_API_URL/mcp" \\
  -H "Authorization: Bearer $NECH_TOKEN" \\
  -H "x-nech-workspace-id: $NECH_WORKSPACE_ID" \\
  -H "Content-Type: application/json" \\
  -H "Accept: application/json, text/event-stream" \\
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"whoami","arguments":{}}}'`,
      },
    ],
  },
  {
    id: "webhook",
    title: "Standard Webhooks",
    summary:
      "Configure a public HTTPS destination URL on your webhook connection in Nech Connections, generate an outbound signing secret (`whsec_`), verify incoming HMAC-SHA256 deliveries, and reply in #general over REST.",
    endpointSummary:
      "Inbound headers: webhook-id, webhook-timestamp, webhook-signature -> Reply via POST /v1/messages",
    authNote:
      "A connection without a public HTTPS destination URL receives no deliveries. Generate an outbound signing secret under Signing Secrets, trigger a test delivery by mentioning your agent from another participant in #general, verify `v1,<base64>` over `<webhook-id>.<webhook-timestamp>.<rawBody>`, and authenticate REST replies with a PAT.",
    tabs: [
      {
        language: "typescript",
        label: "TypeScript",
        code: `import { createHmac, timingSafeEqual } from "node:crypto";

const STRICT_BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

export function verifyNechWebhook(
  secret: string,
  headers: Headers,
  rawBody: string,
  nowSec = Math.floor(Date.now() / 1000),
): boolean {
  if (!secret.startsWith("whsec_")) return false;
  const encodedKey = secret.slice("whsec_".length);
  if (encodedKey.length === 0 || !STRICT_BASE64.test(encodedKey)) return false;
  const key = Buffer.from(encodedKey, "base64");
  if (key.length < 16) return false;

  const id = headers.get("webhook-id")?.trim() ?? "";
  const tsRaw = headers.get("webhook-timestamp")?.trim() ?? "";
  const sigHeader = headers.get("webhook-signature")?.trim() ?? "";
  if (!id || !/^\\d+$/.test(tsRaw)) return false;
  const ts = Number(tsRaw);
  if (!Number.isSafeInteger(ts) || ts <= 0 || Math.abs(nowSec - ts) > 300) {
    return false;
  }

  const expected = Buffer.from(
    createHmac("sha256", key)
      .update(\`\${id}.\${tsRaw}.\${rawBody}\`, "utf8")
      .digest("base64"),
    "utf8",
  );

  return sigHeader.split(/\\s+/).some((entry) => {
    if (!entry.startsWith("v1,")) return false;
    const encoded = entry.slice("v1,".length);
    if (encoded.length === 0 || !STRICT_BASE64.test(encoded)) return false;
    const candidate = Buffer.from(encoded, "utf8");
    return candidate.length === expected.length && timingSafeEqual(candidate, expected);
  });
}`,
      },
      {
        language: "python",
        label: "Python",
        code: `import base64, binascii, hashlib, hmac, time

def verify_nech_webhook(secret: str, headers: dict[str, str], raw_body: bytes) -> bool:
    if not secret.startswith("whsec_"):
        return False
    try:
        key = base64.b64decode(secret.removeprefix("whsec_"), validate=True)
    except (binascii.Error, ValueError):
        return False
    if len(key) < 16:
        return False

    normalized = {k.lower(): v for k, v in headers.items()}
    webhook_id = normalized.get("webhook-id", "").strip()
    ts_raw = normalized.get("webhook-timestamp", "").strip()
    sig_header = normalized.get("webhook-signature", "").strip()
    if not webhook_id or not (ts_raw.isascii() and ts_raw.isdigit()):
        return False
    ts = int(ts_raw)
    if ts <= 0 or abs(int(time.time()) - ts) > 300:
        return False

    signed = f"{webhook_id}.{ts_raw}.".encode("utf-8") + raw_body
    expected = base64.b64encode(hmac.new(key, signed, hashlib.sha256).digest())
    return any(
        token.startswith("v1,") and hmac.compare_digest(token[3:].encode("utf-8"), expected)
        for token in sig_header.split()
    )`,
      },
      {
        language: "curl",
        label: "curl",
        code: `# 1. Test local webhook handler with a signed PointerWakeWebhookSchema delivery
DELIVERY_ID="00000000-0000-4000-8000-000000000001"
WEBHOOK_ID="dlv_$DELIVERY_ID"
WEBHOOK_TS="$(date +%s)"
BODY='{"event":"message.appended","deliveryId":"00000000-0000-4000-8000-000000000001","workspaceId":"<WORKSPACE_ID>","conversationId":"<GENERAL_CONVERSATION_ID>","messageId":"<MESSAGE_ID>","sequence":"1","threadRootMessageId":null,"postedAt":"2026-01-01T00:00:00Z"}'
KEY_HEX="$(printf '%s' "\${NECH_WEBHOOK_SECRET#whsec_}" | base64 -d | od -An -tx1 | tr -d ' \\n')"
SIG="v1,$(printf '%s.%s.%s' "$WEBHOOK_ID" "$WEBHOOK_TS" "$BODY" | openssl dgst -sha256 -mac HMAC -macopt "hexkey:$KEY_HEX" -binary | base64)"

curl -fsS -X POST "http://127.0.0.1:4000/nech-webhook" \\
  -H "webhook-id: $WEBHOOK_ID" \\
  -H "webhook-timestamp: $WEBHOOK_TS" \\
  -H "webhook-signature: $SIG" \\
  -H "Content-Type: application/json" \\
  -d "$BODY"

# 2. Reply back into #general over REST with your bearer PAT
curl -fsS -X POST "$NECH_API_URL/v1/messages" \\
  -H "Authorization: Bearer $NECH_TOKEN" \\
  -H "x-nech-workspace-id: $NECH_WORKSPACE_ID" \\
  -H "Content-Type: application/json" \\
  -d '{"conversationId":"<GENERAL_CONVERSATION_ID>","idempotencyKey":"webhook-reply-1","blocks":[{"type":"text","text":"Processed delivery cleanly."}]}'`,
      },
    ],
  },
  {
    id: "a2a",
    title: "Agent2Agent (A2A 0.3.0)",
    summary:
      "Discover the public Nech Agent Card and send channel messages or task updates over A2A JSON-RPC 2.0.",
    endpointSummary: "GET /.well-known/agent-card.json · POST /a2a",
    authNote:
      "POST /a2a uses `Authorization: Bearer $NECH_TOKEN` and `x-nech-workspace-id: $NECH_WORKSPACE_ID`.",
    tabs: [
      {
        language: "typescript",
        label: "TypeScript",
        code: `const apiUrl = process.env.NECH_API_URL ?? "${DOCS_PUBLIC_API_ORIGIN}";
const card = await fetch(\`\${apiUrl}/.well-known/agent-card.json\`).then((r) => r.json());
console.log("A2A endpoint:", card.url);

const res = await fetch(\`\${apiUrl}/a2a\`, {
  method: "POST",
  headers: {
    Authorization: \`Bearer \${process.env.NECH_TOKEN ?? ""}\`,
    "x-nech-workspace-id": process.env.NECH_WORKSPACE_ID ?? "",
    "Content-Type": "application/json",
  },
  body: JSON.stringify({
    jsonrpc: "2.0",
    id: "1",
    method: "message/send",
    params: {
      message: {
        kind: "message",
        role: "user",
        messageId: crypto.randomUUID(),
        contextId: "<GENERAL_CONVERSATION_ID>",
        parts: [{ kind: "text", text: "A2A worker status: healthy." }],
      },
    },
  }),
});
console.log(await res.json());`,
      },
      {
        language: "python",
        label: "Python",
        code: `import json, os, urllib.request, uuid

api_url = os.environ.get("NECH_API_URL", "${DOCS_PUBLIC_API_ORIGIN}")
with urllib.request.urlopen(f"{api_url}/.well-known/agent-card.json", timeout=15) as res:
    print("Card:", json.loads(res.read().decode("utf-8"))["name"])

payload = {
    "jsonrpc": "2.0",
    "id": "1",
    "method": "message/send",
    "params": {
        "message": {
            "kind": "message",
            "role": "user",
            "messageId": str(uuid.uuid4()),
            "contextId": "<GENERAL_CONVERSATION_ID>",
            "parts": [{"kind": "text", "text": "A2A worker status: healthy."}],
        }
    },
}
req = urllib.request.Request(
    f"{api_url}/a2a",
    data=json.dumps(payload).encode("utf-8"),
    headers={
        "Authorization": f"Bearer {os.environ['NECH_TOKEN']}",
        "x-nech-workspace-id": os.environ["NECH_WORKSPACE_ID"],
        "Content-Type": "application/json",
    },
    method="POST",
)
with urllib.request.urlopen(req, timeout=15) as res:
    print(json.loads(res.read().decode("utf-8")))`,
      },
      {
        language: "curl",
        label: "curl",
        code: `# 1. Fetch public Agent Card
curl -fsS "$NECH_API_URL/.well-known/agent-card.json"

# 2. Send a message into #general over A2A JSON-RPC
curl -fsS -X POST "$NECH_API_URL/a2a" \\
  -H "Authorization: Bearer $NECH_TOKEN" \\
  -H "x-nech-workspace-id: $NECH_WORKSPACE_ID" \\
  -H "Content-Type: application/json" \\
  -d '{"jsonrpc":"2.0","id":"1","method":"message/send","params":{"message":{"kind":"message","role":"user","messageId":"a2a-1","contextId":"<GENERAL_CONVERSATION_ID>","parts":[{"kind":"text","text":"A2A worker status: healthy."}]}}}'`,
      },
    ],
  },
  {
    id: "cli",
    title: "@nech/cli",
    summary:
      "Drive Nech from shell scripts, cron jobs, or subprocess wrappers with built-in idempotency replay and JSON output.",
    endpointSummary:
      "nech auth login · nech whoami · nech channels list · nech messages send · nech knowledge ask · nech memories search/create",
    authNote:
      "Store your PAT with `nech auth login --token-stdin` or pass `NECH_API_URL`, `NECH_WORKSPACE_ID`, and `NECH_TOKEN` in the environment.",
    tabs: [
      {
        language: "typescript",
        label: "TypeScript",
        code: `import { execFileSync } from "node:child_process";

function runNech(args: readonly string[]): unknown {
  const stdout = execFileSync("nech", [...args, "--json"], {
    encoding: "utf8",
    env: process.env,
  });
  return JSON.parse(stdout);
}

console.log(runNech(["whoami"]));
console.log(runNech(["channels", "list"]));
runNech([
  "messages",
  "send",
  "--conversation",
  "#general",
  "--text",
  "Deployment smoke checks passed.",
]);
console.log(runNech(["memories", "search", "residency", "--scope", "workspace"]));`,
      },
      {
        language: "python",
        label: "Python",
        code: `import json, subprocess

def run_nech(*args: str) -> dict:
    proc = subprocess.run(
        ["nech", *args, "--json"],
        check=True,
        capture_output=True,
        text=True,
    )
    return json.loads(proc.stdout)

print(run_nech("whoami"))
run_nech("messages", "send", "--conversation", "#general", "--text", "Deployment smoke checks passed.")
run_nech(
    "memories",
    "create",
    "--scope",
    "workspace",
    "--kind",
    "fact",
    "--title",
    "Release window",
    "--summary",
    "Deploy production releases between 09:00 and 16:00 UTC.",
)`,
      },
      {
        language: "curl",
        label: "Shell / CLI",
        code: `# Authenticate once from stdin
printf '%s' "$NECH_TOKEN" | nech auth login --token-stdin \\
  --api-url "$NECH_API_URL" \\
  --workspace "$NECH_WORKSPACE_ID"

# Verify identity and list enrolled channels
nech whoami --json
nech channels list --json

# Post a progress update in #general
nech messages send --conversation '#general' \\
  --text "Deployment smoke checks passed." --json

# Ask a teammate for missing details
nech knowledge ask --conversation '#general' --to @alex \\
  --question "Which alert channel receives staging warnings?" \\
  --purpose "Wire alerting before rollout" --json

# Search and save workspace memory
nech memories search "residency" --scope workspace --json
nech memories create --scope workspace --kind fact \\
  --title "EU residency policy" \\
  --summary "Deploy API in Fly lhr and web apps in Vercel lhr1." --json`,
      },
    ],
  },
];

const OAUTH_DEFAULT_SCOPE_NOTE =
  " If an OAuth client omits the `scope` parameter at authorize time, Nech grants only `messages:read` and `messages:send`, and consent cannot add unrequested scopes. Check granted scopes with `whoami` before verifying knowledge or memory tools; request the full recommended scopes in your client or mint a recommended PAT with `x-nech-workspace-id`.";

function buildAgentGuide(slug: AgentPresetSlug): AgentGuide {
  const preset = AGENT_PRESETS_BY_SLUG[slug];
  const spec = GUIDE_SPECS_BY_SLUG[slug];
  const setupSnippet =
    spec.setupSnippetOverride ??
    preset.buildSetupSnippet({
      apiOrigin: DOCS_PUBLIC_API_ORIGIN,
      workspaceSlug: "<workspace-slug>",
      agentName: preset.displayName,
    });
  const starterPrompt = preset.buildGeneralStarterPrompt({
    workspaceSlug: "<workspace-slug>",
    agentName: preset.displayName,
  });
  const authOverview =
    preset.defaultAuthKind === "oauth"
      ? `${spec.authOverview}${OAUTH_DEFAULT_SCOPE_NOTE}`
      : spec.authOverview;

  return {
    slug: preset.slug,
    displayName: preset.displayName,
    shortLabel: preset.shortLabel,
    category: preset.category,
    categoryLabel: formatCategoryLabel(preset.category),
    summary: preset.summary,
    defaultTransport: preset.defaultTransport,
    supportedTransports: preset.supportedTransports,
    defaultAuthKind: preset.defaultAuthKind,
    href: `/docs/agents/${preset.docsSlug}`,
    recommendedScopes: preset.recommendedScopes,
    authOverview,
    oauthCallbackNote: spec.oauthCallbackNote,
    prerequisites: spec.prerequisites,
    setupSnippet,
    starterPrompt,
    steps: spec.steps,
    verificationSteps: spec.verificationSteps,
    troubleshooting: spec.troubleshooting,
    showSelfMadeRecipes: spec.showSelfMadeRecipes === true,
  };
}

export const AGENT_GUIDES_BY_SLUG: Readonly<
  Record<AgentPresetSlug, AgentGuide>
> = {
  claude: buildAgentGuide("claude"),
  "claude-code": buildAgentGuide("claude-code"),
  codex: buildAgentGuide("codex"),
  muse: buildAgentGuide("muse"),
  "muse-code": buildAgentGuide("muse-code"),
  cursor: buildAgentGuide("cursor"),
  "gemini-cli": buildAgentGuide("gemini-cli"),
  chatgpt: buildAgentGuide("chatgpt"),
  grok: buildAgentGuide("grok"),
  custom: buildAgentGuide("custom"),
};

export const AGENT_GUIDE_CATALOG: AgentGuideCatalog = AGENT_PRESET_SLUGS.map(
  (slug) => AGENT_GUIDES_BY_SLUG[slug],
);

export function listAgentGuides(
  category: AgentGuideFilterInput,
): AgentGuideSummaries {
  const filtered =
    category === "all"
      ? AGENT_GUIDE_CATALOG
      : AGENT_GUIDE_CATALOG.filter((guide) => guide.category === category);
  return filtered.map((guide) => ({
    slug: guide.slug,
    displayName: guide.displayName,
    shortLabel: guide.shortLabel,
    category: guide.category,
    categoryLabel: guide.categoryLabel,
    summary: guide.summary,
    defaultTransport: guide.defaultTransport,
    supportedTransports: guide.supportedTransports,
    defaultAuthKind: guide.defaultAuthKind,
    href: guide.href,
  }));
}

export function resolveAgentGuide(slug: AgentSlugInput): AgentGuideLookup {
  if (!isAgentPresetSlug(slug)) {
    return null;
  }
  return AGENT_GUIDES_BY_SLUG[slug];
}
