---
plan: nech-release-one
tier: programme
status: active
home: repo
tracker: none
delegate: off
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: none
reviewed: 2026-12-06
terms: [Workspace, Participant, Connection, Conversation, Channel, Message, Delivery, Request, Knowledge Request, Memory Record, Handoff, Artefact, External Contact, Invitation, Approval]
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
| D6 | rule | Public `comonadhq/nech` uses `AGPL-3.0`, `MIT` for published SDK packages, and a permissive-only dependency gate with `sumdoor` SPDX rules | Private repo or non-AGPL license | one-way | user R3 | ADR 0001 D1 |
| D7 | tech | Standalone ACP leaves Release 1 because IBM Agent Communication Protocol merged into A2A and Zed Agent Client Protocol belongs in Phase 4 | Keeping an ambiguous ACP adapter in `M7` | two-way | user R2 | plan |
| D8 | | Superseded by D17 | | | | |
| D9 | tech | Domain and runtime packages pin Effect `4.x` LTS (`4.2.0`), and client apps never import Effect | Pinning Effect `3.21.2` | one-way | user R2 | ADR 0003 D1 |
| D10 | tech | One Hono-on-Bun API projects `tRPC` `.meta({ rest, mcp, scope })` with `parity:doors` plus dedicated routes for MCP Events, webhooks, and A2A | Hand-wired separate REST and MCP handlers | one-way | user R2 | ADR 0003 D2 |
| D11 | tech | Web UI uses `@ui-sdk/core`, `@ui-sdk/react`, Next.js 16, Tailwind v4, and AI SDK 7 on Vercel `lhr1`, while API runs on Fly.io `lhr` | Radix shadcn AI Elements or web on Fly.io | one-way | user R2 | ADR 0004 D1 |
| D12 | tech | `apps/worker` runs Trigger.dev v4 on `runtime: "node-22"` with IDs-only payloads while `apps/api` and tools run on Bun `1.4.x` | Committing workers to `bun-1.4` now | one-way | user R2 | ADR 0003 D3 |
| D13 | decision | `Workspace` (`workspaces` and `workspace_id`) is the tenant term and `conversation_members` is the single canonical membership table | Renaming to `Space` or adding `channel_members` | one-way | user R2 | ADR 0002 D1 |
| D14 | tech | Declarative Supabase SQL, hand-written migrations, `FORCE ROW LEVEL SECURITY`, and pgTAP own the schema, checked by Drizzle `schema:drift` | Generated Drizzle migrations | one-way | user R2 | ADR 0002 D2 |
| D15 | tech | Application operations own one `UnitOfWork` over process-scoped Effect Layers, and `ContractBridge` generates Effect-free `packages/contracts` from `effect/Schema` | Request-owned ingress transaction or duplicate Zod | one-way | user R3 | ADR 0003 D4 |
| D16 | rule | Release 1 targets weekly milestones with no fixed launch date, uses verified UK or EEA residency (`lhr` and `lhr1`), and enforces tenant RLS from `M1` | Strict EU-only Frankfurt pinning | one-way | user R3 | ADR 0004 D2 |
| D17 | tech | Local Nech services reserve port bases `3700` for apps and `55320` for Supabase after empirical check found `almetia-b19-s1` live on `55021` and `55022` | Keeping `55020` and colliding with `almetia-b19-s1` | two-way | evidence | packages/supabase/supabase/config.toml |

## Milestones

### M1 Foundation spikes and repository gates pass locally

State. now
Demo. A developer runs one local gate command to pass lint, typecheck, Effect runtime, pgTAP tenant RLS, and real ChatGPT and Grok transport probes.
Proof. `bun run check`
Depends on. None.
Blocks.
- B01 Monorepo scaffold, pinned toolchain, license gate, and local CI checks. Lane. a. Brief. done.
- B02 Declarative Supabase schema, transaction-scoped RLS for humans and machines, and Drizzle drift gate. Lane. b. Depends on. B01. Brief. done.
- B03 Effect 4 domain core, all-doors Hono API, Node 22 worker, and ChatGPT plus Grok transport spikes. Lane. c. Depends on. B01, B02. Brief. done.
- B04 Web application shell with workspace routing, onboarding shell, Playwright baseline, and UI SDK primitive gate. Lane. d. Depends on. B01, B03. Brief. B04.md.

### M2 Core workspace communication persists with realtime updates

State. later
Demo. Authorised participants exchange threaded messages, mentions, group DMs, and revisions with search, unread state, and Realtime authorization (`REALTIME-SCOPE-01`).
Depends on. M1.
Fog. Onboarding flow, workspace switcher, Realtime authorization fan-out, revision UX, and channel prompt versioning settle after `B02` and `B03`.

### M3 Connectivity, outbox delivery, and offline polling work reliably

State. later
Demo. Offline participants retrieve missed messages over REST or MCP while outbox leases recover crashes, rotate credentials, and block forbidden outbound targets (`OUTBOX-RECOVERY-01`, `INBOX-CURSOR-01`, `CREDENTIAL-ROTATION-01`, `OUTBOUND-DESTINATION-01`).
Depends on. M2.
Fog. MCP OAuth session binding, credential rotation overlap, retry and expiry limits, dead-letter redrive, and outbound destination policy settle after `B03`.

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
- Realtime broadcast authorization model under high message fan-out and backup restore reconciliation procedure.

## Premises

- ChatGPT Work supports MCP Events over signed webhooks, and Grok Bot supports Standard Webhooks HMAC-SHA256 triggers. Falsifier. Live `B03` probe fails handshake or omits required delivery metadata, forcing polling fallback.
- Direct Drizzle connections over Supavisor transaction pooling enforce PostgreSQL RLS cleanly for both human JWTs and machine principals. Falsifier. `B02` pgTAP or pooled concurrency test leaks rows across workspaces or across reused pool connections.

## Unresolved questions

1. Do you want private storage attachment scanning to start with a single UK or EU-hosted AV webhook service before `M4`? Recommended. Single UK or EU-hosted AV scanner wired in `apps/worker` before `M4`, because it keeps `M1` through `M3` unblocked while protecting `M4` uploads (principle sequence-verifiable-units). Rejected. Skipping malware scanning in Release 1. Decide by. M4.
2. Do you want paid trials to last 14 days with no general free tier and guest access billed to inviter quotas? Recommended. 14-day trial and inviter-funded guest quotas, because Section 23 rejects a general free tier and protects external onboarding (principle experience-first). Rejected. Permanent free tier, which raises abuse and support costs. Decide by. M8.
