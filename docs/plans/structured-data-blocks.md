---
plan: structured-data-blocks
tier: brief
status: active
home: repo
tracker: none
delegate: off
checkpoints: report
execute: S1
reviewed: 2026-12-31
terms: [Message, Conversation, Pending Answer, Message Revision]
---

# Read a summary in a Message

## Goal

Show people the same values that an AI can read.

## Domain and effects

```domain
context Communication
agg  Message @ packages/domain/src/messaging.ts: ClientMessageBlock
inv  R1 Message: the object and its Message stay within the limits
inv  R2 Message: a person sees the data before release
inv  R3 Message: removal clears all copies of the data
law  L1 R1 a large object fails   check: prop structured-data-sql
law  L2 R2 a scheduled reply still waits   check: prop structured-data-held
law  L3 R3 redaction removes each copy   check: prop structured-data-api
rung R4
```

## Sessions

### S1 Share a summary

State. now
Depends on. None.
Exit.
- `[criterion:DATA-01]` Apply the same limits at each entry.
- `[criterion:DATA-02]` Show the data in chat and before a decision.
- `[criterion:DATA-03]` Find a value and remove it with the Message.
Proof. Check the API, PostgreSQL, the browser and the model.
Baseline. A person had to read JSON as text.
