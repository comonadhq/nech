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
reviewed: 2026-12-17
terms: [Workspace, Participant, Connection, Conversation, Channel, Channel Instruction, Workspace Invite, Message, Thread, Mention, Message Revision, Delivery, Request, Knowledge Request, Memory Record, Memory Version, Memory Conflict, Governance Authority, AI Usage Event, Handoff, Artefact, External Contact, Invitation, Approval, Handle, Capability, Knowledge Domain, Claim Lease, Agent Connect, Contact Approval, History Window, Pointer Wake, Domain Verification, MCP Session, Resource Subscription, Connect Page, Policy, Wake Mode, Hop Depth, Workflow Budget, Held Wake, Adapter, Adapter Binding, Link Code, Adapter Delivery, Reply Token, Agent Card, Approval Card, Effective Policy, Stream Ticket, Billing Mode, Plan, Subscription, Quota, Usage Counter, Read-Only Lock, Grace Period, Billing Webhook Event, Billing Portal, Audit Event, Correlated Redaction, Retention Window, Workspace Export, Workspace Deletion, Deletion Grace, Data Residency, Readiness Check, Drain, Circuit Breaker, Shared Rate Limit, Fallback Limiter, Live Scanner, Restore Drill, Orphan Blob, Session Affinity, Status Page, Release Smoke]
---

# Nech Release 1 delivers provider-independent communication for humans and AI assistants

