# 0011. Atomic request state machine, correlated messages, and granular scopes start M4

Status: Accepted
Date: 2026-12-08
Supersedes: none
Amends: none
Amended by: 0013, 0014, 0017, 0019, 0020, 0023

## Context

Milestone `M3` completed Workspace connections, credential rotation, pinned egress, fenced outbox delivery, offline `inbox_cursor` polling, and MCP OAuth 2.1 (`ADR 0008`, `ADR 0009`, `ADR 0010`).
Milestone `M4` starts with stateful `Requests` (`REQUEST-STATE-01`), which keep work execution separate from transport delivery (`Delivery`).
`public.messages` currently permits only `{ type: "text" }` blocks and has no `kind`, `request_id`, `correlation_id`, or `causation_id` columns.
`public.audit_events.actor_participant_id` is `NOT NULL`, so worker expiry audits cannot write rows without a fake participant.
`PARTICIPANT_SCOPES` currently allows only four scopes, hardcoded across SQL `CHECK` constraints, SQL RPCs, domain schemas, and `apps/app`.
`WorkerPrincipal` supports only `deliver-message` with `outboxId` and parses `NECH_SECRET_KEYS` on every worker task.

## Decisions

### D1. Isolate Requests behind nech_request_writer, shared core append, and extended lock order

A dedicated NOLOGIN `NOBYPASSRLS` role `nech_request_writer` (14th restricted role) owns all Request `SECURITY DEFINER` (`SET search_path = ''`) RPCs.
Three new `FORCE ROW LEVEL SECURITY` tables (`public.requests`, `public.request_responses`, `public.request_transitions`) bring the database to 27 `FORCE RLS` tables and 19 Drizzle tables.
`nech_tenant` receives column-level read-only `SELECT` on those three tables, omitting idempotency keys and payload hashes.
Those policies require `private.is_conversation_member` and `private.has_scope('requests:read')`.
`messages_thread_root_fkey`, `message_mentions_member_fkey`, and request-message foreign keys use `ON DELETE CASCADE` (with `prevent_request_child_mutation()` blocking direct child deletes) so single-statement conversation deletion cascades cleanly across threaded request replies and mentions.

`private.append_message_core_in_tx` (owned by `nech_message_writer`, executable by `nech_request_writer` only) runs sequence updates, message insert, mentions, advisory lock `9090`, inbox fan-out, and outbox insert.
Callers with `requests:write` can therefore post correlated messages without `messages:send`, and request RPCs return `outbox_id` so runtime triggers immediate delivery notifications.
`private.append_message_in_tx` keeps its signature and delegates to that core helper with `kind = 'message'`.
Global lock order places `requests` (`FOR NO KEY UPDATE`, or `SKIP LOCKED` in sweeps) after sorted `conversation_members` and before sorted `messages`.
`create_request_in_tx` locks `{caller, assignee}` `public.contacts` rows at class 6 unconditionally, and both create and transition RPCs re-check caller `participants.revoked_at IS NULL` after locking `participants`.
Every request transaction sets `lock_timeout = '2s'` and `statement_timeout = '5s'`, mapping `55P03` lock contention to `503 StorageUnavailable`.

### D2. Enforce the 18-pair matrix, committed lazy expiry, replay-before-expiry, and adminCancel

An immutable SQL function `private.request_next_status`, mirrored by pure TypeScript `nextRequestState`, enforces 18 `(from, action)` pairs (21 directed edges) across 9 states and 11 actions.
The 9 states are `requested`, `accepted`, `needs_input`, `submitted`, `completed`, `declined`, `failed`, `cancelled`, and `expired`.
`requires_review = false` transitions `respond` directly to terminal `completed`.
`requires_review = true` pauses in `submitted`, where the requester can `complete`, `return` to `needs_input` (`awaiting = 'assignee'`), or `cancel`.
`submitted` does not expire automatically, and both SQL `CHECK` and domain validation reject self-assignment.

