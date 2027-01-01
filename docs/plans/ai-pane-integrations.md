---
plan: ai-pane-integrations
tier: standard
status: active
home: repo
tracker: none
delegate: off
checkpoints: report
execute: [S1]
reviewed: 2026-12-28
terms: [Channel Instruction, Workspace, Channel, Connection]
---

# Update project instructions from People and AI

## Goal

A person can see which Channels their AI reads, prepare an update for several projects and open the builder with that AI selected. Connections shows existing access first.

## Decisions

Show recorded versions and check membership for each Channel (ADR 0038 D2). Read the initial AI from the address and keep subsequent choices local (ADR 0037 D3). Use the same prompt and routing contracts in both views.

## Domain and effects

```domain
context Communication
agg  Projects @ apps/app/src/lib/ai-pane-integrations-model.ts: AiChannel
inv  AIPANE1 Projects: a private Channel is visible only to a member
law  L1 AIPANE1 a private name stays out of the list when the viewer is outside the Channel   check: prop ai-project-visibility
rung R4
```

## Sessions

### S1 Choose projects and update an AI

State. now
Depends on. None.
Exit.
- `[criterion:PANE-READ-01]` Given the chats of an AI, when its owner opens the pane, then private Channels outside their membership count without a name. Only active shared projects offer setup.
- `[criterion:PANE-SETUP-01]` Given existing Connections, when the owner opens a project or prepares an update, then the builder can start with that AI, the prompt uses selected projects and conflicting routes block copying. Creating another Connection takes an explicit choice.
Proof. Check both access rules, the dialog, the clipboard, navigation and creation before hydration.
Baseline. The pane mixes all chats and the Connections page opens with a creation form and a second editor.

## Risks

Private routing files can contain repository names. Keep them on the clipboard until the person saves them. A copied prompt does not confirm installation.
