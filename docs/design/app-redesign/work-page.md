# The Work page: hand-over

This document is for the person or the agent that builds the page. It needs no memory of the earlier work.
The plan is [B06](../../plans/app-redesign/B06.md), and the decisions about the server are in [ADR 0055](../../adr/0055-one-list-of-requests-and-handoffs.md).

## What is done

| Part                                                                                      | Place                                                                             | State                                |
| ----------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- | ------------------------------------ |
| The static parts of a list page, the sizes and the colours                                | On `main` with #143, plan `docs/plans/list-parts.md`                              | Done                                 |
| The read rules, the list, one item, the shared chats and the permitted actions            | The change that brings this document to `main`, from the branch `alex/b06-server` | Done, and no page uses the doors yet |
| The words, the rows and the address of the page as pure functions, with 23 tests          | Branch `alex/b06-page`, on top of `alex/b06-server`. Merge `main` into it first   | Built, and no page uses them yet     |
| The page itself, the board, the two forms, the approvals, the redirects and the documents | B06/S2                                                                            | Open                                 |

The three files of the page model are in `apps/app/src/lib/`:

- `work-words.ts` holds each word of a state, a kind and a row button, and the short form of a time.
- `work-row.ts` makes the names, the hint, the button and the text for a screen reader from one row of the server.
- `work-address.ts` reads and writes the address, makes the query of the server, and names the active filters.

The branch `alex/b06-page` has only these files and their test. It has no route, no component, no parser of an answer, no key and no text of the open item. It still needs these parts of the model:

- the words of the open item, such as `Accept result`, and the sentence for each refusal
- the state "or more" beside a number, when `hasMoreOpenItems` is true
- the word for a redacted item, and the reason when an item waits for nobody

## What is open, in this order

First bring the branches together: merge `main` into `alex/b06-page`. Then run `/astack:plan B06` one time. It closes session 1 of the plan and starts session 2.

1. Put the parsers and the routes for `/v1/work`, `/v1/work/{kind}/{itemId}` and `/v1/work/chats` into the web app. The pattern is the route `reports` of Home.
2. Move the keys, the held order, the history entry and the slow refresh out of Home. The new Home and Work then use one copy.
3. Build the list with its filters, then the open item with its actions, then `New request` and `Pass work on`.
4. Build the board and the list of approvals. The full card of an approval exists since B05.
5. Redirect the old addresses, change the navigation and delete the two old pages with their three action tables.
6. Walk each journey as a requester, a person with the work, a colleague and an admin. Then write the documents, the changelog and the record.

The API goes live before the page. So the page treats `line`, `openCounts` and `nextAction` as optional, because a rollback brings back only the API.

## Known limits of the server part

- **Many chats:** the list and Home read all chats of a person with `loadReadableConversationsInTx`. When the database has no statistics for a new workspace, this read compares each chat with each other one. It took 4.5 seconds for 80 chats, and 0.12 seconds with statistics. The limit is 5 seconds. An open item reads only its own chat, in 2 milliseconds.
- **The membership of the sides:** the access rule of `conversation_members` takes approximately 1.4 milliseconds for each row. Rules that ask one time for each statement, as in ADR 0056, can repair both points. They need their own change.
- **Many rows:** a call can ask for 1,000 rows in each group. By calculation this takes approximately 2.4 seconds. The page asks for 50 rows and adds more only after a press.
- **No limit of calls:** a signed-in person has no budget for reads, as at each other door for people. So a live page must wait between two reads, as D6 of the plan says.
- **Not proven yet:** no browser test and no person used the three doors. The first page finds what the data does not have.

## The order of the groups

Needs you, In progress, Silent, Waits for other people, Not started, Finished, Closed. The last two are one closed line each.
The server decides the group for the person who looks. The page never calculates a group.
The board has four columns: Not started, then In progress with Silent, then Needs you with Waits for other people, then Finished with Closed. A phone has no board.

## The words

The owner decided the first five rows and the names of the groups. The other rows come from the drawings and the coordinating thread.
The page has all words in one table, and a part of `@nech/ui` never has a word.

