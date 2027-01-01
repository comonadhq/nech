# 0023. Audit reads, correlated redaction, retention windows, GDPR export, and workspace deletion continue M8

Status: Accepted
Date: 2026-12-17
Supersedes: none
Amends: 0011, 0012, 0016, 0019, 0022
Amended by: 0024, 0025, 0026, 0034, 0047, 0079

## Context

`B22` added billing, six quotas, and the Read-Only Lock. ADR 0022 D7 gives `B23` the audit views, the GDPR export, retention, correlated redaction, and residency.

`audit_events` has one index and no read path for admins. `nech_audit_reader` exists, but no session can use it.
ADR 0011 D6 deferred the redaction of correlated text. ADR 0012 D3 keeps clean revoked blobs until `M8` retention.
Every guard on correlated text raises `42501` for every caller, also `postgres`, and pgTAP pins those errors.

Owner rounds `R28` and `R30` chose a Retention Window for each tier, a human-only redaction door, a dedicated export table, and a 7-day Deletion Grace.

## Decisions

### D1. Redact correlated messages with one admin door and a transaction marker

`messages.redactCorrelated` is a `workspace-admin` door with no MCP tool. Adapter sessions get 403, and the door works under the Read-Only Lock (amends `0011 D6`).
It takes one `messageId` of a correlated kind and one reason code: `personal_data`, `confidential`, `legal_request`, or `other`.

`private.redact_correlated_message_in_tx` runs as `nech_compliance_writer` and does these steps:

- It locks the entity, then each correlated message of that entity in id order, in the order of `0015 D1`.
- It sets `blocks` to the typed block `redacted`, and keeps the ref block. It sets `redacted_at` and `redacted_by_participant_id`.
- The search trigger empties both search columns. The function deletes the mentions and the artefact refs, and it sets each stored email body to null.
- It scrubs the free text of `requests`, `request_responses`, `request_transitions`, `handoffs` and its 3 child tables, `knowledge_requests`, `knowledge_responses`, `approvals`, and `approval_decisions`.
- It revokes the handoff export archives of a redacted handoff. Ids, kinds, statuses, hashes, idempotency keys, and actors stay.
- It writes one `message.correlated_redacted` event. A repeat answers `already_redacted`.

The function inserts a row in `private.compliance_operations` for its transaction id and deletes the row before it returns.
Each redefined guard opens only when `private.compliance_scrub_allowed` finds that row and only scrub columns change. A session setting alone never opens a guard.
`messages_blocks_live_or_tombstone_check` gains one branch for redacted correlated rows.

The app asks before it redacts. The question says what goes away in all Messages of the entity, what stays, and that nobody can bring it back. The first button works after a moment, so a second quick press redacts nothing.
After a lost answer or a fault of the server, the app says that it does not know if the text is gone. A repeat is safe. Each later refusal keeps these words, because the first try can have arrived. The CLI has no question.

### D2. Read audit events only through definer functions owned by nech_audit_reader

`audit.list` and `audit.get` are `workspace-admin` doors with no MCP tool, and they work under the Read-Only Lock.
The list takes `eventType`, `entityType`, `entityId`, `actorParticipantId`, `conversationId`, `from`, `to`, and a keyset cursor of `occurredAt` and `id`, with 1 to 200 rows.

`private.list_audit_events_in_tx` and `private.get_audit_event_in_tx` belong to `nech_audit_reader`, and only `nech_tenant` can execute them.
Each one checks a human JWT admin first. Then it sets `nech.principal_kind` to `audit-reader` for the read only and restores the old value before it returns.

`nech_runtime` and `nech_worker_runtime` stay outside `nech_audit_reader`. A reader with the `human` kind still sees 0 rows.
Five indexes serve the filters: by time, by event type, by entity, by actor, and by conversation.
The web adds `/w/[workspaceSlug]/activity` with Audit, Retention, Exports, and Deletion tabs, and a Channel Audit tab for admins.

### D3. Keep tiered Retention Windows and purge revoked blobs, old tombstone metadata, and old AI usage rows

`public.workspace_retention_settings` holds four windows for each workspace. With no row, the defaults are 30, 30, 90, and 365 days.

| Window                        | `beta`, `personal` | `team`, `business` |
| ----------------------------- | ------------------ | ------------------ |
| `revokedBlobRetentionDays`    | 7 to 90            | 1 to 365           |
| `deletedMessageRetentionDays` | 7 to 90            | 1 to 365           |
| `aiUsageRetentionDays`        | 30 to 90           | 30 to 365          |
| `auditRetentionDays`          | 365                | 365 to 2555        |

`retention.get` and `retention.update` are `workspace-admin` doors, and an update outside the bounds answers 400.
`private.sync_workspace_plan_limits` clamps each window into the bounds of the new plan (amends `0022 D2`). The audit window is a floor for display, and no purge deletes an Audit Event.

A worker task runs each minute as `nech_worker` and purges three kinds of rows:

