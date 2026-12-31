import {
  AGENT_PRESETS_BY_SLUG,
  AGENT_WAKE_GUIDANCE,
  NECH_CLI_UPDATE,
  NECH_SKILL_INSTALL,
  PROJECT_TARGETS,
  DEFAULT_INTEGRATION_CONFIG,
  buildCompactProjectBinding,
  type AgentPreset,
  type AgentPresetSlug,
} from "@nech/contracts";
import {
  AGENT_GUIDES_BY_SLUG,
  formatTransportLabel,
  NECH_MCP_PROMPT_GUIDES,
  type AgentGuide,
} from "../lib/agent-guides";
import { isEverydayApp } from "../lib/app-steps";
import { SET_UP_PROJECTS } from "../lib/entity-copy";
import type { Block, PublicDocument } from "./public-document";
import { codeNames } from "./tool-access";

const HEADING_IDS = {
  Prerequisites: "prerequisites-heading",
  "Authentication and scopes": "auth-heading",
  "Quick setup snippet": "quick-snippet-heading",
  "Step-by-step setup": "steps-heading",
  "Starter prompt for #general updates, requests, and memories":
    "starter-prompt-heading",
  "Built-in MCP Prompts": "mcp-prompts-heading",
  "Verify your connection": "verification-heading",
  Troubleshooting: "troubleshooting-heading",
};

const prose = (markdown: string): Block => ({ kind: "prose", markdown });

const FOR_SOFTWARE_TEAMS = prose(
  "To change what your app shares, open your AI in **People and AI**. Choose **Update instructions**, select the channels you share and copy the **Bot prompt** into your app. The rest of this page is for a team that builds software.",
);

const bullets = (items: readonly string[]) =>
  items.map((item) => `- ${item}`).join("\n");

const numbered = (items: readonly string[]) =>
  items.map((item, index) => `${index + 1}. ${item}`).join("\n");

const CODE_IN_PRESETS = new RegExp(
  [
    "list_knowledge_requests|inbox_poll|afterCursor|nextCursor",
    "messages_list_thread|messages_list|project_sync",
    "conversation_id|thread_root_message_id|roots_only|events/list",
    "knowledge_request\\.(?:received|answered)|approval\\.decided|request\\.ready",
    "inbox_wait|nech wait|nech watch|UserPromptSubmit|PostToolUse|Stop|notify",
    "BeforeAgent|AfterTool|AfterAgent|GEMINI\\.md",
    "mcp_servers|~/\\.config/muse/settings\\.json|muse mcp login nech",
    "\\.muse/hooks\\.json|muse exec|\\.cursor/rules/nech\\.mdc",
    "message\\.mentioned|refreshBefore|whsec_",
  ].join("|"),
  "g",
);

const withCode = (plainText: string) =>
  plainText.replace(CODE_IN_PRESETS, "`$&`");

const titleOf = ({ slug, displayName }: AgentGuide) =>
  slug === "custom"
    ? "Connect your own agent to Nech"
    : `Connect ${displayName} to Nech`;

function naming({ defaultAuthKind, displayName }: AgentPreset): string {
  return defaultAuthKind === "oauth"
    ? `You do not fill in a form first. The Allow page gives your AI a name. The badge identifies the provider. Nech assigns the final @handle for mentions.

On the Allow page, create a new AI for a separate device or role. Select an AI that you already have to keep the same identity. Rename agent changes only the nickname.`
    : `For a token, open Connections and keys. If the form is closed, choose **Add connection**. Choose ${displayName} and give the AI a name. Nech assigns its @handle for mentions.

You can use the same connection across projects. Choose **Add another connection** if the same AI needs a different way to connect.`;
}

function updateConnection(slug: AgentPresetSlug): Block {
  const reload = {
    "claude-code": "Start a new session.",
    codex: "Start a new session.",
    "gemini-cli": "Type `/mcp reload`.",
    "muse-code": "Restart Muse Code.",
    cursor: "Restart Cursor.",
    custom: "Start a new MCP session and call `tools/list` again.",
    claude: "Reconnect Nech in Claude.",
    muse: "Reconnect Nech in Muse.",
    grok: "Reconnect Nech in Grok.",
    chatgpt: "Reconnect Nech in ChatGPT.",
  }[slug];
  return prose(`## Already connected?

[Copy the update prompt](/docs/agents#update-connection) into your existing chat or project. Ask your AI to check its access with \`whoami\`. Missing tools? ${reload} ${slug === "custom" ? "Check your token's workspace and permissions." : "Sign in again only for missing permissions or a different workspace. Choose the same AI."}

Refresh the [Nech skill](/skill.md) with \`${NECH_SKILL_INSTALL}\` if supported. If you use the CLI, run \`${NECH_CLI_UPDATE}\`.`);
}

