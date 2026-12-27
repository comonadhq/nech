---
plan: a-lost-page-says-so
tier: standard
status: active
home: repo
tracker: none
delegate: on
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S1]
reviewed: 2026-12-27
terms: [Workspace, Conversation, Channel, Message, Thread]
---

# A page that did not load completely says so

A page needs all its scripts to start. When one of them gets lost, the page looks complete, but no button works.
Issue 247 has the course. The owner gave a delegation grant for this programme.

## Goal

Goal. A person with a page that does not start knows it, and gets out of it with one press.
Decision. What does a person see when the scripts of a page do not come?
Done when. A lost script and a script that hangs each show one line with a button.

## Scope

- In. Each page of the app, also the sign-in, the page of a guest and the page of an upload link.
- In. A script that gets lost, and a script that hangs after a held press.
- In. The first sentence of an empty chat. The pictures of the new line showed that it spoke about the machine.
- Out. A script of a later part that gets lost after the start of the page.
- Out. A second try of the page by itself, because a typed text would go away with no question.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | tech | A small script at the top of each page shows the line, with its own style | A part of the app, because no code of the app runs on such a page | two-way | delegated | ADR 0043 D8 |
| D2 | rule | The person decides about the new load | A new load by the page itself, because it removes a typed text | two-way | delegated | ADR 0043 D8 |

## Domain and effects

```domain
context Surface
agg  LostPage @ apps/app/src/lib/lost-page.ts: LostPage
inv  LPS1 LostPage: a page that is live shows no such line
inv  LPS2 LostPage: a page that lost a script, or that holds a press for 10 seconds, shows the line
law  L1 LPS1 a late start of the page removes the line   check: prop lost-page-hangs
law  L2 LPS2 a lost script shows the line   check: prop lost-page-script
rung R4
```

## Sessions

### S1 One line and one button

State. now
Depends on. None.
Exit.
- `[criterion:LOST-PAGE-01]` Given a lost script, when the page has loaded and does not start, then one line says so and offers a new load.
- `[criterion:LOST-PAGE-02]` Given a held press, when the page does not start in 10 seconds, then the same line shows.
- `[criterion:LOST-PAGE-03]` Given a page that starts, when it is live, then it shows no such line.
- `[criterion:LOST-PAGE-04]` Given an empty chat, when a person opens it, then it says who can read the first message.
Proof. `bun run check:all && bun run build && bun run test:e2e:ui`
Baseline. On `main`, 0 of 2 pages with a missing script say something.

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | The script and the sign that the page is live | W1 | d | apps/app/src/lib/lost-page.ts, apps/app/src/app/layout.tsx, apps/app/src/components/providers.tsx | D1, D2 | `[control:lost-page-script]` passes | `bun run test:e2e:ui` | report |
| 2 | Record the model, the decision and the proof | W2 | integrator | docs/, formal/, .astack/ | D1, D2 | All gates pass | `bun run check:all` | report |

## Proof

- `bun run check:all && bun run build && bun run test:e2e:ui` passes on the session branch.

## Premises

- A browser sends the event `error` to the element of a lost script. Falsified if `lost-page-script` fails after an upgrade of the browser.

## Risks

- A slow phone can need more than 2 seconds after the load event before the page starts. The line then shows only when a script got lost, and it goes away when the page starts.

## Gates

- exhaust the design space. n/a. One small script, and the way back is to remove it.

## Unresolved questions

None.
