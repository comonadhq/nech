# 0012. Private artefacts, quarantine scanning, and instant revocation advance M4

Status: Accepted
Date: 2026-12-08
Supersedes: none
Amends: none
Amended by: 0013, 0017, 0023, 0024, 0061, 0076

## Context

Block `B11` started Milestone `M4` with atomic `Requests`, correlated messages, and all 10 `ParticipantScope` values (`artefacts:read` and `artefacts:write` included).
Nech still lacks private binary storage, versioned `Artefacts`, SHA-256 provenance, a malware quarantine pipeline, and instant download revocation (`ARTEFACT-ACCESS-01`).
Local Supabase currently sets `[storage] enabled = false` in `packages/supabase/supabase/config.toml`.
Migration tests also replay `migrations/*.sql` against plain temporary PostgreSQL databases where Supabase's `storage` schema does not exist.
`tooling/schema-drift.ts` sorts `schemas/*.sql` in ASCII order, so the declarative schema file must use `91_artefacts.sql` to follow `90_requests.sql`.
`tooling/check-imports.ts` restricts all server network imports to `packages/runtime/src/egress.ts`.
`packages/runtime/src/redaction.ts` does not yet redact Supabase `sb_secret_` service keys.

## Decisions

### D1. Isolate Artefacts behind nech_artefact_writer, conversation RLS, and hidden storage keys

A dedicated NOLOGIN `NOBYPASSRLS` role `nech_artefact_writer` (15th restricted role) owns all Artefact `SECURITY DEFINER` (`SET search_path = ''`, `VOLATILE`) RPCs.
Two new `FORCE ROW LEVEL SECURITY` tables (`public.artefacts`, `public.artefact_versions`) bring totals to 29 `FORCE RLS` tables and 21 Drizzle tables.
Every artefact requires a `conversation_id` and accepts optional immutable `request_id` and live (`deleted_at IS NULL`) `source_message_id` links inside that same conversation via composite foreign keys.
Any active conversation member with `artefacts:write` can append new versions (`v2+`) to an unrevoked artefact.
`nech_tenant` receives column-level `SELECT` on both tables, omitting `storage_bucket`, `storage_object_key`, `scan_lease_token`, `scan_lease_expires_at`, `next_scan_at`, `scan_attempt`, `storage_deleted_at`, `idempotency_key`, and `payload_hash`.
`nech_worker` receives zero direct table privileges on both tables and acts strictly through narrow `SECURITY DEFINER` RPCs bound to `nech.artefact_version_id`.
Tenant RLS requires `private.is_conversation_member(workspace_id, conversation_id)` and `private.has_scope('artefacts:read')`, isolating future `M6` External Contacts without an extra ACL table.

Global lock order places `public.artefacts` strictly before `public.artefact_versions`, between `public.requests` (level 10) and `public.messages` (level 11).
Worker RPCs lock only `public.artefact_versions` (`FOR NO KEY UPDATE OF av SKIP LOCKED` without locking `public.artefacts`) so worker claims never invert lock order against participant publish or revoke.
Upload computes both optional `declared_mime_type` and server magic-byte `detected_mime_type` from raw bytes before DB commit, and update triggers freeze artefact metadata, version provenance (`version_number`, `sha256`, `size_bytes`, `storage_object_key`, `detected_mime_type`), terminal scan states (`clean`, `quarantined`, `scan_failed`), and non-null `revoked_at` and `storage_deleted_at`.
Delete triggers block direct `DELETE` on both `public.artefacts` and `public.artefact_versions` (including when `nech.workspace_id` is null) while allowing single-statement `DELETE FROM public.conversations` cascades.

### D2. Enforce a two-phase leased quarantine pipeline behind a MalwareScanner port

Every uploaded version starts in `scan_status = 'pending'` under a unique server-generated object key `<workspaceId>/<artefactId>/<versionId>` (`UNIQUE (storage_bucket, storage_object_key)`, Storage `x-upsert: false`).
Downloads and inline previews refuse every version whose `scan_status` is not `'clean'`.
A secret-free worker (`apps/worker/src/artefacts.ts`, `WorkerPrincipal` task `scan-artefact-version`, GUC `nech.artefact_version_id`, zero `NECH_SECRET_KEYS`) claims rows with `FOR NO KEY UPDATE SKIP LOCKED` and a 90-second lease token (`scan_attempt <= 5`).
Already-revoked `pending` and `scanning` versions stay eligible for scanning so malware uploaded and immediately revoked still gets quarantined and purged without altering `revoked_at`.
The worker streams stored bytes capped at `25 MiB`, verifies exact byte length and SHA-256 against the DB row (recording terminal `scan_failed` on mismatch without retries so corrupted blobs remain unreachable for forensics), runs `MalwareScanner`, and commits the verdict via fencing CAS (`complete_artefact_scan_in_tx`).
Transient failures on attempts 1 through 4 transition `scanning -> pending` with bounded `next_scan_at` backoff; attempt 5 failures and expired attempt-5 leases transition to terminal `scan_failed`.
Terminal `clean`, `quarantined`, and `scan_failed` verdicts never regress, and stale lease tokens return `stale_lease` without mutation.
In `M4`, the local `MalwareScanner` rejects EICAR signatures, native executables (`PE`, `ELF`, `Mach-O`), and magic-byte MIME mismatches; `M8` swaps in a UK or EU HTTP vendor adapter behind the same port.
`apps/api` triggers immediate scan notifications when `TRIGGER_SECRET_KEY` is present, backed by a 1-minute keyset sweep with 45-second budget inside a 60-second task cap.

