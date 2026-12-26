# 0015. Memory Records, conflicts, weighted search, handoff memories, and InternalAiPort

Status: Accepted
Date: 2026-12-13
Supersedes: none
Amends: 0013, 0014
Amended by: 0016, 0019, 0070

## Context

Milestone `M5` started with `B14` (`ADR 0014`).
`B14` added participant discovery profiles, inline mentions, fenced open-pool claims, direct `Knowledge Requests`, and all 14 `PARTICIPANT_SCOPES`, including `memory:read` and `memory:write`.
`B15` delivers versioned, source-linked `Memory Records` (`MEMORY-CONFLICT-01`) and weighted PostgreSQL FTS behind `SemanticSearchPort`.
`B15` also adds handoff `memories[]` inside `nech.handoff.v1` (`ADR 0013 D1`) and a fail-open `InternalAiPort` with versioned prompts, `private.ai_usage_events`, and deterministic offline evals.

On `main` before `B15`, no participant revocation door exists, and `public.messages` uses unweighted FTS.
API doors distinguish only `participant` and `workspace-admin`.
`handoff_exports` checks only message and artefact read scopes.
In the web app, `apps/app/src/lib/m4-client-model.ts` rejects any `manifest.memories` entry without string `id` and `title`.

## Decisions

### D1. Isolate Memory Records behind nech_memory_writer, 40 FORCE RLS tables, strict owner-only personal RLS, and advisory lock 9093

A dedicated NOLOGIN `NOBYPASSRLS` `NOINHERIT` role `nech_memory_writer` owns all memory and AI usage `SECURITY DEFINER` (`SET search_path = ''`) RPCs and readers.
This role is the 18th restricted role, 16th policy-checked role, and 21st audited role.
`nech_memory_writer` holds zero privilege on `public.contacts` and on every handoff table.
It holds only column-level grants on upstream tables (never `messages.idempotency_key`, `messages.payload_hash`, or `knowledge_requests.create_idempotency_key`) and receives an exact `EXECUTE` list (including `private.read_uuid_claim(text)`).
It rejects `external-contact` principals with `forbidden_actor` before any lock.

`B15` adds four public `FORCE ROW LEVEL SECURITY` tables: `public.memory_records`, `public.memory_versions`, `public.memory_conflicts`, and `public.handoff_memories`.
It also adds one private `FORCE ROW LEVEL SECURITY` table, `private.ai_usage_events`.
Totals grow to 40 `FORCE RLS` tables (31 public and 9 private), 31 Drizzle tables, and 14 migrations (`94_memory.sql` and byte-identical `20261215000100_b15_memory.sql`).

`nech_tenant` `SELECT` policies on memory tables allow only active `human` or `machine` principals with `memory:read`.
Every policy uses positive allow-list predicates with `=` and `or` so live schema-drift checks match PostgreSQL deparsing.
`personal` rows require `owner_participant_id = private.current_participant_id()`.
Workspace `owner` and `admin` roles cannot read, search, list, or inspect another participant's `personal` memories (zero break-glass).
Personal mutations write no `audit_events`.
Each write RPC locks a credential only when a credential ID exists and locks a connection only for a machine principal, like `create_handoff_in_tx`.

The `AFTER UPDATE OF revoked_at` trigger `participants_erase_personal_memories` executes the `SECURITY DEFINER` function `private.erase_personal_memories_on_participant_revoke()` (owned by `nech_memory_writer`).
It requires READ COMMITTED isolation, locks the owner's personal rows `FOR UPDATE` in `id::text` order, and deletes them in one statement that cascades versions and conflicts.
It then records one `memory.personal_erased` audit row with empty metadata.

Global row lock order extends `ADR 0014 D1` with zero cycles:

```text
oauth_authorization_codes -> advisory 9091 (family_id) -> oauth_refresh_tokens -> credentials -> connections / sorted contacts -> sorted participants -> advisory 9092 (workspace_id, handles) -> sorted conversations -> channels -> sorted conversation_members -> requests -> advisory 9093 (workspace_id, author idempotency) -> sorted memory_records (id::text asc, with memory_conflicts under the record lock) -> knowledge_requests -> sorted artefacts -> sorted artefact_versions -> handoffs -> handoff children (handoff_items, handoff_memories) -> sorted messages -> outbox_events -> deliveries -> delivery_attempts -> advisory 9090 (workspace_id) -> leaf inserts (memory_versions, private.ai_usage_events, knowledge_responses, inbox_items, audit_events, stream_tickets)
```

