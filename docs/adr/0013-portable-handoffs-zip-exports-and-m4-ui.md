# 0013. Portable handoffs, deterministic ZIP exports, and M4 web views complete M4

Status: Accepted
Date: 2026-12-08
Supersedes: none
Amends: 0011, 0012
Amended by: 0014, 0015, 0016, 0017, 0070

## Context

Blocks `B11` and `B12` delivered atomic `Requests`, correlated messages, all 10 `ParticipantScope` values (`handoffs:read` and `handoffs:write` included), private Supabase Storage, versioned `Artefacts`, SHA-256 provenance, leased malware quarantine scanning, and instant revocation (`REQUEST-STATE-01`, `ARTEFACT-ACCESS-01`).
Nech still lacks portable `Handoffs`, deterministic `100 MiB` ZIP exports (`D30`), inline `artefact_ref` and `handoff_ref` feed cards, live `M4` Realtime events, and the web `/requests`, `/artefacts`, and `/handoffs` views.
`packages/supabase/supabase/config.toml` and `91_artefacts.sql` already allow `100 MiB` (`104,857,600` bytes) stored artefacts, while `packages/runtime/src/egress.ts`, `packages/runtime/src/storage-client.ts`, and `packages/application/src/artefacts.ts` still cap Storage reads and scans at `25 MiB`.
`tooling/schema-drift.ts` sorts `schemas/*.sql` in ASCII order, so the declarative schema file uses `92_handoffs.sql` after `91_artefacts.sql`.
No ZIP library exists in `bun.lock`, while both Node 22 (`apps/worker`) and Bun (`apps/api`) ship `node:zlib` with `crc32`, `deflateRawSync`, and `inflateRawSync`.

## Decisions

### D1. Isolate Handoffs behind nech_handoff_writer, 7-state transitions, and sorted multi-conversation locking

A dedicated NOLOGIN `NOBYPASSRLS` role `nech_handoff_writer` (16th restricted role) owns all Handoff `SECURITY DEFINER` (`SET search_path = ''`, `VOLATILE`) RPCs.
Four new `FORCE ROW LEVEL SECURITY` tables (`public.handoffs`, `public.handoff_items`, `public.handoff_transitions`, `public.handoff_exports`) bring totals to 33 `FORCE RLS` tables and 25 Drizzle tables.
`Handoff` owns a dedicated 7-state machine (`open`, `accepted`, `needs_clarification`, `returned`, `completed`, `declined`, `cancelled`) with 7 participant actions (`accept`, `ask_clarification`, `provide_clarification`, `return_result`, `complete`, `decline`, `cancel`) and admin-only `handoffs.adminCancel` (excluded from MCP).
All 13 Handoff doors project across REST, tRPC, and MCP (except `adminCancel`, REST and tRPC only): `POST /v1/handoffs` (`create_handoff`, `handoffs:write`), `GET /v1/handoffs` (`list_handoffs`, `handoffs:read`), `GET /v1/handoffs/detail` (`get_handoff`, `handoffs:read`), `POST /v1/handoffs/accept` (`accept_handoff`), `POST /v1/handoffs/ask-clarification` (`ask_handoff_clarification`), `POST /v1/handoffs/provide-clarification` (`provide_handoff_clarification`), `POST /v1/handoffs/return-result` (`return_handoff_result`), `POST /v1/handoffs/complete` (`complete_handoff`), `POST /v1/handoffs/decline` (`decline_handoff`), `POST /v1/handoffs/cancel` (`cancel_handoff`), `POST /v1/handoffs/admin-cancel` (`handoffs.adminCancel`), `POST /v1/handoffs/export` (`export_handoff`, `handoffs:read`), and `GET /v1/handoffs/export` (`get_handoff_export`, `handoffs:read`).
`public.handoffs` accepts an optional immutable `request_id` foreign key inside the same return conversation instead of forcing every handoff to wrap a `Request` row.
Portable manifests use `schemaVersion: "nech.handoff.v1"` and reserve an optional `memories: []` array so Milestone `M5` attaches `Memory Records` without a breaking `v2` schema change.

