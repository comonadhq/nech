---
plan: one-page-refresh
tier: standard
status: active
home: repo
tracker: none
delegate: on
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S1]
reviewed: 2026-12-26
terms: [Workspace, Conversation, Channel, Message, Thread]
---

# The page loads its data one time after the other

Somebody adds two members to a chat, and a text that a different person types there goes away.
Two loads of the page data ran at the same time, and the browser then loaded the complete page.
The owner gave a delegation grant for this programme.

## Goal

Goal. A typed text stays when the members of the chat change.
Decision. Which part of the app asks the router for new page data, and when?
Done when. The browser test holds the first load, changes the members two times, and the typed text and its field stay the same.

## Scope

- In. Each place of the app that asks the router for new page data.
- In. One place opens the sign-in form after a sign-out, and the chat sends nothing more.
- Out. A load that fails. The browser then loads the complete page, and issue 229 has this course.
- Out. A typed text that stays after a load of the complete page (`ADR 0043` D8).

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | tech | One part of the app asks the router, and all others ask this part | A longer wait before each load, because a slow answer is longer | two-way | delegated | ADR 0043 D11 |
| D2 | tech | A wish during a load becomes one more load after it | Forget the wish, because the page then shows old data | two-way | delegated | ADR 0043 D11 |

## Domain and effects

```domain
context Surface
agg  PageRefresh @ apps/app/src/components/chrome/page-refresh.tsx: PageRefresh
inv  OPR1 PageRefresh: a typed text stays when the page data loads again
inv  OPR2 PageRefresh: the page shows the last change when no load runs
law  L1 OPR2 three wishes at the same time give one load and one more after it   check: prop page-refresh-one
law  L2 OPR1 no other place asks the router   check: prop page-refresh-callers
rung R4
```

## Sessions

### S1 One load after the other

State. now
Depends on. None.
Exit.
- `[criterion:PAGE-REFRESH-01]` Given a typed text, when somebody changes the members two times, then the text and its field stay.
- `[criterion:PAGE-REFRESH-02]` Given a wish during a load, when the load ends, then one more load brings the newest data.
- `[criterion:PAGE-REFRESH-03]` Given a chat with a new Message, when the person signs out, then the sign-in form opens one time.
Proof. `bun run check:all && bun run build && bun run test:e2e:ui`
Baseline. The test `page-refresh-text` passes 0 of 3 times before the change.

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Write the browser test and see it fail | W1 | d | apps/app/e2e/page-refresh.spec.ts | D1 | `[control:page-refresh-text]` fails | `bun run test:e2e:ui` | report |
| 2 | One part asks the router | W1 | d | apps/app/src/components/chrome/page-refresh.tsx | D1, D2 | `[control:page-refresh-one]` passes | `bun test ./apps/app/tests/page-refresh.test.tsx` | report |
| 3 | Record the model, the decision and the proof | W2 | integrator | docs/, formal/, .astack/ | D1, D2 | All gates pass | `bun run check:all` | report |

## Proof

- `bun run check:all && bun run build && bun run test:e2e:ui` passes on the session branch.

## Premises

- Next.js 16.5 loads the complete page when a second load of the page data starts before the first one ends. Falsified if `page-refresh-text` passes with two loads at the same time after an upgrade.

## Risks

- A load that never ends holds each later one. The router ends its request with an error, and the browser then loads the complete page.

## Gates

- exhaust the design space. n/a. One small part with one rule, and the way back is to remove it.

## Unresolved questions

None.
