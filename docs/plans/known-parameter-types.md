---
plan: known-parameter-types
tier: standard
status: active
home: repo
tracker: none
delegate: on
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S1]
reviewed: 2026-12-25
terms: [Workspace, Participant, Conversation, Message, Approval]
---

# The API asks for the type of a parameter one time and not each time

The API sends each database statement in two trips. In the first one, it asks PostgreSQL for the types of the parameters.
PostgreSQL gave the same answer before. So the API can remember it, and then one trip is sufficient.
This plan is for the second part of issue `#119`. The owner gave a delegation grant for this programme.

## Goal

Goal. A statement that the API sent before needs one trip to the database, and each value and each answer stays equal.
Decision. Can the API send types that it remembers, when a migration can change them while it runs?
Done when. The frame of a page needs 27 trips (43 today), and a gate stops a migration that changes a type.

## Scope

- In. The client that Drizzle uses in the API, its switch, its three numbers in the log, and the gate for migrations.
- Out. The worker, and the statements that use the driver directly.
- Out. The address of the database. It waits for a measurement in production.
- Out. Several statements in one trip. The pooler must have version `2.10` first.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | tech | The client remembers the types that PostgreSQL gave for a text | Types in the code of each call, which a person can write wrong | two-way | delegated | ADR 0057 D1 |
| D2 | rule | A migration does not change the type of a present column, parameter or result | No rule, because PostgreSQL can store a wrong time without an error | two-way | delegated | ADR 0057 D2 |
| D3 | tech | One word turns the list off, with no new build | A rollback of the image, which also takes back each other change | two-way | delegated | ADR 0057 D3 |
| D4 | tech | No real prepared statements | One general plan, which made the search 100 times slower | two-way | delegated | ADR 0057 D1 |
| D5 | tech | One connection has one statement at a time | More statements together, which can hang in the present pooler | two-way | delegated | ADR 0057 D4 |

## Domain and effects

```domain
context Platform
agg  StatementTypes @ packages/db/src/known-parameter-types.ts: KnownParameterTypesOptions
inv  KPT1 StatementTypes: each value is stored and compared as before
inv  KPT2 StatementTypes: a statement that the API knows needs one trip
inv  KPT3 StatementTypes: an error empties the list for its text, and nothing is sent again
law  L1 KPT1 the first run and the next runs give the same value for each kind   check: prop known-types-values
law  L2 KPT1 no migration changes the type of a present name   check: prop stable-types-gate
law  L3 KPT2 a known text needs one trip and a new one two   check: prop known-types-trips
law  L4 KPT3 after an error the next call asks the server   check: prop known-types-forget
rung R4
```

## Sessions

### S1 One client, one gate and one switch

State. now
Depends on. None.
Exit.
- `[criterion:TYPES-TRIPS-01]` Given a statement that the API sent before, when it sends it again, then one trip is sufficient.
- `[criterion:TYPES-VALUES-01]` Given each kind of value and null, when the API stores it with a known type, then it is equal.
- `[criterion:TYPES-ERROR-01]` Given an error, when the API sends the statement again, then it asks PostgreSQL first.
- `[criterion:TYPES-NAMES-01]` Given a transaction in which a name can mean a different table, then the list is not used.
- `[criterion:TYPES-ORDER-01]` Given the statements of one transaction, then they arrive one after the other in the order of the code.
- `[criterion:TYPES-GATE-01]` Given a migration that changes the type of a present name, when CI runs, then the job `rls` refuses it.
- `[criterion:TYPES-SWITCH-01]` Given the choice `off` in one workflow, when the API starts again, then it works as before, and the log says so.
Proof. `bun run check:all && bun run build && bun run test:e2e:ui`
Baseline. The frame of a page needs 43 trips, the reports 24, a page of a chat 21, a send 11 and a decision 9.

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Repair the clock of the session test | W1 | d | apps/api/tests/b18-mcp-sessions.test.ts | D1 | The test passes 72 of 72 times | `bun run test:rls` | report |
| 2 | Remember the types | W1 | d | packages/db/src/ | D1, D5 | `[control:known-types-trips]` and the other controls pass | `bun run test:rls` | report |
| 3 | Refuse a changed type | W1 | d | packages/db/tests/stable-parameter-types.test.ts | D2 | `[control:stable-types-refused]` passes | `bun run test:rls` | report |
| 4 | Add the switch, its workflow and the numbers | W1 | d | apps/api/src/main.ts, .github/workflows/known-parameter-types.yml, tooling/deploy.ts, docs/runbooks/ | D3 | `[control:known-types-report]` passes | `bun run test:rls` | report |
| 5 | Send one statement after the other in a transaction | W2 | d | packages/db/src/workspace-shell.ts, packages/db/src/handoffs.ts | D5 | `[control:one-statement-at-a-time]` passes | `bun run test:rls` | report |
| 6 | Record the model and the proof | W3 | integrator | docs/, formal/, .astack/ | D1, D2, D3, D4, D5 | All gates pass | `bun run check:all` | report |

## How each step runs

Each suite of the database, the API and the worker runs with the list on. A script measures five actions of the API with 0, 2 and 7 milliseconds for each trip.
Two independent reviewers read the change. One looks only for a wrong or lost value. One looks only for a caller who gets the data of a different caller.

## Proof

- `bun run check:all && bun run build && bun run test:e2e:ui` passes on the session branch.

## Premises

- PostgreSQL gives the same types for the same text while the schema and the names stay. Falsified if a setting other than `search_path` changes them.
- The API of the last release ends before the next release starts its migrations. Falsified if two releases run at the same time.

## Risks

- A migration that a person applies by hand does not pass the gate. The switch and a restart end the effect.
- When two merges go out in one deploy, the second one can add a name again while the old API still runs. ADR 0057 D2 has the rule against it. The removal goes live first.
- For B06 and B10. The layout of a Workspace holds the title of the browser tab. A page below `/w` that gets its own title does not show it, because the title of the layout stands first.

## Gates

- exhaust the design space. n/a. Each choice is a two-way door.

## Unresolved questions

None.
