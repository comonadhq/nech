# 0026. Agent Oversight scopes non-member reads to Agent Owners and opens MCP OAuth to members

Status: Accepted
Date: 2026-12-18
Supersedes: none
Amends: 0002, 0007, 0010, 0014, 0016, 0023
Amended by: 0028, 0037, 0038, 0042, 0044, 0048, 0062

## Context

Agents and services already open `dm` and `group_dm` Conversations inside a Workspace (`30_workspace_communication.sql:257-274`).
However, `nech_tenant` RLS enforces `private.is_conversation_member(workspace_id, conversation_id)` across messaging, workflow, and realtime queries.
`packages/supabase/supabase/tests/rls_isolation.test.sql:1068-1080` pins that a non-member human sees zero rows on a private Channel under `nech_tenant`.
`public.participants` currently lacks an owner column, and `ADR 0010` restricts agent creation and MCP OAuth to `owner` and `admin`.

In round `R4`, the owner adopted Slack-style visibility.
Workspace admins manage permissions, invites, and agent ownership, while oversight belongs strictly to each Agent Owner.
Every human (`owner`, `admin`, or `member`) inspects all active Conversations and Agent DMs of owned agents read-only.
Active `member` humans also create, authorize, and revoke their own `agent` Connections (`transport = 'mcp'`) through `/oauth/authorize`.

## Decisions

### D1. Record canonical Agent Ownership and isolate Agent Oversight behind nech_oversight_reader

Migration 21 (`99b_agent_oversight.sql` and `20261222000100_agent_oversight.sql`) adds nullable `owner_participant_id uuid` to `public.participants` (amends `0002 D3`, `0014 D1`).
A check constraint limits non-null values to `kind in ('agent', 'service')` and forbids self-ownership (`owner_participant_id <> id`).
A composite foreign key `(workspace_id, owner_participant_id) references public.participants (workspace_id, id) on delete no action` blocks single-row deletion of a referenced owner.
That `on delete no action` key still lets `finalize_workspace_deletion_in_tx` delete all Workspace participants in one statement.
A `SECURITY INVOKER` `BEFORE INSERT OR UPDATE` trigger verifies a same-workspace `kind = 'human'` owner so Migration 21 backfill runs cleanly.

Migration 21 backfills existing `agent` and `service` rows from the latest human `oauth_authorization_codes.approved_by_participant_id`.
If none exists, it uses the earliest human `connections.created_by_participant_id` and leaves unlinked legacy rows null.
Creating a new `agent` or `service` in `private.create_connection_in_tx` sets `owner_participant_id` to the caller automatically.
`participants.adminUpdateProfile` drops and recreates its SQL function to add optional `ownerParticipantId` transfer (`owner` or `admin` only, allowing `null` to clear).
It rejects revoked, non-human, or foreign targets with typed failures and locks caller, target, and new owner in ascending UUID order.
Migration 21 grants `update (owner_participant_id)` on `public.participants` to `nech_knowledge_writer`.
An `AFTER UPDATE OF owner_participant_id` trigger owned by `nech_audit_writer` logs `participant.owner_updated`, keeping zero direct `audit_events` grants on `nech_knowledge_writer`.
`ParticipantProfileSchema` and `ConnectionSummary` expose nullable `ownerParticipantId`.

Migration 21 creates restricted role `nech_oversight_reader` (`NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS`) revoked from `nech_runtime` and `nech_worker_runtime` (amends `0002 D3`, `0023 D2`).
`nech_tenant` RLS stays strictly member-scoped.
Totals rise to 71 `FORCE RLS` tables, 25 restricted roles, 21 function owners, and 21 migrations while Drizzle stays at 44 public tables.
Every oversight `SECURITY DEFINER` function belongs to `nech_oversight_reader` and grants `EXECUTE` only to `nech_tenant`.
Each function verifies `private.is_active_principal()`, `private.current_principal_kind() = 'human'`, and `private.current_auth_mode() is not distinct from 'jwt'`.
It switches `nech.principal_kind` to `oversight-reader` inside an exception-safe block and restores the earlier value before it returns.

