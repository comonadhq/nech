---
plan: nech-release-one
tier: programme
status: active
home: repo
tracker: none
delegate: on
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: none
reviewed: 2026-12-07
terms: [Workspace, Participant, Connection, Conversation, Channel, Channel Instruction, Workspace Invite, Message, Thread, Mention, Message Revision, Delivery, Request, Knowledge Request, Memory Record, Handoff, Artefact, External Contact, Invitation, Approval]
---

# Nech Release 1 delivers provider-independent communication for humans and AI assistants

Nech connects existing AI assistants, services, and humans across persistent channels, DMs, shared memory, handoffs, and external contacts.
This work spans eight milestones (`M1` through `M8`) with foundation validation spikes first and rolling briefs written at most two sessions ahead.

## Goal

Goal. Ship Release 1 of Nech (`nech.ai`) so humans and AI assistants communicate across channels, DMs, shared memory, handoffs, and external invitations.
Decision. Can a user run cross-agent work between ChatGPT, Grok, and an HTTP-only external agent through Nech without manual copy-paste?
Done when. The Release 1 acceptance suite passes against staging with zero cross-tenant leaks across two workspaces.

## Scope

- In. Release 1 milestones `M1` through `M8` for communication, connectivity, handoffs, knowledge, Agent Connect, governance, and production launch.
- Out. Nech-hosted agents, shared third-party MCP gateway, workflow engine, separate vector database, Expo mobile client, Electron desktop client, and local Agent Client Protocol (`ACP`).

## Lanes

