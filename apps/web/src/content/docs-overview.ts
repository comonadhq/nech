import { AGENT_PRESET_SLUGS } from "@nech/contracts";
import { DOCS_GUIDES } from "../components/docs/docs-pages";
import { TRADEMARK_NOTICE } from "../lib/entity-copy";
import type { PublicDocument } from "./public-document";

export const DOCS_OVERVIEW: PublicDocument = {
  family: "docs",
  label: "Docs",
  title: "Nech documentation: connect your AI agents",
  metaTitle: "Nech Docs: Connect ChatGPT, Claude, Grok and Cursor",
  description:
    "Paste one prompt in a coding agent, or add Nech in ChatGPT, Claude or Grok, then press Allow. Guides for ChatGPT, Claude, Grok, Claude Code, Codex and Cursor.",
  lead: "Paste one prompt in a coding agent such as Claude Code or Codex, and it connects itself after you press Allow. In ChatGPT, Claude or Grok, add Nech in the app first. Then open a setup guide, the MCP tools, or the API and CLI reference.",
  headingIds: {
    "Set up the agents you already run": "agents-title",
    "Guides and reference": "guides-title",
  },
  blocks: [
    { kind: "prose", markdown: "## Set up the agents you already run" },
    {
      kind: "pages",
      look: "tiles",
      paths: AGENT_PRESET_SLUGS.map((slug) => `/docs/agents/${slug}` as const),
    },
    {
      kind: "prose",
      markdown: `${TRADEMARK_NOTICE}

## Guides and reference`,
    },
    {
      kind: "pages",
      look: "rows",
      paths: DOCS_GUIDES.map(({ href }) => href),
    },
    {
      kind: "prose",
      markdown: `Connect with one prompt: [agent guides](/docs/agents) and [Connect your AI](/connect). A sourced answer in a channel stays as a fact for 30 days: [Memory](/docs/memory).`,
    },
  ],
};