### D3. Enforce instant logical revocation, audit provenance, and async malware blob purge

Whole-artefact `artefacts.revoke` allows `artefacts.created_by_participant_id` or workspace `owner` or `admin` members; version revoke allows `artefact_versions.uploaded_by_participant_id`, `artefacts.created_by_participant_id`, or `owner` or `admin` members, leaving the parent artefact open for new versions.
Workspace admins who are not conversation members can call `artefacts.adminRevoke` on tRPC and REST only (excluded from MCP).
Both `artefacts.revoke` and `artefacts.adminRevoke` succeed on archived conversations so compromised files lock immediately, while new uploads fail on archived conversations.
Revocation is idempotent and irreversible (`CHECK ((revoked_at IS NULL) = (revoked_by_participant_id IS NULL))`): `resolve_artefact_download_in_tx` locks caller credentials, connections, contacts, participants, conversation membership, artefact, and version `FOR SHARE`, linearizing instant denial with concurrent revokes.
Metadata rows and SHA-256 hashes remain immutable for audit and `M7` approvals.
When a version becomes `quarantined`, the worker asynchronously deletes its Storage object (treating `404` as idempotent success) and marks `storage_deleted_at` (guarded by `scan_status = 'quarantined'`), with a sweep fallback for unpurged quarantined rows.
Clean revoked blobs stay unreachable in private Storage until `M8` retention.
An audit trigger (`private.record_artefact_audit`, owned by `nech_audit_writer`) writes atomic `artefact.*` audit rows only on state transitions (`version_published`, `scan_clean`, `scan_quarantined`, `scan_failed`, `quarantine_blob_purged`, `revoked`, `version_revoked`), and `resolve_artefact_download_in_tx` records `artefact.downloaded`.

### D4. Proxy binary Storage through apps/api and keep egress in packages/runtime/src/egress.ts

`packages/supabase/supabase/config.toml` enables `[storage]` with `file_size_limit = "105MiB"` to hold future `B13` `100 MiB` Handoff ZIPs while `apps/api` enforces the `25 MiB` upload cap (`D29`).
Raw SQL schemas and migrations (`91_artefacts.sql` and `20261212000100_b12_artefacts.sql`) never reference `storage.buckets` or `storage.objects` directly so plain temporary PostgreSQL migration replay tests stay green.
Instead, `ensurePrivateBucket` provisions the private `artefacts` bucket (`public = false`) via the Storage REST API (handling `409` by verifying `public === false` fail-closed) with zero `anon` or `authenticated` `storage.objects` policies.
`apps/api` and `apps/worker` read `SUPABASE_URL` (or `NECH_STORAGE_URL`) and `SUPABASE_SERVICE_ROLE_KEY` (or `NECH_STORAGE_SERVICE_KEY`), and `tooling/run-web-e2e.ts` forwards local Supabase credentials to `apps/api`.
All Storage HTTP calls route through `sendConfiguredStorageRequest` in `packages/runtime/src/egress.ts` using a dedicated config parser that requires `https:` for remote hosts, allows `http:` only on explicit loopback (`127.0.0.1`, `localhost`, `[::1]`) when `NODE_ENV !== "production"`, rejects path traversal and `3xx` redirects, and bounds response bytes, keeping `tooling/check-imports.ts` pinned to one server network module.
`packages/runtime/src/redaction.ts` adds `sb_secret_` redaction and Storage key sentinels so Storage credentials never appear in logs or errors.

### D5. Pair binary REST upload and download routes with 3-door JSON parity and metadata-only B12

`apps/api` exposes dedicated Hono routes documented in OpenAPI 3.1:

- `POST /v1/artefacts/upload` (`multipart/form-data`, authenticates and checks `artefacts:write` before streaming body, `25 MiB` file cap returning `413 PAYLOAD_TOO_LARGE`, rejects 0-byte files, duplicate fields, forbidden filename characters, and `expectedSha256` mismatches).
- `GET /v1/artefacts/:artefactId/download` (`?version=N` optional; default fails closed on latest version with no silent downgrade; rejects `HEAD` with `405` and query or `nech_mcp_` tokens with `401`; ignores `Range` with `Accept-Ranges: none` and never returns `304`; verifies Storage byte length and SHA-256 before returning `200`; sends `Content-Type` from `detected_mime_type`, RFC 5987 `Content-Disposition: attachment`, `X-Content-Type-Options: nosniff`, `Cache-Control: no-store, private`, `Content-Security-Policy: sandbox`, `Referrer-Policy: no-referrer`, `Cross-Origin-Resource-Policy: same-origin`, and `X-Nech-Sha256`).

Projected JSON doors cover REST, tRPC, and MCP: `POST /v1/artefacts` (`publish_artefact`, strict RFC 4648 base64 or UTF-8 capped at `1 MiB` raw bytes), `GET /v1/artefacts` (`list_artefacts`), `GET /v1/artefacts/detail` (`get_artefact`), `POST /v1/artefacts/revoke` (`revoke_artefact`), and `POST /v1/artefacts/admin-revoke` (`artefacts.adminRevoke`, excluded from MCP).
State denials map to `404 ARTEFACT_UNAVAILABLE` (cross-workspace, non-member, or missing), `409 ARTEFACT_NOT_READY` (`pending` or `scanning`), `409 ARTEFACT_QUARANTINED`, `409 ARTEFACT_SCAN_FAILED`, and `409 ARTEFACT_REVOKED`.
`get_artefact` with `includeContent: true` returns a valid UTF-8 prefix up to `64 KiB` (`contentTruncated`) only when the target version is `clean`, unrevoked (artefact and version), SHA-256-verified, and matches an explicit safe MIME allowlist (`text/plain`, `text/markdown`, `text/csv`, `application/json`), returning `content: null` with `previewUnavailableReason` otherwise.
Uploads run a read-only preflight check before writing Storage objects so unauthorized callers and idempotent retries upload zero objects; DB errors or losing concurrent retries delete newly uploaded orphan objects best-effort.
`B12` stays metadata-only with no automatic feed messages; `B13` adds inline `artefact_ref` cards and the web `/artefacts` UI.

## Domain and effects

Terms. Workspace, Participant, Connection, Conversation, Channel, Message, Request, Artefact, External Contact

None. Executable schema (`91_artefacts.sql`), `nech_artefact_writer`, 9 Artefact RPCs, configured Storage transport in `egress.ts`, 5 projected doors plus binary upload and download routes, `apps/worker/src/artefacts.ts`, and `formal/B12Artefacts.tla` land in `B12`. `B12.md` defines the executable domain block and checks.

## Consequences

`ARTEFACT-ACCESS-01` holds across PostgreSQL RLS, `apps/api` proxy edges, and Storage integrity verification with zero presigned URLs and zero client-visible Storage keys.
`M8` swaps in a UK or EU HTTP antivirus scanner behind `MalwareScanner` without changing tables, RLS, or API routes.
Temp-DB migration replay tests and the single-file server egress AST boundary stay green without waivers.
Streaming uploads and verified downloads buffer through `apps/api` (`<= 25 MiB`), bounding single-instance memory concurrency until `M8` scaling.
Uploaders wait for asynchronous scan completion before newly uploaded versions become downloadable.

## Alternatives considered

- Name the declarative schema `100_artefacts.sql` or put `INSERT INTO storage.buckets` inside raw SQL migrations. Rejected because `'100_'` sorts before `'10_'` in ASCII drift checks and temporary PostgreSQL databases lack Supabase's `storage` schema.
- Serve presigned Supabase Storage URLs directly to clients or allow `authenticated` `storage.objects` policies. Rejected because presigned URLs bypass instant revocation and `D29` requires proxied live RLS downloads.
- Run malware scans synchronously inside the upload HTTP request or embed ClamAV in Docker. Rejected because synchronous scans block API workers on `25 MiB` uploads and break clean `M8` async vendor swap (`D29`).
- Silently downgrade default downloads to an older clean version when the latest version is pending, quarantined, or revoked, or skip scanning revoked uploads. Rejected because silent downgrade hides compromised latest versions and skipping revoked scans leaves malware in Storage.
- Allow `get_artefact` inline preview on `text/*` wildcards including HTML or SVG, or post correlated feed messages on `pending` upload. Rejected because HTML/SVG previews widen XSS surfaces and `pending` feed posts advertise unscanned files before `B13`.
