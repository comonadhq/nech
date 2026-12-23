---
plan: message-sender-harness
tier: standard
status: active
home: repo
tracker: none
delegate: off
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S1]
reviewed: 2026-12-23
terms: [Message, Participant, Connection, Agent Preset, Handle, External Contact, Guest Web View, Agent Oversight, UI SDK Gate, Sender Harness, Harness Catalog]
---

# Workspace members see the active Sender Harness and brand icon for every agent

Shared Connections such as CoCode run multiple harnesses (`Claude Code`, `Codex`, `Google Antigravity`) under one Participant.
Today Nech displays only `senderPrimaryProvider` with a generic Lucide icon, so shared `custom` Connections render a plain `Agent` badge.
This plan adds an optional per-message `senderHarness` label, a canonical 93-agent Harness Catalog, and bundled monochrome SVG icons across all member UI surfaces.
PostgreSQL masks `senderHarness` from External Contacts, and Guest Web View keeps generic icons only.

## Goal

Goal. Show each agent's active Sender Harness and brand icon across member surfaces while preserving Handles and isolating guests.
Decision. Which storage shape, normalization contract, PostgreSQL masking boundary, and bundled Harness Catalog icon surface carry agent identities safely?
Done when. `bun run check`, `bun run test:rls`, `bun run test:e2e:ui`, `astack check spec-drift .astack/message-sender-harness-links.json`, and `astack check proof --base origin/main` pass with 0 failures.

## Scope

