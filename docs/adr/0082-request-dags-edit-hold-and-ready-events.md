# 0082. Request dependencies, edits and ready events

Status: Accepted
Date: 2026-12-31
Amends: 0005, 0080

## Context

Two people can check a train and a hotel at the same time. A third needs both
answers before sending an itinerary. If the person who posted the dates edits
them, the requester needs a chance to check the change.

## Decisions

### D1. Add edges only when creating work

A Request can depend on up to 20 Requests in its Conversation. Check both
ends with composite foreign keys. The requester must be able to read each
prerequisite. Nobody can add an edge to an existing Request. Insertion order
therefore gives a topological order. Every new edge points back in that order.

For a plan of up to 20 steps, remove steps with no remaining predecessors
in rounds. Refuse unknown keys, duplicates and cycles before writing. SQL
resolves step keys only from earlier inserts. The existing writer checks
each assignment and charges each Message in the same transaction. A refusal
rolls back the whole plan. Each internal key includes the plan key digest and
the step number. The hash covers the normalized plan including input positions.
A retry returns the same IDs in input order with their current state.

### D2. Check readiness under the Conversation lock

Ready means requested with every prerequisite completed. A submission still
needs review. Cancellation and failure leave dependents waiting. Check before
accept, claim or direct response. Filter before paging and load dependencies
for the whole page together. A guest sees IDs only inside their history window.
Even a hidden prerequisite can block work.

The transaction records newly ready IDs on the final completion transition.
The Conversation lock orders concurrent completions. Outbox expansion uses
that record even when workers run in reverse order. Include the dependent ID
in delivery uniqueness. Check access to both Messages at expansion and claim.
Exclude the completion author. Pool work requires a matching member who can
claim. Webhook retries can repeat a delivery. Receivers deduplicate by event ID.

### D3. Let the requester check changes

A revision by another Participant to the origin or thread root moves requested,
accepted and submitted work to needs input. The transition records the editor
and the reason. The usual realtime trigger announces it. Clear any pool
assignment and lease. The requester can cancel or provide input to return
the work to requested. A new claim advances the token. A requester edit or
a terminal Request changes no work. Request cards remain immutable.

## Consequences

Apply the migration and validate the checks before deploying the API and
workers. Existing function signatures and statuses stay available. The
delivery key change needs a brief lock on the delivery table. Workspace
deletion removes edges before Requests. The historical export keeps its
existing shape. Roll back clients first and retain the database guards and
event reader while linked work and deliveries remain.
