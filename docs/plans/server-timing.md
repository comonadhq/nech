---
plan: server-timing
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

# The live app shows where the time of a page frame goes

A page frame takes about 712 ms in production, without the network of the reader. The trips to the database explain about 80 ms of it.
Nobody sees the rest today. The logs of the API and of the web app hold no time for a request.
This plan is for issue `#119`. The owner gave a delegation grant for this programme.

## Goal

Goal. A signed-in person can read the time of each part of a page frame in the live app.
Decision. Which part of the 712 ms gets the next repair?
Done when. One read of the shell route shows its 5 steps and the 3 numbers of each API call (0 today).

## Scope

- In. The header `Server-Timing` of the shell route, and of the two API reads behind it.
- Out. A repair of a slow part. The numbers decide it.
- Out. Other routes, a log and a dashboard.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | tech | A header in the answer that the person already gets | A log for each request, which only an operator can read | two-way | delegated | ADR 0003 D2 |
| D2 | rule | Only an answer 200 for a person has the header, with fixed names and numbers | A header for each caller, which shows an AI or a guest how the server works | two-way | delegated | ADR 0003 D2 |
| D3 | tech | The present wrapper of the database client reports the start and the end of a statement | A second wrapper around each statement | two-way | delegated | ADR 0057 D4 |

## Domain and effects

```domain
context Surface
agg  FrameTime @ apps/app/src/lib/server-timing.ts: ServerTiming
inv  STI1 FrameTime: an AI, a guest and a refusal get no time
inv  STI2 FrameTime: a read counts only its own statements
inv  STI3 FrameTime: the header has only known names and numbers
law  L1 STI1 the API sends the time only to a person with an answer   check: prop api-timing-nobody-else
law  L2 STI2 reads at the same time do not count the statements of each other   check: prop api-timing-own-statements
law  L3 STI3 a text that is no time does not reach the person   check: prop web-timing-only-numbers
rung R4
```

## Sessions

### S1 One header with the parts

State. now
Depends on. None.
Exit.
- `[criterion:TIMING-PARTS-01]` Given a signed-in person, when they read the shell of a Workspace, then the answer names the time of each step.
- `[criterion:TIMING-PERSON-01]` Given an AI, a refusal or a different read, then the answer has no time.
- `[criterion:TIMING-OWN-01]` Given reads at the same time, then each one counts only its own statements.
- `[criterion:TIMING-NUMBERS-01]` Given a wrong text in a header of the API or of the caller, then it does not reach the answer.
Proof. `bun run check:all && bun run build && bun run test:e2e:ui`
Baseline. The shell route shows 0 of its 5 steps.

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Fix the header in tests | W1 | d | apps/api/tests/server-timing.test.ts, apps/app/tests/shell-server-timing.test.ts | D1, D2 | Each control fails without the header | `bun run test` | report |
| 2 | Send the numbers of the API | W1 | d | apps/api/src/, packages/db/src/ | D2, D3 | `[control:api-timing-own-statements]` passes | `bun run test:rls` | report |
| 3 | Send the steps of the web app | W1 | d | apps/app/src/ | D1, D2 | `[control:web-timing-parts]` passes | `bun run test` | report |
| 4 | Record the model and the proof | W2 | integrator | docs/plans/server-timing.md, formal/, .astack/ | D1, D2, D3 | All gates pass | `bun run check:all` | report |

## How each step runs

A script starts the API and the built web app with a real local Auth server. It signs in, reads the shell 50 times and prints each part.
It also sends a time of the proxy as a person. The answer must hold the time of the real proxy.
Two independent reviewers look for a leak and for a fault in the path of each statement.

## Proof

- `bun run check:all && bun run build && bun run test:e2e:ui` passes on the session branch.

## Premises

- The proxy and the route use the same clock. Falsified if `start` is 0 in most reads of the live app.
- Vercel and Fly.io do not remove the header. Falsified if the live answer has no `shell-total`.

## Risks

- `processor` counts the full API process. With more requests at the same time, it holds their work too. So a person can see how busy the API is, as they can from its answer time today.
- `database` does not hold the start and the commit of a transaction.
- The first statement of each call runs outside a transaction. When no connection is free, `database` holds its wait too.
- With the known parameter types off, the header has no `database`.
- The web app and the API go live some minutes apart. In that time, the header has fewer parts.

## Gates

- exhaust the design space. n/a. Each choice is a two-way door.

## Unresolved questions

None.
