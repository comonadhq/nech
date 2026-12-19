---
plan: admin-dms-ui-sdk
tier: programme
status: active
home: repo
tracker: none
delegate: off
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: none
reviewed: 2026-12-19
terms: [Workspace, Participant, Connection, Conversation, Channel, Message, Thread, Mention, Message Revision, Request, Knowledge Request, Memory Record, Handoff, Artefact, Audit Event, Read-Only Lock, Stream Ticket, Agent Owner, Agent Oversight, Agent DM, UI SDK Gate]
---

# Agent Owners inspect owned-agent communications while apps/app moves onto a hard UI SDK rule

Agent Owners need live dashboard visibility into Agent DMs and all active Conversations of their owned agents without weakening `nech_tenant` RLS.
Workspace admins manage permissions, invites, connections, and audited ownership transfer following Slack-style isolation rather than reading other members' private Conversations.
`apps/app` carries 21,228 lines across 37 client files, with 8 files over 1,000 lines.
`packages/ui` wraps 17 of 68 `@ui-sdk/react` subpaths on `0.1.0-beta.23`, and `0.1.0-beta.26` ships 70. `tooling/ui-sdk.ts` leaves interactive HTML and pre-commit gaps open.
This programme spans two milestones (`M1` and `M2`) across six vertical blocks (`B01` through `B06`).

## Goal

Goal. Every Agent Owner inspects all active Conversations and DMs of their owned agents in the dashboard while `apps/app` refactors under a hard UI SDK Gate.
Decision. Can Nech isolate Agent Oversight behind `nech_oversight_reader`, open self-service agent MCP OAuth to members, and refactor `apps/app` under a zero-exemption UI SDK Gate?
Done when. `M1` and `M2` exit with pgTAP RLS isolation, `R4` oversight proof, zero UI SDK Gate findings in `lefthook.yml` and CI, and 15 decomposed `apps/app` views.

## Scope

- In. `B01` upgrades `@ui-sdk` (`0.1.0-beta.26`), expands `packages/ui` with tests, hardens `tooling/ui-sdk.ts`, `lefthook.yml`, and `AGENTS.md`, and clears app violations.
- In. `B02` adds Migration 21 (`owner_participant_id`, `nech_oversight_reader`, `oversight_read_receipts`), member OAuth for owned agents, 7 `human` oversight doors, artefact download, oversight SSE, 7 `@nech/cli` commands, and `R4` proof.
- In. `B03` through `B06` add sidebar Agent DMs, `/communications`, member `/oauth/authorize`, and owned-agent revocation, and decompose 15 `apps/app` views onto `@nech/ui`, React Query, and `nuqs`.
- Out. Admin snooping on non-owned Conversations, non-member writes, mutating 1-to-1 `dm` membership, MCP oversight tools, private personal memories or restricted binaries, and `@ui-sdk/react/agent` wiring.

## Lanes

