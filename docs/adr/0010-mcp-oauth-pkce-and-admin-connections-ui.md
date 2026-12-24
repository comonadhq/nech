# 0010. Nech-hosted MCP OAuth 2.1 PKCE and admin Connections UI close M3 connectivity

Status: Accepted
Date: 2026-12-08
Supersedes: none
Amends: none
Amended by: 0018, 0021, 0024, 0026, 0028, 0030, 0034, 0040, 0044

## Context

`B08` and `B09` delivered encrypted connection secrets, `nech_pat_` rotation, pinned egress, fenced outbox delivery, and serialized `inbox_cursor` polling (`ADR 0008`, `ADR 0009`).
Standard MCP clients require RFC 9728 metadata, RFC 8414 metadata, RFC 7591 registration, and OAuth 2.1 `S256` PKCE before calling `POST /mcp`.
Those MCP clients send only `Authorization: Bearer` tokens and omit custom `x-nech-workspace-id` headers.
`apps/api` currently requires `x-nech-workspace-id` on every request, omits `/mcp` `WWW-Authenticate` challenges, and exposes no signing-secret metadata door for `connections.revokeSigningSecret`.
`apps/app` has no `/w/[workspaceSlug]/connections` admin view or browser OAuth consent flow.
`ADR 0005` and `ADR 0008` forbid `BYPASSRLS`, pin `nech_connection_writer` to four tables, and enforce a strict global row lock order.

## Decisions

### D1. Isolate OAuth 2.1 state behind nech_oauth_writer and bind nech_mcp_ tokens exclusively to /mcp

A dedicated NOLOGIN `NOBYPASSRLS` role `nech_oauth_writer` (13th restricted role) owns all OAuth `SECURITY DEFINER` (`SET search_path = ''`) RPCs.
Three new `FORCE ROW LEVEL SECURITY` tables (`private.oauth_clients`, `private.oauth_authorization_codes`, `private.oauth_refresh_tokens`) bring the database to 24 `FORCE RLS` tables.
`nech_connection_writer` remains pinned strictly to its four `ADR 0008` tables (`participants`, `connections`, `private.credentials`, `private.connection_secrets`).
`nech_oauth_writer` RLS allows `private.current_workspace_id() IS NULL` for unauthenticated `nech_runtime` token RPCs and enforces `workspace_id = private.current_workspace_id()` when set.
`private.credentials` widens `credentials_token_prefix_check` to `('nech_pat_', 'nech_mcp_')` and adds `oauth_resource text` constrained to non-null if and only if `token_prefix = 'nech_mcp_'`.
`private.credentials` RLS for `nech_oauth_writer` allows only `usage = 'bearer'`, `token_prefix = 'nech_mcp_'`, `principal_kind = 'machine'`, non-null `connection_id`, null `contact_id`, and column `UPDATE` grants (`revoked_at`, `expires_at`, `revoked_by_participant_id`, `revoke_reason`).

`private.rotate_credential_in_tx` rejects any row where `token_prefix = 'nech_mcp_'`, so PAT rotation can never convert `nech_mcp_` into `nech_pat_`.
Only active human Workspace `owner` and `admin` roles can approve consent (`private.issue_oauth_authorization_code_in_tx`) on an active `public.connections` row (`transport = 'mcp'`).
Consent binds an existing or atomically created agent or service Participant and grants only approved `PARTICIPANT_SCOPES` (never `workspace-admin` doors).
`private.lookup_credential` filters `c.token_prefix IS DISTINCT FROM 'nech_mcp_'` so `NULL`-prefix External Contact rows keep working while `nech_mcp_` fails on `/v1/*`, `/trpc/*`, and `/v1/realtime/*`.
A dedicated `private.lookup_oauth_access_credential` RPC (`nech_auth_helper`, executable by `nech_runtime` only) resolves `nech_mcp_` only for `POST /mcp` against active `transport = 'mcp'` connections, non-null `expires_at`, and exact `oauth_resource`.
`POST /mcp` derives `workspaceId` from that lookup and rejects malformed (`400` or `401`) or mismatched (`403`, no `WWW-Authenticate`) `x-nech-workspace-id` headers.

