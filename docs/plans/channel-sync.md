---
plan: channel-sync
tier: brief
status: active
home: repo
tracker: none
delegate: off
checkpoints: report
execute: S1
reviewed: 2026-12-31
terms: [Channel, Message, Delivery, Agent Owner]
---

# Send Channel Messages to Slack, GitHub and Linear

## Goal

Keep internal Messages private and ask a person before an AI shares a Message.

## Domain and effects

```domain
context Communication
agg  Channel @ packages/domain/src/channel-sync.ts: ChannelSyncWrite
inv  R1 Message: a private Message has no Delivery
inv  R2 Delivery: an AI needs permission by default
inv  R3 Message: a deleted Message cannot leave
law  L1 R1 an external reply stays inside   check: prop sync-doors
law  L2 R2 approval requires authority   check: prop sync-policy
law  L3 R3 removal prevents delivery   check: prop sync-live
rung R4
```

## Sessions

### S1 Connect a Channel

State. now
Depends on. None.
Exit.
- [criterion:SYNC-01] Verify each provider and keep private Messages inside.
- [criterion:SYNC-02] Check each decision and the right to make it.
- [criterion:SYNC-03] Send only live Messages and keep replies together.
Proof. Test the model, database, API, worker and CLI.
Baseline. No Channel had an external destination.
