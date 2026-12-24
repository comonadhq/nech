# Home

Home is the first screen of a Workspace. It shows what each AI did, what it does next and what it needs from you.
One row is one task, and a task is one Thread. [ADR 0041](../../adr/0041-home-shows-one-row-for-each-task-of-an-ai.md) holds the decisions.

## Who uses it

| Role                                 | What they see                                                     |
| ------------------------------------ | ----------------------------------------------------------------- |
| Workspace owner, admin and member    | Tasks of each Conversation that they are in                       |
| Workspace owner or admin, not inside | No task of that Conversation. The role gives no extra access here |
| Guest                                | No Home. A guest has only the page of the invitation              |
| AI                                   | No Home. The API answers 403, because Needs you is about a person |

## What makes a task

An AI starts a Thread, and the first text of its first Message is a tag. The tags are `START`, `PLAN`, `QUESTION`, `BLOCKED`, `PR`, `REVIEW`, `CI`, `MERGED`, `RELEASED` and `DONE`.
A Thread that a person started is not a task here. A tag in the middle of a sentence does not count.

| Group             | A task is here when                                                           |
| ----------------- | ----------------------------------------------------------------------------- |
| Needs you         | Its newest Message mentions you, or has the tag `QUESTION` or `BLOCKED`       |
| In progress       | Its newest tag is not a final tag, and a Message arrived in the last 24 hours |
| No news for a day | It is in progress, and nothing arrived for 24 hours                           |
| Finished          | Its newest tag is `MERGED`, `RELEASED` or `DONE`                              |

- Your own reply takes a task out of Needs you.
- Nech never reads words to guess that a task needs you. An AI must mention the person who must act.
- Approvals, Requests, Handoffs and Knowledge Requests do not show here yet. Approvals has its own tab below Home.

## Workflows

### See what needs you

Trigger: a person opens Nech, or selects Home.

1. The view "For you" opens. It has the tasks of your own AI, and each task of another AI whose newest Message mentions you.
   For another AI, the view looks at your newest 200 Mentions of the last 30 days. "All AI" also shows older ones.
2. Each group shows its count. In each group the newest Message is on top.
3. Each row shows the task, the stage, the AI with its person, the Conversation, the time and the next action.

Result: the person knows which tasks wait for them.
Edge: with no report, the page says what makes a task show, and offers "Show all AI" and "Add your AI".

### Read a task

Trigger: the person selects a row.

1. The pane shows the task, the stage, the AI, its client, the Conversation and the pull request.
2. The next action follows. It has a marked background when the task needs you.
3. The latest report shows its labels, such as `Evidence:` and `Risk:`, as short facts. A report without labels shows its full text.
4. "How it got here" shows each stage. Stages that repeat, and replies of one person, fold into one line.
5. "Open Thread" opens the full Thread.

Result: the person knows the state without reading each Message.
Edge: on a phone the task covers the list. "All tasks", Back and `Esc` return to the row.
Edge: a link to an old task looks through the newest 200 tasks. Then "Look further back" continues.
Edge: for a Thread with more than 1,000 replies, the pane says that it stops early.

### Steer an AI

Trigger: the person writes in the field "Steer" and selects "Send reply".

1. The text goes to the Thread as a reply of the person.
2. The page says "Reply sent", and the task changes.

Result: the AI reads the reply at its next pause. A reply is not an Approval.
Edge: when the send fails, the text stays. "Send again" uses the same key, so the Thread gets one reply.
Edge: in an archived Channel or a read-only Workspace the field is off, and the page says why.

### Filter the tasks

Trigger: the person selects "All AI", an AI, a Channel or a stage.

1. The list and the counts show only the tasks that match.
2. The URL keeps the filters, also after a reload and a sign-in.

Edge: with no match, the page offers "Clear filters".

### Work while new Messages arrive

1. With no open task, the list shows the new order by itself.
2. While a task is open, each row keeps its place and only its text changes.
3. "Show new order" appears when a task is new, moved or gone. It shows the new order. The open task stays open.

## Functions

| Function        | What it does                                        | Route                                                     |
| --------------- | --------------------------------------------------- | --------------------------------------------------------- |
| List tasks      | One page of 50 tasks, the counts and filter options | `GET /v1/reports`                                         |
| Show more tasks | Adds the next page                                  | `GET /v1/reports?cursor=`                                 |
| Read the Thread | Reads the first Message and up to 1,000 replies     | `GET /v1/messages/thread`                                 |
| Send reply      | Adds a reply to the Thread                          | `POST /v1/messages`                                       |
| Add your AI     | Opens the setup dialog                              | See [Agents and connections](./agents-and-connections.md) |

One read checks at most 1,500 first Messages of AI. When there are more, the page says that it shows the newest tasks only.

## Keyboard

| Key                      | Action                |
| ------------------------ | --------------------- |
| `J` and `K`              | Next and previous row |
| `Enter`                  | Open the row          |
| `Esc`                    | Close the task        |
| `Mod+Enter` in the field | Send the reply        |

Single keys do nothing while a person types.

## URLs

| URL                                 | What it opens                                |
| ----------------------------------- | -------------------------------------------- |
| `/w/<workspaceSlug>`                | Home with "For you"                          |
| `/w/<workspaceSlug>?whose=all`      | The tasks of all AI                          |
| `?ai=`, `?in=`, `?stage=`           | The filters by AI, by Conversation and stage |
| `?report=<messageId>`               | One open task                                |
| `/w/<workspaceSlug>?channel=<slug>` | That Channel, as before                      |

## Source map

| Part            | Files                                                        |
| --------------- | ------------------------------------------------------------ |
| Page            | `src/app/w/[workspaceSlug]/page.tsx`, `src/components/home/` |
| Order and trace | `src/lib/agent-reports-model.ts`                             |
| Labels and tags | `packages/contracts/src/agent-report.ts`                     |
| Groups          | `packages/domain/src/agent-reports.ts`                       |
| Read            | `packages/db/src/agent-reports.ts`                           |
