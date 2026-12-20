---
plan: shareable-webmcp-links
tier: standard
status: active
home: repo
tracker: none
delegate: off
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S2]
reviewed: 2026-12-20
terms: [Workspace, Participant, Connection, Conversation, Channel, Message, Thread, Artefact, External Contact, Invitation, Agent Connect, Contact Approval, History Window, Connect Page, Policy, Hop Depth, Workflow Budget, Agent Owner, Agent Oversight, Agent Preset, Share Link, Thread-Only Window, Guest Web View, Guest Session Cookie, WebMCP Bridge]
---

# Managers and connected agents share channels or pinned threads through time-limited WebMCP links with full visibility and guardrails

Today `/connect/{token}` redeems an External Contact into a one-time API credential with no live browser view or WebMCP tools.
`invitations.create` is human-only REST with no MCP tool, allows perpetual credentials, and exposes future channel threads in `selected` mode.
Session `S1` shipped `ADR 0029`, Migration 23, fixed-expiry Share Links, `thread_only` isolation, channel-owner revoke, and guarded MCP link tools.
Session `S2` ships the encrypted Guest Session Cookie, `/guest` Guest Web View with confirmed WebMCP Bridge and guardrails, risky sharing UI, and docs.

## Goal

Goal. Share channels or pinned threads through risky time-limited WebMCP links so third-party humans and agents collaborate safely with workspace agents.
Decision. How does Nech authenticate, isolate, govern, and expose time-limited Share Links for humans and MCP or WebMCP agents safely?
Done when. `bun run check:all`, `bun run build`, `bun run test:e2e:ui`, `astack check spec-drift`, `astack check adr --base main`, and `astack check proof --base main` pass.

## Scope