- In. Pure `AGENT_HARNESS_CATALOG` (93 market harnesses and agents), `normalizeSenderHarness`, and `resolveAgentHarness` in `packages/contracts`, plus `AGENTS.md` and `packages/contracts/src/project-steering.ts`.
- In. SQL migration 30 (`99k_message_sender_harness.sql`) adds the column, `NOT VALID` checks, replaced RPCs, triggers, purge, reader, and oversight projection. Migration 31 (`99l_message_sender_harness_validate.sql`) validates constraints with pgTAP tests.
- In. Domain, application, Drizzle, member-only `primaryProvider` projection on participants, `SINGLE_READER_SOURCE_RULES`, ContractBridge, tRPC, REST, MCP, OpenAPI, regenerated contracts and docs, and MIT CLI `--sender-harness`.
- In. Bundled monochrome `currentColor` SVG icons in `@nech/ui` with `NOTICE.md` attribution and static SVG safety tests. Member surfaces render `HarnessIcon` across `SenderBadge`, onboarding, Connections, OAuth, Agents, Channel members, and `/docs/agents`.
- In. Playwright E2E across desktop and `390x844` mobile, `ADR 0033`, formal model `MessageSenderHarness`, spec-links matrix, and `R4` ChangeProof.
- Out. Inferring harness from MCP `clientInfo`, expanding `AGENT_PRESETS` beyond 10 `/docs/agents/[slug]` guides, adding badges to one-line previews, webhook changes, or mutating Participant nicknames and Handles.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | goal | Deliver per-message Sender Harness, Harness Catalog, and icons across SQL, API, MCP, CLI, UI, docs, and instructions in one standard-tier PR with R4 proof | Instructions-only text prefix or quick plan without formal proof | two-way | user R1 | plan |
| D2 | rule | Show the active Sender Harness and icon inside `SenderBadge` beside the Participant nickname, falling back to `senderPrimaryProvider`, and keep `@handle` stable | Repeat the nickname in one combined string or mutate `participants.display_name` | two-way | user R1 | ADR 0033 D1 |
| D3 | tech | Store one canonicalized optional `sender_harness text` (1 to 40 visible code points, `kind = 'message' or sender_harness is null`, catalog aliases canonicalized) immutable on edit, scrubbed on purge, hashed at v5 | Fixed SQL enum, raw un-normalized text, or dual slug and label columns | one-way | user R1 | ADR 0033 D1 |
| D4 | rule | Allow only `agent` and `service` Participants on `machine` principals to pass `senderHarness`, rejecting `human` and `external-contact` with `InvalidInput` before contact quota charge and SQL sequence increment | Allow external contacts or silently drop human values | one-way | user R1 | ADR 0033 D2 |
| D5 | rule | Deny `nech_tenant` direct column `SELECT` on `sender_harness` and hydrate member reads through batched `SECURITY DEFINER` RPC `private.read_message_sender_harnesses_in_tx` checking workspace, principal kind, active status, `messages:read`, membership, and approval visibility | Strip only in application mappers or expose workspace tooling to Guest Web View | one-way | user R2 | ADR 0033 D2 |
| D6 | tech | Accept explicit optional `senderHarness` across tRPC, REST, MCP, and CLI with zero MCP `clientInfo` fallback and reject blank strings | Infer from MCP `initialize` `clientInfo.name` or silently drop blank `--sender-harness` | two-way | user R1 | ADR 0033 D1 |
| D7 | rule | Update `AGENTS.md` and `buildProjectInstructions` so agents pass their active harness, and leave secondary one-line previews unchanged | Add `SenderBadge` to `Search`, `QuickSwitcher`, and `Message Revisions` | two-way | user R1 | plan |
| D8 | tech | Bundle pure-vector monochrome `currentColor` SVGs in `@nech/ui` from `agentclientprotocol/registry` (`Apache-2.0`), `lobehub/lobe-icons` (`MIT`), `simple-icons` (`CC0-1.0`), Comonad CoCode mark, and original geometric marks for `t3-code` and `custom` with attribution outside `NOTICE.md` markers | External runtime CDN fetches, multi-color brand mixes, or multi-thousand-icon npm dependencies | one-way | user R4 | ADR 0033 D3 |
| D9 | rule | Keep `AGENT_PRESETS` at 10 guided setup recipes for `/docs/agents/[slug]` and add `AGENT_HARNESS_CATALOG` in `packages/contracts` covering all 93 market harnesses and agents | Expand `AGENT_PRESETS` and author 93 full doc guides in one PR | two-way | user R4 | ADR 0033 D3 |
| D10 | rule | Render `HarnessIcon` on all member surfaces (`SenderBadge`, onboarding, Connections, OAuth, Agents directory, Channel members, `/docs/agents`) with `surface="guest"` masking Guest Web View to generic icons | Icons on `SenderBadge` only or omitting `primaryProvider` on agent lists | two-way | user R2 | ADR 0033 D3 |
| D11 | rule | Decouple `provider` from `presetSlug` in `CreateConnectionCard` and `OAuthTargetSelector` to accept all 93 catalog slugs, and forbid `<title>`, `<style>`, `<foreignObject>`, `<image>`, `<script>`, and external URLs in SVGs | Restrict connection providers to 10 presets or ship unchecked SVG assets | two-way | user R2 | plan |
| D12 | rule | Mask `senderHarness` to `null` immediately when `deleted_at is not null` in `read_message_sender_harnesses_in_tx` and Oversight RPCs | Expose `senderHarness` on soft-deleted tombstones until compliance purge | two-way | user R3 | ADR 0033 D2 |

## Domain and effects

```domain
context Communication
agg  Message @ packages/domain/src/messaging.ts: SendMessage
inv  SH1 Message: senderHarness normalizes to 1..40 visible code points with no control, bidi, or separator chars and resolves Harness Catalog icons
inv  SH2 Message: only machine agent or service callers set senderHarness, immutable on edit, scrubbed on purge, hashed at v5
inv  SH3 Message: nech_tenant lacks SELECT on sender_harness and external-contact reads receive null plus generic guest icons
cap  MessageStore [clock] @ packages/db/src/messaging.ts: appendMessageInTx(write), hydrateConversationMessagesInTx(read), purgeDeletedMessageMetadataInTx(write)
step normalizeSenderHarness : string -> SenderHarnessResult
step parseSendMessageCommand : SendMessageInput -> SendMessageCommand
step appendMessageInTx : SendMessageCommand -> Eff<MessageStore.appendMessageInTx, InvalidInput, MessageRecord>
flow sendWithHarness = parseSendMessageCommand >=> appendMessageInTx
law  L1 SH1 invalid control, bidi, blank, or over-length values fail and catalog aliases resolve safe vector icons   check: prop sender-harness-catalog
law  L2 SH2 human or external-contact fails before quota, edit blocks mutation, purge scrubs, and v5 hash checks replays   check: prop sender-harness-lifecycle
law  L3 SH3 nech_tenant lacks column SELECT on sender_harness and external-contact sees null and generic icons   check: prop sender-harness-guest-mask
law  L4 MessageStore identical idempotencyKey retries replay once while changed senderHarness fails with IdempotencyConflict   check: prop sender-harness-idempotency
rung R4
```

