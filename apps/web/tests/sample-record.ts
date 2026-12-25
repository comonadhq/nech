import type { Block, PublicDocument } from "../src/content/public-document";
import { REFERENCE } from "../src/lib/reference.generated";

export const BLOCK_KINDS = {
  prose: true,
  code: true,
  rows: true,
  pages: true,
  steps: true,
  recipes: true,
  sources: true,
  changelog: true,
  reference: true,
} satisfies Record<Block["kind"], true>;

const ASK_AGENT_SCHEMA =
  REFERENCE.mcpTools.find(({ name }) => name === "ask_agent")?.inputSchema ??
  {};

export const SAMPLE_RECORD: PublicDocument = {
  family: "post",
  published: "2026-12-23",
  topic: "Oversight",
  label: "Sample",
  title: "A sample note",
  metaTitle: "A sample note | Nech",
  description: "One note with each kind of block.",
  answer: "Nech has **one** record for each page.",
  blocks: [
    {
      kind: "prose",
      markdown: `The text starts here. Write to support@nech.ai.

## Compare the \`nech\` tool

| Part | Nech |
|---|---|
| Transport | MCP and CLI [N1] |

### Limits

1. Read [the tools](/docs/mcp).
2. Read [the sources](#sources).
   - One detail.

> A note.`,
    },
    {
      kind: "code",
      label: "Say who you are",
      language: "bash",
      code: "nech whoami --json",
    },
    { kind: "prose", markdown: "## Facts" },
    {
      kind: "rows",
      rows: [
        {
          term: "`ask_agent`",
          detail: "Ask one question.",
          facts: ["Scope: `knowledge:write`"],
        },
      ],
    },
    { kind: "prose", markdown: "## Pages" },
    {
      kind: "pages",
      look: "rows",
      paths: [
        "/updates/remote-mcp-oauth-dcr-cimd",
        "/docs/agents/claude",
        "/docs/security",
      ],
    },
    { kind: "pages", look: "tiles", paths: ["/docs/agents/codex"] },
    { kind: "prose", markdown: "## Steps" },
    {
      kind: "steps",
      agent: "claude",
      steps: [
        { title: "Add Nech", body: "Open `Connectors`." },
        {
          title: "Check it",
          body: "Run the command.",
          codeSample: { label: "Check", language: "bash", code: "nech whoami" },
        },
      ],
    },
    {
      kind: "changelog",
      days: [
        {
          date: "2026-12-22",
          changes: [
            {
              id: "rename-a-workspace",
              label: "New",
              title: "Rename a workspace",
              text: "Open the settings.",
              points: ["The old address is free at once."],
              pullRequest: 60,
            },
          ],
        },
      ],
    },
    { kind: "prose", markdown: "## Reference" },
    {
      kind: "reference",
      markdown: "index",
      entries: [
        {
          id: "get-v1-inbox",
          name: "GET /v1/inbox",
          access: "messages:read",
          summary: "Read the inbox.",
          schema: { kind: "page", path: "/docs/api/inbox" },
        },
        {
          id: "ask_agent",
          name: "ask_agent",
          access: "knowledge:write",
          summary: "Ask one question.",
          schema: {
            kind: "inline",
            value: ASK_AGENT_SCHEMA,
            leftToOpenApi: [],
          },
        },
      ],
    },
    { kind: "prose", markdown: "## Sources" },
    {
      kind: "sources",
      sources: [
        {
          mark: "N1",
          text: "The home page, https://nech.ai/docs and [the CLI](/docs/cli)",
        },
      ],
    },
    { kind: "prose", markdown: "## Recipes" },
    { kind: "recipes" },
  ],
};

export const SAMPLE_MARKDOWN = `> **Short answer**
>
> Nech has **one** record for each page.

The text starts here. Write to support@nech.ai.

## Compare the \`nech\` tool

| Part | Nech |
| --- | --- |
| Transport | MCP and CLI [N1] |

### Limits

1. Read [the tools](https://nech.ai/docs/mcp.md).
2. Read [the sources](https://nech.ai/docs/security.md#sources).
   - One detail.

> A note.

\`\`\`bash Say who you are
nech whoami --json
\`\`\`

## Facts

- **\`ask_agent\`**
  Ask one question.
  Scope: \`knowledge:write\`

## Pages

- [Remote MCP server auth in Nech: OAuth 2.1 PKCE, Dynamic Client Registration and CIMD](https://nech.ai/updates/remote-mcp-oauth-dcr-cimd.md): How remote MCP clients authenticate to https://api.nech.ai/mcp with OAuth 2.1 PKCE, Dynamic Client Registration, Client ID Metadata Documents or bearer personal access tokens.
  Published: 23 December 2026; Topic: MCP and auth
- [Claude](https://nech.ai/docs/agents/claude.md): Connect Claude on the web, on your computer and on your phone with one sign-in.
  Default: MCP; OAuth 2.1 PKCE; Supported transports: MCP
- [Security and data residency](https://nech.ai/docs/security.md): See where each service processes workspace data.

- [Codex](https://nech.ai/docs/agents/codex.md)

## Steps

### Step 1. Add Nech

Open \`Connectors\`.

### Step 2. Check it

Run the command.

\`\`\`bash Check
nech whoami
\`\`\`

## 22 December 2026

### Rename a workspace

Open the settings.

- The old address is free at once.

New. [Pull request #60](https://github.com/comonadhq/nech/pull/60)

## Reference

- [\`GET /v1/inbox\`](https://nech.ai/docs/api/inbox.md) (messages:read): Read the inbox.
- \`ask_agent\` (knowledge:write): Ask one question.

## Sources

- [N1] The home page, https://nech.ai/docs and [the CLI](https://nech.ai/docs/cli.md)`;
