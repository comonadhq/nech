---
plan: mcp-events-push
tier: standard
status: active
home: repo
tracker: none
delegate: off
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: S1
reviewed: 2026-12-18
terms: [Workspace, Participant, Connection, Conversation, Message, Delivery, Request, Handoff, External Contact, History Window, Pointer Wake, MCP Session, MCP Event Subscription, Policy, Wake Mode, Hop Depth, Workflow Budget, Held Wake, Workspace Deletion, Restore Drill]
---

# Agents on ChatGPT and Grok receive pushed Nech wakes without manual prompts

Nech adds MCP Events on `/mcp` so ChatGPT Dots subscribes to mentions, messages, requests, and handoffs and wakes on push.
Outbound connections accept imported receiver `whsec_` secrets so automations of Grok Bot accept signed Standard Webhooks from Nech directly.
`infrastructure/fly/fly.toml` pins `nech-api` to 2 shared CPUs and 1 GB RAM so future deploys keep 1 GB RAM.
Migration 20 adds `nech_mcp_events_writer` and 2 `FORCE RLS` tables while `formal/McpEventsPush.tla` proves the lifecycle at `R4`.

## Goal

Goal. ChatGPT Dots and Grok Bot wake directly on Nech mentions, messages, requests, and handoffs with no manual prompt.
Decision. Can Nech push MCP Events and imported-secret webhooks safely under RLS, Policy brakes, GDPR deletion, and 1 GB RAM on Fly.io in one PR?
Done when. All gates, `astack check proof`, and `spec-drift` pass with 22 criteria, 70 `FORCE RLS` tables, 24 roles, 20 migrations, and live agent wakes.

## Scope

- In. `packages/supabase/` Migration 20 (`99a_mcp_events.sql` and `20261221000100_mcp_events.sql`), `packages/{domain,contracts,db,application,runtime}`, `apps/{api,worker,app}`, `tooling/schema-drift.ts`, `infrastructure/fly/fly.toml`, `formal/McpEventsPush.{tla,cfg}`, `.astack/`, `tests/`, `CONTEXT.md`, and `ADR 0025`.
- Out. `server/discover` from MCP 2.0, `outbound_bearer` auth, hosted secrets in Git, and `pgvector`.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | goal | Ship `mcp-events-push` as one `standard` plan and one PR covering MCP Events, imported `outbound_sign` secrets, and Fly.io 1 GB VM config | Two PRs splitting MCP Events from imported secrets | two-way | user R1 | plan |
| D2 | decision | Advertise `events: {}` and `extensions["io.modelcontextprotocol/events"]` on stateful and stateless `/mcp` without `as any`, and serve `events/list`, `events/subscribe`, and `events/unsubscribe` for 4 events skipping self-authored messages | Adding a separate MCP endpoint or exposing all workspace events | one-way | user R1 | ADR 0025 D1 |
| D3 | decision | Verify `https://` callbacks via pinned egress (8 s budget, `request.signal`, 4 KiB cap, `timingSafeEqual`, `-32015` on fail), rate-limit and cache 15 m (4096 max), clamp finite TTL `[5 m, 24 h]` with `refreshBefore = now + max(60 s, floor(ttlMs * 0.9))`, and serialize a 32-row cap | Persisting unverified callbacks, unbounded TTL, or fixed 1 h offset | one-way | user R1 | ADR 0025 D1 |
| D4 | tech | Add Migration 20 (`99a_mcp_events.sql` and `20261221000100_mcp_events.sql`) with `nech_mcp_events_writer`, `private.mcp_event_subscriptions`, `private.mcp_event_deliveries`, and `outbox_events.mcp_events_expanded_at`, keeping `nech_connection_writer` on 4 tables | Adding tables to `nech_connection_writer` | one-way | user R1 | ADR 0025 D2 |
| D5 | decision | Widen `connections.setSigningSecret` (`outbound_sign`) with optional caller `whsec_` secret (24 to 64 decoded bytes, zero echo, Connections UI import), omit `outbound_bearer`, and redact `webhook-signature` | Adding `outbound_bearer` or echoing caller secrets | one-way | user R1 | ADR 0025 D4 |
| D6 | decision | Pin `infrastructure/fly/fly.toml` `[[vm]]` to `cpu_kind = "shared"`, `cpus = 2`, and `memory = "1gb"` so deploys keep 1 GB RAM | Relying on manual `fly scale` after each deploy | two-way | user R1 | ADR 0025 D4 |
| D7 | decision | Enforce `paused`, `quiet_window`, `wake_rate_per_minute`, `max_hops`, and `workflow_budget` on MCP Event deliveries by dropping blocked wakes, while `message.created` subscriptions fire without editing channel `wake_mode` | Requiring `wake_mode = 'all_messages'` on each channel first | one-way | user R2 | ADR 0025 D3 |
| D8 | decision | Enforce the 256 KiB UTF-8 MCP Event body limit by truncating `data.text` and setting `data.truncated = true` so the agent still wakes and reads the full record | Dead-lettering payloads over 256 KiB locally | two-way | user R2 | ADR 0025 D3 |
| D9 | decision | Send structured payloads to workspace `agent`, `service`, and `human` callers, and enforce pointer-only `payloadSchema` and `data` within `History Window` for `external_contact` callers and `delivery_payload_mode = 'pointer'` connections | Rejecting `human` callers or ignoring `delivery_payload_mode` | one-way | user R2 | ADR 0025 D1 |
| D10 | decision | Retry only `408`, `429`, `5xx`, and network errors up to 8 times within 24 h, dead-letter other `4xx`, `RedirectRefused`, and `DestinationRejected` at once, revoke matching generations on `410`, and leave `server/discover` out of scope | Retrying permanent `4xx` responses or adding `server/discover` | one-way | user R2 | ADR 0025 D3 |
| D11 | decision | Run MCP outbox expansion in a separate lock-ordered transaction even when legacy targets equal zero, skip `payload_mode_override IS NOT NULL`, store zero message text in deliveries, dead-letter deleted or redacted rows, and wire GDPR deletion, schema drift, and restore reclaim | Caching message text or expanding inside legacy delivery transaction | one-way | user R2 | ADR 0025 D2 |
| D12 | rule | Prove the MCP Events rules in `formal/McpEventsPush.{tla,cfg}` at `R4` with category laws, spec-drift links, pgTAP RLS tests, and live ChatGPT Dots and Grok Bot verification | Skipping `R4` proof or live push checks | two-way | user R1 | ADR 0025 D5 |

