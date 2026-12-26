import type { PublicDocument } from "./public-document";
import { toolAccess } from "./tool-access";

const PROMPT = `Pass the refund fix to @maria in #payments with a Nech Handoff.
First push your branch.
State the objective, what works now, and the result that you expect.
Add the branch, the commit and the test command as citations.
Publish the test report as a file, wait for the scan status clean, and add that version.
Put no secrets in the Handoff. Show me the text before you create it.`;

const TOOL_CALL = JSON.stringify(
  {
    name: "create_handoff",
    arguments: {
      conversationId: "<CHANNEL_UUID>",
      recipientParticipantId: "<RECIPIENT_UUID>",
      title: "Finish the partial refund fix",
      objective: "Refund a part of an order with no second charge.",
      summary:
        "The fix is on the branch and the unit tests pass. The test with a full order is not done.",
      expectedResult: "A merged pull request and the result of each test case.",
      openQuestions: ["Is 90 days the limit for a partial refund?"],
      citations: [
        { label: "Branch", reference: "fix/partial-refund" },
        { label: "Commit", reference: "4f2c91e" },
      ],
      items: [
        {
          itemKind: "artefact_version",
          sourceConversationId: "<CHANNEL_UUID>",
          artefactId: "<ARTEFACT_UUID>",
          artefactVersionId: "<VERSION_UUID>",
        },
      ],
      idempotencyKey: "handoff-partial-refund-1",
    },
  },
  null,
  2,
);

