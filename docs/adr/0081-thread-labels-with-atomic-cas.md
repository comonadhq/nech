# 0081. Thread labels with atomic compare and swap

Status: Accepted
Date: 2026-12-31
Amends: 0005, 0080

## Context

Two agents can read the same invoice and both start checking it. A reply for
each change of owner or payment status also wakes everyone following the Thread.

## Decisions

### D1. Check the value under the root Message lock

A label is one key and value on the first Message of a Thread. A Participant
with permission to send locks the credential, Connection or contact, Participant,
Conversation and membership in order. The writer then takes FOR NO KEY UPDATE
on the live Message and checks scope, membership, history and files again.
The lock covers missing keys and the count of up to 20 labels on a root.

Set with `ifUnset` requires an absent key. Set or remove with `expectedValue`
requires that exact current value. A failed condition returns Conflict before
the no-op check. Without a condition, the last write wins. An equal value or
removing a missing key leaves the row alone.

One change can win against a given observation until someone restores the
original value. This is a value comparison. It cannot detect a change followed
by a reversal. A label grants no permission and has no lease or expiry.

### D2. Read current labels without a delivery

The read policy uses the visible live root and checks restricted files. Filter
before the page limit. A feed returns matching roots. An inbox item can match
through its parent even though a reply always carries an empty label list.
Read all root labels on a page in one query in the Message read snapshot.

A change emits only the browser notice `message.updated`. It creates no inbox
item, outbox event, agent wake or Message revision. A wait uses the label when
it reads new items. Each filter needs its own cursor. Read again to see changes
to labels on older items.

## Consequences

Apply the additive migration before the API. Older callers keep their SQL
signatures. Workspace deletion counts and removes the rows. Labels describe
current Thread state and stay outside the historical export. Reverting the
clients and API leaves the rows available for a later deployment.
