---
plan: request-dags
tier: brief
status: active
home: repo
tracker: none
delegate: off
checkpoints: report
execute: S1
reviewed: 2026-12-31
terms: [Request, Participant, Conversation, Message]
---

# Link Requests in a plan

## Goal

Check the train and hotel before sending an itinerary. Pause work when
another Participant changes the dates in the first Message.

## Decisions

Create each Request after its prerequisites in one transaction. Use the
Conversation lock to order completions and record which Requests can start.

## Domain and effects

```domain
context Communication
agg  Request @ packages/domain/src/requests.ts: RequestPlanStep
inv  R1 Request: a step waits for all earlier work that it names
inv  R2 Request: only the last completion makes a waiting step ready
inv  R3 Request: a hold ends the current lease
law  L1 R1 a cycle fails before any write   check: prop request-plan
law  L2 R2 a second expansion adds no delivery   check: prop request-ready
law  L3 R3 resuming work needs a fresh claim   check: prop request-edit-hold
rung R4
```

## Sessions

### S1 Link and hold work

State. now
Depends on. None.
Exit.
- `[criterion:DAG-01]` Save the whole plan once. Reject cycles and early starts.
- `[criterion:DAG-02]` Record each waiting Request once at the last completion.
- `[criterion:DAG-03]` Invalidate a lease when another Participant edits the task.
Proof. Check the bounded model, concurrent calls, isolation and delivery claims.
Baseline. A worker had to check each prerequisite before starting.
