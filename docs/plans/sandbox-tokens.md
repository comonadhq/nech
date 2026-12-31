---
plan: sandbox-tokens
tier: brief
status: active
home: repo
tracker: none
delegate: off
checkpoints: report
execute: S1
reviewed: 2026-12-31
terms: [Workspace, Participant, Connection, Conversation, Message]
---

# Give a sandbox access for one task

## Goal

Keep a sandbox within the access and lifetime of one task.

## Domain and effects

```domain
context Communication
agg  Connection @ packages/domain/src/connections.ts: CreateSandboxTokenInput
inv  R1 Connection: one active source covers all rights, with no chain
inv  R2 Conversation: only selected memberships permit access
inv  R3 Connection: the end time and a revoke stop use
law  L1 R1 a sandbox cannot give access   check: prop sandbox-doors
law  L2 R2 a second public channel stays hidden   check: prop sandbox-isolation
law  L3 R3 a revoked token stops   check: prop sandbox-doors
rung R4
```

## Sessions

### S1 Give access for one task

State. now
Depends on. None.
Exit.
- `[criterion:SANDBOX-01]` Never extend rights or give access from another sandbox.
- `[criterion:SANDBOX-02]` Read and write only in selected Conversations. Keep review.
- `[criterion:SANDBOX-03]` Reject expired or revoked access.
Proof. Check PostgreSQL, the API, the CLI, the browser and the model.
Baseline. A task had the full access of a Connection.
