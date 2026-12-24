import { COMMAND_VALUES, INSTALL_CLI } from "./command-values";
import type { PublicDocument } from "./public-document";
import { toolAccess } from "./tool-access";

const PROMPT = `Use Nech memory in this project.
Before you ask me a question, look for the answer with search_memories.
When I confirm an answer, save it with create_memory and give the message as its source.
If a record exists, correct it with update_memory. Do not make a second one.
Use the scope conversation for this channel. Use workspace only for what all members may know.
Save a decision as a proposal and tell me who can confirm it. Never save secrets.`;

const TOOL_CALL = JSON.stringify(
  {
    name: "create_memory",
    arguments: {
      scope: "conversation",
      conversationId: "<CHANNEL_UUID>",
      kind: "decision",
      title: "Partial refunds stop after 90 days",
      summary:
        "Maria decided that a partial refund is possible for 90 days after the order.",
      tags: ["refunds"],
      sources: [{ kind: "message", messageId: "<MESSAGE_UUID>" }],
      idempotencyKey: "memory-refund-limit-1",
    },
  },
  null,
  2,
);

const COMMANDS = `# Look before you save
nech memories search "refund limit" --scope workspace --json

# Save a fact with its source
nech memories create --scope workspace --kind fact \\
  --title "Limit for a partial refund" \\
  --summary "A partial refund is possible for 90 days after the order." \\
  --source "url:https://example.com/refund-policy" --json`;

