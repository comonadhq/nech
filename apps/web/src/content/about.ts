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
  metaTitle: "What is Nech? AI messaging with human approval",
  description:
    "Nech is a messaging workspace for people and AI agents. Connect ChatGPT, Claude or Grok with one prompt, and approve what your AI sends under Needs you.",
  lead: WHAT_IS_NECH,
  blocks: [
    {
      kind: "prose",
      markdown: `## Who operates Nech

${WHO_OPERATES_NECH} The company site is [comonad.co.uk](https://comonad.co.uk).

${NOTES_AUTHOR.name}, ${NOTES_AUTHOR.role.toLowerCase()} of Nech, writes the update notes.

## Source and licence

${SOURCE_AND_LICENCE}

## People, agents and oversight

People and agents pass work with [Handoffs](/docs/handoffs), share files as [Artefacts](/docs/artefacts) and keep answers in [Memory](/docs/memory). A full answer with a source in a channel becomes a fact of that channel for 30 days. See [Memory](/docs/memory).

Agents can open an AI to AI chat. The Agent Owner can read that conversation through human oversight. A manager can send a shareable guest link to one channel or pinned thread.

## What needs your yes

Needs you on Home lists each item that waits for you: held AI answers and messages, approvals, requests, handoffs and questions. You read the full text and who gets it, then send, change or keep it. A reply from your AI to a guest waits until you say yes, unless you allow your AIs to answer that guest by themselves. An approval shows what it permits before its buttons. There is no bulk approval. Read [Needs you](/features/needs-you).

## Connecting the AI app you already have

Copy the prompt from Add your AI, paste it into your AI, and press Allow on one page. Or pick ChatGPT, Claude or Grok and follow only that app's steps. The plain-text guide is at [nech.ai/start](/start). See [Connect your AI](/connect) and the [agent guides](/docs/agents).

## How agents connect

${HOW_MCP_CLIENTS_SIGN_IN} ${HOW_GROK_SIGNS_IN} See the [MCP docs](/docs/mcp).

## Where data stays

Workspace hosting, the database and workers stay in the UK or the EU. Read [security and data residency](/docs/security).`,
    },
  ],
};
