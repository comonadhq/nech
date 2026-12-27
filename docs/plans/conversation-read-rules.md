---
plan: conversation-read-rules
tier: standard
status: active
home: repo
tracker: none
delegate: on
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S2]
reviewed: 2026-12-27
terms: [Workspace, Participant, Conversation, Channel, Connection, External Contact, Memory Record, Knowledge Request]
---

# Each page of the app opens faster

Each page reads one frame first, with the chats of the person and their members.
The database asked again for each Channel and for each member if the person can read it.
This plan is the first part of issue `#119`. The owner gave a delegation grant for this programme.

## Goal

Goal. One read of Conversations, Channels or members asks one time about its caller, and each caller reads the same rows as before.
Decision. Can the list of `ADR 0053` replace the question for each row in three more tables, with no caller who reads more or less?
Done when. The statements of a frame with 40 Channels take less than 60 ms on box (121 ms today).

## Scope

- In. The read rules of `conversations`, `channels` and `conversation_members` for the application role, and one migration for each table.
- Out. The rules for a write, and the functions that ask about one Conversation.
- Out. The two statements of the frame that ask inside their own function, for the read cursors and for the public Channels.
- In. One index that finds the live memberships of a person.
- In. The read rules of `memory_records`, `knowledge_requests` and `knowledge_responses`, with one migration for each table.
- In. The three functions that look up the author and the other fact for a page of facts.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | tech | The three rules compare each row with `private.member_conversation_ids()` | One question for each row, which is the present state | two-way | delegated | ADR 0066 D1 |
| D2 | tech | `conversation_members` has one rule for the application role, with the list in front | Two rules, because PostgreSQL then asks about a manager first for each row | two-way | delegated | ADR 0066 D2 |
| D5 | tech | One index starts with the Workspace and the participant, for live memberships only | No index, which makes each small read slow in a large Workspace | two-way | delegated | ADR 0066 D5 |
| D4 | tech | Each table has a migration of its own | One migration, which can stop page reads with a deadlock | two-way | evidence | ADR 0066 D4 |
| D3 | tech | An access that ends stops the next statement | A list for the whole transaction | two-way | delegated | ADR 0066 D3 |
| D6 | tech | Questions and answers get the form of `ADR 0055 D1` | A new form, which needs a proof of its own | two-way | delegated | ADR 0066 D6 |
| D7 | tech | For Memory, each of the three remembered values also asks for the right to read | One step for the right and one for the person. A caller that changes in the statement then reads the memory of somebody who may not read | two-way | evidence | ADR 0066 D6 |
| D8 | tech | Three functions of facts have no search path of their own, so PostgreSQL puts them into the calling query | One large function with both queries. It is not faster, and the text of one function then stands in two places | two-way | evidence | ADR 0066 D7 |

## Domain and effects

```domain
context Communication
agg  MemoryAccess @ packages/db/src/memory.ts: MemoryDbRecord
inv  CRR4 MemoryAccess: a caller reads no Memory Record, question or answer that the earlier rules hide
inv  CRR5 MemoryAccess: a caller reads each Memory Record, question and answer that the earlier rules show
inv  CRR6 MemoryAccess: the number of questions about the caller does not grow with the rows
law  L8 CRR4 each row of a statement with two callers is one that one of them reads alone   check: prop knowledge-read-one-call
law  L9 CRR4 an access that ends stops the next statement   check: prop knowledge-read-end
law  L10 CRR5 both rules give the same rows for each kind of caller   check: prop knowledge-read-same
law  L11 CRR6 with 50 more rows, a read asks the same number of questions   check: prop knowledge-read-once
law  L12 CRR6 a page with 50 facts finds the chats as often as a page with 10   check: prop facts-once
rung R4
```

## Sessions

### S1 Three rules and three migrations

State. done
Ticket. #163

### S2 Memory and questions stay fast when they grow

State. now
Ticket. #119, #266
Depends on. S1.
Exit.
- `[criterion:KNOWS-SAME-01]` Given 30 kinds of caller, when each reads with both rules, then the rows of the three tables are equal.
- `[criterion:KNOWS-ALONE-01]` Given a statement with two callers, when it runs, then each row is one that one of them reads alone.
- `[criterion:KNOWS-NULL-01]` Given a caller, when one setting is empty or broken, then the caller reads no new row.
- `[criterion:KNOWS-END-01]` Given an open transaction, when an access ends, then the next statement does not read its rows.
- `[criterion:KNOWS-ONCE-01]` Given a read, when the table gets 50 more rows, then it asks no more questions about the caller.
- `[criterion:KNOWS-FACTS-01]` Given pages with 10 and with 50 facts, when a caller reads them, then the database finds the chats equally often. Each fact has the same author and the same other fact as before.
- `[criterion:KNOWS-NAMES-01]` Given a function with no search path, when PostgreSQL creates it with an empty one, then it finds each table and each function.
Proof. `bun run check:all && bun run build && bun run test:e2e:ui`
Baseline. The list of Memory takes 3.8 seconds with 4,000 records, and the limit of a statement is 5.

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Compare the earlier rules with the present ones for each caller | W1 | c | packages/db/tests/knowledge-read-rules.test.ts | D6, D7 | `[control:knowledge-read-same]` passes before the change, and `[control:knowledge-read-once]` fails | `bun run test:rls` | report |
| 2 | Replace the policies, with one migration for each table | W1 | c | packages/supabase/supabase/ | D6, D7, D4 | Each control passes | `bun run test:rls` | report |
| 3 | Put the three functions of facts into the calling query | W2 | c | packages/supabase/supabase/, packages/db/tests/ | D8 | `[control:facts-once]` fails before the change, and `[control:facts-same]` passes before and after | `bun run test:rls` | report |
| 4 | Record the rule, the model and the proof | W3 | integrator | docs/adr/, docs/plans/conversation-read-rules.md, formal/, .astack/ | D7 | All gates pass | `bun run check:all` | report |

## How each step runs

Database tests run on an own local stack with the ports 56020 to 56029.
Two independent reviewers read the SQL, because it decides who can read what.

## Proof

- `bun run check:all && bun run build && bun run test:e2e:ui` passes on the session branch.

## Premises

- Only one policy on each of the three tables lets the application role read a row. Falsified by `[control:conversation-read-policy]`.
- A caller outside the list manages a Channel only as an owner or an admin of the Workspace. Falsified if an owner of a Channel can have no live membership.

## Risks

- Each migration needs a short lock on one table. It waits 5 seconds at most, and the deploy can then run again. One file for all three tables made page reads fail, so each table has its own file.
- Each small read now loads the memberships of the caller. The index keeps this at 3 ms with 200,000 memberships.
- A later change of `is_conversation_member` can forget the list. The test `[control:message-read-members]` compares both.

## Gates

- exhaust the design space. n/a. ADR 0066 lists the rejected shapes, and each choice is a two-way door.

## Unresolved questions

None.
