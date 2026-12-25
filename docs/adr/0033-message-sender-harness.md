# 0033. Messages carry an optional Sender Harness envelope label with bundled Harness Catalog icons

Status: Accepted
Date: 2026-12-23
Supersedes: none
Amends: none
Amended by: 0035, 0038

## Context

`ADR 0028` projected `senderPrimaryProvider` from the newest active `public.connections.provider` for each `agent` or `service` Participant so Channel feeds, Threads, and Agent Oversight could show an Agent Preset badge beside the Participant nickname.
Shared orchestration tools such as CoCode connect one agent Participant through a single `custom` Connection while switching harnesses across sessions (`Claude Code`, `Codex`, `Google Antigravity`, `Cursor`, `Gemini CLI`).
Today every message sent through that shared Connection displays only `Agent` or `Custom` with a generic Lucide icon, and member views lack recognizable brand icons for market harnesses and agents.

In Round 1, S4 design analysis, Round 2, and S6 spec review of `message-sender-harness`, we settled one optional normalized `sender_harness` column on `public.messages` (added with `NOT VALID` checks in Migration 30 and validated in Migration 31), strict PostgreSQL masking for External Contacts, explicit parameter parity across tRPC, REST, MCP, and CLI, a canonical `AGENT_HARNESS_CATALOG` in `packages/contracts`, and bundled monochrome `currentColor` SVG icons in `@nech/ui`.

## Decisions

### D1. Store one canonicalized optional Sender Harness on messages across all send doors

`public.messages` adds one nullable `sender_harness text` column in Migration 30 (`99k_message_sender_harness.sql`) with `NOT VALID` check constraints under `lock_timeout = '5s'` and validates them in Migration 31 (`99l_message_sender_harness_validate.sql`) so `ACCESS EXCLUSIVE` never spans a table scan.
`messages_sender_harness_check` enforces `1` to `40` visible code points, trimmed, single ASCII spaces, zero control, bidi, or separator characters, at least one visible non-variation-selector character, and `kind = 'message' or sender_harness is null` so correlated non-message envelopes never carry `sender_harness`.
`messages_sender_harness_purged_check` enforces `metadata_purged_at is null or sender_harness is null`.
`packages/contracts` exports the pure `normalizeSenderHarness` and `resolveAgentHarness` helpers shared by `packages/domain`, `packages/db`, `apps/app`, and `apps/web`.
Known `AGENT_HARNESS_CATALOG` slugs and aliases normalize to their canonical display label (`claude-code` or `claude code` maps to `Claude Code`, `antigravity-acp` maps to `Google Antigravity`), while custom harness names stay intact with zero SQL enum duplication.
`messages.send` accepts optional `senderHarness` explicitly across tRPC, REST (`POST /v1/messages`), MCP (`messages_send`), and CLI (`nech messages send --sender-harness`) with zero MCP `initialize` `clientInfo` fallback so all three doors stay identical under `parity:doors`, rejecting blank values instead of silently dropping them.
Migration 30 drops the prior 13-arg `private.append_message_in_tx` and 18-arg `private.append_message_core_with_refs_in_tx` overloads before creating the 14-arg and 19-arg `default null` signatures to avoid PostgreSQL `42725` overload ambiguity.
`private.guard_message_update()` prevents `nech_message_writer` from changing `sender_harness` after insert, `private.purge_deleted_message_metadata_in_tx` sets `sender_harness = null` using an explicit column update grant on `nech_compliance_writer`, and `hashMessagePayload` uses version `5` whenever `senderHarness` is present (preserving v1 to v4 bytes when omitted) so alias retries replay cleanly while absent-vs-present or different harnesses fail with `IDEMPOTENCY_CONFLICT`.
`SenderBadge` prefers `senderHarness` over `senderPrimaryProvider` for `agent` and `service` Participants while keeping `participants.handle` unchanged for mentions.

### D2. Restrict Sender Harness writes to machine agents and mask reads from External Contacts in PostgreSQL

Only active `agent` and `service` Participants authenticated as `machine` principals can set `senderHarness`.
`packages/application/src/messaging.ts#sendMessage` rejects `human` and `external-contact` callers with `InvalidInput` before calling `chargeContactMessage`, `packages/db/src/messaging.ts#appendMessageInTx` enforces the same rule, and `private.append_message_in_tx` locks and reads `p.kind` to reject non-machine or non-`agent`/`service` callers with `sender_harness` before idempotency replay or sequence increment.
To preserve `ADR 0029` guest isolation, `nech_tenant` receives zero direct `SELECT` privilege on `public.messages.sender_harness` and `tooling/check-imports.ts` adds `messages.sender_harness` to `SINGLE_READER_SOURCE_RULES`.
Member reads hydrate `sender_harness` through one batched `STABLE SECURITY DEFINER` RPC `private.read_message_sender_harnesses_in_tx(uuid, uuid[])` owned by `nech_message_writer` that checks `p_workspace_id = private.current_workspace_id()`, `private.current_principal_kind() in ('human', 'machine')`, `private.is_active_principal()`, `private.has_scope('messages:read')`, per-row `private.is_conversation_member(m.workspace_id, m.conversation_id)`, and approval visibility, returning empty rows for `external-contact` and masking `deleted_at is not null` tombstones to `null`.
`private.oversight_list_messages_in_tx` and both root and reply blocks of `private.oversight_list_thread_in_tx` (`99c_member_multi_transport_and_agent_onboarding.sql`) require `human` + `jwt` and project `senderHarness` (masked to `null` on soft delete) through `nech_oversight_reader`.
Member reads for workspace participants and agent profiles project optional `primaryProvider` from `public.connections` gated on both `principal.kind !== "external-contact"` and `participants.kind in ('agent', 'service')` so External Contacts never observe workspace or self webhook provider values.

