# 0030. MCP clients authorize through SSRF-hardened OAuth Client ID Metadata Documents

Status: Accepted
Date: 2026-12-20
Supersedes: none
Amends: 0010 D1

## Context

`ADR 0010` requires every MCP OAuth 2.1 client to register a UUID `client_id` through `/oauth/register` before starting `/oauth/authorize`.
`private.oauth_authorization_codes` and `private.oauth_refresh_tokens` bind every issued authorization code and token family to `private.oauth_clients.id` via `uuid` foreign keys.
`packages/supabase/supabase/schemas/80_oauth_pkce_and_signing_secrets.sql` locks `private.oauth_clients` against updates (`oauth_clients_update_lock_oauth_writer` has `with check (false)` and column grants permit `update (revoked_at)` only), and `packages/runtime/src/egress.ts` rejects every `3xx` status including conditional `304 Not Modified`.
MCP clients implementing OAuth Client ID Metadata Documents (`draft-ietf-oauth-client-id-metadata-document`) pass an HTTPS document URL as `client_id` without prior Dynamic Client Registration.
Supporting URL-based `client_id` values requires strict SSRF protection, exact non-normalized URL identity, separated durable grant identity versus RFC 9111 metadata caching (`cacheable`, `revalidate`, `no_store`), token binding without table rewrites, and clear domain disclosure on the consent screen.

In Round 1 and S6 spec review of `oauth-cimd` (`#56`), the owner and S6 settled `D1` through `D9` plus the `egress.ts`, `nech_oauth_writer` RLS, and `no_store` cache contracts.

## Decisions

### D1. Keep UUID surrogate primary keys on private.oauth_clients, isolate DCR and CIMD lookups, and scope nech_oauth_writer updates strictly to active CIMD rows

Migrations 27 (`99h_oauth_cimd.sql`) and 28 (`99i_oauth_cimd_validate.sql`) keep `private.oauth_clients.id uuid` and every existing `uuid` foreign key unchanged across `private.oauth_authorization_codes` and `private.oauth_refresh_tokens`.
Migration 27 adds nullable `client_id_uri text`, `metadata_cache_mode text`, `metadata_etag text`, `metadata_last_modified text`, `metadata_cached_at timestamptz`, and `metadata_expires_at timestamptz` with a partial unique index on `client_id_uri` and `NOT VALID` CHECK constraints, while Migration 28 validates those constraints in a separate transaction under `SHARE UPDATE EXCLUSIVE`.
`private.lookup_oauth_client(uuid)` filters `client_id_uri is null`, while `private.lookup_oauth_client_by_uri(text)` matches only CIMD rows, keeping DCR UUIDs and CIMD URLs strictly disjoint.
Migration 27 replaces the `with check (false)` lock policy with two explicit RLS policies for `nech_oauth_writer`: `oauth_clients_update_lock_oauth_writer` keeps DCR rows (`client_id_uri is null`) non-updatable (`with check (false)`), while `oauth_clients_update_cimd_oauth_writer` permits updates strictly on active CIMD rows (`client_id_uri is not null and revoked_at is null` in both `using` and `with check`, with `token_endpoint_auth_method = 'none'`).
Column grants on `private.oauth_clients` to `nech_oauth_writer` keep `id`, `client_id_uri`, `created_at`, and `token_endpoint_auth_method` immutable while granting `update` on the mutable CIMD metadata and cache columns.
`private.upsert_cimd_oauth_client` and `private.touch_cimd_oauth_client_cache` serialize per `client_id_uri` under advisory lock namespace `9093` before locking the `private.oauth_clients` row, refuse revoked rows (`revoked_at is not null`), and never touch `connections`, `participants`, or `oauth_refresh_tokens`.
`issue_oauth_authorization_code_in_tx`, `exchange_oauth_code_in_tx`, `refresh_oauth_token_in_tx`, and `revoke_oauth_token_in_tx` preserve backward-compatible UUID signatures with an optional `p_client_id_uri text default null`: DCR calls require `oc.client_id_uri is null`, while CIMD calls match `oc.client_id_uri = p_client_id_uri` under row lock.
Wire `client_id` values parse into a discriminated `OAuthClientIdentifier` union (`dcr` UUID or `cimd` HTTPS URL) at API and application boundaries.

### D2. Fetch CIMD documents over pinned HTTPS egress with opt-in conditional 304, strict RFC 9111 caching, and stored-row token binding