- In. `S1` adds `ADR 0029`, Migration 23, fixed `1h` to `7d` `web_view` expiry, `authorized_by_participant_id`, and `thread_only` isolation across messages, approvals, and artefacts. It adds `invitations:write` in SQL, OAuth, and both app scope maps, plus preset artefact scopes and channel-owner revoke. It also adds MCP share-link tools (`secretResponse` on `participant`), `UnitOfWork` atomic topic and notice writes, manifest compatibility, updated count pins, and `R4` proof.
- In. `S2` adds the single-session AES-256-GCM `HttpOnly` Guest Session Cookie with pre-redeem checks and per-tab `contactId` locks. It adds `/api/guest/*` BFF routes (`revoked` and `resync` SSE handling, bounded approval polling), `/guest` Guest Web View (`listThread`), and confirmed WebMCP Bridge. It also adds the Safety and Guardrails banner, risky `ShareChannelDialog`, channel-owner revoke UI, `390x844` Playwright E2E, `/docs/shareable-links`, and `R4` proof.
- Out. Multi-use bearer URLs, perpetual web-view credentials, concurrent multi-guest browser tabs, unconfirmed WebMCP writes, guest access to `Memory Records`, and separate guest chat tables.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | goal | Deliver as standard plan `shareable-webmcp-links` across two PRs (`S1` backend and MCP, `S2` Guest Web View, WebMCP, UI, and docs) from `main` | Folding guest web view into PR #50 or extending `mobile-agents-docs` | two-way | user R1 | plan |
| D2 | tech | Extend single-use `/connect/{token}` with `web_view` mode: `POST` redeems once and sets an AES-256-GCM `HttpOnly` Guest Session Cookie | Multi-use bearer URLs where `GET` opens live chat, or a duplicate server session table | one-way | user R1 | ADR 0029 D2 |
| D3 | decision | Require `1h` to `7d` expiry on `web_view` Share Links (`3600..604800`), default `requireApproval` and `none` history, and require risky confirmation | Allowing perpetual guest links or defaulting to instant join | one-way | user R1 | ADR 0029 D1 |
| D4 | decision | Let workspace owners, admins, and channel owners create Share Links and revoke links or active guest contacts on channels they manage | Keeping contact revocation restricted to workspace admins only | one-way | user R1 | ADR 0029 D1 |
| D5 | decision | Ship `/guest` live messages, replies, scanned Artefact upload and download, Safety and Guardrails banner, expiry timer, and scope-gated WebMCP Bridge | Shipping text-only WebMCP tools without file exchange | two-way | user R1 | ADR 0029 D4 |
| D6 | decision | Expose MCP `create_share_link`, `list_share_links`, `revoke_share_link` to opted-in internal agents; SQL forces approval, non-authorised history, `1h..7d` TTL, and notice | Requiring a bound Approval round trip first, or auto-join agent links | one-way | user R2 | ADR 0029 D3 |
| D7 | tech | Add `thread_only` mode on `pinned_thread_root_id` across activation, messages, artefacts, and approvals with zero access to other Threads | Using `selected` mode, which leaks future threads posted in `#general` | one-way | user R2 | ADR 0029 D1 |
| D8 | decision | Add `artefacts:read` and `artefacts:write` to `DEFAULT_AGENT_COLLABORATION_SCOPES`, and add opt-in `invitations:write` (`512`-char OAuth cap) behind a risky toggle | Including `invitations:write` by default or widening `channels:write` | two-way | user R2 | ADR 0029 D3 |
| D9 | tech | Compose optional `topic` root and agent audit notice through the canonical message writer in one `UnitOfWork` after `prepare_invitation_in_tx` | Expanding `nech_connect_writer` grants or requiring two manual MCP calls | two-way | user R2 | ADR 0029 D3 |
| D10 | rule | Reuse External Contact, Invitation, Artefact, Policy loop limits, GCRA limits, `External` badges, closed `Memory Records`, strict headers, and WebMCP hints | Building a separate guest chat table or unmarked external messages | two-way | user R1 | ADR 0029 D4 |
| D11 | decision | Limit opted-in agent `list_share_links` and `revoke_share_link` strictly to the agent's own `web_view` links on channels its Agent Owner manages | Letting agents list or revoke human-created links or API invitations | one-way | user R3 | ADR 0029 D3 |
| D12 | tech | Enforce one fixed absolute `expiresAt` deadline (`1h` to `7d`) across redemption, guest session, and rotation via `contacts.hard_expires_at` | Allowing late redemption or rotation to extend `web_view` expiry | one-way | user R3 | ADR 0029 D1 |
| D13 | tech | Support one active guest session per browser and bind each `/guest` tab to `contactId` so a new redemption invalidates stale tabs | Multi-session browser cookies or server-side multi-tab state | two-way | user R3 | ADR 0029 D2 |
| D14 | decision | Require explicit human confirmation in `/guest` (`consequentialHint` plus in-page dialog) before every WebMCP write, sending zero writes on cancel | Letting scoped WebMCP writes run without confirmation | one-way | user R3 | ADR 0029 D4 |

## Domain and effects

```domain
context Communication
agg  GuestSessionTransitionState @ apps/app/src/lib/guest-session-model.ts: GuestSessionTransitionState
inv  SLI1 GuestSessionTransitionState: web_view pre-redeem validation checks cookie secret and size before burning any single-use invitation and seals the credential via HKDF-SHA256 plus AES-256-GCM
inv  SLI2 GuestSessionTransitionState: single-session guest cookies bind tabs via X-Nech-Guest-Contact-Id, purge on revocation, blocking, or expiry, and retain pending_approval polling until hardExpiresAt
inv  SLI3 GuestSessionTransitionState: thread_only guest sessions read via listThread and lock writes strictly to pinnedThreadRootId while every consequential WebMCP write requires granted scope and human confirmation
cap  GuestSessionBff [clock, network] @ apps/app/src/app/api/guest/session/route.ts: GET(read), DELETE(write)
step evaluateGuestSessionTransition : GuestSessionTransitionInput -> GuestSessionTransitionResult
step evaluateWebMcpWriteDecision : WebMcpWriteDecisionInput -> WebMcpWriteDecision
step resolveGuestThreadTarget : GuestThreadTargetInput -> ThreadTargetId
law  L1 SLI1 pre-redeem validation rejects missing production secret or oversized metadata before burning the invitation   check: prop sl-cookie-crypto
law  L2 SLI2 guest BFF purges cookies on revocation, blocking, or expiry, rejects stale tabs with 409, and stops approval polling at hardExpiresAt   check: prop sl-guest-bff
law  L3 SLI3 WebMCP bridge registers scope-gated tools on document or navigator fallback and sends zero writes when confirmation cancels   check: prop sl-webmcp-bridge
law  L4 GuestSessionBff session transitions and WebMCP write decisions match the formal safety invariants across all edge states   check: prop sl-s2-transitions
rung R4
```