Every transition RPC reads `v_now := clock_timestamp()` after locking the request row and sets `requests.updated_at = v_now` directly.
Idempotent replay lookup runs before assignee liveness, role, expiry, and matrix checks.
It returns `IDEMPOTENCY_CONFLICT` on hash mismatch and replays the first committed outcome on match.
When an expirable row (`requested`, `accepted`, `needs_input`) is past `expires_at`, both `transition_request_in_tx` and `admin_cancel_request_in_tx` commit `status = 'expired'` (`via_admin = false`, `expiry_trigger = 'lazy'`).
The DB adapter returns that expiry as an `ok` transaction value so the commit persists before the API returns `409 REQUEST_EXPIRED`.
Party leave and revocation do not cascade into `requests`.
Instead, inactive counterparts block non-terminal transitions, and expiry ends expirable states.
A `workspace-admin` door `requests.adminCancel` (re-verified after caller participant lock, with no credential lock) clears stuck `submitted` or archived requests.

### D3. Correlate participant transitions with immutable messages and resilient web block parsing

`public.messages` adds `kind text NOT NULL DEFAULT 'message'` (`message`, `request`, `response`, `event`), `request_id`, `correlation_id`, and `causation_id`.
Each new constraint uses `NOT VALID` followed by `VALIDATE CONSTRAINT`.
Every participant create (`kind = 'request'`) and participant transition (`kind = 'response'` or `kind = 'event'` thread replies) posts a correlated message using namespaced server idempotency keys (`request-create:<id>`, `request-transition:<id>`) and chained `causation_id`.
Nech keeps the form of its own message keys for itself.
Each correlated message stores `[text, request_ref]` blocks and mentions the counterpart only when that counterpart is an active member, while system-worker expiry posts no message.

`util.are_valid_request_message_blocks(jsonb, uuid)` enforces exact 2-element `[text, request_ref]` shapes and grants `EXECUTE` to all message-writing roles.
`SendMessageInput` and `EditMessageInput` stay text-only so participants cannot forge `request_ref` blocks.
`guard_message_update`, `edit_message_in_tx`, and `delete_message_in_tx` freeze the four envelope columns and return `409 CONFLICT` (`message_immutable`) on edits or deletes of request messages.
`nech_tenant` and `nech_delivery_writer` receive column `SELECT` grants on the four columns, and `private.load_delivery_payload_in_tx` emits them into webhook payloads.
`apps/app` parses stored union blocks, maps unknown future blocks to `{ type: "unsupported" }`, renders a `Request · <status>` badge, and blocks edit and delete controls on request messages.

### D4. Widen ParticipantScope to 10 granular M4 scopes through private.participant_scopes()

`PARTICIPANT_SCOPES` adds six scopes: `requests:read`, `requests:write`, `artefacts:read`, `artefacts:write`, `handoffs:read`, and `handoffs:write`.
Only `requests:read` and `requests:write` gate doors in `B11`, while `artefacts:*` and `handoffs:*` prepare `B12`, `B13`, and future External Contact grants.
An immutable `private.participant_scopes()` function serves as the single SQL allowlist because OAuth and connection writers have no `USAGE` on `util`.
The three OAuth scope `CHECK` constraints and five credential or OAuth RPCs reference `private.participant_scopes()`.

All 12 participant request doors project over tRPC, REST `/v1/requests*`, OpenAPI, and `/mcp` using the pre-plan MCP tool names.
They map errors to `REQUEST_UNAVAILABLE` (`404`), `INVALID_TRANSITION` (`409`), and `REQUEST_EXPIRED` (`409`).
Existing PATs and OAuth clients keep their granted scopes until admins re-issue PATs or clients re-register and re-consent.

### D5. Support system_worker audit rows and a secret-free keyset request expiry sweep

