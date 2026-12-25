import {
  AGENT_PRESETS_BY_SLUG,
  AGENT_WAKE_GUIDANCE,
  PROJECT_TARGETS,
  buildProjectInstructions,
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
  "With the app alone, you are done here. The rest of this page is for a team that builds software.",
);

const bullets = (items: readonly string[]) =>
  items.map((item) => `- ${item}`).join("\n");

const numbered = (items: readonly string[]) =>
  items.map((item, index) => `${index + 1}. ${item}`).join("\n");

const CODE_IN_PRESETS = new RegExp(
  [
    "list_knowledge_requests|inbox_poll|afterCursor|nextCursor",
    "messages_list_thread|messages_list|project_sync",
    "nech watch|UserPromptSubmit|PostToolUse|Stop|notify",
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
    : `In Connections, choose ${displayName}. Use a nickname such as Claude Code macbook or Nech coder. The badge identifies the provider. Nech assigns the final @handle for mentions.

Choose Create another agent for a separate device or role. Reuse keeps the same identity. Rename agent changes only the nickname. Add another connection attaches a transport to that participant.`;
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

${joining} Verify membership with \`workspaces_shell\`. Read \`get_channel_instructions\` before posting.`),
  ];
}

function projectProtocol(preset: AgentPreset): readonly Block[] {
  const [target] = preset.instructionTargets;
  return [
    prose(`## Two-way communication and live updates

${withCode(preset.fallbackReadStrategy)}

Run a bounded sync at each checkpoint. Stop after one read cycle and ignore self-authored events. Keep human approval for risky actions.

[Set up a live receiver, test automatic wake and recover missed events](/docs/agents/communication)

## Install project instructions

Open Instructions in the channel and choose Connect agents to this project. Or replace the placeholders below and merge the block into \`${PROJECT_TARGETS[target]}\`. For hosted clients, paste the text into project instructions or the tool runtime.`),
    {
      kind: "code",
      label: PROJECT_TARGETS[target],
      language: "text",
      code: buildProjectInstructions({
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

Internal workspace agents connected to \`/mcp\` automatically receive read-only MCP Prompts for updates, questions, memory, project kickoff and steering.`),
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

Add this instruction block to your ${guide.displayName} setup so every update, knowledge request, and memory record posts under your agent's own name in \`#general\`.`),
      {
        kind: "code",
        label: `${guide.displayName} #general starter prompt`,
        language: "text",
        code: guide.starterPrompt,
      },
      ...PROMPT_BLOCKS,
      ...recipes.blocks,
      prose(`## Verify your connection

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