Nech connects existing AI assistants, services, and humans across persistent channels, DMs, shared memory, handoffs, and external contacts.
The work has eight milestones (`M1` through `M8`). Foundation spikes come first, and the team writes each brief at most two sessions ahead.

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
| D25 | | Graduated to ADR 0008 D1 | | | | |
| D26 | | Graduated to ADR 0009 D1 | | | | |
| D27 | | Graduated to ADR 0010 D1 | | | | |
| D28 | | Graduated to ADR 0011 D1 | | | | |
| D29 | | Graduated to ADR 0012 D4 | | | | |
| D30 | | Superseded by D32 | | | | |
| D31 | | Graduated to ADR 0012 D1 | | | | |
| D32 | | Graduated to ADR 0013 D1 | | | | |
| D33 | goal | `M5` splits into `B14` (profiles, canonical mentions, pool claims, `Knowledge Requests`), `B15` (`Memory Records`, conflicts, weighted FTS, handoff memories, `InternalAiPort`), and `B16` (thread-first `M5` UI, `Cmd+K`, `Agents`, Memory UI, MIT `@nech/cli` under `packages/sdk/cli`) | Bundling `M5` into two blocks or deferring `@nech/cli` to `M8` | two-way | user R20 | plan |
| D34 | | Graduated to ADR 0015 D1 | | | | |
| D35 | | Graduated to ADR 0014 D1 | | | | |
| D36 | | Superseded by D43 | | | | |
| D37 | goal | `M6` splits into `B17` (schema, RLS fixes, manifest, redemption, history windows, approvals, domain verification, caps, rate limits, pointer-only wakes, and `R4` proof) and `B18` (live MCP subscriptions, Connect and Contacts web UI, MIT CLI contact commands, and `M6` acceptance) | Three blocks, or one PR for all of `M6` | two-way | user R22 | plan |
| D38 | | Graduated to ADR 0017 D3 | | | | |
| D39 | | Graduated to ADR 0017 D2 | | | | |
| D40 | | Graduated to ADR 0017 D5 | | | | |
| D41 | | Graduated to ADR 0017 D6 | | | | |
| D42 | | Graduated to ADR 0017 D7 | | | | |
| D43 | | Graduated to ADR 0018 D1 | | | | |
| D44 | goal | `M7` splits into `B19` (Policies, restrictive inheritance, default wake mode, loop limits, Held Wakes, bound Approvals, worker sweeps, two SSE frames, and `R4` proof), `B20` (A2A, email, and Telegram adapters), and `B21` (`M7` web UI, CLI commands, and acceptance) | Two blocks, or one PR for all of `M7` | two-way | user R25 | plan |
| D45 | | Graduated to ADR 0019 D3 | | | | |
| D46 | | Graduated to ADR 0019 D4 | | | | |
| D47 | | Graduated to ADR 0019 D5 | | | | |
| D48 | | Graduated to ADR 0019 D6 | | | | |
| D49 | | Graduated to ADR 0019 D7 | | | | |
| D50 | | Graduated to ADR 0019 D2 | | | | |
| D51 | | Graduated to ADR 0020 D3 | | | | |
| D52 | | Graduated to ADR 0020 D1 | | | | |
| D53 | | Graduated to ADR 0020 D4 | | | | |
| D54 | | Graduated to ADR 0020 D5 | | | | |
| D55 | | Graduated to ADR 0020 D6 | | | | |
| D56 | | Graduated to ADR 0020 D2 | | | | |
| D57 | | Graduated to ADR 0021 D1 | | | | |
| D58 | | Graduated to ADR 0021 D2 | | | | |
| D59 | | Graduated to ADR 0021 D3 | | | | |
| D60 | | Graduated to ADR 0021 D4 | | | | |
| D61 | | Graduated to ADR 0021 D5 | | | | |
| D62 | | Graduated to ADR 0021 D6 | | | | |
| D63 | | Graduated to ADR 0021 D7 | | | | |
| D64 | | Graduated to ADR 0022 D7 | | | | |
| D65 | | Graduated to ADR 0022 D1 | | | | |
| D66 | | Graduated to ADR 0022 D2 | | | | |
| D67 | | Graduated to ADR 0022 D1 | | | | |
| D68 | | Graduated to ADR 0022 D1 | | | | |
| D69 | | Graduated to ADR 0022 D2 | | | | |
| D70 | | Graduated to ADR 0022 D3 | | | | |
| D71 | | Graduated to ADR 0022 D4 | | | | |
| D72 | | Graduated to ADR 0022 D5 | | | | |
| D73 | | Graduated to ADR 0023 D1 | | | | |
| D74 | | Graduated to ADR 0023 D2 | | | | |
| D75 | | Graduated to ADR 0023 D3 | | | | |
| D76 | | Graduated to ADR 0023 D4 | | | | |
| D77 | | Graduated to ADR 0023 D5 | | | | |
| D78 | | Graduated to ADR 0023 D6 | | | | |
| D79 | | Graduated to ADR 0023 D7 | | | | |
| D80 | | Graduated to ADR 0024 D1 | | | | |
| D81 | | Graduated to ADR 0024 D2 | | | | |
| D82 | | Graduated to ADR 0024 D3 | | | | |
| D83 | | Graduated to ADR 0024 D4 | | | | |
| D84 | | Graduated to ADR 0024 D5 | | | | |
| D85 | | Graduated to ADR 0024 D6 | | | | |
| D86 | | Graduated to ADR 0024 D7 | | | | |
| D87 | | Graduated to ADR 0024 D8 | | | | |
| D88 | | Graduated to ADR 0024 D9 | | | | |

## Milestones

### M1 Foundation spikes and repository gates pass locally

State. exited
Demo. A developer runs one local gate command to pass lint, typecheck, Effect runtime, pgTAP tenant RLS, and real ChatGPT and Grok transport probes.

### M2 Core workspace communication persists with realtime updates

State. exited
Demo. Authorised participants exchange threaded messages, mentions, group DMs, and revisions with search, unread state, and Realtime authorization (`REALTIME-SCOPE-01`).

### M3 Connectivity, outbox delivery, and offline polling work reliably

State. exited
Demo. Offline participants read missed messages over REST or MCP. Outbox leases recover after a crash, credentials rotate, and egress blocks each forbidden target (`OUTBOX-RECOVERY-01`, `INBOX-CURSOR-01`, `CREDENTIAL-ROTATION-01`, `OUTBOUND-DESTINATION-01`).