### D2. Enforce public S256 PKCE, RFC 8252 redirects, and synchronous full-family revocation in global lock order

`POST /oauth/register` accepts RFC 7591 registration only for public `S256` PKCE clients (`token_endpoint_auth_method: "none"`, `response_types: ["code"]`) behind a bounded per-IP limiter.
That limiter reads `server.requestIP` by default, trusts `X-Forwarded-For` only under explicit `NECH_TRUST_PROXY=1`, and returns `429` with `Retry-After`.
Pure domain code (`packages/domain/src/oauth.ts`) validates 1 to 10 unique `redirect_uris`, allowing only public `https://` hosts or RFC 8252 loopback URLs (`http://127.0.0.1`, `http://[::1]`, `http://localhost`).
It rejects wildcards, fragments, credentials, custom schemes, and private or obfuscated IP literals.
At `/oauth/authorize`, it permits RFC 8252 §7.3 dynamic ports for registered `127.0.0.1` and `[::1]` callbacks while binding the exact runtime URI into the code.
Omitted RFC 8707 `resource` parameters default to canonical `<NECH_PUBLIC_API_URL>/mcp` (normalizing host case and trailing `/mcp/`), while fragments, queries, duplicates, and wrong targets fail with `400 invalid_target`.

Authorization codes (`nech_oc_`, 60-second TTL, single-use) bind `client_id`, exact runtime `redirect_uri`, canonical `resource`, `S256` `code_challenge`, `workspace_id`, `connection_id`, and `scopes`.
Code mismatches or expiry burn the code immediately, and replaying a consumed code revokes its `exchanged_family_id` and every `private.credentials` row in that family.
`POST /oauth/token` accepts only bounded `application/x-www-form-urlencoded` with unique keys, rejects `client_secret` or Basic auth as `invalid_client`, and returns `Cache-Control: no-store` and `Pragma: no-cache`.
Exchanging a code issues a 1-hour `nech_mcp_` access token and a 30-day single-use rotating `nech_mrf_` refresh token.
Normal refresh shortens the predecessor access expiry to at most 60 seconds and allows refresh after natural access expiry.
Normal refresh supports strict scope down-scoping and rejects scope escalation as `400 invalid_scope` without revoking the refresh token.

Refresh replay, revoked connection or participant state, or `POST /oauth/revoke` by the owning `client_id` revokes the full family and every active `nech_mcp_` credential in it.
Synchronous admin `connections.revokeCredential` on any `nech_mcp_` token also revokes that full family and every active `nech_mcp_` credential in it.
Every code burn, family revocation, and `private.record_oauth_audit` row commits in PostgreSQL before returning OAuth `400` responses.
Transactions roll back only on storage faults.
Global lock order places `oauth_authorization_codes` and `pg_advisory_xact_lock(9091, hashtext(family_id))` before `oauth_refresh_tokens`, `private.credentials`, `public.connections`, and `public.participants`.
`revoke_connection_in_tx` never sweeps OAuth tables because every OAuth RPC and `/mcp` lookup verifies live active connection and participant state, avoiding AB-BA deadlocks.

### D3. Split OAuth API and web consent cleanly and expose admin Connections and Delivery controls

