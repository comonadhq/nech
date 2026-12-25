---
plan: lists-beside-frame
tier: standard
status: active
home: repo
tracker: none
delegate: on
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S1]
reviewed: 2026-12-25
terms: [Workspace, Participant, Agent Owner, Conversation]
---

# The sidebar does not wait for its frame before it reads its lists

The layout of a Workspace reads its frame first. Then it reads the agents and the oversight list for the sidebar.
Both lists need only the Workspace, and the layout knows it before the frame.
This plan is for the third part of issue `#119`. The owner gave a delegation grant for this programme.

## Goal

Goal. The two lists start together with the frame, and the sidebar shows the same content.
Decision. Can the lists start before the API says yes to the frame?
Done when. No read of the layout starts after the answer to its frame (two reads today).

## Scope

- In. The loader of the layout in `apps/app/src/lib/workspace-shell.ts`.
- Out. The number of the reads, the API, the database, the pages and the look of the sidebar.
- Out. The two calls to the Auth server. They have their own plan.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | tech | Start both lists beside the frame | Put the lists into the frame, which changes the API | two-way | delegated | ADR 0016 D4 |
| D2 | tech | A refusal of the frame comes at once and drops the lists | Wait for all answers, which makes a refusal slower | two-way | delegated | ADR 0016 D4 |

## Domain and effects

```domain
context Communication
agg  SidebarLists @ apps/app/src/components/workspace-chrome.tsx: InitialOversightSidebarData
inv  LBF1 SidebarLists: each person sees the same sidebar and the same refusal as before
inv  LBF2 SidebarLists: no list waits for the frame
law  L1 LBF1 the lists show only an active agent of this person   check: prop lists-same-content
law  L2 LBF1 a refusal of the frame waits for no list   check: prop lists-refusal-at-once
law  L3 LBF2 both lists start before the frame arrives   check: prop lists-beside-frame
rung R4
```

## Sessions

### S1 One loader

State. now
Depends on. None.
Exit.
- `[criterion:LISTS-TOGETHER-01]` Given a person with a session, when they open a page, then the two lists start before the frame arrives.
- `[criterion:LISTS-SAME-01]` Given each kind of agent and a list that fails, then the sidebar shows what it showed before.
- `[criterion:LISTS-REFUSAL-01]` Given a refusal, when a list is slow, then the refusal comes at once.
Proof. `bun run check:all && bun run build && bun run test:e2e:ui`
Baseline. A Channel page takes 563 ms with 7 ms for each trip to the database, and 474 ms after the change.

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Fix the order and the content in a test | W1 | d | apps/app/tests/lists-beside-frame.test.ts | D1, D2 | `[control:lists-beside-frame]` fails before the change, and the content passes | `bun run test` | report |
| 2 | Start the lists beside the frame | W1 | d | apps/app/src/lib/workspace-shell.ts | D1, D2 | Each control passes | `bun run test` | report |
| 3 | Record the model and the proof | W2 | integrator | docs/plans/lists-beside-frame.md, formal/, .astack/ | D1, D2 | All gates pass | `bun run check:all` | report |

## How each step runs

A script opens 247 pages in the version before and after the change. It compares the status, the redirect, the content and the calls.
A second script opens one page in pairs, one time with each version, and compares the time in each pair.

## Proof

- `bun run check:all && bun run build && bun run test:e2e:ui` passes on the session branch.

## Premises

- A read of the two lists writes nothing. Falsified if the oversight list writes an Audit Event.
- A call to the API never throws in the web app. Falsified if `callApi` lets an error through.

## Risks

- One page now sends four reads to the API at the same time, and two before. The number of reads stays the same.
- One machine of the API has 10 connections to the database. With 20 pages at the same time, the reads wait for a connection in both versions. The median then falls from 1,741 to 1,057 ms, and with 50 pages from 7,450 to 3,099 ms.
- With no delay to the database, one page alone saves no time, because the reads share one process.
- When the API refuses the frame, the web app asked for the two lists for nothing. The person sees no difference.
- The lists and the frame can come from two moments, as before. The live events bring both to the same state.

## Gates

- exhaust the design space. n/a. Each choice is a two-way door.

## Unresolved questions

None.