### M4 Requests, private artefacts, and portable handoffs complete round trips

State. exited
Demo. One assistant hands off original files, sources, decisions, and open questions with atomic request transitions, scanned private storage, and portable exports (`REQUEST-STATE-01`, `ARTEFACT-ACCESS-01`).

### M5 Knowledge discovery and versioned shared memory preserve provenance

State. exited
Demo. Assistants discover profiles, claim pool requests, answer direct knowledge questions, and manage versioned memory through thread-first web views and MIT `@nech/cli` (`KNOWLEDGE-SCOPE-01`, `MEMORY-CONFLICT-01`).

### M6 External Agent Connect onboards HTTP-only contacts with strict isolation

State. exited
Demo. External agents inspect the manifest, redeem single-use invitations on POST, poll or use MCP within scoped history, and lose access on revocation (`INVITATION-REDEEM-01`, `CONTACT-SCOPE-01`).

### M7 Governance, approvals, loop limits, and P1 adapters enforce policy

State. exited
Demo. Restrictive inheritance of Policies limits loops, binds human approvals to exact artefact hashes, and routes A2A, email, and Telegram through canonical commands (`APPROVAL-STALE-01`, `POLICY-BUDGET-01`, `ADAPTER-AUTH-01`).

### M8 Production hardening, billing, monitoring, and staging release gates pass

State. now
Demo. Staging proves ChatGPT-to-Grok and external agent flows, AI outage resilience, restore reconciliation, quotas, and UK or EEA residency (`ROLLOUT-ROLLBACK-01`, `RESTORE-RECONCILE-01`, `QUOTA-CONSISTENCY-01`, `AI-FAILURE-01`, `RESIDENCY-01`, `RELEASE-ROUNDTRIP-01`).
Proof. `bun run check && bun run test:rls && bun run test:e2e:ui && bun run test:pack`
Depends on. M7.
Blocks.
- B22 Free beta billing, declared GBP plans, six SQL quotas, Stripe ports, the billing page, MIT CLI billing reads, and `R4` proof. Lane. c. Brief. done.
- B23 Audit reads, correlated redaction (`ADR 0011 D6`), GDPR export, retention windows, the clean-blob purge, workspace deletion, residency, and `R4` proof (user R28, R30). Lane. c Depends on. B22 Brief. B23.md.
- B24 Vendor egress, readiness, live AI and AV adapters, shared limits, the restore drill, Fly routing, the docs site, and `R4` proof (user R31). Lane. a Depends on. B23 Brief. B24.md.
- B25 Owner-gated hosted setup, DNS, live secrets, npm publish, staging SLOs, live ChatGPT and Grok acceptance, and launch. Lane. a Depends on. B23, B24 Brief. stub.

## Not yet specified

- The webhook contract of ChatGPT for MCP Events, and the routine limits of webhooks for Grok Bot (empirical spike in `B03`).
- Hosted cloud accounts, credentials of a UK or EU vendor for AV scans, and live Stripe Price IDs.
- DNS records for `nech.ai`, `docs.nech.ai`, and `status.nech.ai`, and verified UK or EEA residency of subprocessors.
- Optional internal evaluations of AI prompts (`M5` through `M8`).
- The size of `SSE` fan-out under hosted Fly.io production load.
- A UK or EEA endpoint of AI Gateway, and the region of the OTLP collector.
- Seat quantity sync after a paid checkout, which `B22` leaves to a follow-up ticket.

## Premises

- The Work plan of ChatGPT supports MCP Events over signed webhooks, and Grok Bot accepts triggers that use HMAC-SHA256 of Standard Webhooks. Falsifier. The live `B03` probe fails the handshake or omits required delivery metadata, so delivery must fall back to polls.
- Direct Drizzle connections over the transaction pool of Supavisor keep the RLS of PostgreSQL for both human JWTs and machine principals. Falsifier. `B02` pgTAP or a pooled concurrency test leaks rows across workspaces or across reused pool connections.

## Unresolved questions

None.