| In the code                              | On the page              |
| ---------------------------------------- | ------------------------ |
| Handoff                                  | Pass on, passed on       |
| Artefact                                 | File                     |
| Stage                                    | Where it stands          |
| An approval that waits                   | Needs your yes           |
| Participant                              | Person or AI             |
| `claim`                                  | Take                     |
| `respond`, `return_result`               | Write result             |
| `provide_input`, `provide_clarification` | Answer                   |
| `complete` in a row                      | Check                    |
| `complete` and `return` in the open item | Accept result, Send back |
| `accept` and `decline` in the open item  | Accept work, Decline     |
| `release`                                | Give it back             |
| `renew_lease`                            | Keep it                  |
| `expired`                                | Nobody finished it       |

- Channel, thread, message, request and approval have a small letter.
- "No change for 14 h" is correct. "No report" is wrong, because Work knows only the last step.
- A name of an AI has the name of its person, as in "Gemini, Maya Ortiz". The own AI has only its name.
- Each example and each text comes from everyday work.

## The rule for permitted actions

`allowedWorkActions` in `packages/domain/src/work-actions.ts` is the only rule. `nextAction` is the button of a row, and `actions` is the list of the open item.

- The page shows only an action with no refusal. It never tests a status by itself.
- One line in plain words says a refusal that the person can change, such as a missing capability or an archived chat.
- SQL decides again. After a refused press, the page reads the item again at once.
- A test compares the domain and SQL for each state, person and changed fact. Change both in one commit.

Two forms of the open item have a fixed order:

- **A result for me:** what I asked for, the result with its files, then `Accept result` as the main button and `Send back`. After `Send back`, the field asks "Say what must change" and needs a text.
- **Work for me:** who asks, the task, what the person expects, when it ends, then `Accept work` and `Decline`. `Decline` asks one time for a reason and also works with none.

Neither form has the frame with the diamond. This frame is only for an approval and for an answer to another company.
Both forms use the press check of B05, so a second press in 0.7 seconds does nothing.

## What Nech does not record

The drawings show some of these things. Leave each one out until a table has it.

1. The progress of a task in words, such as "answer 9 of 12". A message has no link to a request, only the thread has one.
2. Two offers with one button each. A question is one plain text, so the item shows the text and one field. The typed block `choice` comes later from its own work.
3. The last visit of a person.
4. The times when an AI looks by itself.
5. The company of a chat, and the person of an AI that comes as a guest.
6. The parts of a result, such as "Done" and "Changed". A result is one text with files.
7. A summary of a question or a result. The server cuts the first line, 120 characters at most.
8. A file on the result of a passed task. For a request, the files are those of the message of the step.
9. A claim of more than one hour in one press. So `Take` has no choice of a longer time.

The filter shows a number only for the items that the server already read. With more than 5,000 open items it shows none.

## The form of the page

The second round of the drawings replaces the earlier ones, and D18 to D20 record the differences.

- A row is one line: the title, a quiet word, a short hint, who asked, who has it with an arrow, and the chat. The bold name must act.
- The hint is one of "ends in 40 min", "passed on" and "fits you". It stands at the right of the title.
- With an open item, the quiet word and the chat go away, and each row keeps its place.
- On a phone, the switch between requests and approvals is in the filter. An open item is a full page.
- `New request` and `Pass work on` are panes of 420 px beside the list, and no dialogs.
- `New request` asks for the task, the details, who does it, the chat and the end. It says who can read the request.
- "Who does it" is one person or AI, or "The first one who can". The needed capabilities are behind "More".

## The approvals

The switch has three parts: Requests, Board and Approvals. The list of approvals has three groups: Needs you, Waits for other people and Decided.
Its columns are who asked, who decides, the answer and the chat.
Nobody can answer an approval from the list. A press opens the full card of B05, which shows all that the approval permits.

## The button "Keep it"

A claim ends one hour after the last press, and the request is then free for everyone. The server can extend a claim at each time before its end, for one hour from that moment.
The open item has one button "Keep it" beside the time that is left. `Take` has no choice of a time.

- Only the person who took the task sees the button. The action is `renew_lease`, and it needs the token of the claim.
- After a press, the time that is left changes at its place, and a screen reader hears the new time.
- A longer claim sends no event and moves no row.

## The address

