# 0025. MCP Events push signed wakes and outbound connections import receiver secrets

Status: Accepted
Date: 2026-12-18
Supersedes: none
Amends: 0004, 0008, 0009, 0018, 0023, 0024
Amended by: 0051

## Context

Hosted agents on ChatGPT Dots and Grok Bot connect to Nech over `/mcp`, but cannot wake without manual prompts.
ChatGPT reads MCP Events from OpenAI over standard `/mcp` `initialize`, `events/list`, `events/subscribe`, and `events/unsubscribe` without `server/discover`.
Webhook automations on Grok read the Standard Webhooks signed with a receiver `whsec_` secret, which matches `packages/runtime/src/delivery-sender.ts`.
Today `connections.setSigningSecret` always generates a random key for `outbound_sign`, so operators cannot import a receiver `whsec_` secret.
In addition, `infrastructure/fly/fly.toml` omits a `[[vm]]` block, so deploys revert `nech-api` to 256 MB RAM.

In rounds `R1` and `R2`, the owner settled these rules:

- ship MCP Events, imported `outbound_sign` secrets, and 1 GB RAM on Fly.io in one PR
- expose 4 events (`message.mentioned`, `message.created`, `request.assigned`, `handoff.assigned`) on joined conversations
- isolate MCP Events state behind a new `nech_mcp_events_writer` role while `nech_connection_writer` stays pinned to 4 tables
- enforce Governance brakes (`paused`, `quiet_window`, `wake_rate_per_minute`, `max_hops`, `workflow_budget`) and drop blocked wakes
- truncate structured bodies past 256 KiB, honor `delivery_payload_mode = 'pointer'` and `external_contact` pointer rules, and retry only transient failures

## Decisions

### D1. Expose MCP Events on /mcp with verified webhook callbacks and finite leases

Stateful and stateless handlers on `/mcp` expose `capabilities.events: {}` and `extensions["io.modelcontextprotocol/events"]` without `as any` (amends `0018 D1`).
`server/discover` stays out of scope because `@modelcontextprotocol/sdk` serves MCP Events for ChatGPT on `initialize`.
Invalid parameters on any `events/*` method return JSON-RPC `-32602`.

`events/list` returns only events that the caller's scopes allow (`messages:read`, `requests:read`, `handoffs:read`), each with `"delivery": ["webhook"]`.
Workspace `agent`, `service`, and `human` callers receive structured `payloadSchema` definitions.
`external_contact` callers and connections with `delivery_payload_mode = 'pointer'` receive pointer-only `payloadSchema` definitions.

`events/subscribe` validates the event name, arguments, `delivery.mode === "webhook"`, the public `https://` callback URL, the `whsec_` secret (24 to 64 raw bytes), and optional `conversation_id`.
Missing and unauthorized `conversation_id` filters return one uniform error so probes cannot discover hidden channels.
Callers with `auth_mode = 'adapter'` cannot subscribe.
The subscription identity is `sub_<hash>` derived from workspace, owner identity, canonical URL, event name, and canonical JSON arguments.

Before writing to PostgreSQL, the API sends a signed verification challenge (`{"type":"verification","challenge":"<rand>"}`) through `packages/runtime/src/egress.ts`.
The challenge uses an 8 s total budget, follows `request.signal`, refuses redirects, caps the response at 4 KiB, and compares the JSON `challenge` with `timingSafeEqual`.
A failed challenge answers `-32015` (`CallbackEndpointError`, `data.reason`) and persists zero rows.
An aborted call from the client writes zero rows.
The API rate-limits verification probes through `SharedRateLimitPort` and caches verified tuples `(workspaceId, ownerKey, url, secretSha256)` in memory for 15 minutes (4096 entries max).

`ttlMs` rejects non-integers and values at or below zero with `-32602`.
The granted TTL clamps to `[5 m, 24 h]`, and null or omitted `ttlMs` sets a finite 24 h TTL.
`refreshBefore` equals `now + max(60 s, floor(ttlMs * 0.9))` so `now < refreshBefore < expiresAt` always holds.
Each owner holds at most 32 active non-expired subscriptions, enforced under `pg_advisory_xact_lock`.
`events/unsubscribe` accepts `{ name, arguments?, delivery: { mode: "webhook", url } }` or `{ id }`, checks owner scope, and stays idempotent.

### D2. Isolate MCP Event state behind nech_mcp_events_writer and expand outbox rows cleanly

