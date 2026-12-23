---
plan: chat-experience-and-avatars
tier: standard
status: active
home: repo
tracker: [#63]
delegate: off
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S1]
reviewed: 2026-12-23
terms: [Workspace, Participant, Connection, Conversation, Channel, Message, Thread, Mention, External Contact, Guest Web View, Agent Oversight, MCP Session, UI SDK Gate, Agent Preset, Sender Harness, Harness Catalog]
---

# Workspace members recognize every human, agent, and active Sender Harness on an uncluttered feed

Live `#nech`, `#general`, and Thread views show plain initials avatars, permanent row buttons, ungrouped UTC posts, and raw Markdown previews.
Existing `custom` Connections show `Custom` because users cannot change `provider` in UI.
This plan upgrades feed ergonomics, dual-layer avatars, brand icons, smart links, editable providers, MCP `clientInfo` fallback, and `#63` plain previews in one PR.
PostgreSQL and UI isolation keep Guest Web View masked to generic non-brand icons and zero workspace harness data.

## Goal

Goal. Make every human, persistent agent, and active Sender Harness recognizable across clean feeds, threads, and previews. Keep Guest Web View isolated.
Decision. How must Nech model and render dual-layer avatars, brand icons, smart links, `#63` previews, editable providers, and MCP `clientInfo` fallback?
Done when. `bun run check`, `bun run test:rls`, `bun run test:e2e:ui`, `astack check spec-drift .astack/chat-experience-and-avatars-links.json`, and `astack check proof --base origin/main` pass with 0 failures.

## Scope