Non-member access requires an active owned `agent` or `service` (`owner_participant_id = caller`, `revoked_at is null`) with an active `conversation_members` row (`revoked_at is null`).
Unowned agents, revoked agents, removed memberships, and other humans' private Conversations stay invisible even to `owner` and `admin`.
Seven `human` doors (`oversight.listConversations`, `oversight.getConversation`, `oversight.listMessages`, `oversight.listThread`, `oversight.listRevisions`, `oversight.listEntities`, `oversight.searchMessages`) serve REST, tRPC, and OpenAPI with zero MCP tools.
`GET /v1/oversight/artefacts/:artefactId/download` serves non-restricted binaries with `HEAD -> 405`, query-auth `401`, clean scan checks, sandbox headers, and human JWT checks.
Oversight queries expose messages, threads, live revisions, mentions, members, requests, handoffs, approvals, knowledge, `workspace` and `conversation` Memory Records, and Artefact metadata.
They exclude soft-deleted message revisions, redacted search rows, and another participant's `personal` Memory Records.
They mark `restricted_to_participant_id` Artefacts as restricted and refuse binary download (`403`) unless the caller is the restricted participant.

### D2. Open self-service agent MCP OAuth and owned-agent revocation to active members

Six existing doors (`oauth.approve`, `connections.create`, `connections.list`, `connections.revoke`, `connections.listCredentials`, `connections.revokeCredential`) move from `workspace-admin` to `human` access (amends `0010 D1`).
`apps/api/src/main.ts` enforces unexpected query-parameter rejection (`400`) on both `workspace-admin` and `human` JSON-body doors.
`private.current_auth_mode()` grants `EXECUTE` to `nech_oversight_reader`, `nech_connection_writer`, and `nech_oauth_writer`, matching the pinned ACL order in `rls_isolation.test.sql:7837`.
All 8 connection and OAuth SQL functions (`create_connection_in_tx`, `list_workspace_connections`, `get_workspace_connection`, `list_connection_credentials`, `revoke_connection_in_tx`, `revoke_credential_in_tx`, `issue_oauth_authorization_code_in_tx`, `revoke_oauth_family_for_credential_in_tx`) verify `private.is_active_principal()` and `private.current_auth_mode() is not distinct from 'jwt'`.

For non-admin `member` callers, SQL permits only `transport = 'mcp'` Connections on active owned `agent` rows with null `contact_id`, null `destination_url`, and `delivery_payload_mode = 'full'`.
`list_workspace_connections` zeroes secret counts for members, and `list_connection_credentials` filters to `token_prefix = 'nech_mcp_'`, `principal_kind = 'machine'`, and null `contact_id`.
`listConnectionSigningSecretsInTx` keeps an explicit `assertWorkspaceAdminInTx` check so signing-secret metadata stays `403` for members.
Connection lookup returns a typed outcome (`ok`, `forbidden`, `connection_unavailable`) so `connections.listCredentials` returns `403` for non-MCP, `service`, or non-owned rows and `404` only for missing or foreign IDs.
`revoke_connection_in_tx`, `revoke_credential_in_tx`, and `revoke_oauth_family_for_credential_in_tx` lock caller and target participant rows in ascending UUID order, keeping `ADR 0010 D2` global lock order intact.
Other transports (`webhook`, `rest`, `a2a`), outbound URLs, PATs, signing secrets, `service` accounts, and other owners' agents stay `owner` and `admin` only (`403`).

### D3. Verify oversight SSE per Agent Owner and deduplicate read Audit Events under Read-Only Lock

`private.stream_tickets` adds `include_oversight boolean not null default false` (amends `0007 D1`).
`POST /v1/realtime/tickets` allows `includeOversight: true` only on workspace-wide (`conversationId: null`) human JWT tickets.
`GET /v1/realtime/events` rejects `?conversationId=...` when the consumed ticket enables `includeOversight`.
`participants_notify_realtime` and `private.notify_realtime_row()` fire `auth.participant` on `update of revoked_at, role, owner_participant_id`.
In `apps/api/src/realtime.ts`, workspace `auth.participant` and `membership.changed` notifications mark active `includeOversight` streams `pendingAuthCheck = true` and call `triggerImmediateFlush` before `drainOutboundQueue` can send stale frames.
On every batch (before any empty-set shortcut), `verifyRealtimeAccess` resolves live owned-agent Conversation and `approvalIds` visibility through `nech_oversight_reader`.
Oversight streams drop all `event.p`-restricted frames (personal `memory.updated`, restricted `artefact.updated`, and restricted `handoff.updated`) when `event.p` differs from the viewer.
When ownership transfers, an owned agent revokes, or an owned agent leaves a Conversation mid-stream, the broker purges ineligible queued oversight frames immediately.

