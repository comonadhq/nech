---
plan: a-used-key-asks-again
tier: standard
status: active
home: repo
tracker: none
delegate: on
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S1]
reviewed: 2026-12-27
terms: [Conversation, Participant, Message, Thread]
---

# A text whose key was used asks again after a load

The server can know the key of a Message with an earlier text. The card then warns, and only Retry sends the new form.
The copy had the new key too early. After a load no line warned, and Send made a second Message.

## Goal

Goal. A person decides about a second form of a Message, also after a load of the page.
Decision. When does a Message get its next key?
Done when. A load after a used key leads to the same question, and a second Enter sends nothing.

## Scope

- In. The key of a Message that did not go out, in the memory and in the copy.
- In. A quick second Enter after a button that moves the focus into the field.
- Out. The button that removes a chosen file from the field.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | rule | The first key stays until the own Retry of the Message | A new key at the refusal, because the copy then forgets the question | two-way | delegated | ADR 0043 D12 |
| D2 | rule | For 0.7 seconds after a press with the keyboard, Enter does nothing | A focus that stays on the button, because the button often goes away | two-way | delegated | ADR 0043 D12 |

## Domain and effects

```domain
context Surface
agg  UnsentMessages @ apps/app/src/lib/outbox.ts: OutboxEntry
inv  UKA1 UnsentMessages: one text arrives one time, or its person decided after a question
inv  UKA2 UnsentMessages: a new key needs a decision
law  L1 UKA1 Send asks the server with the first key again   check: prop text-back-used-key-load
law  L2 UKA2 only the own Retry takes the next key   check: prop b04-outbox-used-key
rung R4
```

## Sessions

### S1 The key and the second Enter

State. now
Depends on. None.
Exit.
- `[criterion:USED-KEY-01]` Given a used key, when the page loads again, then the text has its first key, and Send leads to the same question.
- `[criterion:USED-KEY-02]` Given a used key, when the person selects Retry of this Message, then it goes out with a new key.
- `[criterion:USED-KEY-03]` Given a press with the keyboard on Bring back, Delete or Retry, when Enter follows at once, then nothing goes out.
Proof. `bun run check:all && bun run build && bun run test:e2e:ui`
Baseline. Before this change, 1 of 1 Send after the load made a second Message with no question.

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | An entry keeps its first key until its own Retry | W1 | d | apps/app/src/lib/outbox.ts, apps/app/src/lib/chat-memory.ts | D1 | `[control:text-back-used-key-load]` passes | `bun run test` | report |
| 2 | The page ignores a second Enter | W1 | d | apps/app/src/components/list-page/late-clicks.ts, apps/app/src/components/feed/unsent-message.tsx | D2 | `[control:kept-double-enter]` passes | `bun run test:e2e:ui` | report |
| 3 | Record the model and the proof | W2 | integrator | docs/, formal/, .astack/ | D1, D2 | All gates pass | `bun run check:all` | report |

## Proof

- `bun run check:all && bun run build && bun run test:e2e:ui` passes on the session branch.

## Premises

- The server compares the text and the files of a used key. Falsified if a changed text with a used key gets the old Message as its answer.

## Risks

- A wanted Enter in the first 0.7 seconds does nothing. Each other key ends the wait, so typing works at once.

## Gates

- exhaust the design space. n/a. The change moves one step of a present rule and uses a present wait.

## Unresolved questions

None.
