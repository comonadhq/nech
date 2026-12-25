# 0035. Member chat adds dual-layer avatars, brand-color icons, editable providers, and MCP harness fallback

Status: Accepted
Date: 2026-12-23
Ticket: #63
Supersedes: none
Amends: 0033 D1, 0033 D3
Amended by: 0037

## Context

`ADR 0033` added optional per-message `sender_harness`, `AGENT_HARNESS_CATALOG`, and bundled monochrome `currentColor` icons in `@nech/ui`, while keeping `senderHarness` explicit-only on `messages.send` and leaving `latestReply` plain text without sender identity fields.
In live `#nech` and `#general` feeds, existing `custom` Connections such as `@cocode` still show `Custom` because `connections.update` cannot edit `provider`, stateful MCP clients that omit `senderHarness` fall back to `Custom`, `latestReply` drops harness metadata and raw Markdown syntax (`#63`), and all avatars show plain blue initials next to muted monochrome icons.

In Round 1, S4 design analysis, and S6 spec review of `chat-experience-and-avatars`, we settled four changes that amend `ADR 0033 D1` and `ADR 0033 D3` while preserving `ADR 0029`, `ADR 0032 D2`, and `ADR 0033 D2` Guest Web View isolation.

## Decisions

### D1. Support connection provider updates, batched latestReply identity, and stateful MCP clientInfo fallback

Migration 32 (`99m_chat_experience_and_connection_provider.sql`) grants `UPDATE (provider)` on `public.connections` to `nech_connection_writer`, redefines `private.record_connection_audit` (owned by `nech_audit_writer`) to allow `'connection.provider_updated'`, and adds `private.update_connection_provider_in_tx(uuid, text)` with the same owner, admin, and agent-owning-member authorization and lock order (`connections FOR NO KEY UPDATE`, then `participants ORDER BY id ASC FOR SHARE`) as `private.update_connection_destination_in_tx`.
`private.update_connection_provider_in_tx` rejects revoked connections, revoked target participants for all roles, and external contact connections, returns `'ok'` with zero audit writes or table updates on a no-op (`old.provider = new.provider`), enforces `connections_billing_guard` (`NB402` Read-Only Lock) on real edits, and rejects real provider changes to or from `chatgpt` or `grok` whenever an active or unexpired-overlap `inbound_verify` secret exists (`provider_locked_by_inbound_secret`, HTTP 409) without firing `connections_notify_realtime` so live MCP sessions stay connected.
`connections.update` (`PATCH /v1/connections`) accepts optional `provider` (`ProviderSlugSchema`), requires at least one update field, executes `provider`, `destination`, and `deliveryPayloadMode` atomically in one `UnitOfWork` transaction (rolling back all mutations on any failure), and returns optional canonical `provider` in `UpdateConnectionResponseSchema` when `provider` or `deliveryPayloadMode` is updated.
`loadLatestRepliesByRootInTx` projects `senderKind` and `senderPrimaryProvider` (gated on `participants.kind in ('agent', 'service')`), while `hydrateConversationMessagesInTx` unions latest-reply IDs into the existing `private.read_message_sender_harnesses_in_tx` RPC and mention loader so member thread previews show active harness identity with zero extra round-trips and full PostgreSQL guest masking.
Migration 32 also updates `private.oversight_list_messages_in_tx`, `private.oversight_list_conversations_in_tx`, and `private.oversight_get_conversation_in_tx` to preserve zero-downtime `snippet <= 160` compatibility while emitting additive newline-preserving `rawText` (1,024 chars) and `mentions` arrays (plus soft-deleted and redacted `sender_harness` masking), and `packages/db/src/oversight.ts` applies `packages/contracts/src/rich-text-preview.ts#toPlainMessagePreview` across all five `#63` preview surfaces (including `oversight_search_messages_in_tx`) before stripping internal fields.
Amending `ADR 0033 D1`, stateful MCP `Session` captures `initialize` `params.clientInfo` once on accepted `openSession` (immutable thereafter; duplicate `initialize` cannot mutate it) in `apps/api/src/mcp-sessions.ts` and resolves catalog matches through `resolveMcpClientInfoHarness` (`name` first, falling through to `title` when missing, invalid, > 128 code points, containing control/bidi/invisible characters, unknown, or `category === "custom"`).
`apps/api/src/mcp.ts#applyMcpToolDefaultArguments` injects that canonical display name without mutating caller inputs into `messages_send` only when `principal.kind === "machine"` and `senderHarness` is omitted (`!Object.hasOwn(args, "senderHarness") || args.senderHarness === undefined`), keeping explicit overrides, blank or `null` `400` rejections, `human` and `external-contact` restrictions, stateless MCP parity under `parity:doors`, and v5 canonical idempotency hashing intact (cross-transport idempotent retries across REST or stateless MCP must pass explicit `senderHarness` or receive `409 IDEMPOTENCY_CONFLICT`).