- A clean blob, when the revocation of its version or of its parent artefact is at least the window old. The CHECK and `guard_artefact_version_update` now allow `clean` (amends `0012 D3`).
- The tombstone metadata of a message deleted before the window. The row and its sequence stay, and the revisions go. The new idempotency key is `purged:<id>`.
- `ai_usage_events` rows before the window and before the current UTC month. A receipt goes before its source row.

The purge decision is a durable claim. `claim_retained_blob_purge_in_tx` takes the plan lock `(9170, workspace)` in share mode, reads the window, and sets `purge_claimed_at`.
`update_retention_settings_in_tx` and `sync_workspace_plan_limits` take that lock in exclusive mode, so an extension waits for a claim or comes before it.
The worker deletes the object of a claimed version, treats 404 as success, and then marks `storage_deleted_at` without a second window test.

The guard of `0022 D2` lowers `usage_storage` once, and the event is `artefact.retention_blob_purged`.
Each reader looks at revocation first, so the client gets `revoked` for a purged clean blob.

### D4. Export a whole workspace as a fenced deterministic ZIP for 7 days

`public.workspace_exports` moves from `pending` to `exporting`, then to `ready` or `failed`, and later to `expired`. One live export can exist for each workspace.
`exports.create`, `exports.list`, and `exports.get` are `workspace-admin` doors that work under the Read-Only Lock. The table has no billing guard, so an export adds no bytes to `usage_storage`.

A worker claims a row with `FOR UPDATE SKIP LOCKED` and a new lease token, and uploads to `<workspaceId>/exports/<exportId>/<leaseToken>.zip`.
Completion and failure lock the row first. Then they compare the token and the lease deadline. Only completion publishes the attempt key. A stale worker deletes its own object. A repeat call with the token of the published attempt answers `already_published` and keeps the object.

The ZIP from `packages/domain/src/zip.ts` holds `manifest.json` and one JSONL file for each of 34 public entities. It also holds an artefact list with SHA-256 and clean live binaries up to 100 MiB.
A binary past the cap appears in the manifest with `truncated: true`.
No `private` table enters the export. Keys with `token`, `hash`, `secret`, `challenge`, `idempotency`, a storage key, a search vector, or a frozen email body never enter.
Personal memories enter only for the requester (ADR 0015 D1).
The worker asks for the space before it stores the ZIP, and one workspace holds 256 MiB of exports at most (`ADR 0069 D4`).

`GET /v1/exports/:exportId/download` and its BFF proxy stream the ZIP to an admin with `no-store`, `nosniff`, `sandbox`, `no-referrer`, `same-origin`, `X-Nech-Sha256`, and `Accept-Ranges: none`. `HEAD` answers 405.
After 7 days, the worker deletes each object under the export prefix and sets `expired`. It also sweeps the prefix of a failed export. A later download answers 409.

### D5. Delete a whole workspace after a 7-day Deletion Grace with one gated finalizer

`workspaces.requestDeletion` and `workspaces.cancelDeletion` accept only the `owner` and work under the Read-Only Lock.
A request sets `deletion_scheduled_at` and `deletion_due_at` 7 days later. `private.is_workspace_writable` is then false, so tenant writes get 402 with `deletion_scheduled` (amends `0022 D2`).
A cancel before the due time clears the schedule. Writes come back only when billing also allows them. Each request and cancel writes one Audit Event.

Storage deletion starts only after the due time, so a cancel keeps every object. Then the finalizer task runs in two phases:

- Phase 1 lists and deletes each object under the workspace prefix in the `artefacts` and `workspace-exports` buckets, and treats 404 as success. Then it marks `deletion_storage_purged_at`.
- Phase 2 runs `private.finalize_workspace_deletion_in_tx` in one transaction as `nech_compliance_writer`. It deletes the rows of 64 tables in foreign key order, then the workspace, and writes one receipt.

The six append-only guards and the delete guards open only with a `finalize` marker row and a due, purged workspace. A plain `postgres` delete on `audit_events` still raises.
Deletion and cancel take the `workspaces` row `FOR NO KEY UPDATE` as the first rank of the order of `0019 D1` (amends `0019 D1`). A foreign key check takes `FOR KEY SHARE`, which does not wait on that lock.

### D6. Document UK and EEA residency, check origins at start, and add MIT CLI doors with no new dependency

`docs/residency.md` names the region of each host and each subprocessor:

- Vercel runs in `lhr1`, and Fly.io runs in `lhr`.
- Supabase runs in the UK or the EU, and Trigger.dev runs in the EU.
- Telegram is a customer opt-in. Stripe handles only billing and gets no message or artefact content.

`packages/runtime/src/residency.ts` is a pure check. With `NECH_RESIDENCY_ENFORCE=true`, start fails on a configured origin outside the UK or EEA list. Loopback hosts pass in tests.

Under the MIT license, `@nech/cli` adds 10 JSON operations for the new doors, with no dependency and its 6-file tarball (amends `0016 D5`).
The ZIP download stays on the web and REST. Doors become 151, with 50 `workspace-admin` doors. MCP tools stay 89, and `API_ERROR_CODES` stays at 43.