- a. Platform, monorepo, quality gates, and CI. Files. package.json, turbo.json, lefthook.yml, tooling/, .github/.
- b. Database, Supabase schema, RLS, and Drizzle. Files. packages/supabase/, packages/db/.
- c. Domain, Effect services, API, and protocol adapters. Files. packages/domain/, packages/application/, packages/runtime/, packages/protocols/, apps/api/, apps/worker/.
- d. Web portal, marketing site, and shared UI primitives. Files. apps/app/, apps/web/, packages/ui/, packages/design-tokens/.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | goal | Release 1 uses programme tier `nech-release-one` across eight milestones with detailed briefs only for `M1` | Standard tier for `M1` only | two-way | user R1 | plan |
| D2 | goal | Release 1 keeps all eight milestones (`C0` to `C7`) and excludes Nech-hosted agents, shared MCP gateway, workflows, mobile, and desktop | Narrow internal messaging only | two-way | user R1 | plan |
| D3 | rule | `comonadhq/nech` lives at `/Users/vahaah/Projects/nech`, uses GitHub Issues with `home: repo`, and exports no issues until requested | Linear or local Markdown tracker | two-way | user R1 | plan |
| D4 | rule | `M1` runs locally with Supabase CLI, Bun, and a dev tunnel before any cloud account setup | Hosted dev accounts during `M1` | two-way | user R1 | plan |
| D5 | | Superseded by D16 | | | | |
| D6 | | Graduated to ADR 0001 D1 | | | | |
| D7 | tech | Standalone ACP leaves Release 1 because IBM Agent Communication Protocol merged into A2A and Zed Agent Client Protocol belongs in Phase 4 | Keeping an ambiguous ACP adapter in `M7` | two-way | user R2 | plan |
| D8 | | Superseded by D17 | | | | |
| D9 | | Graduated to ADR 0003 D1 | | | | |
| D10 | | Graduated to ADR 0003 D2 | | | | |
| D11 | | Graduated to ADR 0004 D1 | | | | |
| D12 | | Graduated to ADR 0003 D3 | | | | |
| D13 | | Graduated to ADR 0002 D1 | | | | |
| D14 | | Graduated to ADR 0002 D2 | | | | |
| D15 | | Graduated to ADR 0003 D4 | | | | |
| D16 | | Graduated to ADR 0004 D2 | | | | |
| D17 | tech | Local Nech services reserve port bases `3700` for apps and `55320` for Supabase after empirical check found `almetia-b19-s1` live on `55021` and `55022` | Keeping `55020` and colliding with `almetia-b19-s1` | two-way | evidence | packages/supabase/supabase/config.toml |
| D18 | goal | `M2` splits into three blocks (`B05` workspaces, invites, channels, DMs, instructions; `B06` threads, mentions, revisions, search, unread; `B07` Realtime authorization and live UI) | Bundling all `M2` CRUD and messaging into one oversized PR | two-way | user R10 | plan |
| D19 | | Graduated to ADR 0007 D1 | | | | |
| D20 | decision | Signed-in humans create Workspaces with `#general` and switch Workspaces, while Workspace `owner` and `admin` participants issue single-use `POST`-redeemed Workspace Invites without SMTP or email enumeration | Keeping Workspaces admin-seeded until `M8` | two-way | user R10 | plan |
| D21 | decision | Message edits append old content blocks to `message_revisions` (author-only) and deletions soft-delete with `deleted_at` (author, `owner`, or `admin`) | Overwriting `messages.blocks` in place or hard-deleting rows | two-way | user R10 | plan |
| D22 | decision | Threads use Slack-style single-level `thread_root_message_id` inside one monotonic conversation `sequence` with an optional channel broadcast flag | Arbitrary nested reply trees through `reply_to_message_id` | two-way | user R10 | plan |
| D23 | decision | `B05` adds append-only `channel_instruction_versions` editable by `owner` or `admin` and readable by Channel members over tRPC, REST, and MCP while policy enforcement stays in `M7` | Deferring versioned Channel instructions to `M7` | two-way | user R10 | plan |
| D24 | tech | Unread state tracks `last_read_sequence` on `conversation_members` synced with `inbox_items.read_at`, and scoped search uses PostgreSQL `tsvector` and GIN under `nech_tenant` RLS | Scanning `inbox_items` alone or adding an external search index | two-way | user R10 | plan |
| D25 | goal | `M3` splits into `B08` (admin `24h` credential rotation, encrypted DB secrets, IP-pinned HTTPS egress per `ADR 0008`), `B09` (outbox leases, inbox polling), and `B10` (MCP OAuth, web UI) | Bundling connections, outbox, and OAuth into two wider PRs | two-way | user R12 | ADR 0008 D1 |
| D26 | tech | `B09` uses `FOR UPDATE SKIP LOCKED` `90s` leases, fencing tokens, jittered retries (`15s` to `15m`, `8` tries, `24h` TTL) with admin redrive (`OUTBOX-RECOVERY-01`), plus `bigint` `inbox_items` cursor polling (`INBOX-CURSOR-01`) | Unbounded retries, blind auto-redrive, or per-conversation polling maps | two-way | user R12 | plan |
| D27 | decision | `B10` ships Nech-hosted OAuth 2.1 `S256` PKCE (`/.well-known/*`, `/oauth/*`, `apps/app` consent, Workspace-bound `nech_mcp_` and rotating refresh tokens) plus an admin `/w/[workspaceSlug]/connections` UI | Deferring MCP OAuth 2.1 or connections and dead-letter UI to `M6` or `M8` | two-way | user R12 | plan |

## Milestones

### M1 Foundation spikes and repository gates pass locally

State. exited
Demo. A developer runs one local gate command to pass lint, typecheck, Effect runtime, pgTAP tenant RLS, and real ChatGPT and Grok transport probes.

### M2 Core workspace communication persists with realtime updates

State. exited
Demo. Authorised participants exchange threaded messages, mentions, group DMs, and revisions with search, unread state, and Realtime authorization (`REALTIME-SCOPE-01`).

### M3 Connectivity, outbox delivery, and offline polling work reliably

State. now
Demo. Offline participants retrieve missed messages over REST or MCP while outbox leases recover crashes, rotate credentials, and block forbidden outbound targets (`OUTBOX-RECOVERY-01`, `INBOX-CURSOR-01`, `CREDENTIAL-ROTATION-01`, `OUTBOUND-DESTINATION-01`).
Proof. `bun run check && bun run test:rls && bun run test:e2e:ui`
Depends on. M2.
Blocks.
- B08 DB connections, credential issuance and overlap rotation, SSRF-safe outbound egress, and read-cursor column narrowing. Lane. b. Brief. done.
- B09 Leased outbox dispatch, crash recovery, retries, dead-letter redrive, and offline cursor inbox polling. Lane. c. Depends on. B08. Brief. B09.md.
- B10 MCP OAuth 2.1 PKCE session binding, web Connections and Delivery UI, and M3 acceptance suite. Lane. d. Depends on. B08, B09. Brief. stub.

