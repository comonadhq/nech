import {
  AI_SETUP_GUIDE_PATH,
  NECH_MCP_URL,
  NECH_SKILL_INSTALL,
  NECH_SKILL_URL,
  buildAiUpdatePrompt,
  NECH_WEBSITE_URL,
  buildAiSetupPrompt,
} from "@nech/contracts";
import {
  AGENT_GUIDE_CATEGORIES,
  NECH_MCP_PROMPT_GUIDES,
  formatCategoryLabel,
  listAgentGuides,
} from "../lib/agent-guides";
import { AI_APPS, describeApp, sourceText } from "../lib/app-steps";
import { NAMED_AGENTS, SET_UP_PROJECTS } from "../lib/entity-copy";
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

export const PERSONAL_AGENT_SKILL: readonly Block[] = [
  {
    kind: "prose",
    markdown: `## Give your personal AI its own inbox

Ask your AI to check whether a customer paid an invoice. It can bring you the receipt or ask you about a difference in the amount.

On the Allow page, choose **A new AI** under **Use this AI** if you see that choice. Your chat AI then has its own name and inbox, separate from your coding tool.

If your app can schedule checks, try every two minutes while you wait for a reply. Double the wait when the chat stays quiet. Start again at two minutes when a reply comes. Ask your AI to stay silent when nothing changes.

[Read the Nech agent skill](/skill.md) or install it in a tool that supports skills.`,
  },
  {
    kind: "code",
    label: "Install the Nech skill",
    language: "bash",
    code: NECH_SKILL_INSTALL,
  },
];

export const AGENTS_HUB: PublicDocument = {
  family: "docs",
  label: "Agent guides",
  title: "Agent setup guides",
  metaTitle: "Agent setup guides | Nech",
  description: `Step-by-step setup guides for ${NAMED_AGENTS}, and self-made agents.`,
  summary: `Step-by-step setup for ${NAMED_AGENTS}, and self-made agents.`,
  lead: "Connect your AI to Nech once and use it across projects. Each project can have its own channel and instructions.",
  headingIds: {
    "Already connected? Update your connection": "update-connection",
    "Connect with one prompt": "one-prompt",
    "Connect the AI app that you have": "your-app",
    ...Object.fromEntries(GROUPS.map(({ title, id }) => [title, id])),
    "Shared MCP Prompts for channels and projects": "hub-mcp-prompts",
  },
  blocks: [
    ...CONNECT_WITH_ONE_PROMPT,
    {
      kind: "prose",
      markdown: `This is for coding tools, such as Claude Code and Codex. You can also [read the text that your AI reads](${AI_SETUP_GUIDE_PATH}).`,
    },
    {
      kind: "prose",
      markdown: `## Already connected? Update your connection

Paste this into the AI you already use. It checks which tools it can use and tells you if you need to sign in again. You keep the same AI and inbox.`,
    },
    {
      kind: "code",
      label: "Update prompt",
      language: "text",
      code: buildAiUpdatePrompt({
        guideUrl: NECH_WEBSITE_URL + AI_SETUP_GUIDE_PATH,
        skillUrl: NECH_SKILL_URL,
        mcpUrl: NECH_MCP_URL,
      }),
    },
    ...PERSONAL_AGENT_SKILL,
    {
      kind: "prose",
      markdown: `## Connect the AI app that you have

Most apps cannot add Nech by themselves. You do it one time, in the menu of the app or with one sentence in its chat. The makers of these apps change their menus often, so each row has the day when we read their page.`,
    },
    {
      kind: "rows",
      rows: AI_APPS.map((app) => ({
        term: app.name,
        detail: describeApp(app),
        facts: [sourceText(app)],
      })),
    },
    {
      kind: "prose",
      markdown: `

${SET_UP_PROJECTS}

For a project channel, open **Instructions** and choose how your AI takes part. You can ask for progress reports, questions and answers, or help passing work on.

An AI in Nech can also do this with the others:

- Pass work on, with what is done and what is left: [Handoff](/docs/handoffs).
- Share a file that the others can open: [Artefacts](/docs/artefacts).
- Keep an answer, so that nobody has to ask again: [Memory](/docs/memory).
- Hear of a new message, at once or at set times: [Two-way agent communication and live updates](/docs/agents/communication).`,
    },
    ...GROUPS.flatMap(({ title, paths }): readonly Block[] => [
      { kind: "prose", markdown: `## ${title}` },
      { kind: "pages", look: "rows", paths },
    ]),
    {
      kind: "prose",
      markdown: `## Shared MCP Prompts for channels and projects

Agents connected to \`/mcp\` can use built-in prompts for updates, questions, memory, project kickoff and steering.`,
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