`packages/contracts/src/mcp-identity.ts` advertises `client_id_metadata_document_supported: true` on both `/.well-known/oauth-authorization-server` and `/.well-known/openid-configuration` and exports pure ES2023 `validateCimdClientIdUri` (lowercase `https://`, already-lowercase ASCII public multi-label non-reserved host, default port 443 with no explicit `:port`, non-root path starting with `/` of length at least 2, zero `.` or `..` segments raw or percent-encoded, zero `%2f`/`%5c`/`%00`, zero query, fragment, backslash, or userinfo), mirrored 1:1 by SQL `private.is_valid_cimd_client_id_uri(text)`.
The exact un-normalized `clientIdUri` is preserved verbatim and compared strictly (`doc.client_id === clientIdUri`) independently of transport URL parsing.
`packages/runtime/src/egress.ts` adds opt-in `allowNotModified?: boolean` (default `false`) to `SendPinnedOptions` so existing callers reject every `3xx`, while `packages/runtime/src/cimd-fetcher.ts` enables `allowNotModified: true` strictly when sending `If-None-Match` or `If-Modified-Since` on a conditional revalidation request (`301`/`302`/`303`/`307`/`308` remain refused unconditionally).
`packages/runtime/src/cimd-fetcher.ts` reuses `deliverToStoredDestination` (`ADR 0008`) with `5s` socket and total timeouts (`2s` DNS), `16 KiB` `application/json` body cap, and `SharedRateLimitPort` key `"oauth-cimd-fetch"` (`20/min` per client IP, consumed only on cache misses and stale revalidations; fresh cache hits consume zero budget).
`packages/domain/src/cimd.ts` validates exact `client_id` match, `client_name`, `redirect_uris`, `grant_types`, `response_types`, `token_endpoint_auth_method` omitted or `"none"` only, zero `client_secret`, `scope`, and optional metadata URIs, and computes RFC 9111 cache policy (`no-store` > `no-cache` > `s-maxage` > `max-age` > `Expires` > `300s` default, subtracting `Age`, clamping to `[0, 86400]`, treating malformed freshness values as `0` / `revalidate`).
`metadata_cache_mode` separates durable grant anchoring from reusable caching:

- `cacheable` writes to `private.oauth_clients` and serves fresh hits with zero outbound fetches.
- `revalidate` writes validators with `metadata_expires_at = metadata_cached_at` and revalidates conditionally (`304` refreshes expiry and headers).
- `no_store` inserts zero rows and never persists response metadata during `/oauth/authorize/validate`; if a previously cached row receives `Cache-Control: no-store`, `/oauth/authorize/validate` clears its validators and downgrades `metadata_cache_mode` to `'no_store'` without storing the new payload so later authorizations never reuse cached metadata or send conditional validators; durable grant metadata persists atomically only on successful `/v1/oauth/approve`.
  Failed or invalid fetches fail closed with `invalid_client`, never redirect, and never cache errors.
  `/oauth/token` and `/oauth/revoke` resolve CIMD clients strictly from stored PostgreSQL rows with zero live outbound HTTP fetches; pending approval revalidates stale or `no_store` metadata before minting an authorization code.
  `/oauth/authorize` and `/oauth/continue` always show the verified CIMD metadata host (even when optional logos and links are absent), warn when an HTTPS `redirect_uri` host differs from the `client_id` host (while staying clean for loopback and `cursor://`), keep click-gated `no-referrer` logos, and widen pending OAuth cookie `client_id` length to `2048` characters under the existing `3500`-byte total cookie limit.

## Domain and effects

Terms. Workspace, Connection, Participant

None. `docs/plans/oauth-cimd.md` holds the executable domain block, laws, and `R4` proof obligations (`formal/OAuthCimd.{tla,cfg}`) for `S1`.

## Consequences

- Zero-downtime additive migrations add CIMD support without rewriting `private.oauth_clients`, `private.oauth_authorization_codes`, or `private.oauth_refresh_tokens`.
- `nech_oauth_writer` retains zero update authority on DCR rows, revoked CIMD rows, or immutable identity columns (`id`, `client_id_uri`, `created_at`, `token_endpoint_auth_method`).
- `no-store` documents never write metadata on unapproved authorizations and never serve stale cached metadata, while `cacheable` documents share one PostgreSQL cache across Fly.io API machines and `revalidate` documents reuse metadata only after a `304` check.
- Rejecting HTTP redirects, query strings, private IPs, and confidential auth methods blocks SSRF, redirect-chain abuse, and cache-busting DoS before any database write.

## Alternatives considered

- Converting `client_id` from `uuid` to `text` across all three OAuth tables. Rejected because dropping and rebuilding foreign keys under exclusive locks breaks rolling deploys and adds unnecessary migration risk.
- Following HTTP `3xx` redirects on CIMD fetches. Rejected because redirect chains expand SSRF attack surface and complicate exact `client_id` URL matching.
- Treating `no-store` identically to `max-age=0` (`revalidate`) by persisting rows during `/oauth/authorize/validate`. Rejected in S6 review because RFC 9111 forbids persisting `no-store` responses in a reusable cache or sending their validators on later requests.
- Re-fetching remote CIMD metadata on `/oauth/token` refresh or caching only in process memory. Rejected because remote hiccups would break active sessions and caches would diverge across Fly.io machines.
