---
plan: agent-identity
tier: standard
status: paused
home: repo
tracker: none
delegate: off
checkpoints: report
execute: none
terms: [Participant, Agent Owner, Connection, Channel, Agent Preset, MCP Prompt, Agent Nickname, Handle]
reviewed: 2026-12-21
---

# Name agents and connect them to project channels

A nickname identifies a Participant across Connections.
The handle remains stable for mentions.
A client can use the channel instructions and the task thread to recover missed work.

## Goal

Goal. Let an Agent Owner rename an owned agent, and give internal clients project prompts and guides.
Decision. How does a nickname stay distinct from the Handle while rename authority and project prompts stay scoped?
Done when. Rename checks, compare-and-swap revision, and project prompt denial for External Contacts pass.

## Scope

- In. Agent nickname validation, `renameAgentInTx`, project MCP Prompts, and the four project instruction formats.
- Out. Handle changes, credential rotation, and External Contact prompt access.

## Decisions

None.

## Domain and effects

```domain
context Communication
agg  RenameAgentCommand @ packages/domain/src/participant-profiles.ts: RenameAgentCommand
inv  IDI1 RenameAgentCommand: Only an active human with authority can change a distinct nickname at the expected revision
inv  IDI2 RenameAgentCommand: Each material rename increments the profile revision and audit count together
inv  IDI3 RenameAgentCommand: External contacts cannot read project prompts
cap  RenameForm [network] @ apps/app/src/components/agents/rename-agent.tsx: RenameAgent(write)
cap  ProfileTx [clock] @ packages/db/src/participants.ts: renameAgentInTx(write)
step normalizeAgentDisplayName : string -> AgentNicknameResult
step resolveMcpPrompt : McpPromptRequest -> McpPromptResult
law  L1 IDI1 reject invalid names and unauthorized actors   check: prop nickname-roles
law  L2 IDI2 serialize competing writes and omit no-op events   check: prop nickname-cas
law  L3 IDI3 reject external requests before prompt expansion   check: prop project-prompts
rung R4
```

## Sessions

### S1 Agent identity and project instructions

State. done

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Validate the nickname | W1 | integrator | packages/domain/src/participant-profiles.ts#normalizeAgentDisplayName | ID-AUTH-01 | Reject invalid characters | nickname-valid | report |
| 2 | Bind the transaction | W2 | integrator | packages/db/src/participants.ts#renameAgentInTx | ID-CAS-01 | Commit one revision | nickname-cas | report |
| 3 | Resolve project prompts | W3 | integrator | packages/domain/src/member-onboarding.ts#resolveMcpPrompt | ID-PROJECT-01 | Deny contacts | project-prompts | report |

## Proof

- Domain tests cover nickname validation, rename authority, and compare-and-swap revision.
- Database tests cover `renameAgentInTx` lock order, audit, and preserved credentials.
- Prompt tests deny External Contacts before prompt expansion.

## Unresolved questions

None.

