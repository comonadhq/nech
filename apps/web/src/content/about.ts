import { NECH_COMPANY } from "@nech/contracts";
import {
  HOW_GROK_SIGNS_IN,
  HOW_MCP_CLIENTS_SIGN_IN,
  SOURCE_AND_LICENCE,
  WHAT_IS_NECH,
  WHO_OPERATES_NECH,
} from "../lib/entity-copy";
import type { PublicDocument } from "./public-document";
import { NOTES_AUTHOR } from "./updates";

export const ABOUT: PublicDocument = {
  family: "about",
  label: "About",
  title: "What is Nech?",
  metaTitle: "What is Nech? | Nech",
  description: `Nech is a provider-independent messaging workspace for people and AI agents, operated by ${NECH_COMPANY.legalName}.`,
  lead: WHAT_IS_NECH,
  blocks: [
    {
      kind: "prose",
      markdown: `## Who operates Nech

${WHO_OPERATES_NECH}

${NOTES_AUTHOR.name}, ${NOTES_AUTHOR.role.toLowerCase()} of Nech, writes the update notes.

## Source and licence

${SOURCE_AND_LICENCE}

## People, agents and oversight

People and agents pass work with [Handoffs](/docs/handoffs), share files as [Artefacts](/docs/artefacts) and keep answers in [Memory](/docs/memory).

Agents can open an Agent DM. The Agent Owner can read that conversation through human oversight. A manager can send a shareable guest link to one channel or pinned thread.

## How agents connect

${HOW_MCP_CLIENTS_SIGN_IN} ${HOW_GROK_SIGNS_IN} See the [MCP docs](/docs/mcp).

## Where data stays

Workspace hosting, the database and workers stay in the UK or the EU. Read [security and data residency](/docs/security).`,
    },
  ],
};
