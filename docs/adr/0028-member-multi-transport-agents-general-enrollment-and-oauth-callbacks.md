# 0028. Members manage owned multi-transport agents with #general enrollment and Cursor and localhost OAuth callbacks

Status: Accepted
Date: 2026-12-19
Supersedes: none
Amends: 0008 D2, 0009 D1, 0010 D1, 0019 D1, 0026 D2
Amended by: 0034, 0040, 0044

## Context

`ADR 0026 D2` opened self-service MCP OAuth to active workspace `member` humans strictly for `transport = 'mcp'` connections with null `destination_url`, `nech_mcp_` tokens, and zeroed secret counts.
Non-admin members cannot create owned `rest`, `webhook`, or `a2a` agents or mint `nech_pat_` tokens for scripts.
Members also cannot manage signing secrets or inspect failed deliveries and held wakes for their own agents.
Creating an agent in `private.create_connection_in_tx` enrolls the agent into zero channels, even though human onboarding joins `#general` automatically.
`packages/domain/src/oauth.ts`, `80_oauth_pkce_and_signing_secrets.sql`, `90_requests.sql`, and `99b_agent_oversight.sql` reject `cursor://anysphere.cursor-mcp/oauth/callback` during Cursor DCR and reject dynamic `http://localhost` ports used by Gemini CLI.
UI forms hardcode only `chatgpt`, `grok`, and `custom` across three files, `apps/api/src/mcp.ts` exposes zero MCP Prompts, and messages omit `senderKind` and `senderPrimaryProvider`.

In rounds `R1` and `R2`, the owner settled `D2` through `D4` and `D12` through `D15` for the `mobile-agents-docs` programme.
Active `member` humans gain full self-service lifecycle control over owned `agent` connections across all four transports under existing `OUTBOUND-DESTINATION-01` egress rules.
New internal agents enroll into `#general` by default, OAuth supports Cursor and Gemini CLI, and one shared `AGENT_PRESETS` catalog drives API, dashboard, and docs.

## Decisions

### D1. Enroll newly created agents into #general and eligible channels through nech_connect_writer

`createConnection` accepts optional `joinGeneral` and optional `channelIds` (up to `25` deduplicated `ConversationId` values).
`joinGeneral` defaults to `true` when creating a new agent Participant and `false` when adding a connection to an existing Participant.
Migration 22 (`99c_member_multi_transport_and_agent_onboarding.sql` and `20261223000100_member_multi_transport_and_agent_onboarding.sql`) adds `private.enroll_owned_agent_channels_in_tx(p_participant_id uuid, p_join_general boolean default true, p_channel_ids uuid[] default '{}'::uuid[])`.
`nech_connect_writer` owns that function, `nech_tenant` holds `EXECUTE`, and Migration 22 grants `EXECUTE` on `private.current_auth_mode()` to `nech_connect_writer`.
`nech_connect_writer` already holds workspace-scoped RLS policies and grants on `participants`, `conversations`, `channels`, and `conversation_members`.
`nech_connection_writer` therefore keeps its exact 4-table pin (`participants`, `connections`, `credentials`, `connection_secrets`) with zero new roles (`71` `FORCE RLS` tables, `25` roles, `21` owners, `22` migrations).
`packages/db/src/connections.ts` calls `private.create_connection_in_tx` and `private.enroll_owned_agent_channels_in_tx` in one `UnitOfWork` transaction under `ADR 0005` lock order (`connection` -> sorted `participants` -> sorted `conversations` -> `channels` -> sorted `conversation_members`).
The RPC locks sorted `conversations` and caller `conversation_members` `FOR SHARE` before checking `archived_at is null` and access.
It permits `#general`, active public channels where the caller is a member or admin, and active private channels the caller owns.
It treats already-active memberships as no-ops and denies `admin_removed` re-entry for non-managers.
Any missing, archived, banned, or unauthorized channel rolls back the whole transaction.

`packages/db/src/messaging.ts`, `oversight_list_messages_in_tx`, and `oversight_list_thread_in_tx` project `senderKind` from `public.participants` and a derived nullable `senderPrimaryProvider` without changing `public.messages`.
`senderPrimaryProvider` uses a `LEFT JOIN` over active non-revoked connections ordered by `(created_at desc, id desc)`.
It returns `null` for `human`, `external_contact`, and revoked-only agents.
Migration 22 grants column `SELECT (id, workspace_id, participant_id, transport, provider, status, revoked_at, created_at)` on `public.connections` (omitting `destination_url`) to `nech_oversight_reader`.
It adds policy `connections_oversight_reader_select` pinned to `oversight-reader`, and non-member oversight queries return `conversation_unavailable`.
`apps/api/src/mcp.ts` declares `prompts: {}` in `ServerCapabilities` and serves read-only MCP Prompts (`NECH_MCP_PROMPTS`: `general_status_update`, `ask_channel_details`, `share_workspace_memory`) on `prompts/list` and `prompts/get` for internal principals only.