- The names are `requestId` or `handoffId`, `in`, `holder`, `from`, `state`, `kind`, `show` with `who`, and `view`.
- `show` is one of `waiting`, `open`, `fits` and `hands`. `view` is `board` or `approvals`, and the list has no `view`.
- `/requests` and `/handoffs` with no ID set `kind`. With an ID, the item opens in the full list.
- A redirect uses 307, because a browser keeps a 308 with no end.
- The sign-in keeps the old paths, `view=tasks` and each new name. `return-url.ts` holds the list of permitted names.
- The page ignores a wrong value. A person with no name for the viewer shows as "Someone you cannot see", with a button that removes the filter.

## Rules for the rows and the open item

- `expired` is only a stored state. After its end time an open request says "time is over" and has no buttons. A result that waits has no end time.
- The end time shows from 24 hours before it, and it is red from 1 hour. The time of a claim shows only in the open item.
- The name of a row for a screen reader has the title and the state. The age stays outside, because it changes each minute.
- A long name wraps, and the page never cuts the person of an AI. On the board, the column of the open card moves into view.
- A result shows as the rich text of the feed. After 12 lines it folds, and the buttons stay at the lower edge.
- A passed task with a result cannot go back to work. The item says so, and "Pass it on again" fills the pane.
- After an unknown result the item reads again. "Send again" has the same key, and the text stays.
- "End it" of an admin says that the two sides of a passed task get no message.
- An item in an archived chat says "Archived chat" and waits for nobody.

## Keys and focus

- A group is a section with a heading and a list. A row has one link, and its button stands beside the link. Do not use a listbox or a grid.
- `J` and `K` only move the focus. `Enter` opens the item and puts the focus on its title. `Esc` goes back to the row.
- The order holds while an item is open or a row has the focus. "Show 3 changes" applies the new order.
- **The case that loses the focus:** a person has the focus on a row or its button and presses "Show 3 changes", or their own action ends. The row then moves to a different group.
  The row is a new element there, and the focus falls to the page. Find the row by `data-list-row` before the next paint, and give its link the focus again.
- When the row of a closed item is gone, the focus goes to the row in its place. With no row there, it goes to the title of the page.
- The button of a row opens the item at the correct field. It sends nothing.

## Traps

- `focus-place.ts` counts each element with the role `dialog` as an open layer. A `Drawer` has this role also when it is not modal, so `J` and `K` stop.
- `refetch()` stops the read that runs. With a steady stream of events, a list then never changes. Wait for the read, as Home does.
- With `hasMoreOpenItems`, each number of an open group is too low, and the filters State and `show` do not reach the older items. Write "or more" beside the numbers, and ask for a chat or a person.
- An item can wait for nobody and still be in the group Waits for other people. This occurs in an archived chat, or when a person left. Say the reason in the row.
- A redacted item has the title `[redacted]` and no line. Show a word for it, and not this text.
- Some changes send no event. Examples are a longer claim, a passed end time, new capabilities, a new name and a redaction. Read again each 5 minutes.
- The new doors give no token of a claim. The answer of `claim` and the older door `GET /v1/requests/status` have it. Without it, the server refuses a result.
- The rule "fits" is also true for a request that needs no capability. The page says "fits you" only when the request names one.
- The rows of a claimed request get a new `updated_at` with each longer claim. Use `changedAt` of the server.
- `b04-workflow-feed-web.test.ts` counts the files in `requests/` and `handoffs/`. It must change in the commit that deletes the old pages.
- The gate for colours reads `bg-`, `text-`, `border-` and `outline-`. A wrong name in `fill-`, `stroke-` or `ring-` gives no error and no colour.
- A focus from a script scrolls the page by itself. A test of the scroll must press `Tab`.
- `playwright test work` also matches the path of a worktree. Always write the complete name of the file.
- A test needs the address of your own stack. Start it with `bun run with-stack --workdir=<folder of your stack>`. With no address, a run stops.
- Keep `data-slot="side-pane"` on the outer element of the open item. The press check of Home looks for it.
- Use `CompactButton` and `CompactInput` for a bar, a row and a form. The public website loads `Button` and `Input`, and its home page has only some hundred bytes left.
- A test that leaves an open request makes the worker sweep it. End each open request of a test.