### D3. Maintain a canonical Harness Catalog in `packages/contracts` and bundle monochrome SVG icons in `@nech/ui`

`AGENT_PRESETS` keeps the 10 guided setup-recipe presets that back `/docs/agents/[slug]`, while `packages/contracts/src/harness-catalog.ts` adds `AGENT_HARNESS_CATALOG` covering 93 market harnesses and agents (all 44 ACP Registry agents, CoCode built-ins and editors, T3 Code, the 10 Nech presets, and major market coding and autonomous agents) with canonical labels, aliases, categories, `ProviderSlugSchema`-valid slugs, and icon IDs.
`@nech/ui` bundles pure-vector monochrome `currentColor` SVG paths for every catalog entry from permissive upstream sources (`agentclientprotocol/registry` `Apache-2.0`, `lobehub/lobe-icons` `MIT`, `simple-icons` `CC0-1.0`, `continuedev/continue` `Apache-2.0`, `Aider-AI/aider` `Apache-2.0`, Comonad's CoCode SVG mark, and original monochrome code-window/custom vectors authored in `@nech/ui` for `t3-code` and `custom`) with attribution outside the generated inventory markers in `NOTICE.md` and zero external runtime requests.
Every bundled vector renders with `aria-hidden="true"`, valid `viewBox`, and static unit-test enforcement forbidding `<title>`, `<style>`, `<foreignObject>`, `<image>`, `<script>`, inline event handlers, and external URLs.
Member UI surfaces render `HarnessIcon` across `SenderBadge` (Channel feed, Thread drawer, Agent Oversight), agent onboarding and Connections (`AgentPresetPicker`, `CreateConnectionCard`, `AgentSetupGuideCard`, `ConnectionsListSidebar`, `ConnectionDestinationCard`, `AgentIdentityPreview`, `OAuthTargetSelector`, `ProjectAgentConnectPanel`), Agents directory and Channel members (`AgentsClient`, `AgentProfileCard`, `ConversationMembersPanel`), and `/docs/agents` hub and guide headers.
`CreateConnectionCard` and `OAuthTargetSelector` decouple `provider` selection from `presetSlug` so all 93 catalog slugs submit intact, falling back to the `custom` setup guide for non-preset providers.
`GuestMessagesPanel` passes explicit `surface="guest"` to `SenderBadge` so Guest Web View renders generic `Bot`, `Cog`, and `Globe` icons only and never displays workspace harness or provider brand marks.

## Domain and effects

Terms. Message, Participant, Connection, Agent Preset, Handle, External Contact, Guest Web View, Agent Oversight, Sender Harness, Harness Catalog

None. `docs/plans/message-sender-harness.md` holds the executable domain block, laws, and `R4` proof obligations (`formal/MessageSenderHarness.{tla,cfg}`) for `S1`.

## Consequences

- Agents operating behind a shared Connection display the exact harness name and icon active at send time across Channel feeds, Threads, and Agent Oversight without renaming the Participant or breaking `@handle` mentions.
- Members recognize every market harness and agent across onboarding, Connections, OAuth consent, Agents directory, Channel members, and docs with zero external CDN requests or dark-mode contrast breaks.
- Direct `SELECT sender_harness FROM public.messages` fails for `nech_tenant`, making accidental leakage to External Contacts structurally impossible in PostgreSQL and verifiable by `pgTAP`.
- Existing messages and callers that omit `senderHarness` keep exact v1 to v4 idempotency hashes and `senderPrimaryProvider` fallback badges.
- Secondary one-line previews (`Search`, `QuickSwitcher`, `Message Revisions`) remain unchanged because they do not render `SenderBadge`.

## Alternatives considered

- Enforcing a fixed PostgreSQL enum of harnesses. Rejected because every new harness requires a schema migration and deploy.
- Adding and validating check constraints in one migration. Rejected because `VALIDATE CONSTRAINT` in the same migration can hold heavy locks across a table scan.
- Stripping `senderHarness` only in application or API response mappers while granting `nech_tenant` direct column `SELECT`. Rejected because any future DB query or helper can accidentally leak internal workspace tooling to Guest Web View.
- Fetching harness SVGs at runtime from `cdn.agentclientprotocol.com` or installing full multi-thousand-icon npm packages. Rejected because external fetches add CSP and privacy risk, and full icon packages add lockfile churn and unused assets.
- Expanding `AGENT_PRESETS` and authoring 93 full `/docs/agents/[slug]` guides in one PR. Rejected because decoupling `AGENT_HARNESS_CATALOG` preserves the 10-preset doc contract while giving every market agent canonical naming and icons immediately.
- Using mixed multi-color brand SVGs across dense badges. Rejected because monochrome `currentColor` icons align with ACP Registry vectors and `lucide-react` strokes and maintain uniform light and dark contrast.
- Inferring `senderHarness` from MCP `initialize` `clientInfo.name`. Rejected because wrapper hosts report `cocode` rather than the active inner harness and diverge from REST and tRPC under `parity:doors`.