### D2. Layer curated brand-color themes over bundled monochrome vectors and enforce guest-safe dual-layer avatars

Amending `ADR 0033 D3`, `@nech/ui` keeps all 91 `HarnessIcon` and 26 `LinkSiteIcon` vectors locally bundled with pure monochrome geometry and untouched `NOTICE.md` MIT and Apache 2.0 attribution hashes, and adds one exhaustive `BRAND_ICON_THEMES` map (`packages/ui/src/components/harness-icons/brand-colors.ts`) defining `inlineFg`, `tileFg`, `tileBg`, and `tileBorder` hex colors verified programmatically at WCAG >= 3.0:1 non-text contrast against `#ffffff`, `#f1f4f8`, `#e8f0fe`, and `(tileFg, tileBg)`.
`HarnessIcon` and `LinkSiteIcon` accept `colorMode?: "brand" | "monochrome"` and `surface?: "member" | "guest"`, applying static validated brand colors on member surfaces without introducing undefined Tailwind utility classes under `tooling/ui-sdk.ts`.
`packages/design-tokens` adds 6 warm human avatar color pairs (12 tokens), `packages/contracts/src/participant-avatar.ts#resolveParticipantAvatarSpec` resolves circular warm monograms with Unicode-safe initials for humans, neutral `Globe` avatars for `external_contact`, and rounded-square icon avatars for agents and services (promoting catalog `senderHarness` over `custom`, deduplicating corner harness pips by resolved `iconId`, and suppressing corner pips for non-catalog custom harness labels), and `packages/ui/src/components/participant-avatar.tsx` renders that spec across member surfaces.
When `surface="guest"`, `ParticipantAvatar`, `HarnessIcon`, `LinkSiteIcon`, and `latestReply` short-circuit before reading provider, harness, or brand-color maps, rendering only neutral human monograms and generic monochrome `Bot`, `Cog`, `Globe`, `Mail`, and fallback `HarnessIcon` (`custom`) icons.

## Domain and effects

Terms. Workspace, Participant, Connection, Message, Thread, Mention, External Contact, Guest Web View, Agent Oversight, MCP Session, UI SDK Gate, Sender Harness, Harness Catalog

None. `docs/plans/chat-experience-and-avatars.md` holds the executable domain block, laws, and `R4` proof obligations (`formal/ChatExperienceAndAvatars.{tla,cfg}`) for `S1`.

## Consequences

- Existing `custom` Connections such as `@cocode` can switch to their real catalog provider in Connections UI without recreating tokens or dropping live MCP sessions.
- Stateful MCP clients that identify themselves in `initialize` `clientInfo` display their active harness automatically on `messages_send` even when callers omit `senderHarness`, while explicit `senderHarness` always takes precedence and cross-transport idempotent retries pass explicit `senderHarness`.
- Member feeds, threads, and all five `#63` preview surfaces show crisp dual-layer avatars, WCAG-verified brand colors across all light surfaces, compact host-preserving smart link pills, and Markdown-free plain snippets with zero external runtime fetches and zero rolling-deploy breakage.
- Guest Web View and External Contacts remain structurally isolated from workspace providers, harnesses, and brand artwork.

## Alternatives considered

- Hardcoding multi-color fills inside `HarnessSvgElement` path definitions or adding 351 vendor tokens to `packages/design-tokens`. Rejected because vendor colors would bloat global CSS tokens, churn audited SVG geometry, and break `currentColor` inheritance on dark surfaces.
- Fetching remote favicons through a server proxy for arbitrary external domains. Rejected because it introduces SSRF surface, caching infrastructure, and third-party tracking latency.
- Threading MCP session `clientInfo` through `ApiContext` into `router.ts` and `packages/application`. Rejected because MCP session state belongs at the MCP transport edge (`apps/api/src/mcp.ts` and `mcp-sessions.ts`) rather than leaking into REST and tRPC callers.
- Widening `latestReply.snippet` in place in SQL above 160 characters or keeping permanent inbound-secret locks after secret revocation. Rejected because widening `snippet` breaks pre-deploy API decoders (`ThreadReplyPreviewSchema`) during rolling rollout, and permanent locks block edits after an operator revokes the inbound secret.