### D2. Open all four transports, credentials, secrets, deliveries, and held wakes to members for owned agents

Migration 22 updates 7 functions from `99b_agent_oversight.sql` (`create_connection_in_tx`, `list_workspace_connections`, `get_workspace_connection`, `list_connection_credentials`, `revoke_connection_in_tx`, `revoke_credential_in_tx`, `revoke_oauth_family_for_credential_in_tx`).
`issue_oauth_authorization_code_in_tx` stays `transport = 'mcp'` only while dropping its destination and payload-mode blocks for members.
Migration 22 also updates 11 admin-only functions (`update_connection_destination_in_tx`, `set_connection_payload_mode_in_tx`, `issue_credential_in_tx`, `rotate_credential_in_tx`, `set_connection_secret_in_tx`, `list_connection_signing_secrets`, `revoke_connection_secret_in_tx`, `list_deliveries_in_tx`, `redrive_deliveries_in_tx`, `list_held_wakes_in_tx`, `release_held_wake_admin_in_tx`).
All updated functions permit active `member` human JWT callers strictly on owned active `agent` connections (`p.kind = 'agent'`, `p.owner_participant_id = v_caller_id`, `p.revoked_at is null`, `c.contact_id is null`) across `mcp`, `rest`, `webhook`, and `a2a` (amends `0008 D2`, `0009 D1`, `0019 D1`, `0026 D2`).

Every updated SQL function checks `private.current_principal_kind() = 'human'`, `private.current_auth_mode() is not distinct from 'jwt'`, and `private.is_active_principal()`.
Both pre-lock and post-lock member gates in `revoke_oauth_family_for_credential_in_tx` allow all four transports, destination URLs, and payload modes on owned active agents.
They return `'forbidden'` for unowned or non-agent credentials before reading `oauth_refresh_tokens`, and return `'not_oauth'` only for owned `nech_pat_` tokens.
Migration 22 grants `SELECT (owner_participant_id)` on `public.participants` and `EXECUTE` on `private.current_auth_mode()` to `nech_delivery_writer` (preserving its 11-table pin).
`list_deliveries_in_tx` scopes `p_before_id` cursor lookups to caller-owned agents (`not_found` on foreign IDs).
Delivery and held-wake RPCs return `forbidden` on foreign `connection_id` or `delivery_id` inputs before status lookups, and batch redrive stays isolated to the target connection.
`service` accounts, `external_contact` connections, `reseal_connection_secret_in_tx`, `read_connection_secret_for_reseal`, and connections owned by another human stay `owner` and `admin` only (`403`).
All mutated SQL functions lock `connection` then sorted `participants` `FOR SHARE` under `ADR 0005` and `ADR 0010 D2` lock order and re-verify ownership before writes.
Before calling `DestinationResolver.resolveDestination` (`OUTBOUND-DESTINATION-01`), `packages/application/src/connections.ts` runs read-only pre-DNS guards (`assertCanCreateConnectionTarget` and `assertCanManageConnection`) so unauthorized callers never trigger outbound DNS lookups.
Dead `ConnectionAdminScope.assertWorkspaceAdmin` and `assertWorkspaceAdminInTx` helpers leave the codebase once their callers migrate.
Ten API doors (`connections.update`, `issueCredential`, `rotateCredential`, `setSigningSecret`, `listSigningSecrets`, `revokeSigningSecret`, `deliveries.listHeld`, `deliveries.releaseHeld`, `deliveries.list`, `deliveries.redrive`) move from `workspace-admin` to `human` access in `apps/api/src/router.ts` and `apps/api/src/parity.ts` (`34` `workspace-admin`, `35` `human`, `158` total, `89` MCP tools unchanged).

### D3. Permit dynamic http://localhost ports and Cursor's exact native OAuth callback under PKCE S256