- In. Pure `resolveParticipantAvatarSpec`, `resolveMcpClientInfoHarness`, `formatSmartLinkLabel`, and AST `toPlainMessagePreview` in `packages/contracts`. Six warm human avatar token pairs (12 tokens) in `packages/design-tokens`.
- In. Exhaustive `BRAND_ICON_THEMES` (117 icons with WCAG >= 3.0:1 contrast checks), `colorMode` plus `surface` on `HarnessIcon` and `LinkSiteIcon`, and `ParticipantAvatar` in `@nech/ui`. Monochrome SVG geometry and `NOTICE.md` hashes stay untouched.
- In. Migration 32 (`99m_chat_experience_and_connection_provider.sql`) grants `UPDATE (provider)`, updates `private.record_connection_audit`, and adds `private.update_connection_provider_in_tx`. It also projects Oversight `latestReply` identity plus additive newline-preserving `rawText` and `mentions` while keeping `snippet <= 160`.
- In. Atomic `connections.update` `provider` support across domain, application, DB, runtime, API, BFF, and `ConnectionDestinationCard`. Batched `latestReply` identity hydration, all five `#63` plain previews (including `oversight_search_messages_in_tx`), and stateful MCP `clientInfo` fallback.
- In. Member Feed and Thread polish with hover toolbars, 5-minute grouping, day dividers, and SSR-safe local times with UTC tooltips. It adds `max-w-4xl` prose width, tinted `@mention` chips, clickable rich `latestReply` bars, Unicode-safe initials, and compact thread headers.
- In. `ADR 0035` amending `ADR 0033 D1` and `ADR 0033 D3`, Playwright desktop and `390x844` mobile E2E, `ChatExperienceAndAvatars` TLA+ model, spec-links matrix, and `R4` ChangeProof.
- Out. Rich WYSIWYG composer rewrite (deferred to a follow-up PR), database-stored custom avatar uploads on `participants`, and external runtime favicon proxy fetches. Guest Web View brand icons and harness labels also stay out.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | goal | Deliver feed and thread polish, dual-layer avatars, harness identification, brand icons, smart links, and `#63` plain previews in one standard PR with R4 proof | Splitting into two PRs or adding a rich composer rewrite | two-way | user R1 | plan |
| D2 | rule | Render warm circular human monograms, neutral `Globe` external contacts, and rounded-square agent or service icon avatars (promoting harness over `custom`, deduplicating corner pips by `iconId`, omitting pips for custom labels) | Replacing the full agent avatar or showing duplicate `custom` pips | two-way | user R1 | plan |
| D3 | tech | Project harness identity onto `latestReply`, add `provider` to atomic `connections.update` via Migration 32 (`record_connection_audit` plus active inbound-secret lock), and apply stateful MCP `clientInfo` fallback on omitted `machine` sends at v5 | Immutable `provider`, plain `latestReply`, or MCP state in `ApiContext` | one-way | user R1 | ADR 0035 D1 |
| D4 | tech | Keep all 117 icons bundled in `@nech/ui` with zero external requests and add `BRAND_ICON_THEMES` verified at WCAG >= 3.0:1 across `#ffffff`, `#f1f4f8`, `#e8f0fe`, and tiles while keeping SVG geometry and `NOTICE.md` hashes unchanged | Server-proxied favicon fetches or hardcoded hex fills in SVG geometry | one-way | user R1 | ADR 0035 D2 |
| D5 | rule | Format bare URLs as compact smart pills (`github.com/owner/repo#64`, GitLab, Linear, `host/path`, keeping `http://` and non-default ports) with `ADR 0032 D2` mismatch hints, and strip Markdown plus mention UUIDs across all five `#63` previews via `toPlainMessagePreview` | Rewriting explicit Markdown labels or client-only regex stripping | two-way | user R1 | plan |
| D6 | rule | Move `Reply in thread`, `Edit`, `View history`, and `Delete` into a top-right hover and focus toolbar after body controls in DOM order without `pointer-events-none`, keeping clickable `latestReply` bars below and mobile touch controls visible | Permanent bottom bars or blocking Playwright clicks and Tab order | two-way | user R1 | plan |
| D7 | rule | Group consecutive live messages from one sender, kind, provider, and harness within 5 minutes on one local day (preserving `edited-badge` and breaking on tombstones, broadcasts, and replies), add day dividers, and render SSR-safe UTC-then-local timestamps | Bordered cards with repeated headers or `new Date()` SSR mismatches | two-way | user R1 | plan |
| D8 | rule | Limit desktop prose width to `max-w-4xl` while keeping wide tables and code blocks scrollable, render `@mentions` as tinted chips matching `#channel` pills, and place memory actions in a `flex-wrap` thread header toolbar | Edge-to-edge prose, bare underlined mentions, or buttons above thread root | two-way | user R1 | plan |
| D9 | rule | Preserve `ADR 0029` and `ADR 0033` Guest Web View isolation across `ParticipantAvatar`, `latestReply`, `HarnessIcon` (`surface`), and `LinkSiteIcon` so `surface="guest"` shows only neutral monograms and generic icons | Rendering workspace brand colors or harness metadata in Guest Web View | one-way | user R1 | ADR 0035 D2 |
| D10 | tech | Keep Oversight SQL `snippet <= 160` for zero-downtime rollout while emitting additive newline-preserving `rawText` (1,024 chars) and `mentions`, and run `toPlainMessagePreview` across all five `#63` surfaces including `oversight_search_messages_in_tx` | Widening SQL `snippet` in place or skipping oversight search hits | two-way | user R2 | ADR 0035 D1 |
| D11 | rule | Lock `chatgpt` and `grok` provider edits in `private.update_connection_provider_in_tx` only when an active or unexpired-overlap `inbound_verify` secret exists and provider changes, rejecting revoked targets for all roles | Permanent lock after secret revocation or blocking no-op updates | one-way | user R2 | ADR 0035 D1 |
| D12 | rule | Keep v5 payload hashing on effective `senderHarness` for stateful MCP `clientInfo` fallback (`name` before `title`, captured once on `openSession`), so cross-transport REST or stateless MCP retries must pass explicit `senderHarness` | Excluding fallback `senderHarness` from v5 hash or mutating on repeat `initialize` | one-way | user R2 | ADR 0035 D1 |

