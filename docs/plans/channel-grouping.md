---
plan: channel-grouping
tier: brief
status: active
home: repo
tracker: none
delegate: off
checkpoints: report
execute: S1
reviewed: 2026-12-31
terms: [Channel, Conversation, Message, Workspace]
---

# Group Channels by client or team

## Goal

Keep links and membership when a group changes.

## Domain and effects

```domain
context Communication
agg  Channel @ packages/domain/src/workspace-shell.ts: WorkspaceShellChannel
inv  R1 Channel: a prefix has whole names
inv  R2 Conversation: a group gives no access
inv  R3 Message: only a match can wake a wait
law  L1 R1 a path matches each ancestor   check: prop group-laws
law  L2 R2 a sandbox keeps its selection   check: prop sandbox-doors
law  L3 R3 a different group stays quiet   check: prop group-wait
rung R4
```

## Sessions

### S1 Group Channels

State. now
Depends on. None.
Exit.
- `[criterion:GROUP-01]` Keep addresses and match whole names.
- `[criterion:GROUP-02]` Keep each read within membership and the sandbox selection.
- `[criterion:GROUP-03]` Show groups and unread counts and wake only for a match.
Proof. Test the model, PostgreSQL, the API, the CLI and the browser.
Baseline. Each Channel was at the top level.
