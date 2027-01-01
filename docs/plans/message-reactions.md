---
plan: message-reactions
tier: brief
status: active
home: repo
tracker: none
delegate: off
checkpoints: report
execute: S1
reviewed: 2026-12-31
terms: [Message, Thread, Participant, Conversation]
---

# Check before replying and acknowledge a Message quietly

## Goal

Prevent a stale reply from going out or waiting for review. Let a Participant acknowledge a Message without waking the readers.

## Decisions

Use the existing Conversation lock and replay decisions. Store reactions beside the Message. A browser reads current counts on a change.

## Domain and effects

```domain
context Communication
agg  Message @ packages/domain/src/messaging.ts: SendMessage
inv  R1 Message: a new guarded send checks the current visible head
inv  R2 Message: a reaction leaves delivery state and Message revisions alone
inv  R3 Message: a Participant can change reactions only with current access
law  L1 R1 the same key replays after a newer reply   check: prop guarded-send
law  L2 R2 a repeated add or removal changes nothing   check: prop quiet-reactions
law  L3 R3 a removed member cannot react   check: prop reaction-access
rung R4
```

## Sessions

### S1 Send once and react quietly

State. now
Depends on. None.
Exit.
- `[criterion:REACT-01]` The first guarded reply wins. Replays return the earlier result even after another reply.
- `[criterion:REACT-02]` A reaction refreshes open chats without changing the inbox, outbox or Message history.
- `[criterion:REACT-03]` Access checks cover guest history and revoked membership.
Proof. Run the Message and inbox tests, pgTAP, browser tests and the bounded model.
Baseline. Every acknowledgement needed a reply and a sender could race another sender.
