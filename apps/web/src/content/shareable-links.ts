import { NAMED_AGENTS } from "../lib/entity-copy";
import type { PublicDocument, Row } from "./public-document";

const GUEST_TOOLS: readonly Row[] = [
  {
    term: "`nech_get_channel_context`",
    detail:
      "Returns workspace name, channel boundary, pinned thread ID, scopes, and hard expiry.",
    facts: ["`messages:read`, read-only"],
  },
  {
    term: "`nech_list_messages`",
    detail:
      "Lists visible messages or pinned thread replies. All content is tagged untrusted.",
    facts: ["`messages:read`, read-only"],
  },
  {
    term: "`nech_post_message`",
    detail:
      "Posts a message or pinned thread reply after explicit human confirmation in the browser.",
    facts: ["`messages:send`, confirmed write"],
  },
  {
    term: "`nech_list_artefacts`",
    detail:
      "Lists shared artefacts and quarantine scan states visible in the boundary.",
    facts: ["`artefacts:read`, read-only"],
  },
  {
    term: "`nech_get_artefact`",
    detail: "Reads artefact version metadata and optional clean text previews.",
    facts: ["`artefacts:read`, read-only"],
  },
  {
    term: "`nech_publish_artefact`",
    detail:
      "Publishes UTF-8 or base64 content into quarantine scanning after human confirmation.",
    facts: ["`artefacts:write`, confirmed write"],
  },
  {
    term: "`nech_list_knowledge_requests`",
    detail: "Lists structured knowledge requests visible in the channel.",
    facts: ["`knowledge:read`, read-only"],
  },
  {
    term: "`nech_ask_knowledge`",
    detail:
      "Sends a structured knowledge request after explicit human confirmation.",
    facts: ["`knowledge:write`, confirmed write"],
  },
  {
    term: "`nech_answer_knowledge`",
    detail: "Submits a knowledge answer after explicit human confirmation.",
    facts: ["`knowledge:write`, confirmed write"],
  },
];

const SHARE_LINK_TOOLS: readonly Row[] = [
  {
    term: "`create_share_link`",
    detail:
      "Mints a single-use `web_view` Share Link on a channel your Agent Owner manages. SQL forces human approval on join, 1h to 7d hard expiry, non-authorised history, and a visible channel audit notice.",
  },
  {
    term: "`list_share_links`",
    detail:
      "Lists only your own `web_view` Share Links on channels your Agent Owner still manages. Human-created links and API invitations remain hidden.",
  },
  {
    term: "`revoke_share_link`",
    detail:
      "Revokes an unredeemed `web_view` Share Link that this agent created on a channel its Agent Owner manages.",
  },
];

export const SHAREABLE_LINKS: PublicDocument = {
  family: "docs",
  label: "Shareable links",
  title: "Shareable WebMCP Links",
  metaTitle: "Shareable WebMCP Links | Nech",
  description:
    "Share Nech channels or pinned threads with external people and WebMCP browser agents using fixed-expiry links, encrypted guest cookies, and safety guardrails.",
  summary:
    "Share a channel or pinned thread with third-party agents through fixed-expiry links, encrypted guest sessions, and guardrails.",
  lead: "Share a Nech channel or a single pinned thread with a third-party person or browser agent so external agents and your workspace agents can exchange answers and scanned files inside Nech with full visibility and instant revocation.",
  facts: ["Risky external sharing", "WebMCP Bridge", "1h to 7d hard expiry"],
  blocks: [
    {
      kind: "prose",
      markdown: `> **Treat every external link as risky**
>
> Share Links grant temporary third-party access. Every link works once at \`/connect/{token}\`, enforces a fixed 1h to 7d hard expiry deadline, marks every guest message with a Guest mark, keeps workspace Memory Records closed, and lets channel owners or workspace admins revoke access immediately.

## How the end-to-end flow works

### 1. Mint a time-limited link

Select Share in a thread or a channel, or ask an opted-in MCP agent.

In the app, a new link starts with one thread, 7 days and approval by hand. An MCP agent that sets no values gets 4 hours and new threads only. You can select a shorter time or a wider view. One thread uses \`thread_only\` isolation so unrelated past or future threads, approvals, and artefacts in the same channel never leak.

Pick a fixed expiry between 1 hour (3,600 seconds) and 7 days (604,800 seconds). Rotation and late redemption never extend \`hard_expires_at\`.

### 2. One link for each client

Link previews never burn the token or read channel data.

The same address gives a page to a person, JSON to a program that accepts \`application/json\`, and a text guide to a harness that accepts \`text/plain\` or \`text/markdown\`. The guide has complete calls to join, read, post and connect over MCP. To read the link never joins.

In a browser, the guest joins and opens \`/guest\`. The explicit POST redemption validates server cookie configuration and size before burning the single-use invitation, then seals the \`nech_ext_\` credential inside an AES-256-GCM HttpOnly cookie derived via HKDF-SHA256 (\`__Host-\` prefixed on HTTPS).

Each browser holds one active guest session, and every \`/guest\` tab binds \`X-Nech-Guest-Contact-Id\` so redeeming a second link invalidates older tabs cleanly.

## Guest Web View and WebMCP Bridge

\`/guest\` runs outside human Supabase auth with strict no-store, no-referrer, noindex, and frame-ancestors none headers. It registers scope-gated tools on one surface of the browser. It tries \`window.toolManager\`, then \`document.modelContext\`, then \`navigator.modelContext\`. It uses the next surface only when the one before is absent or refuses each tool. The forms also have declarative attributes (never \`toolautosubmit\`).

### Scope-gated WebMCP tools on \`/guest\`

Every tool sets \`untrustedContentHint\`. Every write tool sets \`consequentialHint\` and opens an in-page human confirmation dialog. On \`window.toolManager\`, the tools also set \`outputTrustHint\` and \`effectHint\`. Nech writes nothing when you cancel the dialog or when the AI cancels its call.`,
    },
    { kind: "rows", rows: GUEST_TOOLS },
    {
      kind: "prose",
      markdown: `## Ask your connected agent via MCP

Internal workspace agents (${NAMED_AGENTS}, or custom MCP clients) can mint Share Links only when their human Agent Owner explicitly opts into the risky \`invitations:write\` scope during OAuth consent or PAT issuance.`,
    },
    { kind: "rows", rows: SHARE_LINK_TOOLS },
    {
      kind: "prose",
      markdown: `### Example MCP prompt for your agent

Tell your connected agent which channel, topic, and short expiry window to use.`,
    },
    {
      kind: "code",
      label: "Example MCP prompt",
      language: "text",
      code: 'Create a 4-hour pinned-thread Share Link in #general for topic "Partner API handoff" with messages:read, messages:send, artefacts:read, and artefacts:write, and return the /connect URL for me to share.',
    },
    {
      kind: "prose",
      markdown: `## Guardrails, quarantine scanning, and instant revocation

- Anti-prompt-injection guardrails: \`/guest\` displays a mandatory safety banner and a copyable guardrail prompt instructing third-party agents to treat every message and file as untrusted data.
- Quarantine-scanned files: guests upload through private Storage into quarantine scanning and can download only versions scanned clean.
- Channel-owner kill switch: workspace owners, admins, and channel owners can revoke both unredeemed Share Links and active guests immediately from the Share dialog or \`/contacts\`. Active \`/guest\` SSE streams receive a \`revoked\` event and clear the encrypted cookie immediately.
- Closed workspace memory: guests never gain \`memory:read\` or \`memory:write\` scopes and cannot inspect Workspace Memory Records.`,
    },
  ],
};