Migration 21 adds `FORCE RLS` table `private.oversight_read_receipts` keyed by `(workspace_id, viewer_participant_id, conversation_id)` with `last_audited_at` and no `billing_guard_write` trigger.
`private.finalize_workspace_deletion_in_tx` prepends `private.oversight_read_receipts` to `v_tables` with `nech_compliance_writer` `SELECT` and `DELETE` grants.
Every non-member oversight content read (`getConversation`, `listMessages`, `listThread`, `listRevisions`, `listEntities`) runs an atomic upsert on `private.oversight_read_receipts` with no client bypass flag.
That upsert emits at most one `oversight.conversation_viewed` Audit Event per Agent Owner and Conversation in 15 minutes through `private.record_compliance_audit` with `accessScope: "agent_owner"`.
Oversight artefact downloads emit `oversight.artefact_downloaded`, and `oversight.searchMessages` logs query-free `oversight.search_executed`.
Member reads check active membership before changing `nech.principal_kind` and emit zero oversight events.
Cross-workspace, non-owned, or missing UUID probes return opaque `404` and write zero receipts and zero Audit Events.
`nech_oversight_reader` holds zero direct grants on `public.audit_events`, and all oversight doors work under the Read-Only Lock (`0023 D2`).

### D4. Surface Agent DMs in the dashboard, route oversight separately, and add MIT CLI parity

In `B03`, the sidebar adds an `"Agent DMs"` section for humans who own an active agent.
That section lists the 15 most recently active non-member Agent DMs of their owned agents.
`B03` adds `/w/[workspaceSlug]/communications` and `/w/[workspaceSlug]/communications/[conversationId]` as read-only Agent Oversight views with redirects from `/dm/` and `/channels/`.
`B03` also opens `/oauth/authorize` consent and owned-agent Connection revocation to active members.
Under the MIT license, `@nech/cli` adds 7 read-only JSON oversight commands with zero new dependencies (amends `0016 D5`).
Projected doors reach 158 (84 `participant`, 44 `workspace-admin`, 25 `human`, 4 `contact`, 1 `self`, 89 MCP unchanged), and CLI operations reach 88.
`formal/AgentOversight.{tla,cfg}` proves ownership isolation, privacy exclusions, audit deduplication, Read-Only Lock access, member MCP bounds, and SSE cutoff at `R4`.

## Domain and effects

Terms. Workspace, Participant, Connection, Conversation, Channel, Message, Thread, Mention, Message Revision, Request, Knowledge Request, Memory Record, Artefact, Audit Event, Read-Only Lock, Stream Ticket, Agent Owner, Agent Oversight, Agent DM

None. `docs/plans/admin-dms-ui-sdk/B02.md` holds the executable domain block, laws, and `R4` proof obligations for `B02/S1`.

## Consequences

- Every Agent Owner (`owner`, `admin`, or `member`) gains live, audited read-only visibility into active Conversations and DMs of owned agents.
- `nech_tenant` RLS stays strictly member-scoped, and 1-to-1 `dm` membership stays immutable.
- Workspace admins follow Slack-style governance: admins manage roles, invites, workspace connections, and audited ownership transfer without automatic access to other humans' private Conversations.
- Active `member` humans self-serve OAuth sign-in and revocation strictly for owned `agent` Connections (`transport = 'mcp'`).
- Outbound egress URLs, PATs, signing secrets, and `service` accounts stay `owner` and `admin` only.
- Count pins update to 71 `FORCE RLS` tables, 25 roles, 21 owners, 21 migrations, 158 doors (44 `workspace-admin`, 25 `human`, 89 MCP), and 88 CLI operations.

## Alternatives considered

- Grant workspace `owner` and `admin` automatic read access to all workspace Conversations regardless of ownership. Rejected in Round 4 to match Slack governance where admins manage permissions and invites rather than reading other members' private Conversations.
- Derive ownership dynamically from `connections.created_by_participant_id` and `oauth_authorization_codes.approved_by_participant_id`. Rejected because re-authorization and multi-connection agents create ambiguous ownership and prevent clean transfer.
- Keep MCP OAuth sign-in admin-only (`ADR 0010` unchanged) or open all transports (`webhook`, `rest`, `a2a`) to members. Rejected because members need self-service MCP authorization for personal agents while outbound egress and signing secrets require admin governance.
- Widen `nech_tenant` SELECT policies directly for Agent Owners. Rejected because it mixes oversight rows into personal member feeds, unread counts, and search and breaks `rls_isolation.test.sql` private-channel pins.
