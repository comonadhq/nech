---
plan: a-typed-text-comes-back
tier: standard
status: active
home: repo
tracker: none
delegate: on
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S1]
reviewed: 2026-12-27
terms: [Workspace, Conversation, Participant, Message, Thread]
---

# A typed text comes back after a load of the page

A phone ends the page of a tab in the background. A text that somebody typed in a chat was then gone.
Issue 229 has one course of this. The page now keeps a locked copy, and its key belongs to one session of one person.

## Goal

Goal. A person finds each typed text of a chat again after a load of the page.
Decision. Where does a typed text wait, and who can open it?
Done when. A load of the page keeps the texts of the chats, and no different person and no later session can open them.

## Scope

- In. The draft and the text of an unsent Message, in a Conversation and in a Thread.
- In. A sign-out, also when its answer gets lost, and a second account in the same browser.
- Out. An ended session. Its texts are lost, and the owner decides about it later.
- Out. Retry, the state and the files of an unsent Message. It comes back as a text only.
- Out. The page of a guest, a changed Message, the replies on Home and each other form.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | rule | The browser keeps the texts locked, and only the server can make the key again | A copy with no lock, and a copy on the server | two-way | user R1 | ADR 0043 D12 |
| D2 | rule | The key belongs to one session of one person, so a sign-out ends each copy by itself | A cookie with its own times, because a late answer then brings an old key back | two-way | delegated | ADR 0043 D12 |
| D3 | rule | An unsent Message comes back as a text with its first key | Retry with files and states, because it has many rare cases | two-way | delegated | ADR 0043 D12 |
| D4 | rule | A draft has the key of its Message from the first letter | A key at the press, because an old copy then sends the text a second time | two-way | delegated | ADR 0043 D12 |
| D5 | tech | The key uses the cookie secret that the app has, with a label of its own | A new setting, because somebody can forget it | two-way | delegated | ADR 0043 D12 |

## Domain and effects

```domain
context Surface
agg  KeptTexts @ apps/app/src/lib/chat-memory.ts: KeptText
inv  KPT1 KeptTexts: a page shows only the texts of its person
inv  KPT2 KeptTexts: no text from an earlier session opens
inv  KPT3 KeptTexts: one text arrives one time
inv  KPT4 KeptTexts: a kept text stays until its person sends or deletes it
law  L1 KPT1 a different person opens nothing   check: prop text-back-one-person
law  L2 KPT2 a new session has a different key   check: prop text-key-session
law  L3 KPT3 an old copy sends the first key again   check: prop text-back-one-message
law  L4 KPT4 an early text and an older one both stay   check: prop text-back-early
rung R4
```

## Sessions

### S1 The typed texts of a chat

State. now
Depends on. None.
Exit.
- `[criterion:KEPT-TEXT-01]` Given a typed text in a chat or in a thread, when the page loads again, then the text stands in its field.
- `[criterion:KEPT-TEXT-02]` Given a text of one person, when a different person signs in, then it never opens and goes away.
- `[criterion:KEPT-TEXT-03]` Given a message that arrived, when an old copy of its text comes back and goes out, then the chat has it one time.
- `[criterion:KEPT-TEXT-04]` Given an unsent message, when the page loads again, then its text comes back, and the page says when it perhaps arrived.
- `[criterion:KEPT-TEXT-05]` Given a sign-out, when its answer gets lost or a second tab is open, then no text from before opens in the next session.
- `[criterion:KEPT-TEXT-06]` Given a text that a person types before the page is ready, when an older text comes back, then both stay.
- `[criterion:KEPT-TEXT-07]` Given the storage of the browser, when somebody reads it, then it has locked texts, no password and no secret.
Proof. `bun run check:all && bun run build && bun run test:e2e:ui`
Baseline. On `main`, 0 of 2 typed texts of a chat with an open thread come back after a load.

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | The server gives the first HTML the key of its session | W1 | d | apps/app/src/lib/text-key.ts, apps/app/src/components/signed-in-person.tsx | D2, D5 | `[control:text-key-session]` passes | `bun run test` | report |
| 2 | The page locks the texts and opens them again | W1 | d | apps/app/src/lib/kept-texts.ts, apps/app/src/lib/text-keeper.ts, apps/app/src/lib/chat-memory.ts | D1, D3, D4 | `[control:text-back-one-person]` passes | `bun run test` | report |
| 3 | The field shows an older text and the name of a missing file | W1 | d | apps/app/src/components/shell/field-notes.tsx, apps/app/src/lib/chosen-files.ts | D3 | `[control:kept-early]` passes | `bun run test:e2e:ui` | report |
| 4 | Record the model, the decision and the proof | W2 | integrator | docs/, formal/, .astack/ | D1, D2, D3, D4, D5 | All gates pass | `bun run check:all` | report |

## Proof

- `bun run check:all && bun run build && bun run test:e2e:ui` passes on the session branch.

## Premises

- A browser keeps the session storage of a tab when it ends only the page. Falsified if `kept-back` fails after an upgrade of a browser. A real iPhone is not tested yet.
- The claim `session_id` of a token stays after a refresh. Falsified if a text goes away while its person stays signed in.

## Risks

- A text of one person opens for a different one. Two tabs with two persons run in Chromium, WebKit and Firefox against this.
- The setting `NECH_OAUTH_COOKIE_SECRET` is absent on a server. The app then keeps no text, and `/api/ready` says so.

## Gates

- exhaust the design space. n/a. A first form with a cookie and a route was built and measured, and this form replaced it.

## Unresolved questions

None.