Global lock order places `public.handoffs`, `public.handoff_items`, `public.handoff_transitions`, and `public.handoff_exports` strictly between `public.artefact_versions` and `public.messages` (before advisory lock `9090`).
To prevent AB-BA deadlocks and PostgreSQL lock-upgrade deadlocks across multi-conversation handoffs, `create_handoff_in_tx` deduplicates and sorts all involved conversation IDs by `id::text asc`, locking `return_conversation_id` with `FOR NO KEY UPDATE` and source-only conversations with `FOR SHARE` in one single pass.
It then locks sorted `conversation_members` by `(conversation_id::text asc, participant_id::text asc)` `FOR SHARE`, optional `requests` `FOR SHARE`, sorted `artefacts` then `artefact_versions` `FOR SHARE` through a `nech_artefact_writer`-owned helper, inserts handoff rows, locks sorted source `messages` `FOR SHARE`, and calls `private.append_message_core_with_handoff_in_tx`.
Worker export claim RPCs lock only `public.handoff_exports` (`FOR NO KEY UPDATE SKIP LOCKED`), while `complete_handoff_export_in_tx` locks `participants`, `conversations`, `conversation_members`, `handoffs`, and `handoff_exports` in strict global order.

### D2. Enforce dual-party source membership, requester-scoped ZIP artefacts, and non-leaking redaction precedence

At handoff creation, `create_handoff_in_tx` verifies an active non-archived return conversation, active non-revoked sender and recipient (including non-revoked DM peers), active membership for both sender and recipient in the return conversation and every source conversation (archived source conversations remain valid read-only evidence while both parties are members), live bundled messages (`deleted_at IS NULL`), and `clean`, unrevoked, unrestricted (`restricted_to_participant_id IS NULL`) bundled artefact versions.
Amending `ADR 0012 D1`, `public.artefacts` adds nullable `restricted_to_participant_id` (`FK -> public.participants`); normal uploads leave it `NULL`, while worker-built Handoff ZIP artefacts set it to `handoff_exports.requested_by_participant_id`.
`artefacts_select_member`, `artefact_versions_select_member`, and `resolve_artefact_download_in_tx` require `restricted_to_participant_id IS NULL OR restricted_to_participant_id = private.current_participant_id()`, and `handoff_exports` RLS limits reads to `requested_by_participant_id = private.current_participant_id()`, so a third member or new public-channel joiner can never read or download another participant's cross-conversation ZIP snapshot.
Workspace admins can still revoke restricted export artefacts via `artefacts.adminRevoke`.

When a caller reads a sync preview (`get_handoff`) or triggers a ZIP export (`export_handoff`), live evaluation checks caller `handoffs:read` plus per-item source-conversation membership and `messages:read` or `artefacts:read` scopes.
Strict redaction precedence prevents private-channel oracles: lack of active source-conversation membership or required item read scope always yields `{ redacted: true, reason: "access_lost", itemId }` without revealing deletion, revocation, or quarantine state; only active authorized source members see `reason: "deleted"` (soft-deleted message), `"revoked"` (revoked artefact or version), or `"quarantined"`.
At worker build time, `export-handoff-zip` re-verifies requester liveness and return-conversation membership (failing terminal `requester_access_lost` with zero artefact rows if lost) and evaluates each item under the requester's live visibility.
Already-built ZIP export artefacts remain immutable point-in-time snapshots gated by `B12` artefact revocation (`ARTEFACT-ACCESS-01`).

### D3. Emit immutable correlated handoff messages and server-verified clean artefact attachments

Amending `ADR 0011`, `public.messages` adds nullable `handoff_id` with a composite foreign key to `public.handoffs`, widens `kind` to `'handoff'`, freezes `handoff_id` in `guard_message_update`, grants `SELECT (handoff_id)` to tenant and delivery roles, and exposes `handoffId` in `load_delivery_payload_in_tx` and shell hydration.
`create_handoff_in_tx` posts an immutable origin message (`kind = 'handoff'`, `handoff_id = h.id`, `correlation_id = h.id`, `causation_id = null`, `thread_root_message_id = null`, exact `[text, handoff_ref]`), and each participant transition posts an immutable thread reply (`thread_root_message_id = h.origin_message_id`, `causation_id = prev_latest_message_id`).
`handoffs.adminCancel` sets `via_admin = true` and `message_id = null`, emitting zero feed messages or outbox rows.

