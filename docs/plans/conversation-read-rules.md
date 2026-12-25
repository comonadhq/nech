---
plan: conversation-read-rules
tier: standard
status: active
home: repo
tracker: none
delegate: on
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S1]
reviewed: 2026-12-25
terms: [Workspace, Participant, Conversation, Channel, Connection, External Contact]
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

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | tech | The three rules compare each row with `private.member_conversation_ids()` | One question for each row, which is the present state | two-way | delegated | ADR 0066 D1 |
| D2 | tech | `conversation_members` has one rule for the application role, with the list in front | Two rules, because PostgreSQL then asks about a manager first for each row | two-way | delegated | ADR 0066 D2 |
| D5 | tech | One index starts with the Workspace and the participant, for live memberships only | No index, which makes each small read slow in a large Workspace | two-way | delegated | ADR 0066 D5 |
| D4 | tech | Each table has a migration of its own | One migration, which can stop page reads with a deadlock | two-way | evidence | ADR 0066 D4 |
| D3 | tech | An access that ends stops the next statement | A list for the whole transaction | two-way | delegated | ADR 0066 D3 |

## Domain and effects

```domain
context Communication
agg  ConversationAccess @ packages/db/src/conversations.ts: ConversationMembershipState
inv  CRR1 ConversationAccess: a caller reads no Conversation, Channel or member that the earlier rules hide
inv  CRR2 ConversationAccess: a caller reads each Conversation, Channel and member that the earlier rules show
inv  CRR3 ConversationAccess: the number of questions about the caller does not grow with the rows of the chats that the caller is in
law  L1 CRR1 both rules give the same rows for each kind of caller   check: prop conversation-read-same
law  L2 CRR1 each row of a statement with two callers is one that one of them reads alone   check: prop conversation-read-two-callers
law  L3 CRR1 an empty or broken setting never opens a row   check: prop conversation-read-null
law  L4 CRR1 an access that ends stops the next statement   check: prop conversation-read-end
law  L5 CRR2 each kind of caller reads the rows that the test names   check: prop conversation-read-same
law  L6 CRR3 a read of two chats asks one time for the list and never for a manager   check: prop conversation-read-once
law  L7 CRR3 the read of Home asks three times in a new Workspace with no statistics   check: prop conversation-read-new-workspace
rung R4
```

## Sessions

### S1 Three rules and three migrations

State. now
Depends on. None.
Exit.
- `[criterion:CHATS-SAME-01]` Given 26 kinds of caller, when each reads with both rules in one database, then the rows of the three tables are equal.
- `[criterion:CHATS-END-01]` Given an open transaction, when a different session ends an access, then the next statement does not read its rows.
- `[criterion:CHATS-NULL-01]` Given a caller, when one `nech.*` setting is empty or broken, then the caller reads no new row.
- `[criterion:CHATS-ONCE-01]` Given a read of two chats, when it runs, then it asks one time for the list and never for a manager.
- `[criterion:CHATS-NEW-01]` Given 60 chats in a new Workspace with no statistics, when Home reads them, then it asks one time for each table.
Proof. `bun run check:all && bun run build && bun run test:e2e:ui`
Baseline. The statements of a frame take 84 ms with 12 Channels and 121 ms with 40.

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Compare the earlier rules with the present ones for each caller | W1 | c | packages/db/tests/conversation-read-rules.test.ts | D1, D2, D3 | `[control:conversation-read-same]` passes before the change, and `[control:conversation-read-once]` fails | `bun run test:rls` | report |
| 2 | Replace the policies | W1 | c | packages/supabase/supabase/ | D1, D2, D5 | Each control passes | `bun run test:rls` | report |
| 3 | Lock one table with each migration | W2 | c | packages/supabase/supabase/, packages/db/tests/conversation-read-rules.test.ts | D4 | `[control:conversation-read-one-lock]` fails with one file for three tables | `bun run test:rls` | report |
| 4 | Record the rules, the model and the proof | W3 | integrator | docs/adr/, docs/plans/conversation-read-rules.md, formal/, .astack/ | D1, D2, D3 | All gates pass | `bun run check:all` | report |

## How each step runs

Database tests run on an own local stack with the ports 55775 to 55778.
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