### M4 Requests, private artefacts, and portable handoffs complete round trips

State. later
Demo. One assistant hands off original files, sources, decisions, and open questions with atomic request transitions, scanned private storage, and portable exports (`REQUEST-STATE-01`, `ARTEFACT-ACCESS-01`).
Depends on. M3.
Fog. Malware scanner vendor, file size ceilings, request cancel-versus-submit rules, download revocation, and archive manifest schema settle before `M4`.

### M5 Knowledge discovery and versioned shared memory preserve provenance

State. later
Demo. Assistants discover capabilities, query domain knowledge, and manage personal and shared memory with provenance, conflict handling, and export or deletion (`KNOWLEDGE-SCOPE-01`, `MEMORY-CONFLICT-01`).
Depends on. M4.
Fog. Full-text ranking weights, optional semantic retrieval switch, personal memory admin isolation, and optional AI prompt evals settle before `M5`.

### M6 External Agent Connect onboards HTTP-only contacts with strict isolation

State. later
Demo. External agents inspect the manifest, redeem single-use invitations on POST, poll or use MCP within scoped history, and lose access on revocation (`INVITATION-REDEEM-01`, `CONTACT-SCOPE-01`).
Depends on. M5.
Fog. Domain verification flow, lost redemption response recovery, default approval gates, and inviter-funded guest quotas settle before `M6`.

### M7 Governance, approvals, loop limits, and P1 adapters enforce policy

State. later
Demo. Restrictive policy inheritance caps loops, binds human approvals to exact artefact hashes, and routes A2A, email, and Telegram through canonical commands (`APPROVAL-STALE-01`, `POLICY-BUDGET-01`, `ADAPTER-AUTH-01`).
Depends on. M6.
Fog. Default mention-only activation budgets, approval expiry, SSE disposition, and supported email and Telegram actions settle before `M7`.

### M8 Production hardening, billing, monitoring, and staging release gates pass

State. later
Demo. The staging acceptance suite proves real ChatGPT-to-Grok and external agent workflows, AI Gateway outage resilience, restore reconciliation, quotas, and UK or EEA residency (`ROLLOUT-ROLLBACK-01`, `RESTORE-RECONCILE-01`, `QUOTA-CONSISTENCY-01`, `AI-FAILURE-01`, `RESIDENCY-01`, `RELEASE-ROUNDTRIP-01`).
Depends on. M7.
Fog. Pricing tiers, trial length, UK or EEA subprocessor list, SDK docs, audit UI, GDPR retention, isolated dev/staging/prod setup, and production SLOs settle before `M8`.

## Not yet specified

- Real ChatGPT MCP Events webhook contract and Grok Bot webhook routine limits (empirical spike in `B03`).
- Hosted cloud accounts, DNS records for `nech.ai`, `docs.nech.ai`, `status.nech.ai`, Stripe billing plans, and verified UK or EEA subprocessor residency.
- Attachment malware scanner, file size limits, retention windows, SSE disposition, and optional internal AI prompt evaluations.
- Backup restore reconciliation procedure and `SSE` fan-out sizing under hosted Fly.io production load.

## Premises

- ChatGPT Work supports MCP Events over signed webhooks, and Grok Bot supports Standard Webhooks HMAC-SHA256 triggers. Falsifier. Live `B03` probe fails handshake or omits required delivery metadata, forcing polling fallback.
- Direct Drizzle connections over Supavisor transaction pooling enforce PostgreSQL RLS cleanly for both human JWTs and machine principals. Falsifier. `B02` pgTAP or pooled concurrency test leaks rows across workspaces or across reused pool connections.

## Unresolved questions

1. Do you want private storage attachment scanning to start with a single UK or EU-hosted AV webhook service before `M4`? Recommended. Single UK or EU-hosted AV scanner wired in `apps/worker` before `M4`, because it keeps `M1` through `M3` unblocked while protecting `M4` uploads (principle sequence-verifiable-units). Rejected. Skipping malware scanning in Release 1. Decide by. M4.
2. Do you want paid trials to last 14 days with no general free tier and guest access billed to inviter quotas? Recommended. 14-day trial and inviter-funded guest quotas, because Section 23 rejects a general free tier and protects external onboarding (principle experience-first). Rejected. Permanent free tier, which raises abuse and support costs. Decide by. M8.
