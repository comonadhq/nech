---
plan: page-beside-layout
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

# A chat opens in one wait and not in two

A page of the web app has a layout with the list of Channels, and the chat itself. Each of them reads its own frame from the API.
Today the chat asks for its frame only after the full frame of the layout arrives.
This plan is for the first part of issue `#119`. The owner gave a delegation grant for this programme.

## Goal

Goal. The chat asks for its frame at the same time as the layout, and each answer stays equal.
Decision. Can the chat start before the layout has its answer, when the layout can still refuse the page?
Done when. The first load of a Channel page waits one time for the API after the list of Workspaces (two times today).

## Scope

- In. The loader that the Channel page, the direct message page and the Workspace page share.
- In. The title of the browser tab, which was away for a moment. One line in the layout repairs it.
- Out. The pages, the navigation, the API and the database.
- Out. The number of trips to the database for each frame. Issue `#119` has it.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | tech | The page asks for its own frame beside the layout | One frame for both, which changes the layout and each page | two-way | delegated | ADR 0016 D4 |
| D2 | tech | A refusal of the layout wins and comes at once, as before | The answer of the page alone, which can show a chat below a layout that failed | two-way | delegated | ADR 0016 D4 |
| D3 | tech | The page and the layout share one list of Workspaces | One list for each, which adds a call to the API | two-way | delegated | ADR 0016 D4 |
| D4 | tech | The layout holds the title too, because the router of Next.js can drop its own title for some seconds | A longer wait in the test, which hides a gap that a person can see | two-way | delegated | ADR 0016 D4 |

## Domain and effects

```domain
context Communication
agg  PageFrame @ apps/app/src/lib/workspace-shell-model.ts: WorkspaceShellView
inv  PBL1 PageFrame: each person gets the same page, the same refusal and the same redirect as before
inv  PBL2 PageFrame: the page asks for its frame before the frame of the layout arrives
law  L1 PBL1 a refusal of the layout wins over each answer of the page   check: prop page-refusals
law  L2 PBL1 the page shows its own frame with the list of Workspaces   check: prop page-shows-own-frame
law  L3 PBL2 the page never waits for the layout before it asks   check: prop page-beside-layout
rung R4
```

## Sessions

### S1 One loader for three pages

State. now
Depends on. None.
Exit.
- `[criterion:PAGE-TOGETHER-01]` Given a person with a session, when they open a chat, then the chat and the layout ask for their frames together.
- `[criterion:PAGE-ANSWER-01]` Given each role, when they open a chat, then the page shows what it showed before.
- `[criterion:PAGE-TITLE-01]` Given an open page, when a refresh and a move to a different page meet, then the tab keeps its title.
- `[criterion:PAGE-REFUSAL-01]` Given a person with no access, when they open a chat, then the refusal or the redirect is as before.
Proof. `bun run check:all && bun run build && bun run test:e2e:ui`
Baseline. The Channel page opens in 1,080 ms with 7 ms for each trip to the database, and in 695 ms after the change.

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Fix the order and each answer in a test | W1 | d | apps/app/tests/page-beside-layout.test.ts | D1, D2 | `[control:page-beside-layout]` fails before the change, and the answers pass | `bun run test` | report |
| 2 | Ask for both frames together | W1 | d | apps/app/src/lib/workspace-shell.ts | D1, D2, D3 | Each control passes | `bun run test` | report |
| 3 | Keep the title of the tab | W1 | d | apps/app/src/app/, apps/app/e2e/page-title.spec.ts | D4 | `[control:page-title-stays]` fails before the change | `bun run test:e2e:ui` | report |
| 4 | Record the model and the proof | W2 | integrator | docs/plans/page-beside-layout.md, formal/, .astack/ | D1, D2, D3 | All gates pass | `bun run check:all` | report |

## How each step runs

A script builds the web app from before and after the change. It opens 247 pages in both and compares the status, the redirect, the cookies and the content.
It also compares the calls to the API. Browser tests use the ports 3720 to 3722.

## Proof

- `bun run check:all && bun run build && bun run test:e2e:ui` passes on the session branch.

## Premises

- A call to the API never throws in the web app. It gives a refusal. Falsified if `callApi` lets an error through.
- The browser reads the chat again after it opens. Falsified if the chat of the first load gets a time in which it counts as fresh.

## Risks

- The two frames can come from two moments, as before. Before, the chat was always the newer one. Now the list of Channels can be the newer one.
- For a Message that arrives between the two reads, the list can count it while the chat does not show it yet. The chat reads again when it opens in the browser, and then shows it.
- A person can get a private Channel between the two reads. The page can then say `Not found` beside a list that has the Channel. A new load repairs it. Before, this needed an access that came a little later.
- A person can lose a Channel between the two reads. They then see the chat of that moment, and the next read refuses it. The API checks the access at each read.
- The HTML of a page now has the same title two times. The browser uses the first one.
- A page that the layout refuses now costs one more read of a frame. The refusal does not wait for it.

## Gates

- exhaust the design space. n/a. Each choice is a two-way door.

## Unresolved questions

None.