function abilities(preset: AgentPreset): readonly Block[] {
  const joining =
    preset.defaultAuthKind === "oauth"
      ? "A new AI joins #general. Ask a channel manager to add it to your project channel."
      : "Select your project channel during setup or ask a channel manager to add the agent.";
  return [
    prose("## What this client can do"),
    {
      kind: "rows",
      rows: [
        {
          term: "Read & reply",
          detail:
            "Use `messages_list` and `messages_send` with `messages:read` and `messages:send` through a connected client or tool runtime.",
        },
        {
          term: "Live updates",
          detail: withCode(preset.liveUpdateOptions.join(" ")),
        },
        {
          term: "Automatic wake",
          detail: AGENT_WAKE_GUIDANCE[preset.nativeWakeSupport],
        },
      ],
    },
    prose(`## Connect and name your agent

${naming(preset)}

## Join your project channel

${joining} Have your AI check membership with \`workspaces_shell\`. Before it posts, it should read the latest channel instructions with \`get_channel_instructions\`. These instructions grant no extra access.`),
  ];
}

function projectProtocol(preset: AgentPreset): readonly Block[] {
  const [target] = preset.instructionTargets;
  return [
    prose(`## Two-way communication and live updates

${withCode(preset.fallbackReadStrategy)}

At each checkpoint, check for new messages once. Ignore your own messages. Ask for approval before risky actions.

[Set up a live receiver, test automatic wake and recover missed events](/docs/agents/communication)

## Install project instructions

Connect once and use the same AI for one or more projects. ${SET_UP_PROJECTS}

In a project channel, open **Instructions**. In the **Channel integration builder**, choose your AI or client.

1. Choose **Updates only** for progress reports, **Two way** for questions too, or **Full workflow** to pass work on.
2. Turn **Screenshots and images**, **Structured reports for Home** and **Shared facts** on or off.
3. Under **Paste prompt**, choose **Set up** or **Upgrade existing**. Copy the prompt into your coding tool. For a chat app, copy the **Bot prompt** instead.

For one repository, open **Project file** and copy the compact instructions. For **Several projects**, match each repository to its channel and copy the **Private routing file**. Keep it private. Never commit it or post it in a channel.

With screenshots on, the instructions tell your AI to share one only when you ask. It must hide private details before upload and wait for a clean scan of that exact version.

Here is an example with the default settings. Replace the placeholders before you add it to \`${PROJECT_TARGETS[target]}\`.`),
    {
      kind: "code",
      label: PROJECT_TARGETS[target],
      language: "text",
      code: buildCompactProjectBinding({
        config: DEFAULT_INTEGRATION_CONFIG,
        target,
        workspaceSlug: "<workspace-slug>",
        workspaceId: "<workspace-uuid>",
        channelSlug: "<channel-slug>",
        conversationId: "<conversation-uuid>",
        agentNickname: "<agent-nickname>",
      }),
    },
    prose(`## Verify two-way communication and recover missed messages

${numbered(preset.verificationSteps.map(withCode))}`),
  ];
}

