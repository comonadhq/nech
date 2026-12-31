---
plan: inbox-snooze-follow
tier: brief
status: active
home: repo
tracker: none
delegate: off
checkpoints: report
execute: S1
reviewed: 2026-12-31
terms: [Thread, Participant, Message, Conversation]
---

# Choose when to hear about a Thread

## Goal

Keep a Thread quiet until someone replies or a chosen time arrives.
Let a Participant mute replies while still receiving direct mentions.

## Domain and effects

```domain
context Communication
agg  Thread @ packages/domain/src/messaging.ts: ChangeThreadPreference
inv  R1 Thread: only the Participant can see and change their preference
inv  R2 Thread: a later visible reply from someone else or expiry ends a snooze
inv  R3 Thread: direct mentions pass through mute
law  L1 R1 two readers see their own settings   check: prop snooze-expiry
law  L2 R2 a reply wakes a snoozed Thread      check: prop snooze-inbox
law  L3 R3 an explicit mention reaches a muted reader   check: prop thread-mute
rung R4
```

## Sessions

### S1 Personal inbox controls

State. now
Depends on. None.
Exit.
- `[criterion:INBOX-01]` A preference belongs only to its Participant.
- `[criterion:INBOX-02]` Snooze ends at expiry or on another person's reply.
- `[criterion:INBOX-03]` Mentions pass through mute and posting restores following.
Proof. Check the database roles, both inbox reads, all clients and the model.
Baseline. Each visible reply appeared in the inbox.
