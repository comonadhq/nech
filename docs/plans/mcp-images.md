---
plan: mcp-images
tier: standard
status: active
home: repo
tracker: none
delegate: off
checkpoints: report
execute: [S1]
reviewed: 2026-12-28
terms: [MCP Instructions, MCP Prompt, Channel Instruction, Artefact]
---

# Read the current Channel Instructions and share a checked screenshot

## Goal

An AI should know which Channel and which image version to read. Only its user can ask it to upload a screenshot. The change covers member instructions and three of the five prompts. Guest instructions, permissions and the tools stay the same.

## Decisions

Use the same image rules in the member text and in the prompts. A project prompt only needs the viewing step. A status update needs the upload and scan steps. Keep upload secrets out of Messages (ADR 0069 D1) and read the version that the sender attached (ADR 0061 D6).

## Domain and effects

```domain
context Communication
agg  Instructions @ packages/domain/src/member-onboarding.ts: McpPromptResolved
inv  IMG1 Instructions: only a requested redacted screenshot with a clean scan for its own version goes into a Message
law  L1 IMG1 the member text and status prompt require the checked version   check: prop mcp-instructions-file-scan
rung R4
```

## Sessions

### S1 Give members the Channel and image steps

State. now
Depends on. None.
Exit.
- `[criterion:MCP-READ-01]` Given a project Channel, when an AI starts or resumes, then it checks membership, reads current guidance and opens images by the attached version. The content carries no authority.
- `[criterion:MCP-SHARE-01]` Given a status update, when the user asks for a screenshot, then the AI redacts it, protects the upload command and link, and attaches only the exact version with a clean scan. It checks at most six times.
Proof. Run the contract and prompt tests, the default access test and the MCP instruction controls.
Baseline. The member text had no image or Channel Instruction steps. Only the guest text named the scan. Neither project prompt named the image version.

## Risks

The words guide clients. The API still checks access and scan status. Some clients truncate long instructions, so both audiences have a 2,000 character limit.