Normal `messages.send` accepts optional `artefactVersionIds` (up to 10 distinct UUIDs, included canonically in `hashMessagePayload` for `409 IDEMPOTENCY_CONFLICT`).
`append_message_in_tx` validates client `p_blocks` with `util.are_valid_client_text_blocks` (1..64 text blocks only, blocking forged `request_ref`, `handoff_ref`, or `artefact_ref`), calls `private.lock_and_verify_clean_artefact_versions_in_tx` (`FOR SHARE` in sorted `artefacts` -> `artefact_versions` order verifying `clean`, unrevoked, same-conversation, and `restricted_to_participant_id IS NULL`), and appends up to 10 server-built `artefact_ref` blocks (`{ type: "artefact_ref", artefactId, versionId, versionNumber, filename, detectedMimeType, sizeBytes, sha256 }`), widening live `kind = 'message'` storage cap to 74 blocks (1..64 text followed by 0..10 `artefact_ref`).
Card metadata (`filename`, `detectedMimeType`, `sizeBytes`, `sha256`) is intentionally shared with conversation `messages:read` readers when attached, while byte download and content preview still require `artefacts:read` and live clean unrevoked status.
`edit_message_in_tx` validates edited input as text-only, preserves existing `artefact_ref` blocks unchanged, and stores full `old.blocks` in `message_revisions` while `listMessageRevisionsInTx` and `MessageRevisionsDialog` parse and render stored block unions.

`ADR 0070 D1` amends this decision. A Message with an Artefact Version can have an empty list of text blocks.

### D4. Build zero-dependency deterministic 100 MiB ZIP exports via single-tx atomic publication and B12 scanning

A pure TypeScript deterministic ZIP codec in `packages/domain/src/zip.ts` uses Node 22 and Bun `node:zlib` (`crc32`, `deflateRawSync`, `inflateRawSync`, fixed DOS epoch timestamp, sorted UTF-8 entry paths, zero extra fields, traversal and size-cap guards) with zero third-party dependencies.
Each archive contains `manifest.json` (`schemaVersion: "nech.handoff.v1"`), `HANDOFF.md`, and `files/<sanitized-path>` entries for non-redacted clean artefacts, recording SHA-256 digests for every bundled file and for `manifest.json`.
Storage read, download, and scan caps in `packages/runtime/src/egress.ts`, `packages/runtime/src/storage-client.ts`, and `packages/application/src/artefacts.ts` rise from `25 MiB` to `100 MiB` (`MAX_ARTEFACT_STORAGE_BYTES`), with `DEFAULT_STORAGE_TOTAL_TIMEOUT_MS = 45_000` inside the 60-second worker budget, while HTTP `POST /v1/artefacts/upload` stays capped at `25 MiB` (`D29`).

Keeping `nech_artefact_writer` as the sole table writer on `public.artefacts` and `public.artefact_versions` (`ADR 0012 D1`), `92_handoffs.sql` adds `nech_artefact_writer`-owned internal helpers `private.publish_artefact_core_in_tx` (executable only by `nech_handoff_writer`) and `private.lock_and_verify_clean_artefact_versions_in_tx` (executable only by `nech_message_writer` and `nech_handoff_writer`).
A secret-free worker (`apps/worker/src/handoffs.ts`, `WorkerPrincipal` task `export-handoff-zip`, GUC `nech.handoff_export_id`, 90-second lease, max 5 attempts, zero `NECH_SECRET_KEYS`) builds the archive up to `100 MiB` and runs Storage `putObject` plus one atomic fencing-CAS `complete_handoff_export_in_tx` inside `Effect.uninterruptible`, deleting orphan Storage blobs on `stale_lease`, `failed`, or error.
Inside that single transaction, `complete_handoff_export_in_tx` verifies `private.current_handoff_export_id()` and active lease, calls `private.publish_artefact_core_in_tx` with fresh UUIDs and per-attempt idempotency key (`handoff-export:<exportId>:a<attempt>`, `restricted_to_participant_id = requested_by_participant_id`, `scan_status = 'pending'`), commits `handoff_exports.status = 'ready'`, and returns the version ID so the worker enqueues `scan-artefact-version`.
The exported ZIP becomes downloadable through `GET /v1/artefacts/:artefactId/download` only by the requester and only after `B12` scans it `clean`.

