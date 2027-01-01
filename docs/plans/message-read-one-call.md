---
plan: message-read-one-call
tier: standard
status: active
home: repo
tracker: none
delegate: on
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S1]
reviewed: 2026-12-25
terms: [Workspace, Participant, Conversation, Message, Connection, External Contact, History Window, Approval]
---

# One call answers who the caller of a read is

The read rule of Messages asks for the Conversations, the scope and the kind of the caller in separate questions.
The Work page needs the same rule for Requests and Handoffs. This plan gives the rules one function, and it changes the rule of Messages first.
The owner gave a delegation grant for this programme.

## Goal

Goal. One call answers which Conversations a caller is in, the scope and the kind of the caller. Each caller reads the same Messages as before.
Decision. Can one function carry the three answers, with no caller who reads more or less and no slower read?
Done when. Each kind of caller reads the same Messages as before, and Home, the feed and the search keep their times.

## Scope

- In. The policy `messages_select_member`, one function and one migration.
- Out. The read rules of Requests, transitions and Handoffs. Block B06 changes them with the same function.
- Out. A new index, and the History Window of a guest.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | tech | One function gives the Conversations that a caller reads with no History Window | One question for each answer, which is more difficult to prove | two-way | delegated | ADR 0056 D1 |
| D2 | tech | A Message shows from this list, or after the complete check of this one Message | The complete check for each Message, which is slow | two-way | delegated | ADR 0056 D2 |

## Domain and effects

```domain
context Communication
agg  MessageFeed @ packages/db/src/messaging.ts: ConversationFeedRecord
inv  MOC1 MessageFeed: each Message of a read is one that one caller reads alone
inv  MOC2 MessageFeed: each caller reads the same Messages as before
inv  MOC3 MessageFeed: the number of questions about the caller does not grow with the Messages
law  L1 MOC1 one call gives the Conversations, the scope and the kind   check: prop message-read-one-call
law  L2 MOC2 both rules give the same Messages for each kind of caller   check: prop message-read-same
law  L3 MOC3 a read of two Messages asks as often as a read of one   check: prop message-read-once
rung R4
```

## Sessions

### S1 One function and one policy

State. now
Depends on. None.
Exit.
- `[criterion:ONE-CALL-01]` Given each pair of callers, when one statement reads for both, then each Message is one that one of them reads alone.
- `[criterion:ONE-SAME-01]` Given 24 kinds of caller, when each reads with both rules, then the two lists of Messages are equal.
- `[criterion:ONE-END-01]` Given an open transaction, when a different session ends an access, then the next statement does not read its Messages.
- `[criterion:ONE-COUNT-01]` Given a read of some Messages, when it runs, then the number of questions about the caller stays the same.
Proof. `bun run check:all && bun run build && bun run test:e2e:ui`
Baseline. The rule asks 3 separate questions about the caller.

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Say the rule in a test for each pair of callers | W1 | c | packages/db/tests/message-read-rule.test.ts | D1, D2 | `[control:message-read-one-call]` states the rule | `bun run test:rls` | report |
| 2 | Add the function and replace the policy | W1 | c | packages/supabase/supabase/ | D1, D2 | Each control passes | `bun run test:rls` | report |
| 3 | Record the rule, the model and the proof | W2 | integrator | docs/adr/, docs/plans/message-read-one-call.md, formal/, .astack/ | D1, D2 | All gates pass | `bun run check:all` | report |

## How each step runs

Database tests run on an own local stack with the ports 55820 to 55829.
An independent reviewer forces different query plans and reads the rule only for a caller who reads more or less than before.

## Proof

- `bun run check:all && bun run build && bun run test:e2e:ui` passes on the session branch.

## Premises

- Only `messages_select_member` lets `nech_tenant` read a Message. Falsified if a different policy on the table names this role.
- The API sets the caller before each statement. Falsified if a statement of the application changes a `nech.*` setting.

## Risks

- The new policy needs a short lock on `messages`. The migration stops after 5 seconds with no change, and the deploy can run again.
- A person in many Conversations asks for the list two times. The measurement of Home, the feed and the search shows the cost.

## Gates

- exhaust the design space. n/a. ADR 0056 lists the rejected shapes, and each choice is a two-way door.

## Unresolved questions

None.
