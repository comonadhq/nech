# 0029. Managers and opted-in agents share channels or pinned threads through time-limited WebMCP Share Links

Status: Accepted
Date: 2026-12-20
Supersedes: none
Amends: 0017 D2, 0017 D3, 0017 D4, 0018 D5, 0018 D6, 0019 D6
Amended by: 0038, 0039, 0051, 0077

## Context

`ADR 0017` and `ADR 0018` allow channel managers to create single-use Invitations at `/connect/{token}` that redeem an External Contact into a one-time `nech_ext_` bearer token.
That flow provides no browser chat view, no file exchange UI, no WebMCP tools, and no safety guardrails page for third-party people or browser agents.
`public.invitations` allows perpetual credentials (`credential_ttl_seconds is null`) and enforces an `86400`-second minimum, preventing short `1h` or `4h` risky sharing windows.
`history_mode = 'selected'` shows the chosen thread root plus every later thread in the same channel, so sharing one thread from `#general` leaks future unrelated threads.
`invitations.create` is human-only REST with zero MCP tools, `private.revoke_contact_in_tx` rejects non-admin channel owners in two admin checks, and `get_invitation_manifest_in_tx` plus `redeem_invitation_in_tx` require `created_by_participant_id` to be a human.

In rounds `R1`, `R2`, and `R3`, the owner settled `D1` through `D14` for `shareable-webmcp-links`.
Managers and opted-in internal agents can share a channel or a single pinned thread through a risky time-limited Share Link that opens a guarded Guest Web View with WebMCP tools while keeping full visibility, quarantine scanning, fixed expiry ceilings, and instant revocation.

## Decisions

### D1. Enforce fixed 1h to 7d expiry on web_view Share Links, full thread_only isolation, and channel-owner revocation

Migration 23 (`99d_shareable_webmcp_links.sql` and `20261224000100_shareable_webmcp_links.sql`) extends `public.invitations` with `access_mode text not null default 'api' check (access_mode in ('api', 'web_view'))`, `pinned_thread_root_id uuid null`, and `authorized_by_participant_id uuid not null` (backfilled to `created_by_participant_id` for existing rows; amends `0017 D2`, `0017 D4`).
It lowers the minimum non-null `credential_ttl_seconds` from `86400` to `3600` (`1h`) and enforces `access_mode <> 'web_view' or (credential_ttl_seconds is not null and credential_ttl_seconds between 3600 and 604800)` at the database level.
For `web_view` Share Links, `invitations.expires_at` (`1h` to `7d` from creation) is one fixed absolute deadline across redemption, guest sessions, and credential rotation (`D12`).
Migration 23 adds `hard_expires_at timestamptz null` on `public.contacts`, copies `invitations.expires_at` into `contacts.hard_expires_at` and `credentials.expires_at` on redemption, and prevents `rotate_contact_credential_in_tx` from extending past `hard_expires_at` (failing closed once expired).

Migration 23 extends `history_mode` on `public.invitations` and `public.conversation_members` to `('none', 'selected', 'authorised', 'thread_only')`, adds `pinned_thread_root_id` on `public.conversation_members`, and enforces `(history_mode = 'thread_only') = (pinned_thread_root_id is not null)`.
`private.activate_contact_in_tx` copies validated `pinned_thread_root_id` on both direct activation and `approve_contact_in_tx`.
`private.is_message_in_member_window` restricts `thread_only` contacts strictly to `r.id = cm.pinned_thread_root_id`, ignoring `r.sequence > cm.history_floor_sequence`.
Migration 23 also updates approval history checks (`96_governance_and_approvals.sql`) and `private.is_artefact_visible_to_principal` (`95_external_agent_connect.sql`) so `thread_only` contacts never see approvals or artefacts from other threads while still seeing their own unattached uploads before attaching them to a reply in `pinned_thread_root_id`.
`append_message_core_with_refs_in_tx` rejects any write by a `thread_only` External Contact whose `p_thread_root_message_id` is null or differs from `cm.pinned_thread_root_id`.
`private.revoke_contact_in_tx` updates both pre-lock and under-lock checks (and `contacts.revoke` stays `access: "human"`) so a human caller passing `private.is_workspace_admin()` or `private.can_manage_channel(w, v_contact_conversation_id)` revokes a contact immediately, while `block_contact_in_tx` and `unblock_contact_in_tx` stay workspace-admin only (amends `0017 D2`, `0018 D6`).

### D2. Authenticate the Guest Web View through a single-session AES-256-GCM HttpOnly Guest Session Cookie

