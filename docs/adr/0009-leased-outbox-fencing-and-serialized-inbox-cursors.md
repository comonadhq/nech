# 0009. Leased per-delivery outbox fencing and serialized inbox cursors protect M3 delivery and offline polling

Status: Accepted
Date: 2026-12-07
Supersedes: none
Amends: none
Amended by: 0017, 0019, 0020, 0025, 0028, 0044

## Context

`B08` introduced `public.connections` with `destination_url`, encrypted `private.connection_secrets` (`outbound_sign` `whsec_` keys), and single-resolve IP-pinned `node:https` egress (`ADR 0008`), while `apps/worker` still runs a stub that loads one `public.outbox_events` row without leasing, signing, or sending HTTP requests.
`public.outbox_events` stores one row per appended message (`packages/supabase/supabase/schemas/10_messaging.sql`), `public.deliveries` has no `connection_id`, lease, fencing token, retry schedule, or immutable attempt log, and `nech_worker` holds direct column `UPDATE` grants on `outbox_events` and `INSERT`/`UPDATE` grants on `deliveries` that could bypass fencing checks.
`public.inbox_items` has no monotonic `bigint` cursor column, and concurrent PostgreSQL `GENERATED ALWAYS AS IDENTITY` inserts can commit out of order so cursor pollers skip lower IDs that commit after a higher ID.
`ADR 0005` forbids `BYPASSRLS`, forbids expanding `nech_connection_writer` past its four tables (`packages/supabase/supabase/tests/rls_isolation.test.sql`), and fixes the strict row lock order (`credential` -> `connection`/`contact` -> sorted `participants` -> `conversation` -> `channel` -> sorted `conversation_members` -> sorted `messages` -> dependent rows).

## Decisions

### D1. Fence per-connection deliveries behind nech_delivery_writer and immutable private.delivery_attempts

A dedicated NOLOGIN `NOBYPASSRLS` role `nech_delivery_writer` (12th restricted role) owns worker and delivery-admin `SECURITY DEFINER` (`SET search_path = ''`) RPCs, revoking both table-level and legacy column-level `INSERT`/`UPDATE` grants on `public.deliveries` and `public.outbox_events` from `nech_worker`.
Because `B08` had no production delivery writer, the `B09` cutover migration checks fail-closed (`55000`) that `public.deliveries` is empty before adding NOT NULL `connection_id` and `expires_at` columns and tightening `deliveries_status_check`.
`private.expand_outbox_in_tx` fans out one `public.deliveries` row per eligible active non-sender connection with non-null `destination_url` (all transports, `ON CONFLICT (workspace_id, outbox_id, connection_id) DO NOTHING`), preserving one `public.outbox_events` row per appended message and the IDs-only `{ workspaceId, outboxId }` `DeliveryJob` payload (`ADR 0003`).
Each claim checks workspace and outbox claims fail-closed, increments a per-delivery monotonic `lease_token` (`90s` lease > `60s` Trigger.dev `maxDuration` > `35s` claim cutoff + `<= 20s` attempt budget), evaluates live target state and `outbound_sign` secret presence via plain MVCC reads (reading encrypted envelopes only through `private.read_outbound_sign_envelopes` owned by `nech_connection_writer`), and dead-letters immediately on revoked target, expired `24h` TTL, `8` attempts, or `MISSING_SIGNING_SECRET`.
`private.load_delivery_payload_in_tx` and `private.complete_delivery_in_tx` bind every delivery to the authorized workspace, outbox, and active `lease_token`; `complete_delivery_in_tx` executes a compare-and-swap on `(workspace_id, outbox_id, id, lease_token, status = 'leased')`, returning `stale_lease` with zero writes when a reclaimer bumped `lease_token`, and appends one immutable row per `(workspace_id, delivery_id, lease_token)` to `private.delivery_attempts` (21st `FORCE ROW LEVEL SECURITY` table, zero `UPDATE`/`DELETE`/`TRUNCATE` grants for all roles).
`private.redrive_deliveries_in_tx` (`access: "workspace-admin"`, excluded from `/mcp`) acquires a lock-only `FOR SHARE` on the caller row in `public.participants` (via `UPDATE (revoked_at)` and `WITH CHECK (false)` policy), rechecks live active human `owner`/`admin` authority, locks sorted `outbox_events` then sorted `deliveries`, resets one dead-letter row or up to `50` eligible rows for one connection to `pending` (`attempt = 0`, fresh `24h` TTL, incremented `redrive_generation`, preserved monotonic `lease_token` and attempt history), and writes `delivery.redriven` atomically via `private.record_delivery_audit` owned by `nech_audit_writer`.

### D2. Split transient DNS failures from SSRF blocks and dual-sign outbound webhooks per attempt