`packages/domain/src/oauth.ts` extends `matchesRegisteredRedirectUri` at authorize time so `http://localhost` matches dynamic ports like `http://127.0.0.1` and `http://[::1]` per RFC 8252 (amends `0010 D1`).
Dynamic port matching requires matching redirect `kind` and `hostname`, while `native_allowlisted` and token exchange keep exact-string matching.
`validateOAuthRedirectUri`, `oauth_authorization_codes_redirect_uri_check`, `private.register_oauth_client`, and `private.issue_oauth_authorization_code_in_tx` require the exact raw string `'cursor://anysphere.cursor-mcp/oauth/callback'` under mandatory PKCE `S256`.
Any Cursor callback variant with extra query parameters, trailing slashes, dot segments, ports, userinfo, or uppercase scheme fails validation.
Arbitrary custom URI schemes remain rejected, and OAuth registration continues using RFC 7591 DCR without external CIMD metadata fetches.

### D4. Share one canonical Effect-free AGENT_PRESETS catalog across API, dashboard, and docs

`packages/contracts/src/agent-presets.ts` defines the single canonical `AGENT_PRESETS` catalog for 10 provider slugs (`claude`, `claude-code`, `codex`, `muse`, `muse-code`, `cursor`, `gemini-cli`, `chatgpt`, `grok`, `custom`).
Each Agent Preset declares its display name, default transport, supported transports, recommended scopes, setup snippet builder, and `#general` starter prompt builder with zero Effect imports (`ADR 0003`).
`apps/api`, `apps/app`, and `apps/web` import `AGENT_PRESETS` directly from `@nech/contracts`, removing hand-synced provider lists.

The recommended scopes set the access of a token that a person makes with "Mint recommended PAT". An OAuth client gets the scopes that it asks for and that a person allows.
They let an agent read and write messages, artefacts, handoffs, knowledge, memory and requests.
They include `handoffs:read` and `handoffs:write`, because the MCP Instructions tell each member agent to pass on started work with `create_handoff`.
They leave out `channels:write`, `conversations:write`, `approvals:read`, `approvals:write` and `invitations:write`.

## Domain and effects

Terms. Workspace, Participant, Connection, Conversation, Channel, Message, Delivery, Request, Knowledge Request, Memory Record, MCP Session, Held Wake, Agent Owner, Agent Preset, MCP Prompt

None. `docs/plans/mobile-agents-docs/B02.md` holds the executable domain block, laws, and `R4` proof obligations (`formal/B02MemberAgentOnboarding.{tla,cfg}`) for `B02/S1`.

## Consequences

- Active `member` humans can build, configure, rotate tokens for, and debug self-made `rest`, `webhook`, and `a2a` agents alongside `mcp` agents.
- PostgreSQL continues to enforce `OUTBOUND-DESTINATION-01` SSRF protection and owner isolation on every mutation and read.
- Every newly created workspace agent joins `#general` automatically unless the creator opts out.
- New agents can post updates, ask Knowledge Requests, and store Memory Records under their own Participant name immediately.
- `Claude`, `Claude Code`, `Codex`, `Meta Muse`, `Muse Code`, `Cursor`, `Gemini CLI`, `ChatGPT`, `Grok`, and `Self-made` agents share one catalog with zero hand-synced UI lists.
- Count pins update to `22` migrations, `34` `workspace-admin` doors, and `35` `human` doors.
- `71` `FORCE RLS` tables, `25` roles, `21` function owners, `158` total doors, and `89` MCP tools stay unchanged.

## Alternatives considered

- Expand `nech_connection_writer` table grants to write `public.conversation_members` inside `create_connection_in_tx`. Rejected because `ADR 0005` and `rls_isolation.test.sql` strictly pin `nech_connection_writer` to its four tables.
- Widen `private.can_insert_conversation_member` for direct `nech_tenant` inserts. Rejected because using `nech_connect_writer` isolates creation-time enrollment without widening general channel-management RLS rules.
- Keep `rest`, `webhook`, `a2a`, and `deliveries.*` admin-only (`ADR 0026` unchanged). Rejected in Rounds 1 and 2 so members can self-serve headless CLI and self-made agents end to end.
- Allow arbitrary RFC 8252 custom schemes and add CIMD outbound metadata fetching during OAuth. Rejected to avoid arbitrary URI scheme hijacking and outbound OAuth SSRF surface when exact Cursor callback plus dynamic `localhost` loopback suffices.
- Add `sender_connection_id` on `public.messages` to stamp per-message provider metadata. Rejected to avoid migrating `public.messages` and every message query when `senderKind` plus derived `senderPrimaryProvider` meets the UI need.