## Sessions

### S1 Per-message Sender Harness, Harness Catalog, and bundled agent icons

State. now
Depends on. None.
Exit.
- [criterion:SH-NORM-01] `normalizeSenderHarness` accepts 1 to 40 visible code points and rejects control, bidi, and separator characters. It canonicalizes all 93 `ProviderSlugSchema`-valid `AGENT_HARNESS_CATALOG` entries and preserves custom labels.
- [criterion:SH-SQL-01] Migrations 30 and 31 (`99k`/`99l`) add and validate `messages_sender_harness_check`, replace prior overloads, and enforce `guard_message_update()` and purge. They deny `nech_tenant` column `SELECT` and add scope-checked `read_message_sender_harnesses_in_tx` plus oversight projections.
- [criterion:SH-AUTH-01] `agent` and `service` `machine` principals send `senderHarness` with v5 canonical idempotency hashing (v1..v4 unchanged when omitted). `human` and `external-contact` callers fail with `InvalidInput` before quota charge or sequence increment.
- [criterion:SH-MASK-01] `external-contact` reads across Feed, Thread, Correlated, Inbox, Shell, Profiles, and Guest Web View return `senderHarness: null`, `primaryProvider: null`, and generic icons. Soft-deleted tombstones mask `senderHarness` to `null`.
- [criterion:SH-DOORS-01] tRPC, REST, MCP, OpenAPI, regenerated contracts and docs, and MIT CLI `--sender-harness` (rejecting blank values) pass `parity:doors`, `cli-openapi-conformance`, `cli-wire-golden`, and `check:imports` with `SINGLE_READER_SOURCE_RULES`.
- [criterion:SH-ICON-01] `@nech/ui` bundles monochrome `currentColor` SVGs for all 93 catalog entries with `NOTICE.md` attribution outside markers and zero forbidden SVG tags. All member surfaces render icons within `<= 400` line caps and pass `check:ui-sdk` and `licenses:check`.
- [criterion:SH-PROOF-01] `AGENTS.md`, `buildProjectInstructions`, `ADR 0033`, desktop and `390x844` Playwright E2E (0 overflow, 0 axe findings), `MessageSenderHarness`, and R4 ChangeProof pass all gates.