### D2. Model Memory Records with append-only versions, 5 states, scope-based governance authority, expectedVersion CAS, and structural CHECKs

Each `public.memory_records` head row mirrors its latest `public.memory_versions` snapshot across three scopes (`personal`, `conversation`, `workspace`) and five kinds (`fact`, `decision`, `instruction`, `preference`, `procedure`).
Three deferred constraint triggers call `private.assert_memory_consistency` at commit.
That check verifies contiguous version chains, exact head-to-last-version equality (`is distinct from`), and exact open-conflict counts (`opened_version = current_version` when `disputed`).
Every create or state mutation appends exactly one immutable `public.memory_versions` row (`version = old + 1`).

All three memory write RPCs require READ COMMITTED isolation (raising `55000` otherwise) before any lock or write.
Advisory lock `9093` serializes requests by workspace, caller, and raw key.
One lookup over `memory_versions` and `private.ai_usage_events` lets each idempotency key commit at most one create, transition, or extraction.
Every mutation requires `expectedVersion = current_version` and returns `409 MEMORY_VERSION_CONFLICT` with discriminated `ApiErrorDto.details = { memoryId, currentVersion }` on mismatch.
Write responses and replays rebuild from immutable head columns and snapshot version rows, never from mutable head columns.

The 5-state machine (`proposed`, `active`, `disputed`, `superseded`, `archived`) assigns one action per edge:

- `update` (`proposed | active -> same`)
- `confirm` (`proposed -> active`)
- `reject` (`proposed -> archived`)
- `dispute` (`active -> disputed`)
- `resolve` (`disputed -> active`, verdict `kept | updated`)
- `supersede` (`active | disputed -> superseded`)
- `archive` (`active | disputed -> archived`)

`superseded` and `archived` are absorbing terminal states.
Only humans hold governance authority to make `decision` or `instruction` records effective.
Authority belongs to the human owner for `personal`, an active human member for `conversation`, and a human workspace `owner` or `admin` for `workspace`.
Machines cannot create `personal` `decision` or `instruction` rows (`403 HUMAN_CONFIRMATION_REQUIRED`).
Machines create shared `decision` or `instruction` rows only as `proposed`.
Machines cannot update an effective `decision` or `instruction` directly, so they propose a replacement with `replacesMemoryId` instead.

A new `access: "human"` API door kind excludes `memories.confirm` and `memories.reject` from `/mcp` and projects them onto REST and OpenAPI.
Every memory write door also requires `memory:read` through a new `alsoRequires` door field.
A `participants (workspace_id, id, kind)` unique index and structural `memory_versions` `CHECK` constraints enforce all 13 legal edges and human-only reviews directly in PostgreSQL.

### D3. Enforce conflict discipline, same-anchor acyclic supersession, and atomic confirm swaps

Every `dispute` inserts a `public.memory_conflicts` row after the version row.
A partial unique index allows at most one `open` conflict per `memory_id`, and the commit check requires exactly one when `disputed` and zero otherwise.
Every exit from `disputed` closes that open conflict atomically as `resolved_kept`, `resolved_updated`, `resolved_superseded`, or `resolved_archived`.
Action-bound foreign keys and `resolution_version = opened_version + 1` tie each conflict to its exact dispute and exit versions.

A non-null writer-supplied `anchor_id` holds the owner ID for `personal`, conversation ID for `conversation`, and workspace ID for `workspace` under a `CHECK` constraint.
Composite foreign keys on `(workspace_id, id, scope, anchor_id, kind)` prevent `supersede`, `replaces_memory_id`, `conflicting_memory_id`, and `related_memory_id` from crossing anchors or kinds.
Requiring an `active` replacement target alongside absorbing terminal states prevents supersession cycles.
A proposal can name only an `active` record.
When a human confirms a proposal with `replacesMemoryId`, `confirm` requires `expectedReplacedVersion`.
It locks both records in sorted `id::text` order, checks both versions first, and requires the target to be `active` or `disputed`.
A terminal target returns `invalid_transition` with zero writes, while a valid target becomes `superseded` atomically in one transaction.