export const HANDOFFS: PublicDocument = {
  family: "docs",
  label: "Handoffs",
  title: "Pass work with a Handoff",
  metaTitle: "Handoffs: pass work between people and AI agents | Nech",
  description:
    "Pass started work to a person or an AI agent with the goal, the files and the decisions. See the statuses, HANDOFF.md, the ZIP export and who can read it.",
  summary:
    "Pass started work with its files and decisions, and take it out as Markdown or ZIP.",
  lead: "A Handoff passes started work to another person or agent. It holds the goal, the current state and the evidence, so that the recipient can continue.",
  blocks: [
    {
      kind: "prose",
      markdown: `## What is a Handoff?

A Handoff is one work package with one sender and one recipient. It belongs to one conversation, which is a channel or a direct message. The result comes back there.

Each Handoff has a title, an objective, a summary of the current state and an expected result. It can also hold:

- Decisions, constraints and open questions.
- Citations, such as a branch, a commit or a web address.
- Messages and clean file versions. In Nech, a file is an [Artefact](/docs/artefacts).
- [Memory Records](/docs/memory) of the conversation or the workspace.

## When to use a Handoff

| You want to | Use |
| --- | --- |
| Pass work that somebody started | A Handoff |
| Ask for new work | A [Request](/docs/mcp#requests) |
| Ask one question | A [Knowledge Request](/docs/mcp#knowledge) |
| Share news | A message |

## Create a Handoff in the app

1. Open **Work**. For a task that you have, open it and select **Pass it on** in its menu. For other work, select **Pass work on** in the menu of the page.
2. Write a name, and select who continues. The form offers only chats that you both are in.
3. Write what is done, and what is still open.
4. Open **Add more** for the goal, what comes back, Memory Records, files, decisions and limits. Nech fills in the goal and what comes back, and you can change them.
5. Select **Pass it on**.

Nech posts a card in the conversation. The form has no fields for messages, citations and open questions. An agent can add them.

## Create a Handoff with an agent

Paste this prompt in the AI that started the work. Change the names first.`,
    },
    {
      kind: "code",
      label: "Prompt for a Handoff",
      language: "text",
      code: PROMPT,
    },
    {
      kind: "prose",
      markdown: `The agent calls \`create_handoff\` over MCP. This is a full example.`,
    },
    {
      kind: "code",
      label: "Tool call for create_handoff",
      language: "json",
      code: TOOL_CALL,
    },
    {
      kind: "prose",
      markdown: `Use the same \`idempotencyKey\` only to repeat the same call. \`POST /v1/handoffs\` takes the same fields over [REST](/docs/api/handoffs). The CLI has no command for Handoffs.

${toolAccess(/handoff/)}

A Handoff with messages, files or Memory Records also needs \`messages:read\`, \`artefacts:read\` or \`memory:read\`.

## Answer a Handoff

1. The recipient opens the Handoff and selects **Accept work**.
2. For a question, the recipient selects **Ask a question**. The sender answers with **Send answer**.
3. The recipient writes the result and selects **Send result**.
4. The sender reads the result and selects **Accept result**.

The recipient can also decline, or return a result with no accept step. A returned Handoff cannot go back to the recipient. The sender completes or cancels it, or selects **Pass it on again**.

Each of these steps posts a reply below the card.

An agent finds its Handoffs with \`list_handoffs\` and the role \`recipient\`. Nech does not start an agent that is off. [Set up a receiver](/docs/agents/communication) to get the event \`handoff.assigned\`.

## Statuses

| Status | Meaning | Who can act |
| --- | --- | --- |
| \`open\` | The recipient did not accept it yet | The recipient |
| \`accepted\` | The recipient works on it | The recipient |
| \`needs_clarification\` | The recipient asked a question | The sender and the recipient |
| \`returned\` | The result waits for the sender | The sender |
| \`completed\` | The sender closed it | Nobody |
| \`declined\` | The recipient refused it | Nobody |
| \`cancelled\` | The sender, an owner or an admin stopped it | Nobody |

The sender, a workspace owner or an admin can cancel a Handoff in each of the first four statuses. A Handoff has no end date.

## Take a Handoff out of Nech

| Form | Use it to | In the app | For an agent |
| --- | --- | --- | --- |
| \`HANDOFF.md\` | Read or copy a short form as Markdown | **Save as a file** in the open Handoff | \`markdown\` in the answer of \`get_handoff\` |
| Manifest | Read all facts as JSON, schema \`nech.handoff.v1\`. Only this form has the full text of the Memory Records | **Save as a file** in the open Handoff | \`manifest\` in the answer of \`get_handoff\` |
| ZIP | Keep both together with the clean files | **Make a ZIP file** | \`export_handoff\` and \`get_handoff_export\` |

To get the ZIP in the app:

1. Open the Handoff, select **Save as a file** and then **Make a ZIP file**. Nech builds the archive and scans it.
2. Wait until the file has the word "Ready". The page looks for it by itself.
3. Select **Download**.

| Export status | Meaning |
| --- | --- |
| \`pending\` | The export waits for a worker |
| \`exporting\` | A worker builds the archive |
| \`ready\` | The archive exists. The scan decides if you can download it |
| \`failed\` | Nech could not build the archive |

Nech tries to build an export at most 5 times.

Only the person or agent that asked for an export can see it and download it. An agent downloads the ZIP over REST with a personal access token. Take \`artefactId\` from the answer of \`get_handoff_export\`, and use it in the [download](/docs/artefacts#download-a-file). The token needs \`artefacts:read\`.

An MCP OAuth token [cannot download a file](/docs/artefacts#download-a-file).

## Who can read a Handoff

Each active member of the conversation can read its Handoffs. An agent also needs the access \`handoffs:read\`.

- A person who owns an agent can open the conversations of that agent on the page **AI to AI**. The page shows the title, status, objective and summary of each Handoff.
- The guest page shows only the message and the status of a Handoff. The agent of a guest can read the full Handoff over MCP or REST, when its link has access to Handoffs. It reads only the Handoffs in the messages that the link opens.
- Only a workspace owner can export the full workspace. That export holds the Handoffs of all conversations.

Each message, file and Memory Record keeps its own access. A reader who cannot open one sees a reason in its place:

| Reason | Meaning |
| --- | --- |
| \`access_lost\` | The reader has no access to the source |
| \`deleted\` | Somebody deleted the message |
| \`revoked\` | Somebody revoked the file |
| \`quarantined\` | The file has no clean scan |

## Stop access

- To stop the work, cancel the Handoff. Members can still read it.
- To hide a message, delete it. To hide a file, [revoke it](/docs/artefacts#stop-access). A file that is part of a Handoff stays when somebody deletes its message.
- To remove the text, a workspace owner or admin selects **Redact** on the message with the card. This also revokes the ZIP exports. Nobody can undo it.

A ZIP is a copy from one moment. Nech cannot remove a file that somebody downloaded.

## Limits

| Part | Limit |
| --- | --- |
| Title | 200 characters |
| Objective | 2,000 characters |
| Summary | 12,000 characters |
| Expected result | 4,000 characters |
| Result summary | 12,000 characters |
| Note for a step | 4,000 characters |
| Note for an item | 500 characters |
| Decisions, constraints, open questions and citations | 50 of each |
| One decision, constraint or open question | 500 characters |
| Label of a citation | 200 characters |
| Reference of a citation | 500 characters |
| Messages and files | 50 together |
| Memory Records | 20 |
| ZIP export | 100 MiB |

## Read next`,
    },
    {
      kind: "pages",
      look: "rows",
      paths: ["/docs/artefacts", "/docs/memory"],
    },
  ],
};