`public.audit_events` drops `NOT NULL` on `actor_participant_id`, adds `actor_kind text NOT NULL DEFAULT 'participant'`, and enforces `(actor_kind = 'participant') = (actor_participant_id IS NOT NULL)`.
`public.request_transitions` stores `expiry_trigger` (`lazy` or `sweep` paired with `action = 'expire'`), and `private.record_request_audit` (`nech_audit_writer`, `AFTER INSERT`) writes one `request.*` audit row per transition atomically.
`tooling/schema-drift.ts` parses `ALTER COLUMN ... DROP NOT NULL` so additive migrations keep exact parity with concatenated schemas and live PostgreSQL.

`WorkerPrincipal` becomes a discriminated union on `task` (`deliver-message` with `outboxId`, or `sweep-expired-requests` with `requestId`).
`RlsBinding`, `withRlsTransaction`, `inspectIdleConnection`, and `private.current_request_id()` bind and clear `nech.request_id` cleanly across pooled connections.
`apps/worker/src/requests.ts` schedules a 1-minute `sweep-expired-requests` task backed by `createRequestSweepRuntime` (`packages/runtime/src/worker.ts`) using `WORKER_DATABASE_URL` only and no `NECH_SECRET_KEYS`.
That sweep pages due rows with a `(expires_at, id)` keyset cursor and expires each row in its own `SKIP LOCKED` transaction within a 45-second budget.

### D6. Bound request visibility, protect non-member admin privacy, and defer text redaction to M7

Correlated messages carry request titles, bodies, notes, and response text inside conversation feeds, so active members with `messages:read` can read that composed text.
`requests:read` separately gates structured `input` JSON, structured response `data` JSON, and full `request_transitions` history.
When a non-member admin calls `requests.adminCancel`, the RPC writes the transition (`via_admin = true`, `message_id = null`) and audit row with no message.
This avoids exposing the non-member admin row to External Contacts through `shares_conversation_with`.
We defer admin redaction of immutable request text to `M7` governance (tracked as a follow-up draft) so `B11` stays focused on `REQUEST-STATE-01`.

## Domain and effects

Terms. Workspace, Participant, Connection, Conversation, Channel, Message, Delivery, Request, External Contact

None. Executable schema, `nech_request_writer`, request RPCs, 13 API doors, `sweep-expired-requests`, web badge fallback, and `formal/B11Requests.tla` land in `B11`. `B11.md` defines the executable domain block and checks.

## Consequences

Work execution state stays separate from transport delivery state and resists forgery through `messages.send` or concurrent cancel, submit, and expiry races.
Webhook and `inbox_cursor` agents learn of every participant transition automatically without status polling.
System expiry converges within one minute or on the next write without posting synthetic messages.
`send_request` documents `expiresAt` and `get_request_status` for timeout inspection until `B13` adds live request realtime events.
Existing PATs and OAuth clients must re-issue or re-consent to receive the new `M4` scopes.

## Alternatives considered

- Reuse `nech_message_writer` for request mutations or copy message fan-out SQL into `nech_request_writer`. Rejected because reuse widens a pinned writer role and copies drift from sequence, `9090`, and inbox invariants.
- Return read-only errors on expired requests and rely only on the 1-minute worker sweep. Rejected because a sweep outage leaves rows visibly non-expired after `REQUEST_EXPIRED` errors.
- Allow `messages.send` or `messages.edit` to accept `request_ref` blocks, or post messages for system expiry or non-member `adminCancel`. Rejected because participants can spoof request state, `messages.sender_participant_id` forbids fake senders, and non-member messages expose admin rows to External Contacts.
- Cascade-cancel requests inside `leaveConversationInTx` or connection revocation. Rejected because cascading adds lock edges into `B05`, `B08`, and `B10` paths and risks deadlocks.
- Put `participant_scopes()` in `util` or share `nech.outbox_id` for request sweeps. Rejected because OAuth and connection writers have no `USAGE` on `util` and shared GUCs weaken worker isolation.
