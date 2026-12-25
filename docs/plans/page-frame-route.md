---
plan: page-frame-route
tier: standard
status: active
home: repo
tracker: none
delegate: on
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S1]
reviewed: 2026-12-25
terms: [Workspace, Participant, Channel, Conversation, Message]
---

# The frame of a page follows a live event fast

The frame of a page holds the Channels, the people, the numbers and the rights of the person. The page reads it again after each live event.
This plan is for issue `#118`. The owner gave a delegation grant for this programme.

## Goal

Goal. One call of the route `/api/workspaces/<slug>/shell` makes 2 calls to the API, and its answer stays equal byte for byte.
Decision. Can the route skip the frame of the layout, when it uses only the Workspace and the memberships of that frame?
Done when. One call makes 2 calls to the API (5 today) and 50 trips to the database or fewer (117 today).

## Scope

- In. The route that gives the frame as JSON, and the loader behind it.
- Out. The first load of a page. The layout needs the full frame there, and issue `#119` has it.
- Out. The API, the database, the layout and the pages.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | tech | The route finds the Workspace of the person and then reads one frame | A cache for the frame, which can show old numbers after a live event | two-way | delegated | ADR 0016 D4 |
| D2 | tech | The three pages keep the lookup that they share with the layout | One loader for the pages and the route, which adds a call at the first load | two-way | delegated | ADR 0016 D4 |

## Domain and effects

```domain
context Communication
agg  PageFrame @ apps/app/src/lib/workspace-shell-model.ts: WorkspaceShellView
inv  PFR1 PageFrame: each person gets the same answer as before
inv  PFR2 PageFrame: one read of the frame makes two calls to the API
law  L1 PFR1 the answer is the answer of the API with the list of Workspaces   check: prop shell-route-answer
law  L2 PFR1 each refusal keeps its status and its text   check: prop shell-route-refusals
law  L3 PFR2 the calls are the list of Workspaces and one frame   check: prop shell-route-calls
rung R4
```

## Sessions

### S1 One route and its loader

State. now
Depends on. None.
Exit.
- `[criterion:FRAME-CALLS-01]` Given a person with a session, when the page reads its frame again, then the web app makes 2 calls to the API.
- `[criterion:FRAME-ANSWER-01]` Given each role and a person in two Workspaces, when they read the frame, then the answer is as before.
- `[criterion:FRAME-REFUSAL-01]` Given a person with no access, when they read the frame, then the status and the text are as before.
Proof. `bun run check:all && bun run build && bun run test:e2e:ui`
Baseline. One call of the route makes 5 calls to the API and 117 trips to the database.

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Count the calls and fix each answer in a test | W1 | d | apps/app/tests/workspace-shell-route.test.ts | D1 | `[control:shell-route-calls]` fails before the change, and the answers pass | `bun run test` | report |
| 2 | Give the route its own short way | W1 | d | apps/app/src/lib/ | D1, D2 | Each control passes | `bun run test` | report |
| 3 | Record the model and the proof | W2 | integrator | docs/plans/page-frame-route.md, formal/, .astack/ | D1, D2 | All gates pass | `bun run check:all` | report |

## How each step runs

A script builds the web app from before and after the change. It compares each answer of both on one local database.
Browser tests use the ports 3720 to 3722. An independent reviewer looks only for a person who gets a different answer than before.

## Proof

- `bun run check:all && bun run build && bun run test:e2e:ui` passes on the session branch.

## Premises

- The answer of the route uses only the Workspace and the memberships of the frame of the layout. Falsified if a different field of it reaches the answer.
- The calls that fall away write nothing. Falsified if the list of oversight writes an Audit Event.

## Risks

- When the API refuses each frame, a broken Channel address now gives 404 in place of 401 or 503. No such Channel can exist, and the app never sends one.

## Gates

- exhaust the design space. n/a. Each choice is a two-way door.

## Unresolved questions

None.