`apps/api` parses `NECH_PUBLIC_API_URL` and `NECH_WEB_ORIGIN` fail-closed at startup (no trailing slash, required in production).
It serves RFC 9728 (`/.well-known/oauth-protected-resource` and `/.well-known/oauth-protected-resource/mcp`), RFC 8414 (`/.well-known/oauth-authorization-server`), `/oauth/register`, `/oauth/token`, `/oauth/revoke`, `/mcp` `401` `WWW-Authenticate`, and `405` (`Allow: POST, OPTIONS`) on `GET`, `DELETE`, and `HEAD /mcp`.
Wildcard CORS (`Access-Control-Allow-Origin: *`, zero credentials, `Access-Control-Expose-Headers: WWW-Authenticate`) applies only to those OAuth and `/mcp` routes and never to `/v1/oauth/approve` or `/v1/*`.
`authorization_endpoint` points to `apps/app` (`/oauth/authorize`), which validates parameters against `apps/api` and never redirects on unverified `client_id` or `redirect_uri`.
Signed-out visitors use a GET-safe `HttpOnly; SameSite=Lax` cookie with server-checked 10-minute TTL (`/api/oauth/pending` -> `/login?next=%2Foauth%2Fcontinue` -> `/oauth/continue`), cleared on approve, deny, expiry, and `POST /api/auth/logout`.
`/oauth/*` and `/api/oauth/*` emit `X-Frame-Options: DENY`, `Content-Security-Policy: frame-ancestors 'none'`, `Referrer-Policy: no-referrer`, and `Cache-Control: no-store`.

Explicit same-origin `POST /api/oauth/decision` re-validates parameters, calls `POST /v1/oauth/approve` (`workspace-admin`, `secretResponse: true`) on approve, or returns `error=access_denied` with exact `state` on deny.
A new `workspace-admin` door `connections.listSigningSecrets` (`GET /v1/connection-signing-secrets`, excluded from `/mcp`) runs `VOLATILE` `private.list_connection_signing_secrets` owned by `nech_connection_writer`.
It returns metadata (`id`, `purpose`, `version`, derived `status`, `expiresAt` from `not_after`, `createdAt`, `revokedAt`) with zero ciphertext, IV, auth tag, `key_id`, or plaintext bytes.
`/w/[workspaceSlug]/connections` uses `@nech/ui` primitives, returns `404` to non-members and `403` to non-admin members, and hides PAT Rotate on `nech_mcp_` rows.
It keeps copy-once secrets strictly ephemeral and exposes dead-letter delivery redrive.

## Domain and effects

Terms. Workspace, Participant, Connection, Conversation, Channel, Message, Delivery, External Contact

None. Executable schema, `nech_oauth_writer`, OAuth 2.1 API and web consent routes, `/w/[workspaceSlug]/connections`, `connections.listSigningSecrets`, and `formal/B10OAuthPkceConnections.tla` land in `B10`. `B10.md` defines the executable domain block and checks.

## Consequences

MCP clients authenticate against `POST /mcp` through OAuth 2.1 `S256` PKCE without custom `x-nech-workspace-id` headers.
Every granted session appears under Workspace Connections for immediate revocation and audit.
Code replay, refresh replay, or admin credential revocation immediately revokes the full refresh family and every active `nech_mcp_` token without deadlock hazards.
Public dynamic client registration relies on bounded per-IP rate limiting and strict `redirect_uri` filtering until operator client management expands in later milestones.
Confidential OAuth clients using `client_secret` remain excluded by design for Release 1 MCP integrations.

## Alternatives considered

- Bind MCP OAuth tokens to a `HumanPrincipal` or allow any `member` to authorize MCP clients. Rejected because it blurs human and external client identity, bypasses `ADR 0008` admin governance, and blocks per-connection revocation.
- Render HTML consent pages inside `apps/api` or pass OAuth query parameters through `/login?next=`. Rejected because it duplicates Supabase SSR auth, bypasses `@nech/ui`, and leaks PKCE or state values in URLs and referrers.
- Reuse `private.lookup_credential` for `nech_mcp_` across `/v1/*` and `/trpc/*` or expand `nech_connection_writer`. Rejected because RFC 8707 restricts `nech_mcp_` to `/mcp` and `ADR 0008` pins `nech_connection_writer` to four tables.
- Sweep OAuth tables inside `revoke_connection_in_tx` or revoke families lazily on refresh only. Rejected because sweeping inverts the global lock order and lazy-only revocation leaves overlapping `nech_mcp_` tokens live for 60 seconds after admin revoke.