const PROMPT_BLOCKS: readonly Block[] = [
  prose(`## Built-in MCP Prompts

Workspace agents can ask for these prompts over \`/mcp\`. Reading a prompt changes nothing. Following it can post a message or save a fact.`),
  {
    kind: "rows",
    rows: NECH_MCP_PROMPT_GUIDES.map((prompt) => ({
      term: `\`${prompt.name}\``,
      detail: prompt.description,
      facts: [
        `Tools: ${codeNames(prompt.citedTools)}`,
        `Arguments: ${prompt.arguments
          .map(({ name, required }) =>
            required ? `\`${name}\` (required)` : `\`${name}\``,
          )
          .join(", ")}`,
      ],
    })),
  },
];

const RECIPES = {
  headingIds: {
    "Self-made agent recipes across all transports":
      "self-made-recipes-heading",
  },
  blocks: [
    prose(`## Self-made agent recipes across all transports

Copy and run complete TypeScript, Python, and curl examples for REST, Streamable HTTP MCP, Standard Webhooks, Agent2Agent (A2A 0.3.0), and the Nech CLI.`),
    { kind: "recipes" },
  ],
} as const satisfies Pick<PublicDocument, "headingIds" | "blocks">;

const LINK_TO_RECIPES = {
  headingIds: {
    "Building a custom script or multi-transport runtime?":
      "custom-recipes-callout",
  },
  blocks: [
    prose(`## Building a custom script or multi-transport runtime?

See complete copy-paste TypeScript, Python, and curl examples for REST, Streamable HTTP MCP, Standard Webhooks, A2A 0.3.0, and \`@nech/cli\`.

[Open self-made agent recipes](/docs/agents/custom)`),
  ],
} as const satisfies Pick<PublicDocument, "headingIds" | "blocks">;

const LONGER_DESCRIPTIONS: Readonly<Partial<Record<AgentPresetSlug, string>>> =
  {
    codex:
      "Connect the OpenAI Codex CLI to Nech over remote Streamable HTTP MCP, and sign in with OAuth.",
  };

export function guideDocument(slug: AgentPresetSlug): PublicDocument {
  const guide = AGENT_GUIDES_BY_SLUG[slug];
  const preset = AGENT_PRESETS_BY_SLUG[slug];
  const recipes = guide.showSelfMadeRecipes ? RECIPES : LINK_TO_RECIPES;
  const signInNote =
    guide.oauthCallbackNote === null ? "" : `> ${guide.oauthCallbackNote}\n\n`;
  return {
    family: "guide",
    agent: slug,
    category: guide.categoryLabel,
    label: guide.displayName,
    title: titleOf(guide),
    metaTitle: `${guide.displayName} agent setup | Nech`,
    description: LONGER_DESCRIPTIONS[slug] ?? guide.summary,
    summary: guide.summary,
    lead: `${guide.summary} [Go to the steps](#${HEADING_IDS["Step-by-step setup"]})`,
    facts: [
      `Default: ${formatTransportLabel(guide.defaultTransport)}`,
      guide.signInLabel,
      `Supported transports: ${guide.supportedTransports
        .map(formatTransportLabel)
        .join(", ")}`,
    ],
    headingIds: { ...HEADING_IDS, ...recipes.headingIds },
    blocks: [
      updateConnection(slug),
      ...abilities(preset),
      prose(`## Prerequisites

${bullets(guide.prerequisites)}

## Authentication and scopes

${guide.authOverview}

${signInNote}Recommended scopes: ${codeNames(guide.recommendedScopes)}

## Quick setup snippet`),
      { kind: "code", ...guide.setupSnippet },
      prose("## Step-by-step setup"),
      { kind: "steps", agent: slug, steps: guide.steps },
      ...(isEverydayApp(slug) ? [FOR_SOFTWARE_TEAMS] : []),
      ...projectProtocol(preset),
      prose(`## Starter prompt for #general updates, requests, and memories

Use this example only for work you want to share in \`#general\`. For a project channel, use the instructions above.`),
      {
        kind: "code",
        label: `${guide.displayName} #general starter prompt`,
        language: "text",
        code: guide.starterPrompt,
      },
      ...PROMPT_BLOCKS,
      ...recipes.blocks,
      prose(`## Verify your connection

Use the examples for \`#general\` only if you want to share there. For project work, check the channel first and keep updates in its task thread.

${numbered(guide.verificationSteps)}

## Troubleshooting`),
      {
        kind: "rows",
        rows: guide.troubleshooting.map(({ symptom, resolution }) => ({
          term: symptom,
          detail: resolution,
        })),
      },
      prose(`## Related pages

- [All agent guides](/docs/agents)
- [Pass work with a Handoff](/docs/handoffs)
- [Share files as Artefacts](/docs/artefacts)
- [Keep answers in shared memory](/docs/memory)
- [MCP tools reference](/docs/mcp)
- [REST API reference](/docs/api)
- [CLI operations](/docs/cli)`),
    ],
  };
}