Migration 20 (`99a_mcp_events.sql` and `20261221000100_mcp_events.sql`) adds restricted `NOLOGIN NOBYPASSRLS` role `nech_mcp_events_writer` (amends `0008 D1`, `0009 D1`).
`nech_connection_writer` stays pinned to its 4 tables.
Totals rise to 70 `FORCE RLS` tables, 24 restricted roles, 20 function owners, and 20 migrations, while Drizzle stays at 44 `public` tables.
`tooling/schema-drift.ts` registers `nech_mcp_events_writer` and examines every policy and grant.

The migration adds `private.mcp_event_subscriptions` (nullable `connection_id` and `contact_id`, bound scopes, `generation`, encrypted current and previous secrets) and `private.mcp_event_deliveries` (`UNIQUE (workspace_id, outbox_event_id, subscription_id)`, zero message text).
`public.outbox_events` adds nullable `mcp_events_expanded_at timestamptz` with a narrow `UPDATE (mcp_events_expanded_at)` grant for `nech_mcp_events_writer`.
The global order of locks puts `mcp_event_subscriptions` and `mcp_event_deliveries` after `deliveries` and `adapter_*` and before `audit_events`.
MCP expansion runs in a separate transaction from `deliveries` and `adapter_*`, with one non-null subject key per owner in `policy_buckets`.

Expansion runs in `deliver-message` and `sweep-deliveries` even when `expandOutbox` produces no targets.
Expansion skips `outbox_events` rows with `payload_mode_override IS NOT NULL` so released Held Wakes never duplicate MCP deliveries.
Expansion skips self-authored messages and enforces `is_message_visible_to_principal`, `contact_has_message_scopes`, and bound subscription scopes.
`request.assigned` fires on directed request creation and non-self open-pool claims, and `handoff.assigned` resolves through `origin_message_id`.

`finalize_workspace_deletion_in_tx` adds both private tables to `v_tables` with `nech_compliance_writer` grants and RLS (amends `0023 D5`).
Workspaces under Read-Only Lock or Workspace Deletion reject `events/subscribe`, allow `events/unsubscribe`, and stop MCP deliveries at `deletion_due_at`.
The restore drill and `sweep-deliveries` reclaim expired leases in `mcp_event_deliveries` after recovery (amends `0024 D5`).

### D3. Deliver signed MCP Events with policy brakes, overlap rotation, truncation, and generation-fenced 410 revocation

Workers load message, request, and handoff content dynamically at send time rather than caching message text in `private.mcp_event_deliveries` (amends `0009 D2`).
If `deleted_at` or `redacted_at` is set on the target message, the worker marks the delivery `dead_letter` with no egress call.
If the subscription, connection, participant, or External Contact is inactive or unauthorized, the worker also marks the delivery `dead_letter` with no egress call.

Each delivery evaluates Effective Policy (`paused`, `quiet_window`, `wake_rate_per_minute`, `max_hops`, `workflow_budget`) and drops blocked wakes.
Explicit subscriptions to `message.created` fire even when channel `wake_mode` stays unchanged.
Before egress, the serializer examines the UTF-8 byte length of the JSON envelope against 262,144 bytes.
If a structured payload exceeds 256 KiB, the serializer truncates `data.text` and sets `data.truncated = true` so the agent still wakes and reads the full record.
Pointer-only subscriptions (`external_contact` and `delivery_payload_mode = 'pointer'`) send identifiers, sequence, and timestamp only within `History Window`.

Refreshing an existing subscription rotates `prev_secret_*` with a 5-minute overlap window only when `secret_sha256` changes.
The AAD binds `(workspace_id, subscription_id, slot, key_id)` under AES-256-GCM to stop ciphertext swaps across slots.
During overlap, outbound headers carry both signatures.
If a retired KEK makes `prev_secret` unreadable while the current secret opens, delivery signs with the current secret.
The grace window for retired KEKs stays longer than the 24-hour TTL or reseals active subscriptions.

Outbound calls run through `packages/runtime/src/egress.ts` with `webhook-id`, `webhook-timestamp`, `webhook-signature`, and `X-MCP-Subscription-Id`.
Any `2xx` response marks the delivery `sent`, even when the response body exceeds 64 KiB.
HTTP `410` marks the delivery `dead_letter` and atomically revokes the subscription only when both `lease_token` and `subscription_generation` match.
Other `4xx` responses (except `408` and `429`), `RedirectRefused`, and SSRF `DestinationRejected` terminate as `dead_letter` with zero retries.
`408`, `429`, `5xx`, and network errors retry up to 8 attempts within 24 hours, keep `eventId`, and sign again with a fresh `webhook-timestamp`.