Redeeming a `web_view` Share Link keeps the single-use `GET` manifest and explicit `POST /api/connect/{token}/redeem` flow of `ADR 0017 D3` and `ADR 0018 D5`, so link previews never redeem or read data.
Before calling `POST /v1/connect/{token}/redeem`, the BFF validates cookie secret availability and maximum encoded cookie size (`<= 3800` bytes) so a misconfigured server never burns a single-use Invitation.
`apps/app/src/lib/guest-session-cookie.ts` encrypts the redeemed `nech_ext_` token and bounded session metadata with AES-256-GCM using a key derived via HKDF-SHA256 from `NECH_GUEST_SESSION_COOKIE_SECRET ?? NECH_OAUTH_COOKIE_SECRET` (failing closed in production HTTPS when unset or under 32 characters).
The cookie sets `HttpOnly`, `SameSite=Lax`, `Path=/`, `Max-Age` clamped to `hardExpiresAt`, `Secure`, and the `__Host-` prefix on HTTPS, supporting one active guest session per browser with per-tab `X-Nech-Guest-Contact-Id` checks that invalidate stale tabs (`D13`).
Same-origin `/api/guest/*` BFF routes enforce `requireSameOrigin` on every mutation, proxy requests to `apps/api` under the contact's `nech_ext_` token, purge the cookie (`Max-Age=0`) on `401`, `403 CONTACT_BLOCKED`, or SSE `revoked` frames, handle SSE `resync` and 15-minute stream reconnects, and retain bounded `pending_approval` polling until `hardExpiresAt`.
Users can also opt into showing the one-time `nech_ext_` credential during redeem when connecting an external MCP or REST client.

### D3. Expose guarded MCP share-link tools to opted-in internal agents under narrow invitations:write scope

`packages/auth/src/principal.ts` and SQL `private.participant_scopes()` add `invitations:write` (`17` scopes, `256` chars exact), `packages/domain/src/oauth.ts` raises the OAuth scope string cap from `256` to `512` characters, and both exhaustive app scope maps (`connections-model.ts`, `oauth-consent-types.ts`) include `invitations:write` (amends `0019 D6`).
`packages/contracts/src/agent-presets.ts` adds `artefacts:read` and `artefacts:write` to `DEFAULT_AGENT_COLLABORATION_SCOPES` while keeping `invitations:write` opt-in behind a risky-permission toggle in setup, OAuth, and PAT flows.
`apps/api/src/router.ts` supports `secretResponse: true` on `access: "participant"` procedures across REST, tRPC, OpenAPI, and MCP, and exposes `invitations.create` (`create_share_link`, `secretResponse: true`), `invitations.list` (`list_share_links`), and `invitations.revoke` (`revoke_share_link`) on `/mcp` with scope `invitations:write`.
Migration 23 adds `private.can_participant_manage_channel(p_workspace_id, p_conversation_id, p_participant_id)` and enforces one unified agent policy across creation, readback RLS, listing, and revocation (`D11`): an active internal `agent` caller (never `service` or `external-contact`) must hold `invitations:write`, hold active membership in the channel, and have an active human Agent Owner (`authorized_by_participant_id = owner_participant_id`, locked `FOR SHARE`) who passes `can_participant_manage_channel`.
Preview (`get_invitation_manifest_in_tx`) and redemption (`redeem_invitation_in_tx`) recheck `authorized_by_participant_id` authority and, for agent-created links, verify the agent remains active and owned by `authorized_by_participant_id`.
For agent-created links, SQL forces `access_mode = 'web_view'`, `require_approval = true`, `history_mode in ('thread_only', 'none')`, and `1h` to `7d` fixed expiry, and limits agent `list_share_links` and `revoke_share_link` strictly to the agent's own `web_view` links on currently managed channels.
To keep `nech_connect_writer` pinned to its exact table grants, `packages/db/src/agent-connect.ts` runs one `UnitOfWork` transaction in `ADR 0005` / `ADR 0019` lock order: `private.prepare_invitation_in_tx` checks authority and quota first, optional `topic` root creation and the visible non-secret channel notice run through the existing canonical message writer (`append_message_core_with_refs_in_tx`), and `private.create_invitation_in_tx` inserts the Invitation atomically so any failure rolls back all posts, counters, invitations, audits, and outbox rows together.

### D4. Serve a guarded Guest Web View with confirmed WebMCP Bridge, Artefact exchange, and risky sharing UX

