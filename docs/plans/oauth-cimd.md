---
plan: oauth-cimd
tier: standard
status: active
home: repo
tracker: github
delegate: on
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S1]
reviewed: 2026-12-20
terms: [Workspace, Connection, Participant]
---

# Support OAuth Client ID Metadata Documents (CIMD) for MCP clients

Nech requires a registered UUID `client_id` from `/oauth/register`.
MCP hosts using OAuth Client ID Metadata Documents cannot authorize with an HTTPS document URL today.
This plan ships `#56` with strict URL checks, pinned HTTPS fetches, PostgreSQL caching, token binding, consent disclosure, and R4 proof.

## Goal

Goal. Let MCP clients complete OAuth 2.1 authorization, exchange, refresh, and revocation with a public HTTPS CIMD URL for `#56`.
Decision. How must Nech represent, fetch, cache, validate, bind, and show CIMD clients across SQL, API, and consent UI?
Done when. `bun run check`, `bun run test:rls`, `bun run test:e2e:ui`, `astack check-plan --strict`, `astack check spec-drift`, and `astack check proof --base origin/main` pass.

## Scope

- In. Publish `client_id_metadata_document_supported: true` on `/.well-known/oauth-authorization-server` and `/.well-known/openid-configuration`.
- In. Add `validateCimdClientIdUri` in `packages/contracts/src/mcp-identity.ts` and pure CIMD parsing, document validation, and cache rules in `packages/domain/src/cimd.ts`.
- In. Add Migrations 27 (`99h_oauth_cimd.sql`) and 28 (`99i_oauth_cimd_validate.sql`) for unique `client_id_uri` and cache columns on `private.oauth_clients`.
- In. Add `CimdMetadataPort`, opt-in conditional `304` in `egress.ts`, pinned fetching in `cimd-fetcher.ts`, per-IP fetch limits, and full OAuth route CIMD support.
- In. Update `apps/app` cookie bounds, consent host disclosure, generated contracts, API docs, and R4 proof.
- Out. Legal policy or terms pages (`#30`, `#33`, `#34`), confidential CIMD auth (`client_secret_*`), and HTTP redirect following on CIMD fetches.

## Decisions

| #   | Kind     | Decision                                                                                                                                                              | Rejected                                                              | Door    | Settled | Record |
| --- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- | ------- | ------- | ------ |
| D1  | decision | Use a standard plan in `docs/plans/oauth-cimd.md` delivered in one PR                                                                                                 | Programme plan split across multiple PRs                              | two-way | user R1 | plan   |
| D2  | tech     | Keep `private.oauth_clients.id uuid` and UUID FKs, add unique `client_id_uri text` plus cache columns across Migrations 27 and 28, and model wire `client_id` as union | Rewriting `client_id` from `uuid` to `text` across all OAuth tables   | one-way | user R1 | ADR 0030 D1 |
| D3  | rule     | Refuse all HTTP `3xx` redirects on CIMD fetches through pinned egress (`deliverToStoredDestination`) and fail closed with `invalid_client`                            | Following HTTP redirects with per-hop revalidation                    | two-way | user R1 | plan   |
| D4  | tech     | Cache valid CIMD docs in PostgreSQL via `Cache-Control` over `Expires` (`0s` no-store/no-cache, `5m` default, `24h` max), revalidate with ETag/IMS, and avoid live fetch on token/revoke | Re-fetching remote CIMD URLs on every refresh or in-memory-only cache | two-way | user R1 | plan   |
| D5  | rule     | Require lowercase `https://` port 443 with non-root path and no `.`, `..`, query, fragment, or userinfo; cap at `5s`, `16 KiB` JSON, auth method `none`, `20/min` IP limit | Permitting query strings, non-443 ports, or `64 KiB` bodies           | two-way | user R1 | plan   |
| D6  | decision | Display verified CIMD metadata host on `/oauth/authorize` and `/oauth/continue` and warn when an HTTPS `redirect_uri` host differs from the `client_id` host          | Hiding the CIMD `client_id` host on consent                           | two-way | user R1 | plan   |
| D7  | tech     | Advertise `client_id_metadata_document_supported: true` on both `/.well-known/oauth-authorization-server` and `/.well-known/openid-configuration`                     | Advertising CIMD on only one discovery path                           | two-way | user R1 | plan   |
| D8  | tech     | Widen `PendingOAuthCookiePayload` `client_id` cap from `128` to `2048` characters while preserving the `3500`-byte total cookie limit and zero client metadata URLs   | Truncating or hashing `client_id` inside the pending cookie           | two-way | user R1 | plan   |
| D9  | tech     | Accept UUID or valid CIMD URL in `ApproveOAuthInputSchema.clientId` and regenerate `@nech/contracts` and `apps/web` API reference artifacts                           | Exposing internal surrogate UUIDs to web clients                      | two-way | user R1 | plan   |

