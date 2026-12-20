---
plan: shareable-webmcp-links
tier: standard
status: active
home: repo
tracker: none
delegate: off
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S1]
reviewed: 2026-12-20
terms: [Workspace, Participant, Connection, Conversation, Channel, Message, Thread, Artefact, External Contact, Invitation, Agent Connect, Contact Approval, History Window, Connect Page, Policy, Hop Depth, Workflow Budget, Agent Owner, Agent Oversight, Agent Preset, Share Link, Thread-Only Window, Guest Web View, Guest Session Cookie, WebMCP Bridge]
---

# Managers and connected agents share channels or pinned threads through time-limited WebMCP links with full visibility and guardrails

Today `/connect/{token}` redeems an External Contact into a one-time API credential with no live browser view or WebMCP tools.
`invitations.create` is human-only REST with no MCP tool, allows perpetual credentials, and exposes future channel threads in `selected` mode.
Session `S1` ships `ADR 0029`, Migration 23, fixed-expiry Share Links, `thread_only` isolation, channel-owner revoke, and guarded MCP link tools.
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
agg  ShareLinkState @ packages/domain/src/share-links.ts: ShareLinkState
inv  SLI1 ShareLinkState: web_view Share Links enforce fixed expiresAt in 3600..604800 across redeem and rotate via hard_expires_at, and thread_only isolates reads, artefacts, approvals, and replies to pinned_thread_root_id
inv  SLI2 ShareLinkState: agent Share Links store authorized_by_participant_id separately, recheck owner and agent on preview and redeem, force requireApproval true and non-authorised history, and restrict agent list and revoke to own web_view links
inv  SLI3 ShareLinkState: channel owners revoke External Contacts strictly for channels they manage under both pre-lock and post-lock checks while block and unblock stay workspace-admin only
cap  ShareLinkTx [clock] @ packages/db/src/agent-connect.ts: createInvitationInTx(write), revokeContactInTx(write)
step evaluateShareLinkPolicy : ShareLinkPolicyInput -> ShareLinkPolicyDecision
step evaluateThreadOnlyVisibility : ThreadOnlyVisibilityInput -> boolean
step evaluateContactRevokeAuthority : ContactRevokeAuthorityInput -> boolean
law  L1 SLI1 web_view rejects null or out-of-range TTLs, clamps rotation to hard_expires_at, and thread_only allows reads, approvals, artefacts, and replies only for pinned_thread_root_id   check: prop sl-thread-only-and-ttl
law  L2 SLI2 agent share-link creation forces requireApproval true, records authorized_by_participant_id, rechecks owner on preview and redeem, and isolates agent list and revoke to own web_view links   check: prop sl-agent-mcp-guardrails
law  L3 SLI3 channel-owner contact revocation succeeds on owned channels under both locks, denies foreign channels, and keeps block and unblock admin-only   check: prop sl-channel-owner-revoke
law  L4 ShareLinkTx prepare_invitation_in_tx, canonical message writer topic and notice posts, and invitation insert roll back atomically on failure and formal model proves safety   check: tla ShareableWebMcp.ShareLinkSafety
rung R4
```

## Sessions

### S1 Backend, SQL, contracts, MCP share-link tools, channel-owner revoke, and R4 proof

State. now
Depends on. None.
Exit.
- Given `packages/auth`, `packages/contracts`, `share-links.ts`, and both exhaustive app scope maps, unit tests and typecheck pass. They verify `invitations:write`, `512`-char OAuth cap, preset artefact scopes, fixed `3600..604800` TTLs, `thread_only`, and agent policy (`[criterion:SL-DOMAIN-01]`).
- Given Migration 23 (`99d_shareable_webmcp_links.sql`), pgTAP proves `23` migrations and pinned `nech_connect_writer` grants. pgTAP also proves `hard_expires_at`, `thread_only` across activation, messages, artefacts, and approvals, `authorized_by_participant_id` checks, and channel-owner revoke (`[criterion:SL-SQL-01]`, `[criterion:SL-THREAD-ONLY-01]`, `[criterion:SL-REVOKE-01]`).
- Given DB and application tests, `UnitOfWork` topic and notice writes roll back all rows, counters, audits, and outbox entries on failure. Ownership transfers deny preview, redeem, list, and revoke (`[criterion:SL-AGENT-MCP-01]`, `[criterion:SL-ATOMIC-TOPIC-01]`).
- Given router, MCP, and contract updates, `/mcp` serves `create_share_link`, `list_share_links`, and `revoke_share_link` (`92` MCP tools and `158` doors with `87` participant, `36` human, and `30` admin). `secretResponse` holds across projections, and `apps/app` manifest parsing stays compatible (`[criterion:SL-API-MCP-01]`).
- Given `formal/ShareableWebMcp.{tla,cfg}`, `.astack/shareable-webmcp-links-s1-links.json`, and `.astack/proof/shareable-webmcp-links-s1.json`, `bun run check:all`, `bun run build`, `spec-drift`, `check adr`, and `R4` proof pass (`[criterion:SL-PROOF-01]`).
Proof. `bun run check:all && bun run build && astack check spec-drift .astack/shareable-webmcp-links-s1-links.json && astack check adr --base main && astack check proof --base main`
Baseline. On `main`, trunk holds `22` migrations, `89` MCP tools, and `158` doors. `invitations` lacks `access_mode`, `pinned_thread_root_id`, and `authorized_by_participant_id`, `contacts` lacks `hard_expires_at`, `contacts.revoke` blocks channel owners, and `selected` leaks future threads.

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Add `invitations:write` scope (`packages/auth`), bump OAuth scope cap to `512`, add `artefacts:read` and `artefacts:write` to `DEFAULT_AGENT_COLLABORATION_SCOPES`, update both exhaustive `apps/app` scope maps and manifest parser compatibility, and add pure `share-links.ts` policy rules | W1 | a | docs/adr/0029-shareable-webmcp-links-and-thread-isolation.md, docs/adr/README.md, docs/adr/0017-external-agent-connect-isolation-and-pointer-wakes.md, docs/adr/0018-stateful-mcp-subscriptions-connect-ui-and-cli.md, docs/adr/0019-governance-policies-loop-limits-and-bound-approvals.md, packages/auth/src/principal.ts, packages/auth/tests/principal.test.ts, packages/contracts/src/agent-presets.ts, packages/contracts/tests/agent-presets.test.ts, packages/domain/src/share-links.ts#evaluateShareLinkPolicy, packages/domain/src/share-links.ts#evaluateThreadOnlyVisibility, packages/domain/src/share-links.ts#evaluateContactRevokeAuthority, packages/domain/src/agent-connect.ts, packages/domain/src/oauth.ts, packages/domain/src/index.ts, packages/domain/tests/share-links.test.ts, packages/domain/tests/oauth.test.ts, apps/app/src/lib/connections-model.ts, apps/app/src/components/oauth/oauth-consent-types.ts, apps/app/src/lib/contacts-model.ts | D2, D3, D4, D6, D7, D8, D11, D12 | Auth, contracts, domain, and app typecheck pass with zero Effect leaks in `@nech/contracts` | `bun run check:imports && bun test ./packages/auth/tests ./packages/contracts/tests ./packages/domain/tests` | report |
| 2 | Write Migration 23 (`99d_shareable_webmcp_links.sql` and byte-identical migration) plus Drizzle schema for `access_mode`, `pinned_thread_root_id`, `authorized_by_participant_id`, `contacts.hard_expires_at`, `private.participant_scopes()`, `private.can_participant_manage_channel()`, `prepare_invitation_in_tx`, `thread_only` across activation, messages, artefacts, and approvals, unified agent invitation RLS, and dual-check channel-owner `revoke_contact_in_tx` | W2 | integrator | packages/supabase/supabase/schemas/99d_shareable_webmcp_links.sql, packages/supabase/supabase/migrations/20261224000100_shareable_webmcp_links.sql, packages/db/src/schema/workspaces.ts, packages/supabase/supabase/tests/rls_isolation.test.sql, packages/db/tests/b17-schema-counts.test.ts, packages/db/tests/b19-approvals-sql.test.ts, packages/db/tests/b24-rollout.test.ts | D3, D4, D6, D7, D9, D11, D12 | Local reset, pgTAP (keeping `nech_connect_writer` pinned), rollout upgrade test, and `schema:drift` pass with `23` migrations | `bun run supabase:reset && bun run test:pgtap && bun run schema:drift` | approve one-way |
| 3 | Wire DB `UnitOfWork` composition (`prepare_invitation_in_tx` + canonical message writer topic/notice + `create_invitation_in_tx`), application, and runtime adapters for agent MCP list/revoke, `hard_expires_at` rotation clamp, and channel-owner revoke, with concurrency and rollback DB tests | W3 | b | packages/db/src/agent-connect.ts, packages/application/src/agent-connect.ts, packages/runtime/src/rls.ts, packages/db/tests/shareable-webmcp-links.test.ts | D3, D4, D6, D7, D9, D11, D12 | DB, application, and runtime suites pass with atomic rollback, ownership race checks, and zero orphaned topic posts | `bun run test:db && bun test ./packages/application/tests ./packages/runtime/tests` | report |
| 4 | Support `secretResponse` on `participant` procedures, expose MCP `create_share_link`, `list_share_links`, and `revoke_share_link`, promote `contacts.revoke` to `human`, extend manifest and `participants.me` DTOs, regenerate contracts and docs reference, and update all parity and door count gates | W4 | b | apps/api/src/router.ts, apps/api/src/parity.ts, apps/api/src/mcp.ts, apps/api/src/openapi.ts, apps/api/src/main.ts, packages/contracts/src/contracts.generated.ts, apps/web/src/lib/reference.generated.ts, apps/api/tests/shareable-webmcp-links.test.ts, apps/api/tests/b02-member-onboarding.test.ts, apps/api/tests/b16-doors.test.ts, apps/api/tests/b17-connect-routes.test.ts, apps/api/tests/b22-doors.test.ts, tests/b24-docs-reference.test.ts | D2, D3, D4, D6, D7, D8, D9, D11, D12 | API tests, MCP tool tests, `92` MCP tools, `158` doors parity, and contract plus docs reference freshness pass | `bun run contracts:generate && bun run docs:generate && bun test ./apps/api/tests ./tests/b24-docs-reference.test.ts && bun run parity:doors` | report |
| 5 | Add `formal/ShareableWebMcp.{tla,cfg}`, `.astack/shareable-webmcp-links-s1-links.json`, `.astack/proof/shareable-webmcp-links-s1.json`, and run full `check:all`, `build`, `spec-drift`, `check adr`, and `R4` proof | W5 | integrator | formal/ShareableWebMcp.tla, formal/ShareableWebMcp.cfg, .astack/shareable-webmcp-links-s1-links.json, .astack/proof/shareable-webmcp-links-s1.json, tests/gates.test.ts, CONTEXT.md, .astack/profile.json, docs/plans/shareable-webmcp-links.md | D1, D3, D4, D6, D7, D8, D9, D11, D12 | Full static, DB, RLS, API, worker, build, spec-drift, ADR, and `R4` proof gates pass | `bun run check:all && bun run build && astack check spec-drift .astack/shareable-webmcp-links-s1-links.json && astack check adr --base main && astack check proof --base main` | report |

### S2 Encrypted Guest Session Cookie, /guest WebMCP Guest Web View, Guardrails, Risky Share UI, Docs, and Playwright E2E

State. next
Depends on. S1.
Exit.
- Given `guest-session-cookie.ts` (AES-256-GCM via HKDF) and `/api/guest/*`, unit tests pass. They verify pre-redeem secret and size checks, `__Host-` `HttpOnly` flags, per-tab `contactId` binding, SSE `revoked` and `resync` handling, and bounded approval polling (`[criterion:SL-COOKIE-01]`, `[criterion:SL-BFF-01]`).
- Given `/guest` and `webmcp-guest.ts`, tests verify `listThread` reads for `thread_only`, pinned-thread composer locks, `@nech/ui` `FileInput` upload, and clean-only download. They also check the Guardrails banner, expiry timer, confirmed WebMCP writes (`cancel` writes zero), and zero `toolautosubmit` (`[criterion:SL-WEBMCP-01]`, `[criterion:SL-GUARDRAILS-01]`).
- Given `ShareChannelDialog` in channel header, `/connections`, and `/contacts`, UI tests pass. They check risky confirmation, `1h` to `7d` fixed expiry, channel-owner revoke, `invitations:write` toggle, and `External` badges (`[criterion:SL-SHARE-UI-01]`).
- Given desktop and `390x844` Playwright E2E specs, managers and MCP agents create Share Links and guests collaborate in `/guest`. Revocation ends access immediately, and `/docs/shareable-links` passes with zero overflow and zero `axe-core` findings (`[criterion:SL-E2E-01]`, `[criterion:SL-DOCS-01]`).
Proof. `bun run check && bun run build && bun run test:e2e:ui && astack check spec-drift .astack/shareable-webmcp-links-s2-links.json && astack check proof --base main`

## Proof

- Session `S1` runs `bun run check:all && bun run build && astack check spec-drift .astack/shareable-webmcp-links-s1-links.json && astack check adr --base main && astack check proof --base main`. It verifies `23` migrations, `92` MCP tools, and the `R4` TLA+ receipt.
- Session `S2` runs `bun run check && bun run build && bun run test:e2e:ui && astack check spec-drift .astack/shareable-webmcp-links-s2-links.json && astack check proof --base main`. It verifies desktop and `390x844` mobile with zero overflow, zero `axe-core` findings, and zero `ui-sdk` violations.

## Premises

- Composing `prepare_invitation_in_tx`, the canonical message writer (`append_message_core_with_refs_in_tx`), and `create_invitation_in_tx` inside one `UnitOfWork` preserves `nech_connect_writer` pins and lock order. Falsified if `rls_isolation.test.sql` finds extra grants or failed notice writes leave an invitation or topic post.
- Updating `activate_contact_in_tx`, `is_message_in_member_window`, `is_artefact_visible_to_principal`, approval history checks, and `append_message_core_with_refs_in_tx` closes every `thread_only` leak. `listThread` then reads ordinary replies. Falsified if a `thread_only` guest reads or writes any object outside `pinned_thread_root_id`.
- Updating `private.participant_scopes()`, the `512`-char OAuth cap, and both `apps/app` scope maps keeps `S1` green across OAuth, PAT, and UI compilation. Falsified if `bun run typecheck` or `oauth.test.ts` fails on `invitations:write`.
- Pre-redeem cookie checks and AES-256-GCM encryption via HKDF from `NECH_GUEST_SESSION_COOKIE_SECRET ?? NECH_OAUTH_COOKIE_SECRET` protect `nech_ext_` tokens without a duplicate session table. Falsified if production lacks a `>= 32`-char secret or any client bundle imports cookie crypto.
- Supporting `document.modelContext` (`AbortSignal`), `navigator.modelContext` fallback, declarative attributes (never `toolautosubmit`), and explicit write confirmation keeps WebMCP safe against prompt injection. Falsified if cancellation executes a write or `tooling/ui-sdk.ts` rejects form attributes.

## Unresolved questions

None.