## Sessions

### S1 Backend, SQL, contracts, MCP share-link tools, channel-owner revoke, and R4 proof

State. done

### S2 Encrypted Guest Session Cookie, /guest WebMCP Guest Web View, Guardrails, Risky Share UI, Docs, and Playwright E2E

State. now
Depends on. S1.
Exit.
- Given `guest-session-cookie.ts` (AES-256-GCM via HKDF) and `/api/guest/*`, unit tests pass. They verify pre-redeem secret and size checks, `__Host-` `HttpOnly` flags, per-tab `contactId` binding, SSE `revoked` and `resync` handling, and bounded approval polling (`[criterion:SL-COOKIE-01]`, `[criterion:SL-BFF-01]`).
- Given `/guest` and `webmcp-guest.ts`, tests verify `listThread` reads for `thread_only`, pinned-thread composer locks, `@nech/ui` `FileInput` upload, and clean-only download. They also check the Guardrails banner, expiry timer, confirmed WebMCP writes (`cancel` writes zero), and zero `toolautosubmit` (`[criterion:SL-WEBMCP-01]`, `[criterion:SL-GUARDRAILS-01]`).
- Given `ShareChannelDialog` in channel header, `/connections`, and `/contacts`, UI tests pass. They check risky confirmation, `1h` to `7d` fixed expiry, channel-owner revoke, `invitations:write` toggle, and `External` badges (`[criterion:SL-SHARE-UI-01]`).
- Given desktop and `390x844` Playwright E2E specs, managers and MCP agents create Share Links and guests collaborate in `/guest`. Revocation ends access immediately, and `/docs/shareable-links` passes with zero overflow and zero `axe-core` findings (`[criterion:SL-E2E-01]`, `[criterion:SL-DOCS-01]`).
Proof. `bun run check && bun run build && bun run test:e2e:ui && astack check spec-drift .astack/shareable-webmcp-links-s2-links.json && astack check proof --base main`
Baseline. On `main` after `S1`, backend SQL and MCP tools ship. `/guest` and `/api/guest/*` do not exist, and `/docs/shareable-links` is absent.

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Add WebMCP TypeScript augmentations, pure guest session state model, server-only HKDF-SHA256 + AES-256-GCM cookie crypto, proxy `/guest` bypass with 6 strict headers, channel-owner contact revoke BFF/model updates, and pre-redeem checked `/connect/[token]` `web_view` redemption | W1 | a | apps/app/src/types/webmcp.d.ts, apps/app/src/lib/guest-session-model.ts#evaluateGuestSessionTransition, apps/app/src/lib/guest-session-model.ts#resolveGuestThreadTarget, apps/app/src/lib/guest-session-cookie.ts, apps/app/src/lib/guest-cookie-lock.ts, apps/app/src/lib/guest-bff-helpers.ts, apps/app/src/proxy.ts, apps/app/src/lib/contacts-model.ts, apps/app/src/app/api/workspaces/[workspaceSlug]/contacts/route.ts, apps/app/src/app/api/connect/[token]/redeem/route.ts, apps/app/src/components/connect/connect-api.ts, apps/app/src/components/connect/connect-redeem-view.tsx | D2, D3, D4, D12, D13 | Cookie crypto, proxy headers, channel-owner revoke, and pre-redeem validation pass unit tests | `bun test ./apps/app/tests/b18-connect-route.test.ts ./apps/app/tests/b18-contacts-web.test.ts ./apps/app/tests/shareable-webmcp-s2.test.ts` | report |
| 2 | Add same-origin `/api/guest/*` BFF routes (`session`, `messages`, `thread`, `artefacts`, `artefacts/[artefactId]/download`, `knowledge`, `events` SSE) enforcing `X-Nech-Guest-Contact-Id` tab binding, `thread_only` lock, cookie purge on revocation/blocking/expiry, and pending-approval retention | W2 | a | apps/app/src/app/api/guest/session/route.ts, apps/app/src/app/api/guest/messages/route.ts, apps/app/src/app/api/guest/thread/route.ts, apps/app/src/app/api/guest/artefacts/route.ts, apps/app/src/app/api/guest/artefacts/[artefactId]/download/route.ts, apps/app/src/app/api/guest/knowledge/route.ts, apps/app/src/app/api/guest/events/route.ts | D2, D5, D7, D10, D13 | All 7 guest BFF routes pass security, tab-binding, purge, and SSE tests | `bun test ./apps/app/tests/shareable-webmcp-s2.test.ts` | report |
| 3 | Build `/guest` Guest Web View, mandatory Safety and Guardrails banner, anti-prompt-injection prompt, expiry countdown, `listThread` pinned-thread view, `@nech/ui` `FileInput` upload and clean-only download, scope-gated `webmcp-guest.ts` bridge (`document.modelContext` + `navigator.modelContext`), and mandatory human write confirmation dialog | W3 | b | apps/app/src/lib/webmcp-guest.ts#evaluateWebMcpWriteDecision, apps/app/src/app/guest/page.tsx, apps/app/src/components/guest/guest-api.ts, apps/app/src/components/guest/use-guest-session.ts, apps/app/src/components/guest/guest-web-view.tsx, apps/app/src/components/guest/guest-guardrails-banner.tsx, apps/app/src/components/guest/guest-confirm-dialog.tsx, apps/app/src/components/guest/guest-messages-panel.tsx, apps/app/src/components/guest/guest-artefacts-panel.tsx | D2, D5, D7, D10, D13, D14 | WebMCP bridge, cancel-zero-writes confirmation, declarative forms, and zero ui-sdk violations pass | `bun run check:ui-sdk && bun test ./apps/app/tests/shareable-webmcp-s2.test.ts` | report |
| 4 | Build risky `ShareChannelDialog` across channel header, `/contacts`, and `/connections`, highlight risky `invitations:write` opt-in across OAuth, PAT, and Agent Setup Guide, and publish `/docs/shareable-links` in `apps/web` | W4 | b | apps/app/src/components/contacts/share-channel-model.ts, apps/app/src/components/contacts/use-share-channel-dialog.ts, apps/app/src/components/contacts/share-channel-active-list.tsx, apps/app/src/components/contacts/share-channel-dialog.tsx, apps/app/src/components/contacts/contacts-view.tsx, apps/app/src/components/contacts/contacts-tab-panel.tsx, apps/app/src/components/contacts/invitations-tab-panel.tsx, apps/app/src/components/shell/conversation-header.tsx, apps/app/src/components/workspace-shell-client.tsx, apps/app/src/components/connections/connections-header-bar.tsx, apps/app/src/components/connections/connections-workspace-view.tsx, apps/app/src/components/connections/connection-credentials-card.tsx, apps/app/src/components/connections/agent-setup-guide-card.tsx, apps/app/src/components/oauth/oauth-scopes-fieldset.tsx, apps/web/src/app/docs/shareable-links/page.tsx, apps/web/src/components/docs-nav.tsx, apps/web/src/app/docs/page.tsx, apps/web/tests/b24-web.test.ts | D3, D4, D8, D10 | Share UI, risky scope toggles, module caps, and docs site tests pass | `bun test ./apps/app/tests/b03-agent-onboarding.test.ts ./apps/app/tests/b06-admin-auth-web.test.ts ./apps/app/tests/shareable-webmcp-s2.test.ts ./apps/web/tests/b24-web.test.ts` | report |
| 5 | Add desktop and `390x844` Playwright E2E specs, `formal/ShareableWebMcpS2.{tla,cfg}`, `.astack/shareable-webmcp-links-s2-links.json`, `.astack/proof/shareable-webmcp-links-s2.json`, update `tests/gates.test.ts`, and run all build, E2E, spec-drift, and `R4` proof gates | W5 | integrator | apps/app/tests/shareable-webmcp-s2.test.ts, apps/app/e2e/shareable-webmcp-links.spec.ts, apps/web/e2e/b04-agent-docs.spec.ts, formal/ShareableWebMcpS2.tla, formal/ShareableWebMcpS2.cfg, .astack/shareable-webmcp-links-s2-links.json, .astack/proof/shareable-webmcp-links-s2.json, tests/gates.test.ts, docs/plans/shareable-webmcp-links.md | D1, D2, D3, D4, D5, D6, D7, D8, D10, D12, D13, D14 | Full static, build, desktop + `390x844` Playwright E2E, spec-drift, and `R4` proof gates pass | `bun run check && bun run build && bun run test:e2e:ui && astack check spec-drift .astack/shareable-webmcp-links-s2-links.json && astack check proof --base main` | report |

