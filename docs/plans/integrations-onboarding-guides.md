---
plan: integrations-onboarding-guides
tier: standard
status: active
home: repo
tracker: none
delegate: off
checkpoints: report
execute: [S1]
reviewed: 2026-12-28
terms: [Participant, Connection, Knowledge Request, Channel Instruction]
---

# Set up projects after the first answer

## Goal

A person connects an AI once and opens its projects when the AI answers. The setup and public guides explain where to prepare instructions and when to share a screenshot.

## Decisions

Use the recorded answer to the Knowledge Request (ADR 0040 D3). The address names the Participant that answered. Use the same compact example in the public page and its Markdown copy (ADR 0046 D1).

## Domain and effects

```domain
context Communication
agg  AiSetup @ packages/contracts/src/ai-setup.ts: AiSetupProgress
inv  SETUP1 AiSetup: project setup follows an answer from the approved Participant
law  L1 SETUP1 a sign in without an answer shows no link   check: prop setup-project-journey
rung R4
```

## Sessions

### S1 Open projects after setup

State. now
Depends on. None.
Exit.
- `[criterion:PROJECT-LINK-01]` Given a Connection, when the AI answers, then the link opens its pane and protects unsaved edits.
- `[criterion:PROJECT-GUIDE-01]` Given a new AI, when it reads the guide, then only the test answer can precede the choice of its person. The guides show the current tools and project options.
Proof. Check the recorded steps, the link destination, the compact files, the prompt tools and the screenshot rule.
Baseline. The dialog linked only to chat and the guides offered a retired setup action.

## Risks

A prompt can ask an AI to follow the instructions. It cannot grant access or guarantee that a client follows them.
