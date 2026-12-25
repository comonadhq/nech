---
plan: draw-once
tier: standard
status: active
home: repo
tracker: none
delegate: on
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S1]
reviewed: 2026-12-25
terms: [Channel, Message]
---

# A page keeps the lists and Messages that the server drew

The server draws a page before the browser runs any code. The browser then threw away each list and each chat, and drew it again.
A person can see this as a small jump, and a phone does the work of a chat two times. The owner gave a delegation grant for this programme.

## Goal

Goal. The browser keeps what the server drew, on the desktop and on a phone.
Decision. Which form of a scroll area and of a chat does the server draw?
Done when. A chat with 3 Messages puts 3 Messages into the page (6 today).

## Scope

- In. The two scroll parts of `packages/ui`, and the place of a chat beside its Thread. This is for a normal chat and for a talk of two AIs.
- In. An encoded address of a page gets the same headers as its plain form. This is a small change beside the decoder of #150.
- In. Three small changes of the API for large files. The plan `file-places.md` has the reasons.
- Out. A browser with no `ResizeObserver`. A browser test for it goes away, because such a browser cannot read the styles of the app.
- Out. The Thread itself. It has a different place on a phone, so a change of the width still draws it again.
- Out. The first scroll position of a long chat. The server draws the list from its oldest Message, and the browser then goes to the right place.
- Out. The list of a chat that a person opens from the sidebar. The browser draws it, and the server does not.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | tech | The server draws the scroll area of the UI SDK | A plain block for the server, which the browser must replace | two-way | delegated | ADR 0027 D1 |
| D2 | tech | The chat has one place for both widths, and only the Thread moves | One structure for each width, which draws the chat again | two-way | delegated | ADR 0027 D1 |

## Domain and effects

```domain
context Surface
agg  ScrollArea @ packages/ui/src/components/scroll-area.tsx: ScrollAreaProps
inv  DRW1 ScrollArea: the browser keeps each Message that the server drew
inv  DRW2 ScrollArea: the Thread stands beside the chat on the desktop and over it on a phone
law  L1 DRW1 the server draws all five parts of a scroll area   check: prop draw-once-parts
law  L2 DRW1 each Message comes into the page one time   check: prop draw-once
law  L3 DRW2 a link to a Thread opens it at the place of the width   check: prop draw-once-thread
law  L4 DRW2 a change of the width moves the Thread and keeps the chat   check: prop draw-once-width
rung R4
```

## Sessions

### S1 One drawing for each page

State. now
Depends on. None.
Exit.
- `[criterion:DRAW-ONCE-01]` Given a chat on the desktop or on a phone, when a person opens it, then each Message comes into the page one time.
- `[criterion:DRAW-ONCE-02]` Given a scroll area, when the server draws it, then it has all five parts that the browser needs.
- `[criterion:DRAW-ONCE-03]` Given a link to a Thread, when a person opens it, then the Thread stands beside the chat, or over it on a phone.
Proof. `bun run check:all && bun run build && bun run test:e2e:ui`
Baseline. 3 Messages come into the page 6 times.

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Count the drawings in a browser test | W1 | d | apps/app/e2e/draw-once.spec.ts | D1, D2 | `[control:draw-once]` fails | `bun run test:e2e:ui` | report |
| 2 | Draw the parts of the UI SDK on the server | W1 | d | packages/ui/src/components/ | D1 | `[control:draw-once-parts]` passes | `bun run test` | report |
| 3 | Give the chat one place | W1 | d | apps/app/src/components/workspace-shell-client.tsx, apps/app/src/components/oversight/oversight-conversation-client.tsx | D2 | `[control:draw-once]`, `[control:draw-once-thread]` and `[control:draw-once-width]` pass | `bun run test:e2e:ui` | report |
| 4 | Record the model and the proof | W2 | integrator | docs/plans/draw-once.md, formal/, .astack/ | D1, D2 | All gates pass | `bun run check:all` | report |

## Proof

- `bun run check:all && bun run build && bun run test:e2e:ui` passes on the session branch.

## Premises

- Each browser that can open the app has `ResizeObserver`. Safari has it since 13.1, and Next.js 16 needs Safari 16.4. Falsified if an older browser opens the app.

## Risks

- A page with no code shows a scroll area with no scrollbar. A person can still scroll it.

## Gates

- exhaust the design space. n/a. Both choices are two-way doors.

## Unresolved questions

None.
