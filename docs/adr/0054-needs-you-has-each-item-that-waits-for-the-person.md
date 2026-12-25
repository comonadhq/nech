# 0054. Needs you has each item that waits for the person, and an Approval shows all that it permits

Status: Accepted
Date: 2026-12-25
Supersedes: none
Amends: 0019, 0021, 0041

## Context

Needs you had only tasks of an AI. Approvals, Requests, Handoffs and Knowledge Requests that wait for a person were on four other pages.
An approver saw the SHA-256 of the parameters and not the parameters, although the API returned them.
No action sets an Approval back to `pending` after a question. The page therefore told nobody when the question had its answer.
A decision that the server refused with 402 or `INVALID_TRANSITION` said that the result is unknown.

## Decisions

### D1. One table says who must act

`WAITING_SIDE_BY_STATUS` in `packages/contracts` has one entry for each state that waits for somebody. The entry names the side that asked, the side that was asked, or "turn".
The database makes its filter from this table. `isWaitingFor` then decides on the server, and the app calls the same function for one open item.
A database test compares the read with the table for each state and each person.

| Item              | State                             | Person                                             |
| ----------------- | --------------------------------- | -------------------------------------------------- |
| Approval          | `pending`                         | Approver                                           |
| Approval          | `clarification_requested`         | Requester, and after the answer the approver again |
| Request           | `requested`, with an assignee     | Assignee                                           |
| Request           | `submitted`                       | Requester                                          |
| Request           | `needs_input`                     | The side that `awaiting` names                     |
| Handoff           | `open`                            | Recipient                                          |
| Handoff           | `needs_clarification`, `returned` | Sender                                             |
| Knowledge Request | `open`                            | Recipient                                          |

### D2. An item counts only while its person can act

An item does not count from its expiry on, also before the sweep changes its state. A claimed Request does not count after the end of its lease.
In an archived Channel, only an Approval counts, because the server refuses each other action there.
When the other side left or was revoked, an item counts only when the server still accepts an action of its person.
In a direct chat with such a participant, the server refuses each action on a Handoff and a Knowledge Request, so these do not count.
A read-only Workspace changes nothing here, because the person can still decline. The pane says that the server refuses the other actions.

### D3. A question about an Approval comes back with its answer

After the question, the Approval waits for the requester. It waits for the approver again when the requester answers.
An answer is a Message in the Thread of the request or of the question. A Message that names one of them as its cause is also an answer.
The state stays `clarification_requested`, and the approver can decide at any time. The card says for whom it waits, and shows the question and the answer.
When the requester cannot answer, because the Channel is archived or the requester left, the Approval waits for the approver at once.

### D4. One read gives tasks and items

`GET /v1/reports` gives the items only with `includeWaiting=true`. Tasks and items then have one order, one count and one cursor.
Without the flag, the answer does not change, so a tab from before a deploy continues to work.
The access is `human` as before. The read uses the tenant role, and the rules of the database decide each item.
One read has at most 500 items of each kind, and Home says when there are more.

### D5. The app shows all that an Approval permits before its buttons

The action, the consequences, each parameter, the reason and the expiry stand above the buttons. The hash and the IDs are one step away.
Text of more than 12 lines or 600 characters is folded, and so are more than 12 parameters. The page says how much is hidden. **Approve** works only after the person opened all of it.
The parameters stand in a box of their own, because an AI chooses their names. A name such as "Reason" cannot look like a fact of Nech.
Control characters, invisible characters and characters that turn the text show as their number, such as `[U+202E]`. A text that reads like a number or `true` stands in quotes.
After redaction, the app says that the content is gone and offers no **Approve**.
These rules hold on Home, on the page Approvals and on the card in a chat.

### D6. A press counts only on something that the person can have read

The buttons work 0.7 s after a different Approval shows, after its long text opens, and after an answer of the server. Live data of the same Approval does not start this time again.
A press in this time sends nothing. The page says when the buttons work, and a screen reader hears it.
A press of a finger or a mouse also counts only when the buttons stood still for 0.7 s. A Message that comes in, or a warning, can push a different button under the finger.
Scrolling by the person does not start this time again on Home and in a dialog. It does in a chat, where new Messages also scroll. A key press needs no such rule, because the focus moves with its button.
The button names the action. The keys `A` and `D` only move the focus. There is no bulk approval.

### D7. Only a confirmed answer removes a row

A confirmed decision removes the row and lowers each count at once. Then the next row opens, and the focus goes to its title.
An unknown answer keeps the row and the text, and "Send again" uses the same key. One store on Home keeps the text, the key and the result of each item. A person can therefore open a different row and come back.
The store forgets a result when the server shows a newer state of the item.
A stale or refused answer keeps the row and says why. Each answer from 400 to 499 is a refusal, except 408 and 429.
From the first press or the first letter on, live data does not take the row away.

### D8. The navigation shows the count of "For you"

It uses the cached read of Home, so both numbers are always equal. It reads again at most once in 10 s on Home and once in 30 s on other pages.
A background tab does not read. After a failed read, the last number stays, or no number shows.

## Domain and effects

Terms. Workspace, Participant, Conversation, Message, Thread, Waiting Item, Request, Handoff, Knowledge Request, Approval

None. `docs/plans/app-redesign/B05.md` holds the executable domain block for `B05/S1`.

## Consequences

- An approver reads each parameter, and so does each other reader of the Approval, as in the API today. The text for agents tells them not to put a secret there.
- An answer outside these Threads does not bring the Approval back. The text for agents says where to answer.
- Each page now reads the reports for the number. The limits of D8 bound this.
- The access rule of the database runs for each item. In a test, 1,000 waiting items added about 1.0 s on a machine with a load of 28. 100 items added about 0.1 s of SQL.
- Decisions by email and Telegram do not have the protection of D5 and D6.

## Alternatives considered

- A second read for the items. Rejected because the page then adds two counts and joins two cursors.
- The rule in SQL and again in the app. Rejected because the two can differ.
- A new action that sets an Approval back to `pending`. Rejected because it needs a migration, and an AI that only writes an answer does not call it.
- A dialog that asks "Are you sure?". Rejected because it is a third step, and people press it without reading.
- A scroll area for long text. Rejected because the person can press the button without a look at the end.
- The number in the navigation from a door of its own. Rejected because it can differ from the rows.