## Domain and effects

```domain
context Communication
agg  McpEventSubscription @ packages/domain/src/mcp-events.ts: SubscriptionState
agg  McpEventDelivery @ packages/domain/src/mcp-events.ts: DeliveryState
inv  ME1 McpEventSubscription: only verified callbacks persist, TTL stays finite, active rows stay at most 32 per owner, and stale 410 never revokes a newer generation
inv  ME2 McpEventDelivery: deliveries stay unique per outbox event and subscription, hold zero message text, fit within 256 KiB, and drop blocked, deleted, or redacted wakes
cap  McpEventEgress [network] @ packages/runtime/src/egress.ts: verifyCallback(write), postEvent(write)
step planMcpSubscription : SubscriptionRequest -> SubscriptionDecision
step deliverMcpEvent : DeliveryTask -> Eff<McpEventEgress.verifyCallback | McpEventEgress.postEvent, CallbackEndpointError | DeliveryFailed, DeliveryReceipt>
law  L1 ME1 random subscribe, refresh, revoke, and stale 410 orders keep active count at most 32 and never revoke generation N+1   check: prop mcp-events-subscription
law  L2 ME2 random outbox, redaction, policy, and large-body inputs keep payloads within 256 KiB and never leak redacted or pointer text   check: prop mcp-events-delivery
law  L3 McpEventEgress failed challenges write zero rows, redirects and SSRF fail terminally, and overlap rotation dual-signs only on secret change   check: prop mcp-events-egress
rung R4
```

## Sessions

### S1 One PR adds MCP Events push delivery, imported outbound webhook secrets, Fly.io 1 GB VM config, and R4 proof