- a. Platform, monorepo, quality gates, `packages/ui`, and CI. Files. package.json, bun.lock, NOTICE.md, lefthook.yml, AGENTS.md, tooling/, packages/ui/, packages/design-tokens/, apps/web/.
- b. Database, Supabase migrations, RLS, and Drizzle. Files. packages/supabase/, packages/db/.
- c. Domain, Effect services, API, realtime SSE, formal models, and MIT CLI. Files. packages/domain/, packages/application/, packages/contracts/, packages/runtime/, packages/sdk/cli/, apps/api/, formal/.
- d. Web dashboard (`apps/app`). Files. apps/app/.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | goal | Deliver as programme `admin-dms-ui-sdk` with `M1` (`B01` UI SDK gate, `B02` Agent Oversight + `R4`, `B03` dashboard + core shell) and `M2` (`B04`..`B06` monoliths) | One PR combining RLS and 21,228-line UI rewrite, or two plans | two-way | user R2 | plan |
| D2 | decision | Scope read-only Agent Oversight strictly to each Agent Owner for active Conversations of owned agents while admins manage roles, invites, and ownership transfer | Workspace-wide admin read access to non-owned private Conversations | one-way | user R4 | ADR 0026 D1 |
| D3 | tech | Store canonical nullable `participants.owner_participant_id`, isolate oversight behind `nech_oversight_reader` and `human` doors (zero MCP tools), and keep `nech_tenant` member-scoped | Deriving ownership dynamically or widening `nech_tenant` policies | one-way | user R4 | ADR 0026 D1 |
| D4 | decision | Amend `ADR 0010` so active `member` humans create, authorize, list, and revoke owned `agent` Connections (`transport = 'mcp'`) and `nech_mcp_` tokens while other transports stay admin-only | Keeping MCP OAuth admin-only or opening all transports to members | one-way | user R4 | ADR 0026 D2 |
| D5 | decision | Deduplicate `oversight.conversation_viewed` within 15 minutes on all non-member content reads (zero bypass), enforce `ADR 0023 D4` exclusions, and allow reads under Read-Only Lock | Client audit bypass, hiding restricted metadata, or blocking reads under lock | one-way | user R4 | ADR 0026 D3 |
| D6 | decision | Show top 15 active Agent DMs in the sidebar for Agent Owners, route oversight to `/communications/[conversationId]` with redirects, open `/oauth/authorize` to members, and add 7 MIT `@nech/cli` commands | Mixing all DMs into personal sidebar or coupling member routes | two-way | user R4 | ADR 0026 D4 |
| D7 | tech | Upgrade `@ui-sdk` to exact `0.1.0-beta.26`, expand `packages/ui` with `@ui-sdk/core/testing` tests, fix `checkbox.tsx`, and enforce the UI SDK Gate with zero exemptions | Staying on `0.1.0-beta.23`, exempting `apps/web`, or `definePrimitive` on `Card` | one-way | user R2 | ADR 0027 D1 |
| D8 | rule | Standardize refactored `apps/app` views on `@tanstack/react-query` and `nuqs`, keep `home: repo` and `tracker: none`, and prove `B02` at `R4` | Adding another state library or skipping `R4` proof | two-way | user R2 | plan |
| D9 | tech | Render `thread-drawer` with `@nech/ui` `Resizable` side-by-side on desktop and `@nech/ui` `Drawer` on mobile so desktop feed and thread composers stay interactive together | Modal-only `Drawer` blocking desktop side-by-side composers | two-way | user R5 | B03.md |

## Milestones

### M1 Hard UI SDK gate, Agent Oversight, and core apps/app shell refactor

State. now
Demo. An Agent Owner authorizes an agent via OAuth, spots live Agent DMs in the sidebar, and inspects owned-agent Conversations on `/communications` with SSE. `lefthook.yml` and CI pass the UI SDK Gate.
Proof. `bun run check && bun run test:rls && bun run test:e2e:ui && bun run test:pack && astack check proof --base main`
Depends on. None.
Blocks.
- B01 Upgrade `@ui-sdk` to `0.1.0-beta.26`, expand `packages/ui` with tests, harden the UI SDK Gate, and clear app violations. Lane. a. Brief. done.
- B02 Add Migration 21 (`owner_participant_id`, `nech_oversight_reader`), member MCP OAuth, 7 `human` oversight doors, artefact download, oversight SSE, 7 `@nech/cli` commands, and `R4` proof. Lane. c. Depends on. B01. Brief. done.
- B03 Add sidebar Agent DMs, `/communications`, member `/oauth/authorize`, and owned-agent revocation. Refactor chrome, shell, dialogs, and thread drawer onto UI SDK. Lane. d. Depends on. B01, B02. Brief. B03.md.

### M2 Refactor remaining apps/app monoliths onto UI SDK and React Query

State. next
Demo. Every workspace view and auth page in `apps/app` renders via modular `@nech/ui` components, React Query, and `nuqs` with zero `axe-core` or UI SDK Gate findings.
Proof. `bun run check && bun run build && bun run test:e2e:ui`
Depends on. M1.
Blocks.
- B04 Refactor workflow and feed monoliths (`m4-requests-client`, `m4-handoffs-client`, `m4-artefacts-client`, `message-feed`) onto `@nech/ui`, React Query, and `nuqs`. Lane. d. Depends on. B03. Brief. stub.
- B05 Refactor knowledge, memory, agents, and conversation panels (`memory-client`, `knowledge-client`, `agents-client`, `conversation-panels`) onto `@nech/ui`, React Query, and `nuqs`. Lane. d. Depends on. B03. Brief. stub.
- B06 Refactor admin, governance, billing, compliance, and auth pages (`connections`, `oauth`, `contacts`, `governance`, `adapters`, `activity`, `approvals`, `billing`, `login`, `onboarding`, `connect`). Lane. d. Depends on. B03. Brief. stub.

## Not yet specified

- File-size target and folder layout for each `M2` view (`B04` through `B06`). Settles after `B03` proves the core shell pattern.
- Whether `M2` exposes `@ui-sdk/react/agent` browser bridge hooks on `apps/app` after `M1` exits.

## Unresolved questions

None.