### D5. Stream live-RLS scope-filtered M4 Realtime events and ship UI-SDK web views

A dedicated trigger function `private.notify_realtime_m4_row()` (with `EXECUTE` revoked from all 19 audited roles) emits IDs-only `PG NOTIFY` payloads (`request.updated`, `artefact.updated`, `handoff.updated`, <= 220 bytes) on `public.requests`, `public.artefacts`, `public.artefact_versions`, `public.handoffs`, and `public.handoff_exports`.
Opening `/v1/realtime/events` continues requiring `messages:read`, `authenticateStreamTicket` grants full `PARTICIPANT_SCOPES` to browser human stream tickets matching `authenticateHumanJwt`, `verifyRealtimeAccess` returns live DB `canReadRequests`, `canReadArtefacts`, and `canReadHandoffs` flags in its single RLS query, and `apps/api/src/realtime.ts` tags each queued `OutboundSseFrame` with `requiredScope` so live scope revocation drops buffered frames immediately.
`apps/app/src/lib/realtime-client.ts` and `use-workspace-realtime.ts` dispatch `M4` events to refresh views and feeds live.

`apps/app` adds same-origin BFF routes (including multipart upload and attachment download proxies), allows `/w/<slug>/(requests|artefacts|handoffs)` in `sanitizeReturnUrl`, and ships member-visible `/w/[workspaceSlug]/requests`, `/w/[workspaceSlug]/artefacts`, and `/w/[workspaceSlug]/handoffs` routes built strictly with `@nech/ui` primitives (including `@nech/ui` `<Input type="file" />`, zero bare controls, zero Effect or DB client imports).
Conversation feeds render interactive `request_ref`, `artefact_ref`, and `handoff_ref` cards alongside a clean-artefact composer picker.
Playwright `M4` E2E tests walk Request transitions, Artefact upload/scan/download/revoke, Handoff creation/preview/deterministic ZIP export, inline feed cards, and `axe-core` accessibility with 0 violations.

## Domain and effects

Terms. Workspace, Participant, Connection, Conversation, Channel, Message, Request, Artefact, Handoff, External Contact

None. Executable schema (`92_handoffs.sql`), `nech_handoff_writer`, deterministic ZIP codec, raised `100 MiB` Storage read and scan caps, 13 Handoff doors, `apps/worker/src/handoffs.ts`, `M4` Realtime events, `/requests`, `/artefacts`, and `/handoffs` web views, and `formal/B13Handoffs.tla` land in `B13`. `B13.md` defines the executable domain block and checks.

## Consequences

Milestone `M4` closes end to end with standalone portable `Handoffs`, byte-deterministic offline ZIP bundles, requester-scoped export artefacts with zero cross-conversation leakage, verified clean feed attachments, live scope-filtered Realtime updates, and full human web workflows.
Keeping `nech_artefact_writer` as sole writer on `public.artefacts` and `public.artefact_versions` preserves `ADR 0012 D1` least-privilege boundaries while atomic single-transaction export completion eliminates orphan DB artefacts.
Zero new runtime dependencies preserve the verified 380-package permissive license lockfile (`ADR 0001`).
Buffering `<= 100 MiB` ZIP archives in worker and download memory remains bounded by Trigger.dev and API concurrency limits until `M8` production scaling.

## Alternatives considered

- Publish Handoff export ZIPs as unrestricted return-conversation artefacts. Rejected because a third member or new public-channel joiner in the return conversation could download private source-conversation evidence.
- Split worker ZIP artefact publication and `complete_handoff_export_in_tx` across two transactions. Rejected because a stale lease could commit an undeletable orphan artefact row and invert global lock order.
- Lock the return conversation before source conversations or lock `FOR SHARE` and upgrade later. Rejected because opposite multi-conversation handoffs or concurrent updates would trigger PostgreSQL `40P01` deadlocks.
- Scan generated ZIP bytes inline inside `export-handoff-zip` and write `scan_status = 'clean'` directly. Rejected because it duplicates scanner state transitions across two workers and bypasses `B12` fencing CAS.
- Add a third-party npm ZIP dependency instead of `node:zlib`. Rejected because Node 22 and Bun already include `zlib.crc32` and `deflateRawSync`, making a deterministic codec trivial with zero supply-chain or license risk.
