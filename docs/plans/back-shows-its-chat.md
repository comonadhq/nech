---
plan: back-shows-its-chat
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

# Back always shows the chat that the address names

A person opens a chat from the sidebar, changes their mind and goes back at once.
The page then shows the chat of the address, and a text that they write goes there.
The owner gave a delegation grant for this programme.

## Goal

Goal. A step back shows the chat that the address names, also while a different chat still loads.
Decision. When does the router keep its present page after a step back?
Done when. The browser test holds the data of the next chat, goes back and sends a text. The text stands in the chat of the address.

## Scope

- In. The chats of a Workspace, which are the Channels and the direct chats.
- Out. Home and the Knowledge page. A later change has them.
- Out. The guest page, because it has one chat.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | tech | The app knows the page of the router after a write of its address or a step of the history | The last address or the press on a link, because the router can change its page before or after both | two-way | delegated | ADR 0043 D10 |
| D2 | tech | A press on a link makes the page unknown, and a step to an unknown page keeps its copy | A guess from the pressed link | two-way | delegated | ADR 0043 D10 |
| D3 | tech | The code starts before the router, for each page of the app | A hook in the page of the chat, because it starts after a step to this page | two-way | delegated | ADR 0043 D10 |

## Domain and effects

```domain
context Surface
agg  RouterPage @ apps/app/src/lib/one-page-for-its-steps.ts: RouterPage
inv  BSI1 RouterPage: a step back shows the chat that the address names
inv  BSI2 RouterPage: the known page is the page of the router, or it is unknown
law  L1 BSI1 a step back while a chat loads stays in the chat of the address   check: prop router-tree-next-chat
law  L2 BSI2 after an own step or a redirect in the meantime, the page is known with the next write   check: prop router-tree-unknown
law  L3 BSI1 a step inside one chat keeps the page of the router   check: prop router-tree-same-chat
rung R4
```

## Sessions

### S1 Back shows the chat of the address

State. now
Depends on. None.
Exit.
- `[criterion:BACK-CHAT-01]` Given a chat that still loads, when the person goes back and writes, then the text stands in the chat of the address.
- `[criterion:BACK-CHAT-02]` Given a Thread that opens while a chat loads, when the person goes two steps back, then the page shows the older chat.
- `[criterion:BACK-CHAT-04]` Given a chat with a route that is new to the router, when the person goes back, then the page shows the older chat.
- `[criterion:BACK-CHAT-03]` Given a reload inside a chat, when the person goes back, then each step closes one layer.
Proof. `bun run check:all && bun run build && bun run test:e2e:ui`
Baseline. The app learns the page of the router 0 times before the address changes.

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Write the browser tests and see them fail | W1 | d | apps/app/e2e/open-item-history.spec.ts | D1, D2 | `[control:chat-link-back]` fails | `bun run test:e2e:ui` | report |
| 2 | Follow the page of the router | W1 | d | apps/app/src/lib/one-page-for-its-steps.ts, apps/app/src/instrumentation-client.ts | D1, D2, D3 | `[control:router-tree-unknown]` passes | `bun test ./apps/app/tests/one-page-for-its-steps.test.ts` | report |
| 3 | Record the model, the decision and the proof | W2 | integrator | docs/, formal/, .astack/ | D1 | All gates pass | `bun run check:all` | report |

## Proof

- `bun run check:all && bun run build && bun run test:e2e:ui` passes on the session branch.

## Premises

- Next.js calls `onRouterTransitionStart` before the router changes its page. Falsified if `chat-link-back` or `chat-new-route-back` fails after an upgrade.
- Each step of the app itself writes the address through the history of the browser. Falsified if `chat-own-step-back` fails.

## Risks

- An unknown page keeps the copy of the step. After a refresh, such a copy can make the router wait (`ADR 0043` D10). The page is unknown only until the next write, so this needs a step back in that short time.

## Gates

- exhaust the design space. n/a. ADR 0043 names the open repair in Next.js, and this change waits for it.

## Unresolved questions

None.