## Domain and effects

```domain
context Communication
agg  CimdClientConfig @ packages/domain/src/cimd.ts: CimdClientState
inv  CI1 CimdClientConfig: CIMD URLs satisfy public HTTPS non-root syntax with zero SSRF targets or redirects before connect
inv  CI2 CimdClientConfig: DCR UUID and CIMD URL lookups stay disjoint and revoked rows never resurrect on upsert
inv  CI3 CimdClientConfig: Stored CIMD documents enforce exact client_id match, public auth none, valid redirects, and zero cached errors
inv  CI4 CimdClientConfig: Auth codes, refresh tokens, and revocations bind to one client identity with zero live token fetches
cap  OAuthCimdRuntime [network] @ packages/db/src/oauth.ts: lookupOAuthClientByUri(read), upsertCimdOAuthClient(write), touchCimdOAuthClientCache(write)
step parseOAuthClientIdentifier : string -> OAuthClientIdentifierResult
step validateCimdMetadataDocument : CimdDocumentValidationInput -> CimdDocumentValidationResult
step computeCimdCacheExpiry : CimdCacheHeaderInput -> CimdCacheExpiry
law  L1 CI1 CIMD URL grammar and pinned egress block private, loopback, link-local, metadata, query, dot-segment, and redirect targets   check: prop cimd-ssrf-and-url
law  L2 CI2 DCR UUID and CIMD URI lookups stay disjoint and revoked CIMD rows refuse upsert and revalidation   check: prop cimd-sql-cache-and-isolation
law  L3 CI3 document validation enforces exact client_id match, auth method none, size and timeout bounds, and zero error cache   check: prop cimd-document-and-cache
law  L4 CI4 token exchange, refresh, and revocation bind to the CIMD client identity without remote HTTP fetches   check: prop cimd-oauth-lifecycle
rung R4
```

## Sessions

### S1 CIMD discovery, validation, Migrations 27 and 28, pinned fetch and cache, token lifecycle, consent UI, and R4 proof

State. now
Depends on. None.
Exit.

- [criterion:CIMD-DISC-01] `/.well-known/oauth-authorization-server` and `/.well-known/openid-configuration` both publish `client_id_metadata_document_supported: true`.
- [criterion:CIMD-URL-01] Pure and SQL validators require public HTTPS non-root CIMD URLs with zero `.`, `..`, query, fragment, userinfo, or reserved hosts.
- [criterion:CIMD-FETCH-01] Pinned fetch blocks private IPs, redirects, non-JSON, `>16 KiB` bodies, `>5s` stalls, and bad docs with zero writes.
- [criterion:CIMD-CACHE-01] Valid CIMD rows persist via Migrations 27 and 28 with RFC 9111 caching, `304` checks, IP limits, and DCR isolation.
- [criterion:CIMD-TOKEN-01] Approved CIMD grants finish code exchange, refresh, and revocation bound to the client with zero remote token fetches.
- [criterion:CIMD-CONSENT-01] Consent shows the CIMD host, warns on redirect host mismatch, gates logos on clicks, and keeps cookies metadata-free.
- [criterion:CIMD-PROOF-01] `formal/OAuthCimd.tla`, `.astack/proof/oauth-cimd.json`, and `.astack/oauth-cimd-links.json` pass R4 proof and spec-drift gates.

Proof. `bun run check && bun run test:rls && bun run test:e2e:ui && astack check spec-drift .astack/oauth-cimd-links.json && astack check proof --base origin/main`

