# 0055. One list has the Requests and the Handoffs that a person can read

Status: Accepted
Date: 2026-12-25
Supersedes: none
Amends: 0053

## Context

Requests and Handoffs are two lists with two orders and no counts. The Work page needs one list with exact counts of both kinds.
Such a read touches each Request and each Handoff that the person can read.

The read rules of `requests`, `request_transitions` and `handoffs` asked `private.is_conversation_member` and `private.has_scope` again for each row.
A count of 1,000 items took 0.7 to 0.9 seconds, and a count of 10,000 items took 7.6 to 8.1 seconds. The API stops a statement after 5 seconds.
`ADR 0053 D3` left these rules as they were, because no page had this problem then.

## Decisions

### D1. One read of Requests or Handoffs asks one time about its caller

The policies `requests_select_member`, `request_transitions_select_member` and `handoffs_select_member` get the form of `ADR 0056`. They show a row in two cases:

- The Conversation of the row is in the list of `ADR 0056 D1`, for the scope of the table.
- The complete check of this one row passes, with the scope and the History Window. An External Contact always gets this check.

Two questions stand in front of these cases, the list of `ADR 0053 D1` and the scope. They only remove rows, and they keep the read fast.
A statement has one caller, because the API sets the caller before the statement. Each caller reads the same rows as before.
The rules of `request_responses`, `handoff_items` and `handoff_transitions` do not change. A page reads `handoff_items` for one item only, and D7 reads the two others only for the rows of one answer.

### D2. One door gives both kinds in seven groups, with exact counts

`GET /v1/work` reads one snapshot. It has a short row for each open item, 5,000 at most, and the numbers of the closed items.
The rows of Finished and Closed come only when a person opens them. A group shows 50 rows, and a call can ask for up to 1,000.
One call reads each window again. A cursor below a window that moves loses rows after a change.
With more than 5,000 open items, the read first keeps those of the viewer and of the person in the filter. The newest other items follow, and the answer says that there are more. Each number of an open group is then the number of the items that the server read, and a page shows it as "or more".

The groups follow the person who looks, and Home has the same names for them. An item is in the first group that fits:

| Group            | What is in it                                                 |
| ---------------- | ------------------------------------------------------------- |
| Needs you        | The item waits for the viewer, by the rule of D4              |
| In progress      | `accepted`                                                    |
| Silent           | `accepted`, with no change for 24 hours                       |
| Waits for others | `needs_input`, `submitted`, `needs_clarification`, `returned` |
| Not started      | `requested`, `open`                                           |
| Finished         | `completed`                                                   |
| Closed           | `declined`, `failed`, `cancelled`, `expired`                  |

A closed item keeps its own word and never has the word or the mark of Finished.
An item that waits for nobody keeps the group of its status, such as a question in an archived chat.
Home and Work use one constant for the 24 hours, `QUIET_AFTER_MS`. Work knows only the last step, so a page says "no change" and never "no report".

### D3. The newest change is first, and the renewal of a Claim Lease is not a change

A change is a transition or the end of an item. For a claimed Request, the time comes from its last transition, because a renewal also writes `updated_at`.
The redaction of an item by its owner also writes `updated_at`, so it moves the item to the top. This is rare, and a second time for each item is not worth it.
The database cuts a window by the millisecond and then by the ID, as the domain function does.

### D4. Who has an item and who must act are two facts

The holder is who does the work: the assignee, the claimant or the recipient. Who must act comes from the rule of `ADR 0054 D1`, so Work and Home name the same items.
When the side that must act is gone, the item waits for nobody. When the requester is gone, nobody can claim the Request.
The list looks for the chat membership of both sides for each item of the viewer, each question, each claimable Request and each direct chat. An open item always looks for it.
So a row never offers an action that the server refuses because a side left the chat. The access rule of the membership takes 1.4 ms for each row, so the list does not look for it at each item.
For an item between two other people, the row can still name a person who left. The open item says that nobody must act.
A filter by person has the ID of the person and never the word "me". A colleague who opens the same address sees the same items, when both can read them.
A filter by group follows the viewer, as the groups do. The filter `show=waiting` with an ID names the same items for each reader.

### D5. The server says what a person can do now

`GET /v1/work/{kind}/{itemId}` gives each action as allowed or with the reason why not. The two state machines of the domain decide.
The allowed actions stand first, the most useful one at the start, so a page can show two buttons and one menu.
SQL decides again when the person presses. A database test compares both for each state, 4 people and one changed fact at a time.
Two differences are intended. An admin who is a side gets one cancel. A claim in an archived chat has no "Extend".

An item that a person cannot read gives the same answer as an item that does not exist.

Each row of the list has one next step for the viewer, from the same function. It is the button of the row, so a row and its open item never disagree.
A row has a next step when the item waits for the viewer. It also has one when the viewer does the work now or can take it.

### D6. The three doors are for people

They have no MCP tool, no CLI command and no scope for an AI, as the page frame. An AI keeps `list_requests` and `list_handoffs`.
`GET /v1/work/chats?with=<id>` gives the open chats that the viewer and that Participant are both in. The dialog for a new item needs it.

### D7. A row has one short line, and the numbers of the filter come from the same read

The line is the open question, the changes that somebody asked for, the first line of the result, or the reason of the end. An item in work has no line.
The read takes these texts only for the rows of the answer, with the rules of their tables. So nobody reads a text that the open item hides.
The note of a step that has a different meaning, such as an answer, is never a line. A redacted note or result gives no line.
The server gives the first line with text and cuts it at the end of a word, 120 characters at most. It is plain text of an AI, and the page shows no Markdown in it.

The numbers for each chat, person and kind count the open items of this read. They follow each active filter.
With more than 5,000 open items there are no numbers, because a number below the true one is wrong.

## Domain and effects

Terms. Workspace, Participant, Conversation, Message, Work Item, Waiting Item, Request, Handoff, Claim Lease, Capability, External Contact, History Window

None. `docs/plans/app-redesign/B06.md` holds the executable domain block.

## Consequences

- A count of 1,000 items takes 2 to 6 milliseconds, and a count of 10,000 items takes 13 to 16 milliseconds.
- An access that ends stops the read in the next statement. A statement or a cursor that already runs keeps its list, as in `ADR 0053 D2`. The application uses no cursor for these tables.
- The read of a guest is not faster, because the check of the History Window stays. It takes 4 to 5 milliseconds for each item on a busy machine.
- A read of one item asks for the list two times. It takes 15 milliseconds for a person in 3,000 Conversations, and it took 2 before.
- The short lines of 100 rows add 60 milliseconds on a busy machine, and 1,700 rows add 1 second.
- Three migrations replace one policy each. They add no table, function, role or index, and they change no row.
- One migration for all three tables kept each lock until its end, and a page reads the same tables in its own order. In 4 of 6 orders, both waited for each other, and the database stopped one of them.
- A rollback of the API or the web app needs no change of the database.

## Alternatives considered

- Counts that stop at 50 rows. Rejected because the page then shows wrong numbers.
- A function that skips the rules and counts for the caller. Rejected because it must repeat each rule, and a new one can forget it.
