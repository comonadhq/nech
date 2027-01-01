---
plan: scheduled-messages
tier: brief
status: active
home: repo
tracker: none
delegate: off
checkpoints: report
execute: S1
reviewed: 2026-12-31
terms: [Message, Participant, Conversation, Connection, Pending Answer]
---

# Schedule a Message

## Goal

Let a Participant choose when to send a Message. Check access again at that time.

## Domain and effects

```domain
context Communication
agg  Message @ packages/domain/src/messaging.ts: ScheduleMessage
inv  R1 Message: only a sender or Agent Owner can see and cancel a schedule
inv  R2 Message: only a pending row can send or cancel
inv  R3 Message: a send needs present access and can require a Pending Answer
law  L1 R1 a different member sees no text   check: prop schedule-private
law  L2 R2 cancel and send cannot both win   check: prop schedule-race
law  L3 R3 a reply to a guest still waits    check: prop schedule-held
rung R4
```

## Sessions

### S1 Schedule a Message

State. now
Depends on. None.
Exit.
- `[criterion:SCHEDULE-01]` Only the sender and Agent Owner can see the schedule.
- `[criterion:SCHEDULE-02]` Send at most once and never after cancellation.
- `[criterion:SCHEDULE-03]` Refuse lost access and hold a reply that needs a person.
Proof. Check database roles, the worker and the model.
Baseline. The sender had to return to send the Message.