Proof. `bun run check && bun run test:rls && bun run test:e2e:ui`

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Add Harness Catalog, normalization, and steering instructions | W1 | a | packages/contracts/src/harness-catalog.ts, packages/contracts/src/agent-presets.ts#normalizeSenderHarness, packages/contracts/src/index.ts, packages/contracts/src/project-steering.ts, packages/contracts/tests/agent-presets.test.ts, packages/contracts/tests/harness-catalog.test.ts, packages/contracts/tests/project-steering.test.ts, AGENTS.md | D1, D3, D7, D9 | Catalog lookup, alias canonicalization, slug regex, Unicode hygiene, and steering tests pass with 0 Effect imports | `bun run check:imports && bun test packages/contracts/tests/agent-presets.test.ts packages/contracts/tests/harness-catalog.test.ts packages/contracts/tests/project-steering.test.ts` | report |
| 2 | Add SQL migrations 30 and 31, constraints, RLS reader, triggers, and pgTAP tests | W1 | integrator | packages/supabase/supabase/migrations/20261229000100_message_sender_harness.sql, packages/supabase/supabase/migrations/20261229000200_message_sender_harness_validate.sql, packages/supabase/supabase/schemas/99k_message_sender_harness.sql, packages/supabase/supabase/schemas/99l_message_sender_harness_validate.sql, packages/supabase/supabase/tests/rls_isolation.test.sql, packages/db/src/schema/workspaces.ts, tooling/check-imports.ts, packages/db/tests/b17-schema-counts.test.ts, packages/db/tests/b19-governance-sql.test.ts, packages/db/tests/b20-adapters-sql.test.ts | D3, D4, D5, D12 | `schema:drift` (static and live), pgTAP privilege, scope, and overload checks, and 31-migration SQL count tests pass | `bun run schema:drift && bun run test:pgtap && bun test packages/db/tests/b17-schema-counts.test.ts packages/db/tests/b19-governance-sql.test.ts packages/db/tests/b20-adapters-sql.test.ts` | approve one-way |
| 3 | Wire domain, application, Drizzle hydration, member primaryProvider, and v5 hash | W2 | integrator | packages/domain/src/messaging.ts#parseSendMessageCommand, packages/domain/src/workspace-shell.ts, packages/domain/src/participant-profiles.ts, packages/application/src/messaging.ts, packages/db/src/messaging.ts#appendMessageInTx, packages/db/src/workspace-shell.ts, packages/db/src/participants.ts, packages/runtime/src/contracts.ts, packages/domain/tests/messaging.test.ts, packages/db/tests/b02-member-onboarding.test.ts, packages/db/tests/b16-shell-projection.test.ts | D3, D4, D5, D6, D10, D12 | Domain, pre-quota auth rejection, v5 alias replay and conflict, tombstone and purge masking, and gated primaryProvider tests pass | `bun test packages/domain/tests/messaging.test.ts packages/db/tests/b02-member-onboarding.test.ts packages/db/tests/b16-shell-projection.test.ts` | report |
| 4 | Wire API doors, parity, generated contracts and docs, and MIT CLI flag | W3 | integrator | apps/api/src/router.ts, apps/api/src/parity.ts, packages/contracts/src/contracts.generated.ts, apps/web/src/lib/reference.generated.ts, packages/sdk/cli/src/operations.ts, apps/api/tests/b02-member-onboarding.test.ts, apps/api/tests/cli-openapi-conformance.test.ts, apps/api/tests/cli-wire-golden.test.ts, apps/api/tests/fixtures/cli-wire-golden.v1.json, packages/sdk/cli/tests/ | D1, D4, D5, D6 | `parity:doors`, CLI conformance, blank flag rejection, golden fixtures, and MIT pack smoke pass | `bun run parity:doors && bun run test:pack && bun test apps/api/tests/b02-member-onboarding.test.ts apps/api/tests/cli-openapi-conformance.test.ts apps/api/tests/cli-wire-golden.test.ts` | report |
| 5 | Bundle monochrome Harness Catalog SVGs in `@nech/ui` with safety tests | W3 | b | packages/ui/package.json, packages/ui/src/index.ts, packages/ui/src/components/harness-icon.tsx, packages/ui/src/components/harness-icons/, packages/ui/tests/harness-icon.test.ts, NOTICE.md | D8, D9, D11 | All 93 catalog icons render pure monochrome vectors with zero forbidden tags or URLs, and `licenses:check` passes | `bun run licenses:check && bun run check:ui-sdk && bun test packages/ui/tests/harness-icon.test.ts` | report |
| 6 | Render Sender Harness and HarnessIcon across all member UI surfaces and docs | W4 | integrator | apps/app/src/lib/workspace-shell-model.ts, apps/app/src/lib/m5-client-model.ts, apps/app/src/lib/agent-onboarding-model.ts, apps/app/src/components/feed/sender-badge.tsx, apps/app/src/components/feed/message-card.tsx, apps/app/src/components/oversight/oversight-message-blocks.tsx, apps/app/src/components/guest/guest-messages-panel.tsx, apps/app/src/components/connections/, apps/app/src/components/agents/, apps/app/src/components/oauth/oauth-target-selector.tsx, apps/app/src/components/conversations/, apps/web/src/app/docs/agents/page.tsx, apps/web/src/components/agent-guide-view.tsx, apps/app/tests/b03-agent-onboarding.test.ts, apps/app/tests/b03-oversight-web.test.ts, apps/app/tests/shareable-webmcp-s2.test.ts, apps/web/tests/b04-agent-docs.test.ts | D2, D5, D7, D10, D11 | Badge precedence, `surface="guest"` masking, 93-provider onboarding decoupling, 400-line cap, and `check:ui-sdk` pass | `bun run check:ui-sdk && bun test apps/app/tests/b03-agent-onboarding.test.ts apps/app/tests/b03-oversight-web.test.ts apps/app/tests/shareable-webmcp-s2.test.ts apps/web/tests/b04-agent-docs.test.ts` | approve ui |
| 7 | Add Playwright E2E, TLA+ formal model, ChangeProof, and gates | W5 | integrator | apps/app/e2e/rich-messages.spec.ts, apps/web/e2e/b04-agent-docs.spec.ts, formal/MessageSenderHarness.tla, formal/MessageSenderHarness.cfg, .astack/message-sender-harness-links.json, .astack/proof/message-sender-harness.json, .astack/proof/rich-message-presentation.json, .astack/archive/rich-message-presentation.json, tests/gates.test.ts | D1 | All repo gates, RLS suite, Playwright E2E, spec-drift, and R4 proof pass | `bun run check && bun run test:rls && bun run test:e2e:ui` | report |