## Domain and effects

```domain
context Communication
agg  Message @ packages/contracts/src/rich-text-preview.ts: RichTextDocument, SendMessage -> MessagePosted
agg  Connection @ packages/domain/src/connections.ts: UpdatedConnectionSnapshot, UpdateConnectionProvider -> ConnectionProviderUpdated
inv  CE1 Message: MCP clientInfo fills omitted machine senderHarness at v5, latestReply masks guests, avatars mask guests and promote harness over custom, smart links keep exact hosts, and previews strip Markdown
inv  CE2 Connection: active owners, admins, or agent-owning members update provider only on active non-contact connections without inbound webhook signing lock
cap  MessageStore [clock] @ packages/db/src/messaging.ts: appendMessageInTx(write), hydrateConversationMessagesInTx(read)
cap  ConnectionStore [clock] @ packages/db/src/connections.ts: updateConnectionProviderInTx(write)
step applyMcpToolDefaultArguments : McpSendEnvelope -> MessageToAppend
step appendMessageInTx : MessageToAppend -> Eff<MessageStore.appendMessageInTx, AppendFailure | StorageFailure, PostedMessage>
flow mcpSend = applyMcpToolDefaultArguments >=> appendMessageInTx
law  L1 CE1 brand icons pass WCAG contrast, guests stay generic, latestReply masks guests, smart links keep exact hosts, and previews strip Markdown   check: prop chat-ux-avatar-links-previews
law  L2 CE2 non-owner, revoked, contact, and inbound-signed chatgpt or grok connections reject provider update   check: prop connection-provider-update-auth
law  L3 MessageStore stateful machine MCP fallback hashes v5, replays identically, and rejects blank, human, or guest senderHarness   check: prop mcp-clientinfo-harness-fallback
law  L4 ConnectionStore provider updates atomically persist valid slugs and audit events while preserving active credentials   check: prop connection-provider-update-tx
rung R4
```

## Sessions

### S1 Feed and thread ergonomics, dual-layer avatars, harness identification, brand-color icons, smart links, and plain previews

State. now
Depends on. None.
Exit.
- [criterion:CE-AVATAR-01] `resolveParticipantAvatarSpec` and `ParticipantAvatar` render warm Unicode-safe human monograms, neutral `Globe` external contacts, and rounded-square agent or service icon avatars. They promote catalog `senderHarness` over `custom`, deduplicate corner badges by `iconId`, suppress non-catalog pips, and mask `surface="guest"`.
- [criterion:CE-ICON-01] `BRAND_ICON_THEMES` covers all 117 `LinkIconId` entries at WCAG >= 3.0:1 across `#ffffff`, `#f1f4f8`, `#e8f0fe`, and tiles with zero external fetches. Monochrome SVG geometry and `NOTICE.md` hashes stay intact, and `surface="guest"` forces generic monochrome icons on both `HarnessIcon` and `LinkSiteIcon`.
- [criterion:CE-LINK-01] `formatSmartLinkLabel` compacts bare GitHub, GitLab, Linear, and web URLs while keeping exact hosts, `http://`, non-default ports, and `ADR 0032 D2` mismatch hints on explicit links. `toPlainMessagePreview` removes Markdown and mention UUIDs across all five `#63` preview surfaces.
- [criterion:CE-CONN-01] Migration 32 (`99m`) grants `UPDATE (provider)`, updates `private.record_connection_audit`, and adds `private.update_connection_provider_in_tx` with owner auth, revoked-target checks, `NB402`, no-op skip, and active inbound-secret lock. Atomic `connections.update` and `ConnectionDestinationCard` edit `provider` without dropping MCP sessions.
- [criterion:CE-MCP-01] Stateful MCP `Session` captures `initialize` `clientInfo` (`name` over `title`, <= 128 cp) once on `openSession` and injects `machine` fallback at v5 via `applyMcpToolDefaultArguments`. Explicit values, blank or `null` 400 errors, `custom` clients, human or guest callers, and stateless MCP stay unchanged.
- [criterion:CE-UI-01] Feed and Thread views render hover toolbars after body order without `pointer-events-none`, 5-minute grouping with `edited-badge`, and UTC-then-local times plus day dividers. They also add `max-w-4xl` width, tinted mentions, clickable `latestReply` bars, and `flex-wrap` header actions with 0 overflow, 0 hydration errors, and 0 axe findings.
- [criterion:CE-PROOF-01] `ADR 0035` (with `0033` backlink), Playwright desktop and `390x844` E2E, `ChatExperienceAndAvatars` TLA+ model, spec-links matrix, and R4 ChangeProof pass all gates.

