---
plan: agent-owner-change
tier: standard
status: active
home: repo
tracker: none
delegate: on
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S1]
reviewed: 2026-12-24
terms: [Workspace, Participant, Connection, Conversation, Message, Agent Owner, Agent Oversight, Audit Event, Read-Only Lock]
---

# Each access of an AI comes from its present Agent Owner

An Agent Owner answers for each client and token of their AI.
This plan gives a new Agent Owner a clean AI and tells the persons in the change.
It implements the second and third rule of issue `#100`. The owner approved both rules.

## Goal

Goal. Each access of an owned AI comes from its present Agent Owner, and each person in a change of the owner knows it.
Decision. Can one function in the database hold the rule for the change of the owner and for the one-time step?
Done when. A change of the owner ends 5 kinds of access (0 today) and sends a Message to each other person in it (0 today).

## Scope

- In. Sign-ins, tokens, signing secrets, webhook addresses and event subscriptions of an agent.
- In. The one-time step in the migration, the direct Messages, the dialog before the change and the note on the page Connections.
- Out. Services, the right of an owner or admin to change the Agent Owner, and the content that Agent Oversight shows.
- Out. A second Workspace owner, which is issue `#103`.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | goal | End each access that the present Agent Owner did not make | Ask the new owner what to keep | one-way | user R1 | ADR 0048 D1 |
| D2 | tech | Call one function from a trigger and from the migration | A call only in the API, which an operator goes around | two-way | delegated | ADR 0048 D2 |
| D3 | rule | On a change, end an access with no record too. In the one-time step, keep it | One rule for both, which ends access of rightful owners | one-way | user R1 | ADR 0048 D2, D3 |
| D4 | goal | Send a direct Message in the name of the person who makes the change | A Message from Nech, which is not a Participant | two-way | user R1 | ADR 0048 D4 |
| D5 | rule | A Message that cannot go out does not stop the change, and an Audit Event records it | Stop the change | two-way | user R1 | ADR 0048 D5 |
| D6 | tech | One function in `@nech/contracts` makes the text for the Message, the dialog and the API answer | A text in each place | two-way | delegated | ADR 0048 D4 |
| D7 | tech | Store the reason in `revoke_reason` of the token and the Connection, which the API already gives to the page | A new field, which the web app of the last release refuses | two-way | delegated | ADR 0048 D1 |
| D8 | tech | Send the Messages before the update of the agent, in one transaction | Send them after it, which deadlocks with a Message in a Conversation of the agent | two-way | delegated | ADR 0048 D2 |

## Domain and effects

```domain
context Communication
agg  AgentOwnerChange @ packages/contracts/src/agent-owner-change.ts: AgentOwnerChange
inv  AOC1 AgentOwnerChange: after a change of the owner, no access of the agent comes from a different person
inv  AOC2 AgentOwnerChange: the one-time step keeps each access of the Agent Owner and each access with no record
inv  AOC3 AgentOwnerChange: each person in the change except the one who makes it gets one Message
inv  AOC4 AgentOwnerChange: a Message that cannot go out leaves a record and does not stop the change
inv  AOC5 AgentOwnerChange: an error of the database changes nothing
law  L1 AOC1 a refresh at the same moment leaves no access   check: prop owner-change-refresh-race
law  L6 AOC1 a subscribe call at the same moment leaves no subscription   check: prop owner-change-late-subscribe
law  L2 AOC2 the kept access is equal before and after the migration   check: prop foreign-access-migration
law  L3 AOC3 each case of the change gives the exact receivers and texts   check: prop owner-message-texts
law  L4 AOC4 each refused Message gives one Audit Event   check: prop owner-message-not-permitted
law  L5 AOC5 the stored rows are equal before and after a database error   check: prop owner-message-database-error
rung R4
```

## Sessions

### S1 One function, two Messages and one dialog

State. now
Depends on. None.
Exit.
- `[criterion:OWNER-ENDS-01]` Given an AI with each kind of access, when its owner changes, then 0 of them work and each end has an Audit Event.
- `[criterion:OWNER-KEEPS-01]` Given an Agent Owner with access, when the one-time step runs, then each access that they made continues.
- `[criterion:OWNER-ONCE-01]` Given access from a different person, when the migration runs 2 times, then the first run ends it and the second changes nothing.
- `[criterion:OWNER-TELLS-01]` Given a change of the owner, when it is saved, then each other person in it gets 1 direct Message with the exact text.
- `[criterion:OWNER-GOES-ON-01]` Given a Message that cannot go out, when the owner changes, then the change is saved and 1 Audit Event records the missing Message.
- `[criterion:OWNER-PAGES-01]` Given an admin, when they select a new owner, then the dialog shows the effect, the receivers and the texts before the change.
Proof. `bun run check:all && bun run build && bun run test:e2e:ui`
Baseline. A change of the owner ends 0 kinds of access and sends 0 Messages.

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Record the rules and the plan | W1 | integrator | docs/adr/, docs/plans/agent-owner-change.md | D1, D3, D4, D5 | The ADR check passes | `astack check adr --base origin/main` | report |
| 2 | End the access in one function, and send the Messages | W1 | c | packages/supabase/supabase/, packages/db/, packages/contracts/, packages/runtime/, apps/api/ | D1, D2, D3, D4, D5, D6 | `[control:owner-change-ends-access]` fails before the change | `bun run test:rls` | report |
| 3 | Show the dialog before the change and the note on the page Connections | W2 | d | apps/app/src/components/, apps/app/src/lib/, apps/app/e2e/ | D6, D7 | `[control:owner-change-journey]` passes in both themes | `bun run test:e2e:ui` | report |
| 4 | Record the proof, the model and the product text | W3 | integrator | formal/, .astack/, docs/product/ | D1, D5 | All gates pass | `bun run check:all` | report |

## How each step runs

Database tests run on an own local stack with the ports 55720 to 55729. Browser tests use the ports 3720 to 3722.
Independent reviewers read the final diff. One of them looks only for an Agent Owner who lost an access that they made.

## Proof

- `bun run check:all && bun run build && bun run test:e2e:ui` passes on the session branch.
- The migration ran on 2,000 agents, 6,000 sign-ins and 100,000 Audit Events in 1.0 to 1.9 s. 220 to 334 refreshes ran at the same time with no error.
- A change of the owner of an agent with 60,000 past refreshes took 0.5 s.

## Premises

- Each live flow records the maker of a token. Falsified if a new `nech_pat_` token has no maker.
- Each sign-in keeps its authorization code row. Falsified if a job deletes these rows before the Workspace.

## Risks

- An AI with access from a different person stops one time after the deploy. The page Connections tells its owner why.
- The web app of the last release refuses the new part of the API answer for some minutes. It shows an error, and Nech saved the change. A rollback of the web app alone needs a rollback of the API too.

## Gates

- exhaust the design space. n/a. ADR 0048 lists five rejected shapes.

## Unresolved questions

None.
