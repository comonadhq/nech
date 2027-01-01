---
plan: message-read-rule
tier: standard
status: active
home: repo
tracker: none
delegate: on
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S1]
reviewed: 2026-12-25
terms: [Workspace, Participant, Conversation, Message, Connection, External Contact, History Window, Approval, Adapter Binding]
---

# Home opens fast for a person with many tasks

Home reads the reports of each task. The database asked again for each Message if the person can read its Conversation.
This plan implements issue `#115`. The owner gave a delegation grant for this programme.

## Goal

Goal. One read of Messages asks one time about its caller, and each caller reads the same Messages as before.
Decision. Can one list of Conversations replace the question for each Message, with no caller who reads more or less?
Done when. The reports of Home take less than 0.5 seconds with 300 Threads, and less than 1 second with 1,500 Threads.

## Scope

- In. The policy `messages_select_member`, one function and one migration.
- Out. A new index, and the number of Messages that Home examines.
- Out. The read rules of the other tables. They are not slow for a real page.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | tech | A function gives the Conversations of the caller, and the policy compares each Message with this list | A `STABLE` label on the present functions, which PostgreSQL still calls for each row | two-way | delegated | ADR 0053 D1 |
| D2 | tech | The function is `VOLATILE`, as the functions that it replaces | `STABLE`, which reads the data of the start of the statement | two-way | delegated | ADR 0053 D2 |
| D3 | tech | The rules of the other tables do not change | One change of all rules, which is not measured and more difficult to review | two-way | delegated | ADR 0053 D3 |

## Domain and effects

```domain
context Communication
agg  MessageFeed @ packages/db/src/messaging.ts: ConversationFeedRecord
inv  MRR1 MessageFeed: a caller reads no Message that the earlier rule hides
inv  MRR2 MessageFeed: a caller reads each Message that the earlier rule shows
inv  MRR3 MessageFeed: one read of Messages asks one time for the Conversations
law  L1 MRR1 both rules give the same Messages for each kind of caller   check: prop message-read-same
law  L2 MRR2 the list and the question about one Conversation agree   check: prop message-read-members
law  L3 MRR1 an access that ends stops the next statement   check: prop message-read-end
law  L4 MRR1 an empty or broken setting never opens a Message   check: prop message-read-null
law  L5 MRR3 a read of two Messages asks one time   check: prop message-read-once
law  L6 MRR1 a setting that changes in a running statement opens no Message   check: prop message-read-changed-setting
rung R4
```

## Sessions

### S1 One function and one policy

State. now
Depends on. None.
Exit.
- `[criterion:READ-SAME-01]` Given 22 kinds of caller, when each reads with both rules in one database, then the two lists of Messages are equal.
- `[criterion:READ-END-01]` Given an open transaction, when a different session ends an access, then the next statement does not read its Messages.
- `[criterion:READ-NULL-01]` Given a caller, when one `nech.*` setting is empty or broken, then the caller reads no new Message.
- `[criterion:READ-ONCE-01]` Given a read of two Messages, when it runs, then it asks one time for the Conversations and the scope.
Proof. `bun run check:all && bun run build && bun run test:e2e:ui`
Baseline. The reports of Home take 2.6 to 2.9 seconds with 300 Threads.

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Compare the earlier rule with the present one for each caller | W1 | c | packages/db/tests/message-read-rule.test.ts | D1, D2 | `[control:message-read-same]` passes before the change, and `[control:message-read-once]` fails | `bun run test:rls` | report |
| 2 | Replace the policy | W1 | c | packages/supabase/supabase/ | D1, D2, D3 | Each control passes | `bun run test:rls` | report |
| 3 | Record the rule, the model and the proof | W2 | integrator | docs/adr/, docs/plans/message-read-rule.md, formal/, .astack/ | D1, D2, D3 | All gates pass | `bun run check:all` | report |

## How each step runs

Database tests run on own local stacks with the ports 55720 to 55729. Browser tests use the ports 3720 to 3722.
An independent reviewer reads the rule only for a caller who reads more or less than before.

## Proof

- `bun run check:all && bun run build && bun run test:e2e:ui` passes on the session branch.

## Premises

- Only `messages_select_member` lets `nech_tenant` read a Message. Falsified if a different policy on the table names this role.
- `nech_tenant` never writes a row of `messages`. Falsified if a grant or a policy gives it an insert or an update.

## Risks

- The new policy needs a short lock on `messages`. The migration stops after 5 seconds with no change, and the deploy can run again.
- A later change of `is_conversation_member` can forget the list. The test `[control:message-read-members]` finds it only when its data has the changed state.

## Gates

- exhaust the design space. n/a. ADR 0053 lists four rejected shapes, and each choice is a two-way door.

## Unresolved questions

None.
