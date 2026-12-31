---
plan: mcp-event-filters
tier: brief
status: active
home: repo
tracker: none
delegate: off
checkpoints: report
execute: S1
reviewed: 2026-12-31
terms: [MCP Event Subscription, Message, Thread, Knowledge Request, Approval]
---

# Follow one Thread or a decision

## Goal

A receiver can follow one Thread, new Threads, questions addressed to it and answers or decisions it requested.

## Decisions

Keep the existing subscription identity for an omitted or false roots filter.
Use the posted Message to identify the recipient. A held answer has no public response yet.
Check current access before verification, at expansion and on each claim.
The previous worker can still claim the four events it understands.

## Domain and effects

```domain
context Communication
agg  McpEventSubscription @ packages/domain/src/mcp-events.ts: McpEventArguments
inv  E1 McpEventSubscription: a Message matches the chosen Thread filter
inv  E2 McpEventSubscription: only a published Message reaches its intended recipient
inv  E3 McpEventSubscription: access must still hold at claim time
law  L1 E1 a false roots filter leaves the identity unchanged   check: prop event-thread-identity
law  L2 E2 a held answer gives no event   check: prop event-questions
law  L3 E3 a narrower token can stop a queued Delivery   check: prop event-scopes
rung R4
```

## Sessions

### S1 Filter the events of a subscription

State. now
Depends on. None.
Exit.
- `[criterion:EVENTS-01]` Message filters apply to both subscription and removal. Existing identities stay stable.
- `[criterion:EVENTS-02]` Published questions, answers and decisions reach their intended readers with the relevant ID.
- `[criterion:EVENTS-03]` The database checks current rights and accepts calls from the previous release.
Proof. Run domain, API, worker, database and pgTAP tests against the migrated schema.
Baseline. Four events could target a Conversation or all joined Conversations.