### D4. Revoke memory_versions.sources behind one audited reader and search weighted FTS behind SemanticSearchPort

SQL validates cited sources (`message`, `artefact_version`, `knowledge_request`, `url`) under live read scopes and locks before persistence.
Artefact checks call `lock_and_verify_citable_artefact_versions_in_tx`, and message or knowledge checks take sorted `FOR SHARE` membership locks.
`nech_tenant` has no `SELECT` privilege on `memory_versions.sources`, `idempotency_key`, or `payload_hash`, and zero privilege on `public.handoff_memories`.
`packages/db/src/memory.ts` reads sources only through `private.read_memory_version_sources_in_tx` (`STABLE SECURITY DEFINER`, owned by `nech_memory_writer`), which applies live source access rules in SQL and returns `access_lost`-first views.
A direct tenant call never receives a raw source after access ends.
`tooling/check-imports.ts` enforces this boundary through a table-driven `SINGLE_READER_SOURCE_RULES` AST gate.

`public.memory_records.search_vector` maintains one weighted `english` `tsvector` indexed by GIN.
Weights assign `A` to title, `B` to summary, tags, and knowledge domains, `C` to body, and `D` to kind and scope.
Bounded field caps (19,736 code points maximum) eliminate `tsvector` overflow, so no overflow column is needed.
PostgreSQL drops any single word of 2,048 bytes or more without error, so a long unspaced run of Han characters is stored but not indexed.
`SemanticSearchPort` (`packages/application/src/memory.ts`) exposes `searchMemories` with `mode: "fts"` and `vectorEnabled: false` (`pgvector` stays in `M8`).
Search runs in one `REPEATABLE READ READ ONLY` transaction under `nech_tenant` RLS with `websearch_to_tsquery` stop-word guards and `ts_rank_cd` weights.
Pagination uses keyset cursors `(rank desc, updated_at desc, id asc)` carrying exact finite float4 rank and microsecond timestamp text bound to a query hash with no total hit count.

### D5. Attach shared active memories to Handoffs with live redaction, commit re-checks, and web compatibility

Amending `ADR 0013`, `public.handoff_memories` pins `(memory_id, pinned_version)` with a composite foreign key on `(workspace_id, memory_id, memory_scope, memory_anchor_id)`.
`nech_tenant` reads pins only through `private.read_handoff_memories_in_tx` (owned by `nech_handoff_writer`), which uses existing `conversation_members` grants and calls `private.load_pinned_memories_in_tx`.
A `CHECK` constraint requires `memory_scope in ('conversation', 'workspace')`, so `personal` memories cannot attach to Handoffs and revocation erasure never touches handoff rows.
`create_handoff_in_tx` appends `p_memories jsonb default null` as its 14th parameter, so B14 callers resolve unchanged and memory-free payload hashes stay byte-identical.
It verifies dual-party readability for active non-external sender and recipient with uniform `memory_unavailable` errors and zero existence oracle.
External contacts fail closed even when their scopes list `memory:read`.

`public.handoff_exports` adds `requester_can_read_memories`, and the export request hash includes `canReadMemories` only when pins exist, so memory-free retries keep the B14 hash.
`load_handoff_export_context_in_tx` reads `handoff_memories` under `nech_handoff_writer` and passes pins to `nech_memory_writer`, preserving strict handoff-table role isolation.
`complete_handoff_export_in_tx` derives the visible pins in SQL, re-runs requester auth after all lock waits, and commits only when the worker's visible set matches them.

`HandoffManifestSchema.memories` stays within `nech.handoff.v1` as a discriminated union of visible pinned snapshots and entries with exactly `{ memoryItemId, position, redacted: true, reason: "access_lost" }`.
`renderHandoffMarkdown` adds `## Memories` only when memories attach, keeping memory-free ZIPs byte-identical to `B14`.
One `countHandoffRedactions` helper counts redacted items plus redacted memories.
`apps/app/src/lib/m4-client-model.ts` parses both variants strictly, and `m4-handoffs-client.tsx` renders visible, disputed, and redacted memories without 503 errors.

### D6. Layer fail-open InternalAiPort over AiModel, versioned prompts, private.ai_usage_events, 14 doors, and memory.updated Realtime