Proof. `bun run check && bun run test:rls && bun run test:e2e:ui`

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Add pure avatar spec, initials, MCP resolver, smart link labels, and AST preview plus warm tokens | W1 | a | packages/design-tokens/src/tokens.ts, packages/design-tokens/src/tokens.generated.css, packages/contracts/src/participant-avatar.ts, packages/contracts/src/harness-catalog.ts, packages/contracts/src/rich-text-links.ts, packages/contracts/src/rich-text-preview.ts, packages/contracts/src/rich-text.ts, packages/contracts/src/index.ts, packages/contracts/tests/participant-avatar.test.ts, packages/contracts/tests/harness-catalog.test.ts, packages/contracts/tests/rich-text.test.ts | D1, D2, D3, D5, D9, D12 | Avatar matrix, Unicode initials, MCP hygiene, smart link host safety, and `#63` preview tests pass with 0 Effect imports | `bun run tokens:generate && bun run check:imports && bun test packages/contracts/tests/participant-avatar.test.ts packages/contracts/tests/harness-catalog.test.ts packages/contracts/tests/rich-text.test.ts` | report |
| 2 | Add Migration 32 SQL RPC, audit allowlist, provider grant, Oversight identity plus `rawText`, and pgTAP | W1 | integrator | packages/supabase/supabase/migrations/20261230000100_chat_experience_and_connection_provider.sql, packages/supabase/supabase/schemas/99m_chat_experience_and_connection_provider.sql, packages/supabase/supabase/tests/rls_isolation.test.sql, packages/db/tests/b17-schema-counts.test.ts, packages/db/tests/b09-delivery-inbox.test.ts, packages/db/tests/rls-pool.test.ts, packages/db/tests/b19-governance-sql.test.ts, packages/db/tests/b20-adapters-sql.test.ts | D3, D9, D10, D11 | `schema:drift`, pgTAP audit, active lock, revoked target, `NB402`, `snippet <= 160`, and 32-migration count tests pass | `bun run schema:drift && bun run test:pgtap && bun test packages/db/tests/b17-schema-counts.test.ts packages/db/tests/b09-delivery-inbox.test.ts packages/db/tests/rls-pool.test.ts packages/db/tests/b19-governance-sql.test.ts packages/db/tests/b20-adapters-sql.test.ts` | approve one-way |
| 3 | Wire atomic `connections.update` provider, batched `latestReply` hydration, and all five `#63` previews | W2 | integrator | packages/domain/src/connections.ts, packages/domain/src/messaging.ts, packages/application/src/connections.ts, packages/db/src/connections.ts, packages/db/src/messaging.ts#appendMessageInTx, packages/db/src/oversight.ts, packages/runtime/src/rls.ts, packages/runtime/src/runtime.ts, packages/domain/tests/messaging.test.ts, packages/db/tests/b02-member-onboarding.test.ts, packages/db/tests/b03-agent-onboarding.test.ts, packages/db/tests/b16-shell-projection.test.ts | D3, D5, D9, D10, D11 | Atomic rollback, zero realtime emit, guest-masked `latestReply` identity, and clean previews across all 5 `#63` surfaces pass | `bun test packages/domain/tests/messaging.test.ts packages/db/tests/b02-member-onboarding.test.ts packages/db/tests/b03-agent-onboarding.test.ts packages/db/tests/b16-shell-projection.test.ts` | report |
| 4 | Wire stateful MCP `clientInfo` fallback, `connections.update` API parity, and regenerated contracts | W3 | integrator | apps/api/src/mcp.ts#applyMcpToolDefaultArguments, apps/api/src/mcp-sessions.ts, apps/api/src/router.ts, apps/api/src/parity.ts, packages/contracts/src/contracts.generated.ts, apps/web/src/lib/reference.generated.ts, apps/api/tests/connections.test.ts, apps/api/tests/b02-member-onboarding.test.ts, apps/api/tests/b03-agent-onboarding.test.ts, apps/api/tests/cli-openapi-conformance.test.ts, apps/api/tests/cli-wire-golden.test.ts, apps/api/tests/fixtures/cli-wire-golden.v1.json | D3, D11, D12 | MCP fallback, repeat `initialize` immutability, reconnect replay vs cross-door `409`, blank or `null` 400, and `parity:doors` pass | `bun run parity:doors && bun test apps/api/tests/connections.test.ts apps/api/tests/b02-member-onboarding.test.ts apps/api/tests/b03-agent-onboarding.test.ts apps/api/tests/cli-openapi-conformance.test.ts apps/api/tests/cli-wire-golden.test.ts` | report |
| 5 | Add `BRAND_ICON_THEMES`, icon `colorMode` plus `surface`, and dual-layer `ParticipantAvatar` in `@nech/ui` | W3 | b | packages/ui/src/index.ts, packages/ui/src/components/harness-icons/brand-colors.ts, packages/ui/src/components/harness-icon.tsx, packages/ui/src/components/link-site-icon.tsx, packages/ui/src/components/participant-avatar.tsx, packages/ui/tests/harness-icon.test.tsx, packages/ui/tests/participant-avatar.test.tsx | D2, D4, D9 | All 117 brand themes pass WCAG >= 3.0:1 across all light surfaces and tiles, guests stay monochrome, and `check:ui-sdk` passes | `bun run check:ui-sdk && bun test packages/ui/tests/harness-icon.test.tsx packages/ui/tests/participant-avatar.test.tsx` | report |
| 6 | Upgrade Feed, Thread, Oversight, Guest, all five `#63` previews, and Connections provider editor in `apps/app` | W4 | integrator | apps/app/src/lib/shared.ts, apps/app/src/lib/message-feed-model.ts, apps/app/src/lib/workspace-shell-model.ts, apps/app/src/app/api/workspaces/[workspaceSlug]/connections/[connectionId]/route.ts, apps/app/src/components/feed/, apps/app/src/components/rich-message/, apps/app/src/components/message-feed.tsx, apps/app/src/components/thread-drawer.tsx, apps/app/src/components/memory/thread-memory-actions.tsx, apps/app/src/components/oversight/, apps/app/src/components/guest/guest-messages-panel.tsx, apps/app/src/components/connections/, apps/app/src/components/search-dialog.tsx, apps/app/src/components/quick-switcher.tsx, apps/app/tests/ | D2, D3, D4, D5, D6, D7, D8, D9, D10 | Unit and SSR tests pass across all 5 surfaces, all 5 `#63` previews, non-UTC grouping, `edited-badge`, provider edit, `check:ui-sdk`, and 400-line caps | `bun run check:ui-sdk && bun test apps/app/tests/rich-message.test.ts apps/app/tests/b03-agent-onboarding.test.ts apps/app/tests/b03-oversight-web.test.ts apps/app/tests/shareable-webmcp-s2.test.ts apps/app/tests/m5-web.test.ts` | approve ui |
| 7 | Add `ADR 0035`, desktop, mobile, and timezone Playwright E2E, TLA+ formal model, ChangeProof, and gates | W5 | integrator | docs/adr/0035-chat-avatars-brand-icons-and-mcp-harness-fallback.md, docs/adr/0033-message-sender-harness.md, docs/adr/README.md, apps/app/e2e/rich-messages.spec.ts, apps/app/e2e/b16-threads.spec.ts, apps/app/e2e/b16-memory.spec.ts, apps/app/e2e/b03-agent-onboarding.spec.ts, formal/ChatExperienceAndAvatars.tla, formal/ChatExperienceAndAvatars.cfg, .astack/chat-experience-and-avatars-links.json, .astack/proof/chat-experience-and-avatars.json, .astack/proof/message-sender-harness.json, .astack/archive/message-sender-harness.json, tests/gates.test.ts | D1, D3, D4, D9, D10, D11, D12 | All repo gates, RLS suite, Playwright E2E (desktop, `390x844` touch, non-UTC timezone, 0 overflow, 0 hydration errors, 0 axe), `astack check adr`, spec-drift, and R4 proof pass | `bun run check && bun run test:rls && bun run test:e2e:ui` | report |

