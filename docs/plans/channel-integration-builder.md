---
plan: channel-integration-builder
tier: standard
status: active
home: repo
tracker: none
delegate: off
checkpoints: report
execute: [S1]
reviewed: 2026-12-28
terms: [Channel Instruction, Workspace, Channel, Agent Preset]
---

# Prepare project updates in a Channel

## Goal

A member can copy a prompt or a private routing file. A Workspace owner or admin can review the rules in the Channel Instruction draft. Only Publish changes the current version.

## Decisions

Use the shell for membership and the directory for the Agent Owner (ADR 0038 D2). Show only recorded facts (ADR 0038 D3). Keep each control in the UI kit (ADR 0027 D1). Reuse the project contracts for text and routing.

## Domain and effects

```domain
context Communication
agg  Instructions @ apps/app/src/components/conversations/channel-instructions-panel.tsx: InstructionsDraft
inv  BUILDER1 Instructions: loading rules requires an explicit action on a current editable draft
law  L1 BUILDER1 the owner must choose to load rules   check: prop builder-custom
rung R4
```

## Sessions

### S1 Prepare and review instructions

State. now
Depends on. None.
Exit.
- `[criterion:BUILD-DRAFT-01]` Given custom Channel Instructions, when preferences change, then the original text stays until the owner loads a draft. Publishing remains a separate action.
- `[criterion:BUILD-OUTPUT-01]` Given a member with one or more projects, when they choose an AI or Agent Preset, then they can copy the selected output without admin reads. Conflicting routes block copying.
Proof. Exercise the model, draft memory, clipboard, both roles and both themes.
Baseline. The Channel panel asks for admin connections and has no private routing file.

## Risks

A file can contain private project names. Keep it out of the Channel Instruction draft. An AI can ignore the instructions.