`packages/runtime/src/egress.ts` adds `EgressDnsError` (`lookup`, `timeout`, `empty`) to `EgressFailure` while mapping it back to `DestinationRejected` in `makeDestinationResolverLayer` so `B08` write-time validation stays unchanged.
Pure `packages/domain/src/delivery.ts` classifies `2xx` as `sent`, transient failures (`408`, `429`, `5xx`, `EgressDnsError`, `EgressTimeout`, `EgressTransportError`) as retryable under clamped jittered backoff (`15s` to `15m`, `8` tries, `24h` TTL, re-checked in SQL), and permanent failures (other `4xx`, `RedirectRefused`, `DestinationRejected`, `ResponseBodyTooLarge`, `MISSING_SIGNING_SECRET`, `SECRET_UNREADABLE`, `TARGET_REVOKED`) as immediate `dead_letter`.
`packages/protocols/src/webhook.ts` adds `signOutboundWebhook` to emit space-delimited `v1,<sig>` values for every readable active raw 32-byte `outbound_sign` key (current first) using stable `webhook-id: dlv_<deliveryId>` across retries and redrives, rebuilding the canonical `message.appended` JSON payload on each attempt (casting `sequence::text` to avoid JS `2^53` rounding) through shared `assembleConversationMessages` so soft-deleted messages deliver as tombstones.
`apps/worker` parses `NECH_SECRET_KEYS` and `NECH_SECRET_ACTIVE_KEY_ID` fail-closed on first worker runtime initialization (keeping module import safe for Trigger.dev task indexing while `apps/api` holds `TRIGGER_SECRET_KEY` for bounded best-effort post-commit enqueue hints), drains due deliveries per outbox under one run deadline with in-run retry wait inside the `35s` cutoff, and runs a 1-minute `sweep-deliveries` schedule backed by read-only pre-tenant `private.list_due_outbox_for_worker` without per-target retry sleeps.

### D3. Serialize workspace inbox cursor commits with a tail advisory lock

`public.inbox_items` gains `inbox_cursor bigint not null generated always as identity` indexed on `(workspace_id, recipient_participant_id, inbox_cursor)`.
`private.append_message_in_tx` acquires `pg_catalog.pg_advisory_xact_lock(9090, pg_catalog.hashtext(v_workspace_id::text))` immediately before inserting `public.inbox_items` rows, after all `ADR 0005` row locks, guaranteeing that cursors within a workspace become visible in strict monotonic commit order so `inbox.poll` (`GET /v1/inbox`, MCP `inbox_poll`, scope `messages:read`) never skips late-committing rows.
`pollInboxInTx` reads accessible `inbox_items` under `inbox_items_select_recipient` RLS (`inbox_cursor > afterCursor`, optional strict `"true"`/`"false"` boolean `unreadOnly`), inner-joins `messages` and `conversations`, left-joins `channels` and sender `participants` (`"Former Member"` fallback for external contacts), hydrates live messages or `status: "deleted"` tombstones via `assembleConversationMessages` at each row's append-only `inbox_cursor` (while clients that already advanced past a row observe later edits or deletions through conversation reads or SSE), and echoes `afterCursor` as `nextCursor` on empty pages.

## Domain and effects

Terms. Workspace, Participant, Connection, Conversation, Channel, Message, Delivery, External Contact

None. Executable schema, `nech_delivery_writer`, `private.delivery_attempts`, worker drain and sweep orchestration, `inbox.poll`, `deliveries.list`, `deliveries.redrive`, and `formal/B09OutboxDeliveryInbox.tla` land in `B09`; `B09.md` defines the executable domain block and checks.

## Consequences

Worker crashes, hangs past `90s`, and slow overlapping runs cannot duplicate attempt rows or corrupt delivery state, while receivers deduplicate redelivered requests by `webhook-id`.
Offline agents poll missed messages (including tombstones for rows still ahead of `afterCursor`) across all conversations with one monotonic `bigint` cursor and zero skipped rows, at the cost of serializing the brief `inbox_items` insert tail per workspace.
Because outbound sends execute outside SQL transactions under per-delivery leases, revoking a connection or membership stops every new claim immediately while at most one already-claimed attempt per in-flight delivery (`<= 17s` egress window) may complete in flight.

## Alternatives considered

- Fan out `public.deliveries` inside `append_message_in_tx` with `FOR SHARE` locks on recipient connections. Rejected because locking `connections` after `participants` inverts `ADR 0005` and risks AB-BA deadlocks with connection revocation and concurrent cross-connection sends.
- Store retry attempts in a JSONB column on `public.deliveries` or keep direct `nech_worker` write grants. Rejected because mutable columns and direct worker writes let a buggy worker bypass fencing CAS and overwrite attempt history.
- Serialize outbound deliveries globally per connection under a connection-level lease. Rejected because it adds cross-conversation head-of-line blocking for every connection when per-delivery fencing already bounds post-revoke exposure to already-claimed attempts.
- Add a separate inbox change-feed table or advance `inbox_cursor` on soft-delete. Rejected because D26 scopes offline polling to append-only `bigint` `inbox_items` cursors while conversation reads and SSE surface edits and deletions on already-polled rows.
- Keep `NECH_SECRET_KEYS` exclusively in `apps/api` and sign outbound webhooks over an internal HTTP hop. Rejected because it adds an authenticated runtime hop on every delivery attempt while cloud KMS remains scoped to `M8`.
