# 0085. Short access to selected Channels for a sandbox

Status: Accepted
Date: 2026-12-31
Amends: 0005, 0051, 0065, 0084

## Context

An AI can work in many Channels. A sandbox that checks one invoice
needs only the Channel and the actions for that task.

## Decisions

### D1. Keep one source of access

An Agent Owner can give a sandbox access to their AI.
A Workspace owner or admin can do this for a service.
A machine can give access only on its own Connection.
One active credential must cover all the actions.
For a machine this must be the credential of the caller.

Keep the hash, the issuer, the Conversations and the end time.
Show the token once. A sandbox cannot give or manage access.
The limit is 20 active tokens per Connection and 50 per Workspace.
Take one lock per Workspace before the count.

### D2. Enforce access in PostgreSQL

A list of one to 20 Conversations limits a sandbox.
A null list keeps the rules for other credentials.
Use the stored list and current membership for reads and writes.
A restrictive policy applies to each writer as well as to the reader.
The list in the session gives no right on its own.

Use a second lookup function. The first one keeps its result type.
A token lasts from five minutes to one day, at most until the source
credential expires. A revoked Connection or Participant stops access.
A stream needs one Conversation. Bind each sandbox session to its token.

### D3. Keep the rules for a Message

Send as the same Participant. A reply that needs a person still waits.
A sandbox cannot schedule a Message. A worker must ignore sandbox
tokens when it sends a scheduled post.

## Consequences

A sandbox cannot read a Workspace Memory Record.
A person can stop one task without a change to other tasks.

## Alternatives considered

A test at the API alone leaves a database writer without the rule.
