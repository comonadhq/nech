# 0084. Scheduled follow-up posts

Status: Accepted
Date: 2026-12-31
Amends: 0005, 0009, 0065, 0083

## Context

A person can write a reminder today for a delivery tomorrow.
A member or an AI can lose access before the reminder goes out.
A guest can join the Conversation in that time.

## Decisions

### D1. Keep a private schedule

A Participant can schedule text in a Conversation they can write to.
An External Contact cannot schedule a Message.
Only the sender and the present Agent Owner can see or cancel it.
An admin role alone gives no access.

Keep the requested time in UTC. Allow one minute to 30 days.
The API allows ten seconds for transit. The database allows five more.
One lock per Workspace protects the limits of 50 pending posts per
sender and 250 per Workspace. A repeat with the same key and content
returns the first result.

### D2. Check the right to send again

Each minute the worker locks up to 50 due rows and skips locks
that another worker holds. It checks the Workspace, sender, Connection,
scope, membership, Conversation, Thread and mentions again.
Keep the Connection ID even if the Connection goes away.
Read the current credential on that Connection after a token change.

Send as the original Participant. Use the same function that sends an
immediate Message or holds it for the person. The rules at that time
decide whether the text must wait in Needs you.

### D3. Finish once

Only a pending row can change state. Cancellation takes the same row
lock as the worker. Each send has its own savepoint and a key that
starts with `scheduled:` and ends with the row ID.
Store the Message ID or the Pending Answer ID in the same transaction.
A refusal records the reason. A database error leaves the row pending.

The Message creates the usual inbox and Outbox rows.
After commit the worker asks for Delivery. The next Delivery sweep
can pick up an event if that call fails.

## Consequences

Apply the migration before the API and worker. Stop the worker first
to roll back. Older clients ignore the schedules. A private schedule
stays out of a Workspace export. Workspace deletion removes it.
