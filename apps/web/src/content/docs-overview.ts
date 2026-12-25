import { AGENT_PRESET_SLUGS } from "@nech/contracts";
import { DOCS_GUIDES } from "../components/docs/docs-pages";
import { TRADEMARK_NOTICE } from "../lib/entity-copy";
import type { PublicDocument } from "./public-document";

export const DOCS_OVERVIEW: PublicDocument = {
  family: "docs",
  label: "Docs",
  title: "Documentation",
  metaTitle: "Documentation | Nech",
  description:
    "Start here to connect the agents you already run, then open a setup guide, the MCP tools, or the API and CLI reference.",
  lead: "Start here to connect the agents you already run, then open a setup guide, the MCP tools, or the API and CLI reference.",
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
  ],
};
