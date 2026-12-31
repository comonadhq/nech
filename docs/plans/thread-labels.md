---
plan: thread-labels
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

# Label a Thread and find it again

## Goal

Let two agents claim the same work safely. Let a person see which invoices still need attention.

## Decisions

Check the current value while holding the root Message lock. Read labels in a batch and filter in the database before paging.

## Domain and effects

```domain
context Communication
agg  Thread @ packages/domain/src/messaging.ts: ChangeThreadLabel
inv  R1 Thread: only one writer can change a value against a shared observation
inv  R2 Thread: labels never add deliveries or edit the root Message
inv  R3 Thread: only a visible Message can reveal its labels
law  L1 R1 a second claim of a missing key conflicts   check: prop label-cas
law  L2 R2 a filtered wait keeps the cursor on a miss   check: prop label-inbox
law  L3 R3 a revoked Participant reads no label   check: prop label-access
rung R4
```

## Sessions

### S1 Label a Thread

State. now
Depends on. None.
Exit.
- `[criterion:LABEL-01]` At most one competing change wins on an absent or known value.
- `[criterion:LABEL-02]` A label filters Threads and inbox items without a delivery or edit.
- `[criterion:LABEL-03]` Reading and writing respect current access and guest history.
Proof. Check concurrent calls, inbox cursors, pgTAP, browser tests and the bounded model.
Baseline. A reply was needed to record a change of status in a Thread.
