# 0005. Restricted credential lookup and row locks linearize revocation with writes

Status: Accepted
Date: 2026-12-02
Supersedes: none
Amends: 0002
Amended by: 0017, 0020

## Context

`ADR 0002 D3` requires every application database query to run inside a transaction under a restricted Postgres role with `SET LOCAL ROLE` and transaction-local `set_config` claims, with zero `BYPASSRLS` grants. Before binding those claims for a machine Participant or External Contact bearer token, the API must verify the token against stored credentials. Checking credentials only outside the write transaction allows a concurrent revocation to lose a race against an in-flight `appendMessage` commit.

## Decisions

### D1. Narrow SECURITY DEFINER lookup and live FOR SHARE locks order revocation and writes

A narrow `SECURITY DEFINER` PostgreSQL function owned by a dedicated auth-helper role performs credential verification by token hash and returns only minimal identity fields (`workspace_id`, `participant_id`, `connection_id`, `contact_id`, `credential_id`, `principal_kind`, `scopes`, `revoked_at`, and `expires_at`). Neither the API role nor Drizzle ever receives `BYPASSRLS` or direct read access to credential secrets. Inside the transaction that executes `appendMessage`, PostgreSQL takes live `FOR SHARE` row locks on the active credential row (when token-authenticated), active connection or contact row, participant row, and the canonical `conversation_members` row before allocating the message sequence and writing rows, so any concurrent revocation (`FOR UPDATE`) either commits first and blocks the write or waits until the atomic append completes.

> Note 2026-12-06: Pre-tenant human writes (`create_workspace_for_human` and `redeem_workspace_invite`) use a dedicated NOLOGIN `nech_bootstrap_writer` owner role instead of adding `public`-table write grants to `nech_auth_helper` (whose only write remains `private.webhook_replays` per `ADR 0006 D1`). D1 still applies.
>
> Note 2026-12-07: Message mutations (`append_message_in_tx`, `edit_message_in_tx`, `delete_message_in_tx`, and `mark_conversation_read_in_tx`) run inside the Effect `UnitOfWork` through a dedicated NOLOGIN `NOBYPASSRLS` `nech_message_writer` role with `FORCE RLS`, revoking raw message, mention, inbox, outbox, sequence, and read-cursor writes from `nech_tenant`. These functions acquire row locks in strict order (`credential` -> `connection` or `contact` -> sorted `participants` -> `conversation` -> `channel` -> sorted `conversation_members` -> sorted `messages` -> dependent rows) before mutating rows, and an `AFTER UPDATE` trigger owned by `nech_audit_writer` snapshots `OLD.blocks` into `message_revisions`. D1 still applies.
>
> Note 2026-12-07: Single-use `SSE` stream tickets (`private.stream_tickets`) use a dedicated NOLOGIN `NOBYPASSRLS` `nech_ticket_writer` role with `FORCE RLS` so `nech_auth_helper` keeps its narrow scope (`private.credentials` reads and `private.webhook_replays` writes only). `private.stream_tickets` sits at the leaf of the lock order after dependent rows (foreign-key `FOR KEY SHARE` only, never `FOR SHARE` or `FOR UPDATE` on upstream tables), and `SECURITY INVOKER` `AFTER` notification triggers emit IDs-only `pg_notify` events on commit without taking row locks. D1 still applies.
>
> Note 2026-12-07: Connection, credential, and encrypted signing-secret mutations plus pre-tenant `private.lookup_webhook_binding` use a dedicated NOLOGIN `NOBYPASSRLS` `nech_connection_writer` role with `FORCE RLS` (`ADR 0008 D1`, `D2`). All mutation RPCs follow the existing lock order using `FOR NO KEY UPDATE` and `FOR SHARE` (`private.revoke_connection_in_tx` revokes only the connection row and leaf `private.connection_secrets`, never sweeping `private.credentials`), and `private.list_own_read_cursors` runs under `nech_message_writer` so `nech_tenant` loses column `SELECT` on `conversation_members.last_read_sequence` and `updated_at`. D1 still applies.
>
> Note 2026-12-07: Outbox expansion, fenced per-delivery leasing, immutable `private.delivery_attempts`, and admin dead-letter redrive use a dedicated NOLOGIN `NOBYPASSRLS` `nech_delivery_writer` role with `FORCE RLS` (`ADR 0009 D1`), revoking direct `nech_worker` writes on `outbox_events` and `deliveries`. Dependent-row lock order fixes `outbox_events` -> `deliveries` -> `private.delivery_attempts` -> `audit_events`; worker RPCs take zero locks on upstream tables, `redrive_deliveries_in_tx` locks only the caller participant `FOR SHARE` before sorted outboxes and deliveries, and `append_message_in_tx` acquires a tail `pg_advisory_xact_lock(9090, hashtext(workspace))` to serialize `inbox_cursor` commit visibility (`ADR 0009 D3`). D1 still applies.

## Domain and effects

Terms. Workspace, Participant, Connection, Conversation, External Contact

None. `B02.md` defines the executable domain block, pgTAP isolation checks, and revoke-race tests that enforce D1.

## Consequences

Revoking a credential, connection, contact, participant, or conversation membership linearizes deterministically with `appendMessage` over pooled PostgreSQL connections without expanding database privileges. The auth-helper `SECURITY DEFINER` function fixes `SET search_path = ''` with schema-qualified references and exposes no raw secrets or cross-workspace enumeration.

## Alternatives considered

- Verify credentials only before opening the write transaction and trust session claims alone. Rejected because a concurrent revocation can commit while an append is in flight, permitting a revoked caller to persist a Message.
- Grant `BYPASSRLS` to the application database role for credential lookups. Rejected because a single tenant-wide bypass defeats `FORCE ROW LEVEL SECURITY` defense in depth.
