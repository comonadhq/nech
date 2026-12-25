---
plan: temporary-objects
tier: standard
status: active
home: repo
tracker: none
delegate: on
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S1]
reviewed: 2026-12-25
terms: [Workspace, Participant]
---

# Only the roles that need it can make temporary objects

Each role of the database can make temporary tables, types and functions, and no role of the application needs this.
The owner gave a delegation grant for this programme.

## Goal

Goal. No role of the application can make a temporary object, and a check finds the right when it comes back.
Decision. Can the migration take the right away on the hosted database, and stop when it cannot?
Done when. 0 roles of the application have the right (28 today), and each service starts as before.

## Scope

- In. One migration, the live check of `schema:drift`, one pgTAP test and the restore runbook.
- Out. The `search_path` of 371 functions that run with the rights of their owner. A later decision can add this second layer.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | tech | Take the right away from `PUBLIC`, so that the owner of the database keeps it | A grant for each service role, which none of them needs | two-way | delegated | ADR 0058 D1 |
| D2 | tech | The migration reads the rights again and stops when one role still has it | A warning, which nobody reads | two-way | delegated | ADR 0058 D2 |
| D3 | tech | The live check and pgTAP find a right that came back | A second migration after each restore | two-way | delegated | ADR 0058 D3 |

## Domain and effects

```domain
context Communication
agg  DatabaseRights @ tooling/schema-drift.ts: SchemaDriftSummary
inv  TMP1 DatabaseRights: after the migration, no role of the application makes a temporary object
inv  TMP2 DatabaseRights: a recorded migration took the right away
inv  TMP3 DatabaseRights: the live check never passes when each role has the right
law  L1 TMP1 the tenant role makes no temporary table, type or function   check: prop temporary-objects-tenant
law  L2 TMP2 the migration stops for a role that cannot take the right away   check: prop temporary-objects-owner
law  L3 TMP3 the live check sees a database that gives the right to each role   check: prop temporary-objects-live-check
rung R4
```

## Sessions

### S1 One migration and one check

State. now
Depends on. None.
Exit.
- `[criterion:TEMP-ROLES-01]` Given each role of the application, when it tries to make a temporary object, then the database refuses.
- `[criterion:TEMP-OWNER-01]` Given a role that does not own the database, when it runs the migration, then the migration stops with the names of the roles.
- `[criterion:TEMP-CHECK-01]` Given a restored database that gives the right to each role, when the live check runs, then it fails.
Proof. `bun run check:all && bun run build && bun run test:e2e:ui`
Baseline. 28 roles of the application have the right today.

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Say who can make a temporary object in a test | W1 | c | packages/db/tests/temporary-objects.test.ts | D1, D2, D3 | Each control fails before the change | `bun run test:rls` | report |
| 2 | Add the migration, the live check and the pgTAP test | W1 | c | packages/supabase/supabase/, tooling/schema-drift.ts | D1, D2, D3 | Each control passes | `bun run test:rls` | report |
| 3 | Record the rule, the model, the runbook and the proof | W2 | integrator | docs/, formal/, .astack/ | D1, D2, D3 | All gates pass | `bun run check:all` | report |

## How each step runs

Database tests run on an own local stack with the ports 55820 to 55829. The auth, storage and REST services start again after the change.

## Proof

- `bun run check:all && bun run build && bun run test:e2e:ui` passes on the session branch.

## Premises

- The role `postgres` owns the hosted database. Falsified if the deploy stops with the hint of the migration.
- No service of Supabase makes a temporary object with a role of its own. Falsified if one of them logs a refusal after the deploy.

## Risks

- If `postgres` does not own the hosted database, the deploy stops before the API and changes nothing. The owner of the project must then ask Supabase.

## Gates

- exhaust the design space. n/a. ADR 0058 lists the rejected shapes, and each choice is a two-way door.

## Unresolved questions

None.