`InternalAiLive` implements `InternalAiPort` (`extractMemoryCandidates`, `detectMemoryConflicts`, error channel `never`) once over a lower `AiModel` port (`generate(request)`).
This single wrapper owns timeouts, prompt SHA-256 pinning (`packages/domain/src/ai-prompts.ts`), separate per-step fail-open reports, and usage capture.
Its typed schema parsers enforce same-kind pairing and the shared 50-finding cap before Tx 2.
The future `M8` AI Gateway adapter will inherit the same fail-open behavior without duplicate logic.

`B15` ships a deterministic polarity-safe offline `AiModel` with zero network egress to obey `SERVER_EGRESS_GUARDED_PACKAGES`.
Golden extraction and `MEMORY-CONFLICT-01` contradiction eval fixtures run inside `bun run test`.
`memories.extract` runs extraction on caller-readable messages from one conversation sorted by `(postedAt, id)`.
Extraction rejects selections whose combined text exceeds `200,000` code points with `400 INVALID_INPUT` before loading message blocks.
It persists candidates only as `proposed` records in that conversation or the caller's personal scope (human-only for personal).
Tx 2 locks input messages to reject edited or deleted messages and out-of-set citations.
It commits the extraction receipt (key hash, outcome, tokens, ordered created memory IDs) and any linked detection row atomically so replays need no model call.

`B15` projects 14 API doors across tRPC, REST `/v1`, and OpenAPI 3.1.
`/mcp` exposes 12 doors and excludes human-only `memories.confirm` and `memories.reject`.
`B15` adds 3 error codes (`MEMORY_UNAVAILABLE`, `MEMORY_VERSION_CONFLICT`, `HUMAN_CONFIRMATION_REQUIRED`) and disjoint OpenAPI 409 error schemas.
It extends `parity-doors.ts` to 84 cases that assert exact expected conflict details across every transport.
Memory mutations emit compact `<= 300`-byte `memory.updated` Realtime notifications (`p` for `personal`, `c` for `conversation`, and non-external `memory:read` fan-out for `workspace`).
A Realtime stream requires `messages:read`, memory frames require `memory:read`, and queued conversation frames carry their conversation ID.
Resuming a backpressured queue with gated frames triggers live access verification before draining, even before a revocation notification arrives.

## Domain and effects

Terms. Workspace, Participant, Conversation, Channel, Message, Knowledge Request, Memory Record, Memory Version, Memory Conflict, Governance Authority, AI Usage Event, Handoff, Artefact, External Contact, Knowledge Domain

None. Executable schema (`94_memory.sql`), `nech_memory_writer`, versioned Memory Records, conflicts, weighted FTS, handoff memories, `InternalAiPort`, 14 doors, `memory.updated` Realtime, web compatibility, and `formal/B15Memory.tla` land in `B15`. `B15.md` defines the executable domain block and checks.

## Consequences

- `B15` raises totals to 40 `FORCE RLS` tables, 31 Drizzle tables, 18 restricted roles, 14 migrations, and 84 door parity cases.
- Strict owner-only personal RLS and zero personal audit entries prevent workspace admins from inspecting private memories.
- READ COMMITTED revocation erasure leaves zero orphaned personal rows.
- `InternalAiPort` proves prompt versioning, telemetry, `proposed`-only extraction, and fail-open behavior deterministically in CI with zero paid keys before `M8`.
- `apps/app` stays null-safe and compatible with visible, disputed, and redacted handoff memories until `B16` delivers the interactive Memory UI and MIT `@nech/cli`.

## Alternatives considered

- Widen `nech_knowledge_writer` to own memory tables. Rejected because ADR 0014 isolates one writer role per aggregate.
- Store separate `memory_transitions` rows alongside content versions. Rejected because dual counters allow stale confirms after edits and duplicate row state.
- Allow workspace admin break-glass reads on personal memories. Rejected because R20 Q2 requires strict owner-only personal privacy.
- Run source redaction only in TypeScript probes. Rejected because a direct tenant call to the SQL reader leaks raw citations after access ends.
- Enable `pgvector` or live AI Gateway calls in `M5`. Rejected because R20 defers paid network models and vector indexes to `M8`.