## Proof

- `bun run check` passes all 8 gates (`format`, `lint`, `licenses`, `schema-drift`, `imports`, `ui-sdk`, `typecheck`, `test`).
- `bun run test:rls` passes all 8 RLS legs (`pgtap`, `db`, `runtime`, `api`, `worker`, `parity-doors`, `probe-providers`, `schema-drift-live`).
- `bun run test:e2e:ui` passes desktop and `390x844` mobile Playwright tests with 0 overflow and 0 axe violations.
- `astack check spec-drift .astack/message-sender-harness-links.json` and `astack check proof --base origin/main` pass.

## Premises

- `principal.kind = "machine"` maps only to active `agent` or `service` Participants, while `human` and `external-contact` never hold machine credentials. Falsifier. Any credential issuance path grants a `machine` principal to a `human` or `external_contact` row.
- Realtime SSE events stay pointer-only and carry no `senderHarness`, so guests refetch through the masked read path. Falsifier. `apps/api/src/realtime.ts` includes sender harness fields in PG `NOTIFY` or SSE payloads.
- Adding nullable `sender_harness text null` with `NOT VALID` checks in Migration 30 and running `VALIDATE CONSTRAINT` in Migration 31 keeps `ACCESS EXCLUSIVE` off table scans. Falsifier. Migration 30 runs an inline `VALIDATE CONSTRAINT` or edits `10_messaging.sql`.
- Member-only `primaryProvider` projection gates on both `principal.kind !== "external-contact"` and `participants.kind in ('agent', 'service')` so even a webhook-bearing External Contact sees `null`. Falsifier. An `external-contact` query to `workspaces.shell`, `participants.me`, or `participants.get` returns a non-null `primaryProvider`.

## Risks

- A future Drizzle query might join `public.messages` and try to read `sender_harness` directly as `nech_tenant`. Denying column `SELECT` to `nech_tenant` and adding `messages.sender_harness` to `SINGLE_READER_SOURCE_RULES` blocks both runtime and static regressions.
- Long custom harness labels up to 40 characters beside an icon could overflow narrow `390x844` mobile message headers. Badge text wrapping (`max-w-full`, `min-w-0`, `break-words`) and Playwright `390x844` overflow checks guard this.
- Bundling 93 SVG vectors could bloat `@nech/ui`, alter accessible names via `<title>`, or introduce malformed markup. Splitting pure path tuples into icon modules and running static SVG safety tests keeps bundle size small and blocks `<title>`, `<style>`, `<foreignObject>`, `<image>`, `<script>`, and external URLs.

## Unresolved questions

None.