## Proof

- `bun run check` passes all 8 gates (`format`, `lint`, `licenses`, `schema-drift`, `imports`, `ui-sdk`, `typecheck`, `test`).
- `bun run test:rls` passes all 8 RLS legs (`pgtap`, `db`, `runtime`, `api`, `worker`, `parity-doors`, `probe-providers`, `schema-drift-live`).
- `bun run test:e2e:ui` passes desktop, mobile `390x844` touch, and non-UTC timezone Playwright checks with 0 overflow, 0 hydration errors, and 0 axe findings.
- `astack check adr --base origin/main` (0 findings on `0033`/`0035`), `astack check spec-drift .astack/chat-experience-and-avatars-links.json`, and `astack check proof --base origin/main` pass.

## Premises

- Stateful MCP `POST /mcp` tool calls run in a fresh `runRequestTransport` per request. `Session` must capture `clientInfo` once on `openSession` and thread `McpSessionClientState` across calls. Falsifier. A stateful `messages_send` call drops `senderHarness`, or a duplicate `initialize` mutates it.
- `private.record_connection_audit` enforces a strict allowlist, and `private.lookup_webhook_binding` keys inbound verification on active `inbound_verify` secrets for `chatgpt` and `grok`. Migration 32 must extend the allowlist and lock active inbound-signed edits. Falsifier. Updating `provider` hits an audit error, fails a no-op, or edits an active signed `chatgpt` connection.
- Placing the top-right hover toolbar after body controls in DOM order without `pointer-events-none` keeps `Delete -> Tab -> Copy`, unhovered clicks, and `latest-reply` exact text intact. Falsifier. Any existing click, `Tab` traversal, or `latest-reply` check fails on desktop or `390x844`.
- Rendering deterministic UTC timestamps and absolute UTC date dividers during SSR before switching to browser local timezone after mount prevents React hydration errors. Falsifier. Playwright records `#418` or `#425` under `America/Los_Angeles` or `Asia/Tokyo` across midnight.

## Risks

- Changing `connections.provider` on a live connection must not fire `connections_notify_realtime` and drop active MCP sessions. Keep the trigger scoped to lifecycle columns and verify zero notifications in DB tests.
- Bright brand colors (for example yellow or cyan marks) can fail WCAG non-text contrast on white or tinted cards. Asserting >= 3.0:1 against `#ffffff`, `#f1f4f8`, `#e8f0fe`, and tiles blocks regressions.
- Widening SQL `latestReply.snippet` in place breaks pre-deploy API decoders (`ThreadReplyPreviewSchema` max 160 code points) during rolling deploys. Additive `rawText` and `mentions` keep rolling deploys zero-downtime safe.

## Unresolved questions

None.
