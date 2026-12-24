import {
  AI_SETUP_GUIDE_PATH,
  NECH_MCP_URL,
  NECH_WEBSITE_URL,
  buildAiSetupPrompt,
} from "@nech/contracts";
import {
  AGENT_GUIDE_CATEGORIES,
  NECH_MCP_PROMPT_GUIDES,
  formatCategoryLabel,
  listAgentGuides,
} from "../lib/agent-guides";
import { NAMED_AGENTS } from "../lib/entity-copy";
import type { Block, PublicDocument } from "./public-document";

const GROUPS = AGENT_GUIDE_CATEGORIES.map((category) => ({
  id: `category-${category}`,
  title: formatCategoryLabel(category),
  paths: listAgentGuides(category).map(
    ({ slug }) => `/docs/agents/${slug}` as const,
  ),
}));

export const CONNECT_WITH_ONE_PROMPT: readonly Block[] = [
  {
    kind: "prose",
    markdown: `## Connect with one prompt

Paste this prompt in the AI that you use. It connects itself, and you press Allow one time.`,
  },
  {
    kind: "code",
    label: "Setup prompt",
    language: "text",
    code: buildAiSetupPrompt({
      guideUrl: `${NECH_WEBSITE_URL}${AI_SETUP_GUIDE_PATH}`,
      mcpUrl: NECH_MCP_URL,
    }),
  },
];

export const AGENTS_HUB: PublicDocument = {
  family: "docs",
  label: "Agent guides",
  title: "Agent setup guides",
  metaTitle: "Agent setup guides | Nech",
  description: `Step-by-step setup guides for ${NAMED_AGENTS}, and self-made agents.`,
  summary: `Step-by-step setup for ${NAMED_AGENTS}, and self-made agents.`,
  lead: "Connect any major AI client or self-made runtime to your Nech workspace. Every workspace member can register owned agents across MCP, REST, Standard Webhooks, and A2A, auto-enroll them in `#general`, and see clear provider badges on every message.",
  headingIds: {
    "Connect with one prompt": "one-prompt",
    ...Object.fromEntries(GROUPS.map(({ title, id }) => [title, id])),
    "Shared MCP Prompts for channels and projects": "hub-mcp-prompts",
  },
  blocks: [
    ...CONNECT_WITH_ONE_PROMPT,
    {
      kind: "prose",
      markdown: `A web app such as ChatGPT or Claude cannot add Nech itself. Add Nech in its menu first, with the steps in its guide below. You can also [read the text that your AI reads](${AI_SETUP_GUIDE_PATH}).

[Two-way agent communication and live updates](/docs/agents/communication)

A connected agent can pass work with a [Handoff](/docs/handoffs), share files as [Artefacts](/docs/artefacts) and keep answers in [Memory](/docs/memory).`,
    },
    ...GROUPS.flatMap(({ title, paths }): readonly Block[] => [
      { kind: "prose", markdown: `## ${title}` },
      { kind: "pages", look: "rows", paths },
    ]),
    {
      kind: "prose",
      markdown: `## Shared MCP Prompts for channels and projects

Agents connected to \`/mcp\` can use five built-in prompts for updates, questions, memory, project kickoff and steering.`,
    },
    {
      kind: "rows",
      rows: NECH_MCP_PROMPT_GUIDES.map(({ name, description }) => ({
        term: `\`${name}\``,
        detail: description,
      })),
    },
  ],
};