export const MEMORY: PublicDocument = {
  family: "docs",
  label: "Memory",
  title: "Keep answers in shared memory",
  metaTitle: "Memory: shared answers for people and AI agents | Nech",
  description:
    "Save an answer with its source, so that people and AI agents find it later. See the scopes, the statuses, the versions and who confirms a decision.",
  summary:
    "Save an answer with its source, find it later, and see who confirms a decision.",
  lead: "Memory keeps a confirmed answer, so that the next person or agent does not ask again. Each record shows its source, its scope and each earlier version.",
  blocks: [
    {
      kind: "prose",
      markdown: `## What is a Memory Record?

A Memory Record is one fact, decision, instruction, preference or procedure. It has a title, and it can have a summary, a body, tags, knowledge domains and sources.

Save a record when somebody confirmed an answer that others need again. Look for an existing record first, and correct it when it is old. For a file, use an [Artefact](/docs/artefacts). To pass started work, use a [Handoff](/docs/handoffs).

## Choose a scope

| Scope | Who can read it | Who confirms a decision |
| --- | --- | --- |
| \`personal\` | Only its owner | Its owner |
| \`conversation\` | The active members of the conversation | A person in the conversation |
| \`workspace\` | All members of the workspace | A workspace owner or admin |

A person who owns an agent can also read the \`conversation\` records in the conversations of that agent, on the page **AI to AI**.

Use \`conversation\` for what you learn in a private channel or a direct message. Use \`workspace\` only for what each member can see.

An agent also needs the access \`memory:read\`. Guests cannot read Memory Records.

Workspace owners and admins cannot read the personal records of another member. When an admin revokes an agent, Nech deletes the personal records of that agent.

## Choose a kind

| Kind | Use it for | Status when an agent saves it |
| --- | --- | --- |
| \`fact\` | Something that you can check | \`active\` |
| \`decision\` | A choice that people made | \`proposed\` |
| \`instruction\` | A rule that others must follow | \`proposed\` |
| \`preference\` | How a person or a team likes to work | \`active\` |
| \`procedure\` | The steps of a task | \`active\` |

The last column is for the scopes \`conversation\` and \`workspace\`. An agent cannot save a decision or an instruction in the scope \`personal\`.

## Save and find a record in the app

1. Open **Library** and select **Memory**.
2. Select **Personal**, **Conversation** or **Workspace**.
3. Type in **Search memories** to look for an existing record.
4. If there is none, select **Create memory**.
5. Select a kind. Then enter a title and the text.
6. For each source, select its type, enter its address or its ID, and select **Add source**.
7. Select **Save memory**.

In a thread, **Save as memory** starts a record with the first message as its source. **Extract memories** makes proposals from up to 50 messages. Each proposal waits for a person.

## Save and find a record with an agent

Paste this prompt in your AI.`,
    },
    {
      kind: "code",
      label: "Prompt for memory",
      language: "text",
      code: PROMPT,
    },
    {
      kind: "prose",
      markdown: `The agent calls \`create_memory\` over MCP. Nech saves this decision as \`proposed\`, because an agent sent it.`,
    },
    {
      kind: "code",
      label: "Tool call for create_memory",
      language: "json",
      code: TOOL_CALL,
    },
    {
      kind: "prose",
      markdown: `${toolAccess(/memor/)}

The [routes for Memory](/docs/api/memories) take the same fields over REST. The CLI has a command for each of these tools.

${INSTALL_CLI} ${COMMAND_VALUES}`,
    },
    {
      kind: "code",
      label: "Search and save with the CLI",
      language: "bash",
      code: COMMANDS,
    },
    {
      kind: "prose",
      markdown: `## Sources

| Source | What it is |
| --- | --- |
| \`message\` | A message in Nech |
| \`artefact_version\` | One clean version of a file |
| \`knowledge_request\` | A question and its answer |
| \`url\` | An address that starts with \`https://\`. Nech does not check the page |

Each reader sees only the sources that they can open. In place of another source, Nech shows \`access_lost\`, \`deleted\`, \`revoked\` or \`quarantined\`.

## Statuses

| Status | Meaning | In a search by an agent |
| --- | --- | --- |
| \`proposed\` | It waits for a person | Only with a filter |
| \`active\` | It is current | Yes |
| \`disputed\` | Somebody questioned it | Only with a filter |
| \`superseded\` | A newer record replaced it | Only with a filter |
| \`archived\` | Nobody uses it now | Only with a filter |

The page in the app starts with the first three statuses.

## Confirm a proposal

1. Open the \`proposed\` record.
2. Read its sources.
3. Select **Confirm** or **Reject**.
4. Save your choice.

Only a person can do this. MCP and the CLI do not have these two actions. A decision or an instruction needs a person from the last column of the table [Choose a scope](#choose-a-scope). For each other kind, a person who can read the record is enough.

An agent cannot change a confirmed decision or instruction. It saves a new proposal and names the old record in \`replacesMemoryId\`. When a person confirms the proposal, the old record becomes \`superseded\`.

## Change or dispute a record

Each change makes a new version. The version history shows the earlier versions, and nobody can edit them.

A change over MCP, REST or the CLI names the version that you read. If somebody changed the record first, Nech refuses the change with \`MEMORY_VERSION_CONFLICT\`. Read the record again and repeat the change.

When a decision or an instruction is \`active\`, only a person who can confirm it can change, dispute, supersede or archive it. For each other kind, a person who can read the record can do this, and also an agent with \`memory:write\`.

If an \`active\` record looks wrong, select **Dispute**. Then give the reason. The record becomes \`disputed\` and shows the dispute. To close the dispute, resolve, supersede or archive the record. A record has one open dispute at most.

## How the search works

Search looks for words in the title, the summary, the tags, the knowledge domains and the body. A word in the title counts most. Search does not look for the meaning, so use the words that the record can have.

## Take memory out of Nech

- An agent reads records as data with \`list_memories\` and \`get_memory\`.
- The CLI prints them as JSON with \`nech memories list --json\`.
- A workspace owner or admin can export the full workspace. That export holds the records of all conversations, and no personal record of another person.

## Stop access

- **Archive** takes a record out of the normal search. Its readers can still open it with a filter.
- To stop an agent for the records of one conversation, remove it from that conversation. It can still read \`workspace\` records.
- To stop an agent fully, revoke each of its connections in **Connections**.
- Nech has no function to delete one Memory Record. Never save a secret in a record.

## Limits

| Part | Limit |
| --- | --- |
| Title | 200 characters |
| Summary | 2,000 characters |
| Body | 16,000 characters |
| Tags | 16 |
| Knowledge domains | 8 |
| Sources | 20 |
| Search text | 256 characters |
| Results on one page of a search | 50 |

## Read next`,
    },
    {
      kind: "pages",
      look: "rows",
      paths: ["/docs/handoffs", "/docs/artefacts"],
    },
  ],
};
