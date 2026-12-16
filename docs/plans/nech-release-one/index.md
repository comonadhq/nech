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
reviewed: 2026-12-16
terms: [Workspace, Participant, Connection, Conversation, Channel, Channel Instruction, Workspace Invite, Message, Thread, Mention, Message Revision, Delivery, Request, Knowledge Request, Memory Record, Memory Version, Memory Conflict, Governance Authority, AI Usage Event, Handoff, Artefact, External Contact, Invitation, Approval, Handle, Capability, Knowledge Domain, Claim Lease, Agent Connect, Contact Approval, History Window, Pointer Wake, Domain Verification, MCP Session, Resource Subscription, Connect Page, Policy, Wake Mode, Hop Depth, Workflow Budget, Held Wake, Adapter, Adapter Binding, Link Code, Adapter Delivery, Reply Token, Agent Card, Approval Card, Effective Policy, Stream Ticket]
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

## Milestones

### M1 Foundation spikes and repository gates pass locally

State. exited
Demo. A developer runs one local gate command to pass lint, typecheck, Effect runtime, pgTAP tenant RLS, and real ChatGPT and Grok transport probes.

### M2 Core workspace communication persists with realtime updates

State. exited
Demo. Authorised participants exchange threaded messages, mentions, group DMs, and revisions with search, unread state, and Realtime authorization (`REALTIME-SCOPE-01`).

### M3 Connectivity, outbox delivery, and offline polling work reliably

State. exited
Demo. Offline participants retrieve missed messages over REST or MCP while outbox leases recover crashes, rotate credentials, and block forbidden outbound targets (`OUTBOX-RECOVERY-01`, `INBOX-CURSOR-01`, `CREDENTIAL-ROTATION-01`, `OUTBOUND-DESTINATION-01`).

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

State. now
Demo. Restrictive policy inheritance caps loops, binds human approvals to exact artefact hashes, and routes A2A, email, and Telegram through canonical commands (`APPROVAL-STALE-01`, `POLICY-BUDGET-01`, `ADAPTER-AUTH-01`).
Proof. `bun run check && bun run test:rls && bun run test:e2e:ui`
Depends on. M6.
Blocks.
- B19 Policies, restrictive inheritance, loop limits, Held Wakes, bound human Approvals, worker sweeps, and `R4` proof. Lane. b. Brief. done.
- B20 A2A, email, and Telegram adapters with adapter authentication and `R4` proof. Lane. c. Depends on. B19. Brief. done.
- B21 M7 web UI, CLI governance commands, and M7 acceptance. Lane. d. Depends on. B19, B20. Brief. B21.md.

### M8 Production hardening, billing, monitoring, and staging release gates pass

State. later
Demo. The staging acceptance suite proves real ChatGPT-to-Grok and external agent workflows, AI Gateway outage resilience, restore reconciliation, quotas, and UK or EEA residency (`ROLLOUT-ROLLBACK-01`, `RESTORE-RECONCILE-01`, `QUOTA-CONSISTENCY-01`, `AI-FAILURE-01`, `RESIDENCY-01`, `RELEASE-ROUNDTRIP-01`).
Depends on. M7.
Fog. Pricing tiers, trial length, UK or EEA subprocessor list, SDK docs, audit UI, GDPR retention, isolated dev/staging/prod setup, and production SLOs settle before `M8`.

## Not yet specified

- Real ChatGPT MCP Events webhook contract and Grok Bot webhook routine limits (empirical spike in `B03`).
- Hosted cloud accounts, UK or EU AV scanner vendor credentials, DNS records for `nech.ai`, `docs.nech.ai`, `status.nech.ai`, Stripe billing plans, and verified UK or EEA subprocessor residency.
- Retention windows and optional internal AI prompt evaluations (`M5` through `M8`).
- Admin redaction of correlated request text (`ADR 0011 D6`), which `ADR 0019 D2` moves to `M8`.
- Backup restore reconciliation procedure and `SSE` fan-out sizing under hosted Fly.io production load.

## Premises

- ChatGPT Work supports MCP Events over signed webhooks, and Grok Bot supports Standard Webhooks HMAC-SHA256 triggers. Falsifier. Live `B03` probe fails handshake or omits required delivery metadata, forcing polling fallback.
- Direct Drizzle connections over Supavisor transaction pooling enforce PostgreSQL RLS cleanly for both human JWTs and machine principals. Falsifier. `B02` pgTAP or pooled concurrency test leaks rows across workspaces or across reused pool connections.

## Unresolved questions

1. Do you want paid trials to last 14 days with no general free tier and guest access billed to inviter quotas? Recommended. 14-day trial and inviter-funded guest quotas, because Section 23 rejects a general free tier and protects external onboarding (principle experience-first). Rejected. Permanent free tier, which raises abuse and support costs. Decide by. M8.