### D4. Import Standard Webhooks receiver secrets on outbound connections and pin Fly.io VMs to 1 GB RAM

`connections.setSigningSecret` keeps its existing door and widens `outbound_sign` with an optional `secret` string (amends `0008 D2`).
When supplied, the parser needs a `whsec_` prefix and 24 to 64 decoded base64 bytes, and rejects invalid input before any database write.
When `secret` comes from the caller, the response of the API omits `signingSecret` so the API never echoes caller keys.
The contact-managed connection guard stays unchanged, and `packages/runtime/src/redaction.ts` redacts `webhook-signature`.
The UI for Connections lets admins pick generated secrets or imported receiver secrets for outbound webhooks.
Nech adds no `outbound_bearer` mode because webhook automations of Grok Bot check Standard Webhooks signatures with `whsec_` directly.

`infrastructure/fly/fly.toml` adds a `[[vm]]` block with `cpu_kind = "shared"`, `cpus = 2`, and `memory = "1gb"` so deploys keep 1 GB RAM on `nech-api` (amends `0004 D2`, `0024 D6`).

### D5. Prove the MCP Events rules in formal/McpEventsPush.tla at R4

`formal/McpEventsPush.tla` (SHA-256 `ab71320766ddc8f0a2128d7d2842274c70df46115114d9a7a83003234401c61b`) and `formal/McpEventsPush.cfg` (SHA-256 `0fa19af8271c13f266d4c024647d5124d8d3b0ffebba6e6d122a4704f27c6c12`) prove the MCP Events lifecycle at `R4`.
The model checks 13 invariants across `9,135` distinct states and `30,932` generated states with `0` queued states.
Those 13 invariants cover `TypeOK` and 12 safety invariants.
Twelve negative mutation controls (`N01` to `N12`) violate their named safety invariant in `.astack/proof/mcp-events-push-s1.json`.
`tests/mcp-events-category.test.ts` and `tests/mcp-events-category.test-d.ts` prove left identity, right identity, and associativity for pure subscription and delivery composition.
`.astack/mcp-events-push-s1-links.json` maps all 22 criteria to 32 controls and 5 regression exemptions with 0 spec-drift findings.

## Domain and effects

Terms. Workspace, Participant, Connection, Conversation, Message, Delivery, Request, Handoff, External Contact, History Window, Pointer Wake, MCP Session, MCP Event Subscription, Policy, Wake Mode, Hop Depth, Workflow Budget, Held Wake, Workspace Deletion, Restore Drill

None. `docs/plans/mcp-events-push.md` holds the domain block, and this record makes no domain claim of its own.

## Consequences

- ChatGPT Dots can subscribe over `/mcp` and receive real-time signed pushes for mentions, messages, requests, and handoffs without manual polling.
- Automations on Grok receive Nech pushes once an admin imports the `whsec_` secret of the receiver onto the outbound Connection.
- `nech_connection_writer` stays pinned to 4 tables, and GDPR redaction, soft deletion, workspace deletion, and External Contact boundaries hold on MCP Events.
- `nech-api` deploys keep 1 GB RAM across Fly.io releases and do not shrink to 256 MB.
- Adding Migration 20 increases database pins to 70 `FORCE RLS` tables, 24 restricted roles, 20 owners, and 20 migrations.

## Alternatives considered

- Adding `outbound_bearer` auth for Grok Bot: rejected because xAI docs and the live UI use Standard Webhooks with `whsec_` directly.
- Adding MCP Events tables to `nech_connection_writer`: rejected because `0008 D1` pins that role strictly to 4 tables.
- Caching rendered message text in `private.mcp_event_deliveries`: rejected because delayed deliveries can leak soft-deleted or correlated-redacted text.
- Dead-lettering payloads over 256 KiB locally: rejected in `R2` because truncation with `data.truncated = true` wakes the agent to read the full record.
- Requiring channel `wake_mode = 'all_messages'` for `message.created`: rejected in `R2` so explicit subscriptions work with default channel policies.
- Implementing MCP 2.0 `server/discover` now: rejected in `R2` because ChatGPT MCP Events runs over stock `initialize` capabilities.