| #   | Step                                                     | Wave | Lane       | Files                                                                                                                                                                                                          | Covers         | Exit                                                     | Proof                                                                                    | Checkpoint |
| --- | -------------------------------------------------------- | ---- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- | -------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ---------- |
| 1   | Add CIMD discovery flag, URL validator, and domain rules | W1   | integrator | packages/contracts/src/mcp-identity.ts, packages/domain/src/cimd.ts#parseOAuthClientIdentifier, packages/domain/src/cimd.ts#validateCimdMetadataDocument, packages/domain/src/cimd.ts#computeCimdCacheExpiry, packages/domain/src/oauth.ts | D5, D7, D9     | Pure CIMD URL, document, cache, and discovery tests pass | `bun test packages/contracts/tests/mcp-identity.test.ts packages/domain/tests/cimd.test.ts` | report     |
| 2   | Add Migrations 27 and 28 and DB layer for CIMD rows      | W1   | integrator | packages/supabase/supabase/schemas/99h_oauth_cimd.sql, packages/supabase/supabase/schemas/99i_oauth_cimd_validate.sql, packages/supabase/supabase/migrations/20261227000100_oauth_cimd.sql, packages/supabase/supabase/migrations/20261227000200_oauth_cimd_validate.sql, packages/db/src/oauth.ts | D2, D4         | SQL checks, pgTAP, rollout, and DB CIMD tests pass       | `bun run test:pgtap && bun test packages/db/tests/b10-oauth-and-secrets.test.ts`         | report     |
| 3   | Add pinned CIMD fetcher, application cache, and API routes | W2   | integrator | packages/application/src/oauth.ts, packages/runtime/src/egress.ts, packages/runtime/src/cimd-fetcher.ts, packages/runtime/src/rls.ts, packages/runtime/src/runtime.ts, apps/api/src/oauth.ts | D3, D4, D5, D7 | Pinned SSRF fetch, 304, cache, and API CIMD tests pass   | `bun test packages/runtime/tests/cimd-fetcher.test.ts apps/api/tests/oauth-mcp.test.ts`  | report     |
| 4   | Update pending cookie, consent UI, and generated artifacts | W2   | integrator | apps/app/src/lib/oauth-cookie.ts, apps/app/src/lib/api-client.ts, apps/app/src/components/oauth/oauth-client-metadata.tsx, packages/contracts/src/generated.ts, apps/web/src/lib/reference.generated.ts        | D6, D8, D9     | Mounted consent tests, cookie tests, and E2E pass        | `bun test apps/app/tests/b06-admin-auth-web.test.ts apps/app/tests/return-url.test.ts`   | report     |
| 5   | Add formal R4 proof, spec links, and gate pins           | W3   | integrator | formal/OAuthCimd.tla, .astack/proof/oauth-cimd.json, .astack/oauth-cimd-links.json, tests/gates.test.ts                                                                                                        | D1, D2, D3, D4 | R4 proof, spec-drift, and Playwright E2E pass            | `astack check proof --base origin/main`                                                  | report     |

## Proof

- Pure contract and domain tests in `packages/contracts/tests/mcp-identity.test.ts` and `packages/domain/tests/cimd.test.ts` check URL grammar, document schema, auth method restrictions, and cache expiry.
- SQL migration, pgTAP isolation checks in `packages/supabase/supabase/tests/rls_isolation.test.sql`, DB tests in `packages/db/tests/b10-oauth-and-secrets.test.ts`, fetcher tests in `packages/runtime/tests/cimd-fetcher.test.ts`, and API tests in `apps/api/tests/oauth-mcp.test.ts`.
- Mounted consent and cookie tests in `apps/app/tests/b06-admin-auth-web.test.ts` and `apps/app/tests/return-url.test.ts`, Playwright E2E in `apps/app/e2e/b10-oauth-connections.spec.ts`, and TLC model check in `formal/OAuthCimd.tla`.

## Premises

- Existing OAuth UUID foreign keys stay intact across Migrations 27 and 28 when CIMD rows pair surrogate UUIDs with unique `client_id_uri`. Falsifier is a pgTAP, rollout, or `schema:drift --live` failure.
- Reusing `deliverToStoredDestination` blocks DNS rebinding, private IPs, `3xx` redirects, stalls, and oversized bodies before parsing JSON. Falsifier is a hostile fixture succeeding or writing to `private.oauth_clients`.
- Resolving `/oauth/token` and `/oauth/revoke` from stored rows keeps active grants independent of remote metadata server uptime. Falsifier is a token or revoke call issuing an outbound HTTP fetch.
- Disallowing query strings on CIMD URLs plus per-IP fetch rate limits blocks cache-busting DoS per Section 3 of the IETF draft. Falsifier is an uncached fetch bypassing rate limits or accepting `?`.

## Unresolved questions

None.
