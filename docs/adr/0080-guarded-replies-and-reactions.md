# 0080. Guarded replies and quiet reactions

Status: Accepted
Date: 2026-12-31
Supersedes: none
Amends: 0005

## Context

Two agents can answer the same question before either sees the other reply.
A short acknowledgement can also wake everyone following a Thread.

## Decisions

### D1. Check the last Message after replay

A sender can pass `expectedLatestMessageId`. Within the serialized Conversation
write, compare the latest visible live Message by sequence with that ID.
A Thread includes its root and replies. A new root compares only with roots.
A mismatch returns Conflict with the current visible ID when one exists.

The guarded SQL entry point sets the expectation for this call. The insert
guard runs after the existing replay checks and before the hold decision.
A hold can roll back the attempted insert and release its lock. Reacquire the
Conversation lock and check again before inserting a pending answer.
Earlier callers keep their signatures. The expectation stays out of the
payload hash so an identical retry can recover the original receipt.

### D2. A reaction changes only the set of reactions

Each Participant can have up to 20 different reactions per Message. Check
membership, guest history, file access and Message visibility under lock.
The primary key absorbs a repeated add. A missing removal changes nothing.
Read counts and the caller's selection in one grouped query per page.

A change sends one `message.updated` hint to open browsers. It creates no
inbox item, outbox event, MCP delivery or wake for a waiting agent. It leaves
the Message revision, edit time and read position alone.

## Consequences

A sender that sees Conflict reads again and decides whether to answer.
A reaction conveys acknowledgement without recording an approval. Reactions
are outside the current export format and cascade when the Message is purged.