State. now
Depends on. None.
Exit.
- Given `/mcp` handlers, W1 and W3 pass `[criterion:MCP-WIRE-01]`, `[criterion:MCP-WIRE-02]`, `[criterion:MCP-WIRE-03]`, `[criterion:MCP-WIRE-04]`, and `[criterion:MCP-WIRE-05]` across stateful and stateless paths.
- Given Migration 20 and principal rules, W2 and W3 pass `[criterion:MCP-AUTH-01]`, `[criterion:MCP-AUTH-02]`, `[criterion:MCP-AUTH-03]`, and `[criterion:MCP-LOCK-01]` with 70 `FORCE RLS` tables and 24 roles.
- Given outbox expansion and workers, W2 and W4 pass `[criterion:MCP-OUTBOX-01]`, `[criterion:MCP-OUTBOX-02]`, `[criterion:MCP-OUTBOX-03]`, `[criterion:MCP-DELIV-01]`, `[criterion:MCP-DELIV-02]`, and `[criterion:MCP-DELIV-03]`.
- Given secret rotation, imported `outbound_sign`, and compliance hooks, W1 through W4 pass `[criterion:MCP-ROT-01]`, `[criterion:MCP-ROT-02]`, `[criterion:MCP-COMP-01]`, `[criterion:MCP-COMP-02]`, and `[criterion:MCP-COMP-03]`.
- Given `infrastructure/fly/fly.toml` and `formal/McpEventsPush.{tla,cfg}`, W1 and W5 pass `[criterion:MCP-FLY-VM-01]` and `[criterion:MCP-PROOF-01]` with zero `spec-drift` findings.
Proof. `bun run check && bun run test:rls && bun run test:e2e:ui && bun run test:pack`
Baseline. Zero MCP Events tables, roles, or handlers exist on `main`. `main` has 68 `FORCE RLS` tables, 44 Drizzle tables, 23 roles, 19 owners, 19 migrations, 151 doors, 89 MCP tools, 43 error codes, and `plan(858)`. `infrastructure/fly/fly.toml` has no `[[vm]]` block.

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Land plan, ADR 0025, back links, glossary, profile, pure MCP Events rules, strict caller `whsec_` validation, `webhook-signature` redaction, and Fly.io 1 GB VM config | W1 | integrator | docs/plans/mcp-events-push.md, docs/adr/0025-mcp-events-and-imported-outbound-secrets.md, docs/adr/README.md, docs/adr/0004-ui-sdk-primitives-and-vercel-fly-split.md, docs/adr/0008-encrypted-connection-secrets-and-pinned-egress.md, docs/adr/0009-leased-outbox-fencing-and-serialized-inbox-cursors.md, docs/adr/0018-stateful-mcp-subscriptions-connect-ui-and-cli.md, docs/adr/0023-audit-redaction-gdpr-export-retention-and-residency.md, docs/adr/0024-vendor-egress-limits-scanners-restore-and-docs.md, CONTEXT.md, .astack/profile.json, packages/domain/src/mcp-events.ts, packages/domain/src/mcp-events.ts#planMcpSubscription, packages/domain/src/connections.ts, packages/domain/src/index.ts, packages/domain/tests/mcp-events.test.ts, packages/runtime/src/redaction.ts, infrastructure/fly/fly.toml, tests/b24-ops-assets.test.ts | D1, D2, D3, D5, D6, D8, D9, D10 | `check` passes with pure domain tests, strict `whsec_` checks, redaction checks, and Fly.io 1 GB VM check green | `bun run check` | report |
| 2 | Add Migration 20 (`nech_mcp_events_writer`, 2 `FORCE RLS` tables, `mcp_events_expanded_at`, SQL functions, GDPR `v_tables`), Drizzle mirror, DB helpers, schema drift, and pgTAP RLS tests | W2 | integrator | packages/auth/src/secret-cipher.ts, packages/auth/src/index.ts, packages/supabase/supabase/schemas/99a_mcp_events.sql, packages/supabase/supabase/migrations/20261221000100_mcp_events.sql, packages/supabase/supabase/tests/rls_isolation.test.sql, packages/db/src/schema/workspaces.ts, packages/db/src/mcp-events.ts, packages/db/src/connections.ts, packages/db/src/restore.ts, packages/db/src/index.ts, tooling/schema-drift.ts, tests/schema-drift.test.ts, packages/db/tests/b08-connections.test.ts, packages/db/tests/b09-delivery-inbox.test.ts, packages/db/tests/b17-schema-counts.test.ts, packages/db/tests/b19-governance-sql.test.ts, packages/db/tests/b20-adapters-sql.test.ts, packages/db/tests/b20-migration-resume.test.ts, packages/db/tests/b24-rollout.test.ts, packages/db/tests/rls-pool.test.ts, packages/db/tests/mcp-events.test.ts, apps/api/tests/b22-doors.test.ts | D4, D5, D7, D9, D11 | `test:rls` passes with 70 `FORCE RLS` tables, 24 roles, 20 owners, 20 migrations, serialized 32-row cap, and GDPR deletion green | `bun run check && bun run test:rls` | report |
| 3 | Wire `/mcp` capabilities, `events/list`, `events/subscribe`, `events/unsubscribe`, 8 s verification challenge with cache and rate limits, and optional `whsec_` on `connections.setSigningSecret` | W3 | integrator | packages/db/src/mcp-events.ts, packages/db/src/index.ts, packages/runtime/src/contracts.ts, packages/contracts/src/contracts.generated.ts, packages/application/src/connections.ts, packages/application/src/index.ts, packages/runtime/src/rls.ts, packages/runtime/src/runtime.ts, packages/runtime/src/index.ts, apps/api/src/mcp.ts, apps/api/src/mcp-sessions.ts, apps/api/src/main.ts, apps/api/src/router.ts, apps/api/tests/mcp-events.test.ts | D2, D3, D5, D9, D10 | `check` and API tests pass across stateful and stateless `/mcp`, all `WIRE-1` through `WIRE-5`, `AUTH-1` through `AUTH-3`, and `ROT-2` | `bun run contracts:generate --check && bun test ./apps/api/tests/mcp-events.test.ts` | report |
| 4 | Wire MCP outbox expansion, dynamic send-time load, Policy brakes, 256 KiB truncation, overlap dual-signing, generation-fenced `410` revoke, and restore lease reclaim | W4 | a | packages/supabase/supabase/schemas/99a_mcp_events.sql, packages/supabase/supabase/migrations/20261221000100_mcp_events.sql, packages/db/src/mcp-events.ts, packages/runtime/src/mcp-events-worker.ts, packages/runtime/src/mcp-events-worker.ts#deliverMcpEvent, packages/runtime/src/worker.ts, packages/runtime/src/restore-reconcile.ts, packages/runtime/src/index.ts, apps/worker/src/delivery.ts, apps/worker/tests/mcp-events.test.ts | D7, D8, D9, D10, D11 | Worker and delivery tests pass `OUTBOX-1` through `OUTBOX-3`, `DELIV-1` through `DELIV-3`, `ROT-1`, `COMP-2`, and `COMP-3` | `bun test ./apps/worker/tests/mcp-events.test.ts` | report |
| 5 | Add `"Import receiver secret"` mode for `outbound_sign` in the Connections admin UI and BFF routes | W4 | b | apps/app/src/components/connections-admin-client.tsx, apps/app/src/lib/connections-model.ts, apps/app/src/lib/connections-bff-routes.ts, apps/app/src/app/api/workspaces/[workspaceSlug]/connections/[connectionId]/secrets/route.ts, apps/app/tests/connections-outbound-secret.test.ts | D5 | Connections UI tests pass for generated and imported `whsec_` secrets with zero secret echo | `bun test ./apps/app/tests/connections-outbound-secret.test.ts` | approve ui |
| 6 | Add `formal/McpEventsPush.{tla,cfg}`, `.astack/proof/mcp-events-push-s1.json`, `.astack/mcp-events-push-s1-links.json`, category laws, update `tests/gates.test.ts`, and pass all gates | W5 | integrator | formal/McpEventsPush.tla, formal/McpEventsPush.cfg, .astack/proof/mcp-events-push-s1.json, .astack/proof/b24-s1.json, .astack/mcp-events-push-s1-links.json, tests/mcp-events-category.test.ts, tests/mcp-events-category.test-d.ts, tests/gates.test.ts, apps/api/tests/mcp-events.test.ts, apps/worker/tests/mcp-events.test.ts, docs/adr/0025-mcp-events-and-imported-outbound-secrets.md | D1, D2, D3, D4, D5, D6, D7, D8, D9, D10, D11, D12 | `check`, `test:rls`, `test:e2e:ui`, `test:pack`, `astack check proof`, `spec-drift`, `check-plan --all --strict`, and `check adr` pass | `bun run check && bun run test:rls && bun run test:e2e:ui && bun run test:pack` | report |