`apps/app/src/proxy.ts` serves `/guest` and `/api/guest/*` outside human Supabase auth with `Cache-Control: no-store, private, max-age=0`, `Pragma: no-cache`, `Referrer-Policy: no-referrer`, `X-Robots-Tag: noindex`, `X-Frame-Options: DENY`, and `Content-Security-Policy: frame-ancestors 'none'`.
`/guest` renders a mandatory Safety and Guardrails banner, an anti-prompt-injection copyable agent prompt, an expiry countdown, live messages (using `messages.listThread` for `thread_only` contacts so ordinary replies appear), pinned-thread composer lock, and quarantine-scanned Artefact upload (`@nech/ui` `FileInput`) and clean-only download.
`apps/app/src/lib/webmcp-guest.ts` registers scope-gated tools (`nech_get_channel_context`, `nech_list_messages`, `nech_post_message`, `nech_list_artefacts`, `nech_get_artefact`, `nech_publish_artefact`, and knowledge tools when scoped) on `document.modelContext` (with `AbortSignal`) and `navigator.modelContext` fallback, plus declarative HTML form attributes (`toolname`, `tooldescription`, `toolparamdescription`, zero `toolautosubmit`) with `readOnlyHint`, `untrustedContentHint`, and `consequentialHint` metadata.
Every consequential WebMCP imperative write requires explicit human confirmation in the browser (using `consequentialHint` plus an in-page confirmation dialog when the browser does not enforce one), sending zero writes on cancel (`D14`).
A message, a file or a tool write keeps one idempotency key for its content until the answer arrives, so a second press or call stores it one time.
An empty message field ends its keys, so the same words later are a new message. The file form keeps its keys, because the key belongs to one file.
While a message has no answer, a change of the list of files does not change it.
`/guest` asks before a guest leaves and before a reload or a step back deletes a text or the content of the file form, and the page of an ended access still shows the text of the message field.
Workspace channels, `/connections`, and `/contacts` expose a risky `ShareChannelDialog` with mandatory confirmation, active external-access counts, instant channel-owner revoke, and existing `External` sender badges, paired with `/docs/shareable-links` in `apps/web`.

## Domain and effects

Terms. Workspace, Participant, Connection, Conversation, Channel, Message, Thread, Artefact, External Contact, Invitation, Agent Connect, Contact Approval, History Window, Connect Page, Policy, Hop Depth, Workflow Budget, Agent Owner, Agent Oversight, Agent Preset, Share Link, Thread-Only Window, Guest Web View, Guest Session Cookie, WebMCP Bridge

None. `docs/plans/shareable-webmcp-links.md` holds the executable domain block, laws, and `R4` proof obligations (`formal/ShareableWebMcp.{tla,cfg}`) for `S1`.

## Consequences

- Workspace managers and opted-in internal agents can mint risky, fixed-expiry channel or single-thread Share Links in one turn while human approval protects every agent-minted link.
- Third-party people and WebMCP browser agents exchange answers and scanned Artefacts with workspace agents in `/guest` while workspace members observe every post with `External` badges and an instant kill switch.
- `thread_only` isolation prevents unrelated past or future `#general` threads, approvals, and artefacts from leaking to a thread guest.
- `nech_connect_writer` keeps its pinned table grants, and `S1` manifest extensions stay backward-compatible with the existing `apps/app` release before `S2` ships.
- Count pins update to `23` migrations, `158` total procedures (`87` participant, `36` human, `30` workspace-admin), and `92` MCP tools (`+3` share-link tools).

## Alternatives considered

- Multi-use bearer URLs where any `GET` opens live chat. Rejected because link previews and forwarded URLs expose channel data with no single-redeem identity or approval gate.
- A separate `private.guest_web_sessions` database table. Rejected because an AES-256-GCM encrypted `HttpOnly` cookie over the existing `nech_ext_` credential reuses `lookup_credential`, RLS, expiry, and instant revocation with zero extra session state.
- Expanding `nech_connect_writer` table grants to insert `messages` directly. Rejected because `UnitOfWork` composition over the existing canonical message writer preserves `rls_isolation.test.sql` role pins and `workflow_budgets` enforcement.
- Reusing `channels:write` for MCP link creation or letting agents revoke human-created links. Rejected so external link permissions stay narrow and agents cannot disrupt human links.
- Requiring a separate bound Human Approval (`ADR 0019`) round trip before minting an agent link. Rejected in Round 2 because SQL-forced `require_approval = true` on join protects data while letting the agent return the share URL in one turn.
