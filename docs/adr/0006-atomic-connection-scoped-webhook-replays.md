# 0006. Atomic connection-scoped replay records guard webhook intake across restarts

Status: Accepted
Date: 2026-12-06
Supersedes: none
Amends: 0003 D2
Amended by: 0020

## Context

`ADR 0003 D2` mounts dedicated signed webhook routes (`/webhooks/chatgpt/:connectionId`, `/webhooks/grok/:connectionId`, and `/webhooks/:connectionId`) in `apps/api`.
`public.messages` enforces idempotency per `(workspace_id, conversation_id, sender_participant_id, idempotency_key)`.
`public.connections` also permits one machine `Participant` to own multiple connections for one provider.
In-memory replay maps alone let a restarted server accept a reused webhook `eventId` against another writable `Conversation`.
Keys formatted only as `${provider}:${eventId}` also cause two independent connections of one `Participant` to collide on `409 IDEMPOTENCY_CONFLICT`.

## Decisions

### D1. Claim webhook events atomically inside the send transaction and scope message keys by connection

`private.webhook_replays` stores `(workspace_id, connection_id, provider, event_id)` as its primary key with `FORCE ROW LEVEL SECURITY` and grants only `SELECT` and `INSERT` to `nech_auth_helper`.
Inside `appendMessageInTx`, `private.claim_webhook_event` runs as `SECURITY DEFINER` owned by `nech_auth_helper` with `SET search_path = ''`, executable only by `nech_tenant`.
It validates the active machine principal, workspace, connection, conversation membership, and `messages:send` scope, then inserts into `private.webhook_replays` inside the same `UnitOfWork` transaction.
`deriveWebhookIdempotencyKey` in `packages/protocols/src/webhook.ts` formats `webhook:<provider>:<connectionId>:<sha256(eventId)>` so keys stay at `114` to `117` characters and match connection-scoped replay identity.

> Note 2026-12-07: `B08` replaces static `NECH_WEBHOOK_BINDINGS_JSON` webhook registries with DB-backed encrypted `private.connection_secrets` (`purpose = 'inbound_verify'`) bound to hidden `usage = 'webhook_binding'` credentials via `private.lookup_webhook_binding` (`ADR 0008 D1`). Atomic replay claims inside `appendMessageInTx` remain unchanged. D1 still applies.

## Domain and effects

Terms. Workspace, Participant, Connection, Conversation, Message

None. `packages/supabase/supabase/migrations/20261203000100_b03_webhook_replays.sql`, `packages/supabase/supabase/tests/rls_isolation.test.sql`, `packages/protocols/tests/webhooks.test.ts`, and `apps/api/tests/webhooks.test.ts` enforce D1.

## Consequences

Replay protection survives server restarts, concurrent cross-conversation races, and horizontal API replicas without orphaned locks on rollback.
Multi-connection participants never drop distinct provider callbacks that share one `eventId`.
Each new webhook provider must join the `provider` check constraint in `private.webhook_replays` and `private.claim_webhook_event`.

## Alternatives considered

- Keep replay protection in process memory and rely on `public.messages` uniqueness after restarts. Rejected because a restarted API accepts a reused `eventId` for another writable conversation.
- Claim webhook events in a separate Postgres transaction before `appendMessageInTx`. Rejected because a crash between claim and append drops the valid webhook or needs lease recovery.
- Omit `connection_id` from the webhook message `idempotency_key`. Rejected because two active connections of one participant collide in `private.lookup_idempotent_message` and drop valid callbacks.
