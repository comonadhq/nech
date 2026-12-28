---
plan: integration-contracts
tier: standard
status: active
home: repo
tracker: none
delegate: off
checkpoints: report
execute: [S1]
reviewed: 2026-12-28
terms: [Channel Instruction, Workspace, Channel, Thread, Approval]
---

# Project instructions for one or more Channels

## Goal

Give the next setup screen one source for project files, Channel Instructions and prompts. A person can change any line of the guidance. The builder must preserve that text. This change adds no screen, tool or access right.

## Decisions

Keep repository names and IDs in local files. A private map pairs each remote with one Workspace and Channel by ID. Reject conflicting pairs. Only the latest Channel Instructions apply within local limits. The API still checks access and Approval (ADR 0019 D2). The contracts stay pure (ADR 0003 D1).

## Domain and effects

```domain
context Communication
agg  Integration @ packages/contracts/src/project-integration.ts: IntegrationConfig
inv  INT1 Integration: only an exact rendering after line ending and outer space normalization counts as managed guidance
law  L1 INT1 all settings round trip through the canonical text   check: prop integration-rules
rung R4
```

## Sessions

### S1 Generate guidance and local files

State. now
Depends on. None.
Exit.
- `[criterion:INT-RULES-01]` Given any of the 24 settings, when the builder reads its own guidance, then it recovers all settings. It keeps custom text intact and reports missing rights.
- `[criterion:INT-FILES-01]` Given one or more projects, when an AI reads the file or prompt, then it checks IDs, local limits and access before posting. An ambiguous remote stops the task.
Proof. Test the parser, all four file formats, the prompts and their MCP arguments. Check recognition in the model.
Baseline. The existing project file supports one Channel. It has no parser or private map.

## Risks

The model checks recognition. Tests cover the actual strings. Neither can force a client to follow the instructions.