### D7. Prove the rules in formal/B23ComplianceRetention.tla at R4 as block 2 of 4 of M8

`B23` holds the compliance rules, `B24` holds operations, and `B25` holds hosted launch (amends `0022 D7`).
In wave W5, `B23` retires the `B22` brief and its proof records, and keeps `formal/B22BillingQuotas.tla` and ADR 0022.

#### Formal claim

TLC examines `TypeOK`, 59 safety invariants, and 47 reachability witnesses in every order of steps within the bounds:

- Redaction: only an admin redacts a correlated message, the entity text goes, the status stays, one event records it, and the lock never refuses it.
- Audit: only an admin reads, only own events return, the filter holds, the principal returns to `human`, and keyset pages repeat and skip no event.
- Retention: each window stays in bounds, and a plan change clamps it to the nearest bound. A purge runs only on revoked or deleted rows after its window.
- Blobs: the worker deletes an object only after a durable claim, the mark never refuses a claim, and a purged clean blob reads as `revoked`.
- Export: only a live current lease completes, and the published key holds the bytes of that lease. Binaries form the exact ID-order prefix under the cap, and an expired export has no object. A replay of `Finish` or `FailExport` after a lost reply answers `already_published` and keeps the object.
- Deletion: only the owner acts, no object goes inside the grace, and the finalizer runs only after the due time and the storage phase.

Assumptions: each step runs in one transaction, and the clock only moves forward.
Bounds: three messages, four audit events, three blobs, two tombstones, and two AI rows. Export uses two workers, two lease tokens, and caps 2 to 4. Deletion uses two storage objects.

#### Category composition

The carrier is `pure`, with ordinary composition `o` and no effects.
Arrows: `retentionBounds`, `clampRetention`, `isPurgeDue`, and `redactBlocks`.
Composites: `clampRetention o clampRetention` and `isPurgeDue o clampRetention`.
Laws: left identity, right identity, and associativity, in `tests/b23-category.test.ts`, with the typed witness `tests/b23-category.test-d.ts`.

#### Implementation correspondence

- `private.redact_correlated_message_in_tx` maps to `Redact`, and `private.delete_message_in_tx` maps to `DeleteMsg`.
- `private.list_audit_events_in_tx` maps to `Page`, and `private.get_audit_event_in_tx` maps to `GetAudit`.
- `private.update_retention_settings_in_tx` maps to `Update`, and `private.sync_workspace_plan_limits` maps to `ChangePlan`.
- The blob claim, the object delete, and the mark map to `ClaimBlob`, `DeleteBlob`, and `MarkBlob`. The tombstone and AI purges map to `PurgeMsg` and `PurgeAi`.
- The export functions map to `CreateExport`, `Claim`, `Lapse`, `Upload`, `Finish`, `FailExport`, `ExpireExport`, and `Download`.
- The deletion functions map to `RequestDeletion`, `CancelDeletion`, `PurgeObject`, `Finalize`, and `Tamper`.

#### Verification

- Model: `formal/B23ComplianceRetention.tla` (SHA-256 `c9883ad3bd4d934d8c640194231b7ba6010a8f1240f18b11a356dc9a66eaaf14`) and `formal/B23ComplianceRetention.cfg` (SHA-256 `2cb994e85e6cb1cc9c64bf8e46e042c9c4a0a85db93e05c8b7acd225debf6664`).
- Receipt: TLC2 2.19 gives 2,502,488 generated states, 133,923 distinct states, depth 17, and 0 states left, twice with identical counts.
- Proof matrix: `.astack/proof/b23-s1.json` with 122 negative controls, and the links matrix `.astack/b23-s1-links.json` with 24 criteria.

## Domain and effects

Terms. Workspace, Participant, Message, Request, Handoff, Artefact, Approval, AI Usage Event, Read-Only Lock, Audit Event, Correlated Redaction, Retention Window, Workspace Export, Workspace Deletion, Deletion Grace, Data Residency

None. `B23.md` holds the domain block, and this record makes no domain claim of its own.

## Consequences

- An admin reads the audit trail and redacts correlated text without a grant on `audit_events`.
- Clean revoked blobs, old tombstone metadata, and old AI rows leave after their window. Audit Events leave only with the workspace.
- A workspace admin gets a complete export for 7 days, and the export never contains secrets or the personal memories of others.
- An owner deletes a workspace with 7 days to cancel, and a deleted workspace leaves only a receipt with row counts.
- Each new owner role changes the pgTAP pins to 68 tables, 23 roles, and 19 owners.

## Alternatives considered

- A bypass setting in each guard: rejected because any session can set it.
- A `SELECT` grant on `audit_events` to `nech_tenant`: rejected because it breaks the pgTAP privilege pins and leaks across admins.
- A signed Storage link for the export: rejected because a link outlives the session and skips the admin check.
- A hard delete of correlated entities: rejected because approvals and requests lose their hashes and provenance.
- `session_replication_role` for the finalizer: rejected because `postgres` cannot set it, and it skips every guard.