## Proof

- The plan passes `astack check-plan --all --strict --base main` and `astack check adr --base main` with zero findings.
- `bun run check`, `bun run test:rls`, `bun run test:e2e:ui`, `bun run test:pack`, `astack check spec-drift .astack/mcp-events-push-s1-links.json`, and `astack check proof --base main` pass at W5.
- Live deployment pushes verified wakes to both ChatGPT Dots (MCP Events) and Grok Bot (Standard Webhooks) with zero manual prompts.

## Premises

- ChatGPT uses MCP Events through standard `initialize` capabilities (`events: {}` and `extensions["io.modelcontextprotocol/events"]`) without `server/discover`. Falsified if live ChatGPT Dots setup fails to call `events/list` after `initialize`.
- Automations on Grok read the Standard Webhooks signed by Nech with the imported `whsec_` secret. Falsified if live Grok Bot rejects a signed test delivery with `401` or `403`.
- A total budget of 8 s for verification finishes inside the default 10 s `idleTimeout` of `Bun.serve`. Falsified if `apps/api/tests/mcp-events.test.ts` sees a dropped `POST /mcp` socket during a slow callback.
- Expanding the outbox for MCP Events in a separate transaction after `deliveries` and `adapter_*` removes the risk of AB-BA deadlocks under load. Falsified if the concurrent Postgres lock-order stress test hits `40P01`.
- Positive TLC exploration of `formal/McpEventsPush.tla` finishes within 15 s and each negative control stays under 60 s. Falsified if `astack check proof --base main` exceeds 60 s.

## Unresolved questions

None.
