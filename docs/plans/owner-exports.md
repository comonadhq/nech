---
plan: owner-exports
tier: standard
status: active
home: repo
tracker: none
delegate: on
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S1]
reviewed: 2026-12-24
terms: [Workspace, Workspace Export, Participant, Conversation, Audit Event, Retention Window]
---

# Only a Workspace owner exports a Workspace

A Workspace Export holds the private Conversations of each person.
This plan implements the first rule of issue `#100`. The owner approved the rule.

## Goal

Goal. Only a person with the role `owner` makes, lists and downloads an export of the Workspace.
Decision. Can the function that guards Workspace Deletion guard the three export functions too?
Done when. An admin gets 403 from the 4 export doors (1 today), and the other tabs of Activity continue to work for an admin.

## Scope

- In. The three export functions, the text of the refusal, and the tab Exports on the Activity page.
- In. The roles in the API document of each door that only an owner can use.
- Out. Audit Events, Retention Windows and the redaction of a Message. An admin keeps them.
- Out. The export of a Handoff, which has only the content of that Handoff.
- Out. The other rules of issue `#100`. A second PR handles them.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | goal | Only a person with the role `owner` makes, lists and downloads an export | An export for an admin without private Conversations | two-way | user R1 | ADR 0047 D1 |
| D2 | rule | When a Workspace has more than one owner, each of them has the right, and downloads only an own export | One named owner, which stops the export when that person is absent | two-way | user R1 | ADR 0047 D1 |
| D3 | tech | Use `private.is_workspace_owner`, which guards Workspace Deletion | A new function with the same rule | two-way | delegated | ADR 0047 D1 |
| D4 | tech | Keep the outcome `forbidden` and change only its text | A new outcome, which the API of the last release answers with 503 during the deploy | two-way | delegated | ADR 0047 D1 |
| D5 | decision | Show the tab Exports to an admin, with the text about who can export | A hidden tab, which does not say who to ask | two-way | delegated | ADR 0047 D2 |

## Domain and effects

```domain
context Communication
agg  WorkspaceExport @ packages/contracts/src/contracts.generated.ts: GetWorkspaceExportResponseDto
inv  OWX1 WorkspaceExport: only a person with the role owner makes, lists or downloads an export
inv  OWX2 WorkspaceExport: each owner makes and lists an export, and downloads the own export
inv  OWX3 WorkspaceExport: a refusal stores nothing
law  L1 OWX1 an admin and a member get a refusal from each export door   check: prop export-owner-only
law  L2 OWX2 each of two owners gets an answer from the create and list doors   check: prop export-owner-only
law  L3 OWX3 the number of stored exports is equal before and after the refusals   check: prop export-owner-only
rung R4
```

## Sessions

### S1 Three functions and one page follow the owner role

State. now
Depends on. None.
Exit.
- `[criterion:EXPORT-OWNER-01]` Given two owners, an admin and a member, when each uses the 4 export doors, then only an owner gets no 403.
- `[criterion:EXPORT-ADMIN-01]` Given an admin, when they open Activity, then 3 tabs work as before and the tab Exports says who can export.
- `[criterion:EXPORT-OPEN-01]` Given an owner, when the list of exports fails, then the page stays open and says that the list is not available.
Proof. `bun run check:all && bun run build && bun run test:e2e:ui`
Baseline. An admin gets 201 from the door that makes an export.

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Record the rule and the plan | W1 | integrator | docs/adr/, docs/plans/owner-exports.md | D1, D2 | The ADR check passes | `astack check adr --base origin/main` | report |
| 2 | Ask for the owner role in the three export functions | W1 | c | packages/supabase/supabase/, packages/runtime/src/rls.ts, apps/api/ | D1, D3, D4 | `[control:export-owner-only]` fails before the fix | `bun run test:rls` | report |
| 3 | Load the exports only for an owner, and tell an admin who can export | W1 | d | apps/app/src/components/activity/, apps/app/e2e/ | D5 | `[control:export-admin-page]` fails before the fix | `bun run test:e2e:ui` | report |
| 4 | Record the proof, the model and the product text | W2 | integrator | formal/, .astack/, docs/product/ | D1 | All gates pass | `bun run check:all` | report |

## How each step runs

Database tests run on an own local stack with the ports 55720 to 55729. Browser tests use the ports 3720 to 3722.
Independent reviewers read the final diff. One looks for a way around the rule, and one looks for an owner who lost a right.

## Proof

- `bun run check:all && bun run build && bun run test:e2e:ui` passes on the session branch.

## Premises

- Only a signed-in person calls the three functions. Falsified if a worker, a task or a script calls one of them.
- Each Workspace has an owner. Falsified if a function removes the role from the last owner.

## Risks

- The database gets the rule some minutes before the web app. In that time, the Activity page of an admin shows that it is not available.
- The migration replaces three functions in full. A test compares the schema file with the migration.

## Gates

- exhaust the design space. n/a. ADR 0047 lists three rejected shapes, and each choice is a two-way door.

## Unresolved questions

None.
