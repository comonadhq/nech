---
plan: chat-head
tier: standard
status: active
home: repo
tracker: none
delegate: on
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S1]
reviewed: 2026-12-26
terms: [Conversation, Message, Thread, Channel, Participant]
---

# A chat has one bar, and the back button closes the layer on top

On a phone, the frame and the chat had two bars. The first Message started at 188 px of 844.
A large picture or a Thread covers the chat there. The back button then left the chat and did not close the layer.

## Goal

Goal. A person sees the Messages first, and still knows who reads along.
Decision. Which facts and controls of a chat stand in the bar, and which stand in the menu?
Done when. The head needs 93 px on a phone and 81 px on a desktop, and one press on back closes one layer.

## Scope

- In. The bar and the tabs of a chat, and the bar of the frame on a phone.
- In. The back button above a picture and above a Thread.
- In. The person of an AI in a direct message, also before the first Message. The people directory has this fact.
- Out. The bar of Home and of the other pages. They can use `FramePageBar` later.
- Out. The words of an empty chat, the page Channel Audit, and the head of a Thread, which takes 215 px on a phone on its side.
- Out, an idea for later. The browser saves its time zone in a cookie. The server then draws the line between two days at the right place at once.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | tech | The page brings the bar, and CSS hides the bar of the frame | A state in the frame, which shows two bars at the first paint | two-way | delegated | ADR 0037 D4 |
| D2 | rule | The name gets the space first, and the number of guests is always there | One scroll strip for all facts, which cuts a number in the middle | two-way | delegated | ADR 0037 D4 |
| D3 | tech | The address has the open Thread and the open picture, and each is one step of the history | A mark in the state of the history, which Next.js writes again at each refresh | two-way | delegated | ADR 0043 D10 |
| D4 | rule | The button "+ New thread" goes away | A second way to the same field | two-way | delegated | ADR 0037 D4 |

## Domain and effects

```domain
context Surface
agg  ConversationHead @ apps/app/src/lib/conversation-head.ts: MemberFacts
inv  HEAD1 ConversationHead: the person always sees that a guest reads along
inv  HEAD2 ConversationHead: the first Message starts near the top
inv  HEAD3 ConversationHead: one press on back closes one layer and never leaves the chat above a layer
law  L1 HEAD1 each group of members has its number and its word   check: prop chat-head-counts
law  L2 HEAD2 the head needs 93 px on a phone and 81 px on a desktop   check: prop chat-head-e2e-space
law  L3 HEAD3 back closes the picture, then the Thread, and then leaves the chat   check: prop files-picture-back
rung R4
```

## Sessions

### S1 One bar, one row of tabs and one step for each layer

State. now
Depends on. None.
Exit.
- `[criterion:HEAD-SPACE-01]` Given a chat on a phone, then there is one bar. The head needs 93 px at most, and each control has 44 px.
- `[criterion:HEAD-WHO-01]` Given a chat with a long name and a guest, then the number of guests shows. The menu has the rest in words.
- `[criterion:HEAD-MENU-01]` Given a dialog that the menu opened, when it closes, then the focus is on the menu button again.
- `[criterion:HEAD-BACK-01]` Given a picture above a Thread on a phone, when the person presses back, then only the picture closes.
Proof. `bun run check:all && bun run build && bun run test:e2e:ui`
Baseline. The head needs 188 px on a phone. The back button leaves the chat above a picture.

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Give the shared bar, the icon button and the tabs what a chat needs | W1 | d | packages/ui/src/components/ | D2 | `[control:page-bar-title-first]` passes | `bun test ./packages/ui/tests` | report |
| 2 | Build the bar, the menu and the tabs of a chat | W2 | d | apps/app/src/components/shell/, apps/app/src/lib/ | D1, D2, D4 | `[control:chat-head-e2e-long-name]` passes | `bun run test:e2e:ui` | report |
| 3 | Put the open picture and the open Thread into the address | W3 | d | apps/app/src/components/use-address-entry.ts, apps/app/src/components/files/ | D3 | `[control:files-picture-back]` passes | `bun run test:e2e:ui` | report |
| 4 | Record the decisions, the model and the proof | W4 | integrator | docs/, formal/, .astack/ | D1, D2, D3, D4 | All gates pass | `bun run check:all` | report |

## How each step runs

The new browser tests run in Chromium and in WebKit, because a phone from Apple uses WebKit.
Two independent readers test the page as people. One uses a small phone, and one uses only the keyboard and reads the names for a screen reader.
A third reader tries to refute each finding before a repair starts.

**What found the two worst faults.** The first readers tested presses, sizes and names, and they found 19 points. They did not find the lost text and the page that stopped.
A later reader tested each step of the history after a reload, a link and a second load, and found both. This question now stands in the skill for pages, for each page with layers.

## Proof

- `bun run check:all && bun run build && bun run test:e2e:ui` passes on the session branch.

## Premises

- A browser runs `:has` in CSS. Falsified if a person uses a browser from before 2024, who then sees two bars.
- Next.js keeps the address at a refresh. Falsified if a sent reply closes the Thread.

## Risks

- An older browser has no `navigation`. After a reload with an open layer, or a link above an open Thread, the button Close then leaves one step that does nothing.
- After a new name of the chat, the button Close of the open Thread can leave one step that does nothing.
- The quick switcher needs one press more on a phone, because it stands in the drawer.

## Gates

- exhaust the design space. n/a. Each choice is a two-way door.

## Unresolved questions

None.