## Where each function of today goes

| Function today                                                                                                 | New place                                                                                                                                    |
| -------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Pages Requests and Handoffs, page tabs, two entries of the quick switcher                                      | One page. The filter Kind shows one of them, and the switcher finds it by both words                                                         |
| Tab "Tasks" of a chat                                                                                          | Link "Work" in the header of the chat. The page has that chat as its filter                                                                  |
| Cards in a Message: state at the time of sending, "Open request", "Open handoff"                               | They stay. The links go to Work                                                                                                              |
| Create a Request: chat, assignee, title, details, and the locked chat of the tab                               | The pane `New request`. It starts with the chat of the filter, except an archived one                                                        |
| Create a Request: open pool, Capabilities, "review before completion"                                          | "The first one who can", only in a channel. "You check the result before it is finished" is a switch, and the capabilities are behind "More" |
| Item count, Refresh, Load more                                                                                 | Count of each group, "Show more", and a live list. "Try again" after a failure                                                               |
| Role: requester, sender. Role: assignee, recipient                                                             | Filter `Asked by`. Filter `Has it`, with "You" first                                                                                         |
| Role: claimable pool, "Match my capabilities"                                                                  | The filters "Free to take" and "Fits you"                                                                                                    |
| Status: each of 9 and 7 values, open, active, terminal                                                         | Filter "State": seven groups, and each closed word. Finished and Closed open with one press                                                  |
| Select a row, and the ID in the address                                                                        | The same, with one history entry. No row opens by itself                                                                                     |
| Policy of a Request                                                                                            | Menu of the pane                                                                                                                             |
| Requester, assignee, status, awaiting, overdue, pool state                                                     | First lines of the pane, in words                                                                                                            |
| "Review required" or "Direct completion", needed Capabilities                                                  | Lines in the details. A response with no review says that it closes the Request                                                              |
| Body, responses with attempts, history with notes                                                              | Details, results and history. The newest result or question is directly above its buttons                                                    |
| Accept, Decline, Submit response, Ask input, Mark failed                                                       | The buttons at the foot of the open item, for the person who has the work                                                                    |
| Provide input, Complete, Return for changes, Cancel                                                            | The same buttons for the person who asked. A return shows the deadline, and selects 3 days when less than 1 day is left                      |
| Admin cancel                                                                                                   | Menu, also for an admin who is a side and cannot cancel                                                                                      |
| Claim, lease length, Extend, Release, "Paused", end of the lease                                               | The same buttons: `Take` for one hour, the time that is left, "Keep it" and "Give it back"                                                   |
| "This claim changed", Reload, "Missing capabilities", "Edit my profile"                                        | The same texts in the pane. The typed text stays                                                                                             |
| Notices after a create, an action and an export                                                                | A line with the same verb. After "Export ZIP" the tab Exports opens                                                                          |
| Create a Handoff: title, recipient, chat, objective, summary, expected result                                  | The pane `Pass work on`                                                                                                                      |
| Create a Handoff: linked Request, decisions, constraints                                                       | The same pane, closed part. The link takes a task that the person has, also one that came back                                               |
| Create a Handoff: clean files, 20 Memory Records from two lists, Remove pin                                    | The same pane, two pickers                                                                                                                   |
| Pin review: Current, Stale, Unavailable, "Review and save again"                                               | The same pane, above the button. A failed read says "Could not check"                                                                        |
| Tabs Overview, HANDOFF.md, Manifest JSON, ZIP Exports                                                          | Tabs in the pane                                                                                                                             |
| Evidence, hidden items with number and reason, Memory Records with badges, Download                            | Tab Overview, which also gets decisions, constraints, open questions and the history                                                         |
| Live change of a file or a Memory Record in an open Handoff                                                    | The open item reads again after each of these events                                                                                         |
| Export ZIP, Refresh exports, Download ZIP, export rows                                                         | Menu "Export ZIP" and the tab Exports                                                                                                        |
| Accept, Return result, Ask clarification, Decline, Provide clarification, Complete, Cancel, each with its note | The buttons at the foot of the open item                                                                                                     |
| Read-Only Lock, archived chat                                                                                  | The pane shows the actions that are left, such as Cancel, and says why the others are off                                                    |