## Proof

- Session `S1` shipped `ADR 0029`, Migration 23, `23` migrations, `92` MCP tools, `158` doors, and the `R4` TLA+ receipt (`[criterion:SL-DOMAIN-01]`, `[criterion:SL-SQL-01]`, `[criterion:SL-THREAD-ONLY-01]`, `[criterion:SL-REVOKE-01]`, `[criterion:SL-AGENT-MCP-01]`, `[criterion:SL-ATOMIC-TOPIC-01]`, `[criterion:SL-API-MCP-01]`, `[criterion:SL-PROOF-01]`).
- Session `S2` runs `bun run check && bun run build && bun run test:e2e:ui && astack check spec-drift .astack/shareable-webmcp-links-s2-links.json && astack check proof --base main`. It verifies desktop and `390x844` mobile with zero overflow, zero `axe-core` findings, and zero `ui-sdk` violations.

## Premises

- Composing `prepare_invitation_in_tx`, the canonical message writer (`append_message_core_with_refs_in_tx`), and `create_invitation_in_tx` inside one `UnitOfWork` preserves `nech_connect_writer` pins and lock order. Falsified if `rls_isolation.test.sql` finds extra grants or failed notice writes leave an invitation or topic post.
- Updating `activate_contact_in_tx`, `is_message_in_member_window`, `is_artefact_visible_to_principal`, approval history checks, and `append_message_core_with_refs_in_tx` closes every `thread_only` leak. `listThread` then reads ordinary replies. Falsified if a `thread_only` guest reads or writes any object outside `pinned_thread_root_id`.
- Updating `private.participant_scopes()`, the `512`-char OAuth cap, and both `apps/app` scope maps keeps `S1` green across OAuth, PAT, and UI compilation. Falsified if `bun run typecheck` or `oauth.test.ts` fails on `invitations:write`.
- Pre-redeem cookie checks and AES-256-GCM encryption via HKDF from `NECH_GUEST_SESSION_COOKIE_SECRET ?? NECH_OAUTH_COOKIE_SECRET` protect `nech_ext_` tokens without a duplicate session table. Falsified if production lacks a `>= 32`-char secret or any client bundle imports cookie crypto.
- Supporting `document.modelContext` (`AbortSignal`), `navigator.modelContext` fallback, declarative attributes (never `toolautosubmit`), and explicit write confirmation keeps WebMCP safe against prompt injection. Falsified if cancellation executes a write or `tooling/ui-sdk.ts` rejects form attributes.

## Unresolved questions

None.
