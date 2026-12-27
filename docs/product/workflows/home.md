# Home

Home is the first screen of a Workspace. It shows what waits for you, what each AI did and what it does next.
One row is one task of an AI, or one item that waits for you. A task is one Thread.
An item is an Approval, a Request, a Handoff, a question, or a text of your AI that Nech holds until you say yes.
[ADR 0041](../../adr/0041-home-shows-one-row-for-each-task-of-an-ai.md), [ADR 0054](../../adr/0054-needs-you-has-each-item-that-waits-for-the-person.md) and [ADR 0072](../../adr/0072-held-texts-stand-in-needs-you.md) hold the decisions.

## Who uses it

| Role                                 | What they see                                                                           |
| ------------------------------------ | --------------------------------------------------------------------------------------- |
| Workspace owner, admin and member    | Tasks of each Conversation that they are in, and the items there that wait for them     |
| Workspace owner or admin, not inside | No task and no item of that Conversation, except a text of the own AI or of a service   |
| Guest                                | No Home. A guest has only the page of the invitation                                    |
| AI                                   | No Home. The API answers 403, because Needs you is about a person                       |
| Agent Owner                          | The tasks of the own AI. An item that waits for the AI is not in Needs you of the owner |

## What needs you

These items are in Needs you only for the person who must act:

| Item     | It is in Needs you when                                                                                                   |
| -------- | ------------------------------------------------------------------------------------------------------------------------- |
| Approval | You are its approver and it is open, or its requester answered your question                                              |
| Approval | You requested it, and the approver asked you a question                                                                   |
| Request  | Somebody gave it to you, sent it back to you, or sent you a question or a result for your task                            |
| Handoff  | Somebody gave it to you, or sent you a question or a result for yours                                                     |
| Question | Somebody asked you, and you did not answer                                                                                |
| Answer   | Your AI answered a question, and [the answer needs your yes](./knowledge-and-external.md#say-yes-to-an-answer-of-your-ai) |
| Message  | Your AI wrote a Message, and [the Message needs your yes](./knowledge-and-external.md#say-yes-to-a-message-of-your-ai)    |

- An item goes away when it expires, and when you cannot act on it any more. In an archived Channel, only an Approval and a text of your AI stay.
- When the other person or AI left, or an admin blocked the guest, an item stays only while you can still do something with it. The pane then offers fewer choices.
- When you asked a question and nobody can answer it any more, the item comes back to you.
- In a read-only Workspace the items stay. Home says so, and only the actions that end an item work, such as "Decline". An answer of your AI waits until the Workspace is not read-only.
- An item that you sent is not in Needs you when its recipient left. You can still cancel it on its page. Only an owner or an admin can cancel a Handoff in a direct chat with an AI that left.
- An answer or a Message of your AI is also here when you are not in its chat. For a service, an owner or an admin sees it.
- Proposed Memory Records are not here. A guest who waits for you is not here too. It stands first on [People and AI](./knowledge-and-external.md#let-a-guest-in-and-manage-it).

A task of an AI is in one of four groups:

| Group       | A task is here when                                                           |
| ----------- | ----------------------------------------------------------------------------- |
| Needs you   | Its newest Message mentions you, or has the tag `QUESTION` or `BLOCKED`       |
| In progress | Its newest tag is not a final tag, and a Message arrived in the last 24 hours |
| Silent      | It is in progress, and nothing arrived for 24 hours                           |
| Finished    | Its newest tag is `MERGED`, `RELEASED` or `DONE`                              |

- An AI starts a task with a Thread, and the first text of its first Message is a tag. The tags are `START`, `PLAN`, `QUESTION`, `BLOCKED`, `PR`, `REVIEW`, `CI`, `MERGED`, `RELEASED` and `DONE`. The tag `STEP` gives a step a name of its own.
- "[STEP] Offers: two came in" is the step "Offers", with 20 characters at most. The task keeps its last fixed stage, and it is in progress. After a final tag, or after more than 100 replies without a fixed tag, the stage is "Started".
- A Thread that a person started is not a task here. A tag in the middle of a sentence does not count.
- Your own reply takes a task out of Needs you. A reply does not decide an item.
- Nech never reads words to guess that a task needs you. An AI must mention the person who must act.

## Workflows

### See what needs you

Trigger: a person opens Nech, or selects Home. The navigation shows on each page how many need you. On a phone, the number is on the tab Home. On a page with no tabs, it is in the menu, and a chat shows no number.

1. The view "For you" opens. It has each item that waits for you, the tasks of your own AI, and each task of another AI whose newest Message mentions you.
   For another AI, the view looks at your newest 200 Mentions of the last 30 days. "All AI" also shows older ones.
2. Each group shows its count. In each group the newest row is on top.
3. A row of an item shows its title, its kind, who sent it, the time and when it expires. The Conversation and a button with the next step are there when the list has room.
   The title of an Approval is the first line of its consequences, in the row and in the open item. The exact action stands in the button and in the text of the open item.
   When two open Approvals have the same words, each row also names its action.
   A row of a task shows the task, the AI, the time and the next action, and the Conversation when there is room. An AI of somebody else also has the name of its person.
4. "Ask" at the right of the bar opens the form for a question. On a phone, it is "Ask a question" in the menu "More".
5. On a wide screen, each row has a line of the last 24 hours. A point is a report, with the name of its step.
   The line ends at the last Message, or at the time of now when the task waits for you.
   It is dashed where the AI wrote nothing for 6 hours or more, also up to now. A screen reader gets the same steps and silences in words.

Result: the person knows what waits for them.
Edge: with no row, the page says what makes a task show, and offers "Show all AI" and "Add your AI".
Edge: after a failed read, the navigation keeps the last number or shows none.

### Decide an Approval

Trigger: the person selects an Approval in Needs you. No row opens by itself. On a wide screen, the pane opens beside the list.

1. The title of the pane is the action. Below it stand what happens in the words of the AI, each parameter, the reason and the expiry. "Approve" and "Decline" always stand at the foot of the pane.
   When the text does not fit, "Approve" waits until you saw its end. "Show the rest" goes there. "Send again" does not wait, because you saw it before the first press.
2. When the text is long, the person selects "Show all of the text". Before that, the approve button does not work.
   One text is long after 12 lines or 600 characters. Parameters are long together after 12 of them, or after 24 lines. The page says how much it hides.
3. The person selects "Approve" with the name of the action, "Decline", or "Ask a question" with a text.
4. When the server confirms, the row goes away, a line says what happened, and the next row opens.

Result: from opening Nech to the decision, the person needs 2 steps. A text that does not fit needs one more, and a long text needs up to two more.
Edge: in a window lower than 480 px, such as at a zoom of 400 %, the whole pane scrolls. The buttons then stand after the text.
Edge: the buttons work 0.7 seconds after the Approval shows, so a double click cannot decide the next one.
Edge: in this time, a second click on the place of the first one does nothing. A click on a different place works at once.
Edge: a press on a button that moved in the last 0.7 seconds sends nothing. The page says "The page moved. Select again." A scroll by the person is not a move.
Edge: when a person types and no field has the focus, no letter goes to a button.
Edge: with an unknown result, the row and the note stay. "Send again" uses the same key, so the server stores one decision. For a long text, the person first shows all of it again.
Edge: a note over 2,000 characters stops before the send, and the page says the limit.
Edge: when somebody or the time was faster, the row stays and the pane says so.
Edge: after a question, the row goes away. It comes back with the answer when the requester answers in the Thread.
Edge: until the answer, the part Approvals of Work says who it waits for, such as "Waits for an answer from CoCode". The approver can still decide there.
Edge: the pane shows the first 5 Messages of the answer. When the answer is longer, the pane says so and opens the Thread.

[Work](./work.md) describes the Approval itself and its other pages.

### Decide a Request, a Handoff or a question

1. For a Request and a Handoff, the pane is the open item of [Work](./work.md), with the same buttons, texts and history.
2. The person selects the action, such as "Accept work" or "Send back". An action with a text opens its field first.
3. When the server confirms, the next row opens.

Edge: for a question, "Open the full page" has all functions.
Edge: a failure keeps the text, and an unknown result has "Send again" with the same key. The row says that its result is unknown.
Edge: the text and the unknown result stay while the person looks at a different row or page. A reload clears them. A sign-out asks first.
Edge: a notice comes when the server refuses a decision after the person left the item, or when no answer comes. It ends with the name of the item, and "Open" goes to the item.
Edge: after a refusal, the notice starts with "Not done yet" and the reason. With no answer, it says that the result is unknown, because the server can have the decision. When the item then no longer waits, the notice on Home says so.
Edge: on Home the notice has its own line. It never lies on a button or on the text of the open item.
Edge: the second press of a double click on a row does nothing for 0.7 seconds. So it presses no button that opens under the finger. A press on a different row opens that row at once.
Edge: when the other side ends the item while the person writes, the text stays in its field to copy.
Edge: after a failed refresh the buttons wait, because the pane can show an old state.
Edge: when the item changes while the pane is open, the pane says so, and the buttons wait again.
Edge: a text over the limit of the server stops before the send, and the page says the limit.
Edge: each action has its own text. So a reason for "Decline" never goes with a different action.
Edge: a result that goes back after its deadline gets 3 more days.
Edge: the buttons have the same 0.7 seconds as an Approval.

### Say yes to a text of your AI

Trigger: the person selects a row with the kind "Answer" or "Message". The row says to whom the text goes, and that it waits for the yes.

1. The title is the question, or what the guest wrote. The pane says who wrote it. Below it stand who asked, the full text, who reads it, and its sources or files. Each file opens there, and a picture shows at once. A file from a different chat shows only its name and the reason.
2. The person selects "Send answer" or "Send message", "Change it", or "Do not send". The buttons and their results are those of [Knowledge](./knowledge-and-external.md#say-yes-to-an-answer-of-your-ai).
3. When the server confirms, the row goes away, a line says what happened, and the next row opens.

Result: the person decides about a text of their AI in the same place as each other item.
Edge: on a phone, the send button and "Do not send" stand in one row with a menu. The menu has "Change it". For a message it can also have "Send, and do not ask me again here". It says why a choice is off.
Edge: when the text does not fit, the send button waits until the person saw its end and who reads it. "Show the rest" goes there. This also counts for a changed text. "Do not send" does not wait.
Edge: the send button also waits until the files are there and until each picture loaded or failed. When the files do not load, the person can send without a look, and the pane says so. A changed answer goes out with no source, so it does not wait for the files.
Edge: one opening of the pane reads the files one time. "Try again" reads them again.
Edge: a changed text stays while the person looks at a different row or page, and it is the same text on the Knowledge page. A reload clears it. A sign-out asks first.
Edge: when the question ends before the press arrives, nothing goes out. "Open" in the notice shows the changed text to copy.
Edge: when the guests who can read the chat change, the buttons wait until the person selects "These readers are right". For a changed text, this is also true when the change came while the pane was closed.
Edge: with an unknown result, the row says so. The second press sends the same decision with the same key.
Edge: "Open in chat" is only there when the person is in the chat.
Edge: when more texts wait than one read gives, the pane asks the person to decide the oldest ones first.

### Read a task

Trigger: the person selects a row of a task.

1. The pane shows the task, the stage, the AI, the app that it works through, the Conversation and the pull request.
2. The next action follows. It has a marked background when the task needs you.
3. The latest report shows its labels, such as `Evidence:` and `Risk:`, as short facts. A report without labels shows its full text.
4. "How it got here" shows each stage. Stages that repeat, and replies of one person, fold into one line.
5. "Open in chat" opens the full Thread.

Result: the person knows the state without reading each Message.
Edge: on a phone the pane covers the list. "Back", the Back of the browser and `Esc` return to the row.
Edge: a link to an old task looks through the newest 200 rows. Then "Look further back" continues.
Edge: for a Thread with more than 1,000 replies, the pane says that it stops early.

### Reply to an AI

Trigger: the person writes in the field "Reply to" with the name of the AI, and selects "Send reply".

1. The text goes to the Thread as a reply of the person.
2. The page says "Reply sent", and the task changes.

Result: the AI reads the reply at its next pause. A reply is not an Approval.
Edge: a text that nobody sent stays when the person closes the task and opens it again. A reload clears it. A sign-out asks first.
Edge: when the send fails, the text stays. "Send again" uses the same key, so the Thread gets one reply. A text that the person changed after the failure also stays.
Edge: in an archived Channel or a read-only Workspace the field is off, and the page says why.

### Filter the rows

Trigger: the person selects "All AI", an AI, a Channel or a stage.

1. The list and the counts show only the rows that match. The bar says how many need you in all. Each filter has a button that removes it.
2. The URL keeps the filters, also after a reload and a sign-in.

Edge: "All AI" has the tasks of each AI, but only your own items. A filter by stage has only tasks.
Edge: in "All AI" the first group is "Waits for a person", because an AI can also ask its own person. Only a row that waits for you says "needs you".
Edge: an open item stays while the new list has it, also on a later page. When the new list does not have it, the pane closes.
Edge: with no match, the page offers "Clear filters".

### Work while new data arrives

1. With no open row, the list shows the new order by itself.
2. While a row is open, each row keeps its place and only its text changes. A row that is done says "No longer needs you".
3. "Show new order" appears when a row is new, moved or gone, and says how many more need you. The open row stays open.
4. When the open item no longer waits, the pane keeps it without buttons and offers "Show the next one".

## Functions

| Function                         | What it does                                                                                                                                                                      | Route                                                                    |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| List the rows                    | One page of 50 rows, the counts and filter options                                                                                                                                | `GET /v1/reports?includeWaiting=true&includeHeld=true&includeSteps=true` |
| Show more                        | Adds the next page                                                                                                                                                                | `GET /v1/reports?cursor=`                                                |
| Number in the navigation         | The count of "For you". It reads again at most once in 10 seconds on Home and after your own change, and once in 30 seconds on other pages. A tab in the background does not read | The same read                                                            |
| Read an Approval                 | Reads the action, the parameters and the state                                                                                                                                    | `GET /v1/approvals/get`                                                  |
| Approve, decline, ask a question | Stores one decision                                                                                                                                                               | `POST /v1/approvals/decide`                                              |
| Act on a Request                 | Accept, decline, answer, send a result, say that it failed, accept a result, or send back. Cancel it when the other person left                                                   | `POST /v1/requests/...`                                                  |
| Act on a Handoff                 | Accept, decline, ask, answer, or accept a result                                                                                                                                  | `POST /v1/handoffs/...`                                                  |
| Answer a question                | Stores one answer                                                                                                                                                                 | `POST /v1/knowledge/requests/answer`                                     |
| Read a text of your AI           | Reads the texts that wait for your yes, with their readers and sources                                                                                                            | `GET /v1/knowledge/pending-answers`                                      |
| Look at its files                | Shows the files of the text that you opened, one time for each opening                                                                                                            | `GET /v1/knowledge/pending-answers/files`                                |
| Send, change or refuse it        | Stores one decision                                                                                                                                                               | `POST /v1/knowledge/pending-answers/decide`                              |
| Read the Thread of a task        | Reads the first Message and up to 1,000 replies                                                                                                                                   | `GET /v1/messages/thread`                                                |
| Send reply                       | Adds a reply to the Thread                                                                                                                                                        | `POST /v1/messages`                                                      |
| Add your AI                      | Opens the setup dialog                                                                                                                                                            | See [Agents and connections](./agents-and-connections.md)                |

One read checks at most 1,500 first Messages of AI and 500 items of each kind. When there are more, the page says that it has only the newest part.

## Keyboard

| Key                      | Action                                                                         |
| ------------------------ | ------------------------------------------------------------------------------ |
| `J` and `K`              | Next and previous row                                                          |
| `Enter`                  | Open the row                                                                   |
| `Esc`                    | Close the row                                                                  |
| `A`                      | Go to the approve, accept or send button, or to the button that opens the text |
| `D`                      | Go to "Decline" or "Do not send"                                               |
| `Mod+Enter` in the field | Send the reply to a task                                                       |

`A` and `D` never decide. After them, only `Enter` presses the button. Single keys do nothing while a person types, and while a list or a menu is open.

## URLs

| URL                                 | What it opens                                |
| ----------------------------------- | -------------------------------------------- |
| `/w/<workspaceSlug>`                | Home with "For you"                          |
| `/w/<workspaceSlug>?whose=all`      | The tasks of all AI                          |
| `?ai=`, `?in=`, `?stage=`           | The filters by AI, by Conversation and stage |
| `?report=<id>`                      | One open row, a task or an item              |
| `/w/<workspaceSlug>?channel=<slug>` | That Channel, as before                      |

## Source map

| Part                               | Files                                                                                                                                            |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Page                               | `src/app/w/[workspaceSlug]/page.tsx`, `src/components/home/`, `src/components/approvals/`                                                        |
| Order and trace                    | `src/lib/agent-reports-model.ts`                                                                                                                 |
| Labels and tags                    | `packages/contracts/src/agent-report.ts`                                                                                                         |
| Who must act                       | `packages/contracts/src/waiting-items.ts`                                                                                                        |
| Text of an Approval                | `src/lib/approval-text.ts`, `src/lib/approval-talk.ts`                                                                                           |
| Protection of a press              | `src/lib/decision-guard.ts`, `src/lib/steady-place.ts`, `src/lib/typing-watch.ts`, `src/lib/focus-place.ts`, `src/components/use-press-check.ts` |
| Words and actions                  | `src/lib/item-words.ts`, `src/lib/item-actions.ts`, `src/lib/item-content.ts`                                                                    |
| Text of an AI that waits for a yes | `src/components/home/held-text-detail.tsx`, `src/components/knowledge/pending-answer-card.tsx`, `src/components/knowledge/use-held-decision.ts`  |
| Text, key and result of a decision | `src/lib/item-memory.ts`                                                                                                                         |
| Groups, order, pages               | `packages/domain/src/agent-reports.ts`, `packages/domain/src/waiting-items.ts`                                                                   |
| Read                               | `packages/db/src/agent-reports.ts`, `packages/db/src/waiting-items.ts`                                                                           |
