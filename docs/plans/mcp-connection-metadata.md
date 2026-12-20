---
plan: mcp-connection-metadata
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

# Harden MCP server identity and OAuth metadata

`apps/api/src/mcp.ts` returns only `name` and `version` in `serverInfo`, omitting `title`, `description`, `websiteUrl`, and `icons`.
`apps/api/src/oauth.ts` omits `resource_name`, documentation URIs, and `/.well-known/openid-configuration`, while `apps/web` and `apps/app` serve no logo or favicon files.
This plan delivers `#29` with one shared identity module, geometric brand assets, validated RFC 7591 client metadata, consent branding, and an `R4` proof.

## Goal

Goal. Publish Nech and Comonad Limited identity across MCP `initialize`, OAuth discovery, site favicons, and `/oauth/authorize` for `#29`.
Decision. How should Nech unify server identity, brand icons, OAuth discovery metadata, and validated RFC 7591 client URLs across API, SQL, web, and consent UI?
Done when. `bun run check`, `bun run test:rls`, `bun run test:e2e:ui`, `astack check-plan --strict`, `astack check spec-drift`, and `astack check proof --base origin/main` pass.

## Scope

- In. Add `packages/contracts/src/mcp-identity.ts` as one Effect-free source of truth for `serverInfo`, OAuth metadata, inline PNG icon, and public HTTPS URI validation.
- In. Add deterministic geometric Nech `favicon.ico`, `icon.svg`, and `icon-128.png` in `apps/web/public/` and `apps/app/public/`, and wire `metadata.icons` in both layouts.
- In. Update `apps/api/src/mcp.ts` (`Server` constructor and `initialize` handler) and `apps/api/src/oauth.ts` (RFC 9728, RFC 8414, `/.well-known/openid-configuration`, and RFC 7591 metadata).
- In. Add Migrations 25 (`99f_mcp_connection_metadata.sql`) and 26 (`99g_mcp_connection_metadata_validate.sql`) plus DB, application, runtime, and consent UI support for validated HTTPS `logo_uri`, `client_uri`, `policy_uri`, and `tos_uri`.
- Out. CIMD (`client_id` HTTPS URLs and remote document fetching, deferred to a follow-up issue) and unpublished legal pages (`#30`, `#33`, `#34`).

## Decisions

| #   | Kind     | Decision                                                                                                                                                                | Rejected                                                                      | Door    | Settled | Record |
| --- | -------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ------- | ------- | ------ |
| D1  | decision | Use a standard plan in `docs/plans/mcp-connection-metadata.md` delivered in one PR                                                                                      | Quick chat plan with no domain record                                         | two-way | user R1 | plan   |
| D2  | decision | Generate geometric Nech SVG, 128x128 PNG under 10 KB, and `favicon.ico` from design tokens and serve them on `nech.ai`, `app.nech.ai`, and `docs.nech.ai`               | Blocking `#29` on external designer assets                                    | two-way | user R1 | plan   |
| D3  | rule     | Publish live `https://nech.ai/docs/mcp` now and omit policy, terms, and support URIs until `#30`, `#33`, and `#34` ship, keeping one shared config ready to enable them | Advertising 404 policy URLs or blocking `#29` on legal pages                  | two-way | user R1 | plan   |
| D4  | decision | Defer CIMD to a dedicated follow-up issue and keep Dynamic Client Registration (`/oauth/register`) in `#29`                                                             | Changing `client_id` foreign keys and adding outbound SSRF fetch inside `#29` | two-way | user R1 | plan   |
| D5  | tech     | Persist validated HTTPS `logo_uri`, `client_uri`, `policy_uri`, and `tos_uri` in `private.oauth_clients` via Migrations 25 and 26 and render them safely on `/oauth/authorize`  | Deferring RFC 7591 client URLs and leaving Requirement 6 partial              | two-way | user R1 | plan   |
| D6  | tech     | Serve identical OAuth Authorization Server Metadata at `/.well-known/oauth-authorization-server` and `/.well-known/openid-configuration`, omitting OIDC-only fields     | Returning 404 or advertising unsupported OIDC capabilities                    | two-way | user R1 | plan   |
| D7  | tech     | Keep one Effect-free identity module in `packages/contracts/src/mcp-identity.ts` with `Comonad Limited` (`15713725`) as operator name across API, web, and app          | Duplicating server identity and brand constants across packages               | two-way | user R1 | plan   |
| D8  | tech     | Put inline 128x128 PNG under 10 KB first and `https://nech.ai/icon-128.png` second in `serverInfo.icons`, keeping total `serverInfo` JSON under 16,000 characters       | Returning only an HTTPS URL or an inline SVG that Claude strips               | two-way | user R1 | plan   |
| D9  | rule     | Require explicit user click before loading third-party `logo_uri` on consent, show destination hosts, use `no-referrer`, and keep client metadata out of the cookie     | Auto-loading third-party client logos or storing URLs inside the cookie       | two-way | delegated | plan |

## Domain and effects

```domain
context Communication
agg  McpIdentityConfig @ packages/contracts/src/mcp-identity.ts: McpIdentityState
inv  MI1 McpIdentityConfig: serverInfo carries inline PNG under 10 KB, never inline SVG, and JSON under 16000 chars
inv  MI2 McpIdentityConfig: OAuth discovery never advertises unvalidated or non-HTTPS documentation, policy, or terms URIs
inv  MI3 McpIdentityConfig: Stored and rendered RFC 7591 client metadata URIs always satisfy public HTTPS validation
inv  MI4 McpIdentityConfig: OAuth consent displays Nech branding, gates third-party logo loads behind clicks, and blocks referrers
cap  OAuthClientStore [network] @ packages/db/src/oauth.ts: registerOAuthClient(write), lookupOAuthClient(read)
step buildMcpServerInfo : void -> NechMcpServerInfo
step validateClientMetadataUri : string -> ClientMetadataUriResult
step buildDirectorySubmissionMetadata : void -> NechDirectorySubmissionMetadata
law  L1 MI1 serverInfo satisfies MCP ImplementationSchema with inline PNG under 10 KB and JSON under 16000 chars   check: prop mcp-server-info
law  L2 MI2 discovery builders emit only live validated HTTPS URIs across RFC 9728, RFC 8414, and OIDC paths   check: prop mcp-oauth-discovery
law  L3 MI3 registerOAuthClient and SQL checks reject non-HTTPS, private, or malformed client metadata URIs   check: prop mcp-client-metadata-sql
law  L4 MI4 consent UI renders Nech branding, gates external logo loads on clicks, and filters hostile URIs   check: prop mcp-consent-branding
rung R4
```

## Sessions

### S1 Shared MCP identity, brand icons, OAuth discovery, RFC 7591 metadata, consent UI, and R4 proof

State. now
Depends on. None.
Exit.

- [criterion:MCP-ID-01] `/mcp` `initialize` and `Server` share `serverInfo` with `name`, `title` `"Nech"`, `version`, `description`, `websiteUrl`, and inline plus HTTPS PNG `icons`.
- [criterion:MCP-DISC-01] Protected Resource Metadata adds `resource_name` and `resource_documentation`, while Authorization Server Metadata adds `service_documentation` and serves `/.well-known/openid-configuration`.
- [criterion:MCP-BRAND-01] `apps/web` (`nech.ai`, `docs.nech.ai`) and `apps/app` (`app.nech.ai`) serve valid `favicon.ico`, `icon.svg`, and `icon-128.png` with HTTP 200 and accurate `Content-Type`.
- [criterion:MCP-CLIENT-META-01] `/oauth/register` and Migrations 25 and 26 store validated HTTPS `logo_uri`, `client_uri`, `policy_uri`, and `tos_uri`, reject invalid URIs with `400`, and echo them on `201` and validation.
- [criterion:MCP-CONSENT-01] `/oauth/authorize` and `/oauth/continue` show Nech branding, keep client metadata out of the cookie, gate external logos on clicks, and block referrers.
- [criterion:MCP-PROOF-01] `formal/McpConnectionMetadata.tla`, `.astack/proof/mcp-connection-metadata.json`, and `.astack/mcp-connection-metadata-links.json` pass R4 proof and spec-drift gates.

Proof. `bun run check && bun run test:rls && bun run test:e2e:ui && astack check spec-drift .astack/mcp-connection-metadata-links.json && astack check proof --base origin/main`

| #   | Step                                              | Wave | Lane       | Files                                                                                                                                                                                                                                                      | Covers         | Exit                                                | Proof                                                                            | Checkpoint |
| --- | ------------------------------------------------- | ---- | ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------- | --------------------------------------------------- | -------------------------------------------------------------------------------- | ---------- |
| 1   | Add brand assets and shared MCP identity module   | W1   | integrator | packages/contracts/src/mcp-identity.ts#buildMcpServerInfo, packages/contracts/src/mcp-identity.ts#validateClientMetadataUri, packages/contracts/src/mcp-identity.ts#buildDirectorySubmissionMetadata, apps/web/public/favicon.ico, apps/app/public/favicon.ico | D2, D3, D7, D8 | Shared identity, URI validator, and icon bytes pass | `bun test packages/contracts/tests/mcp-identity.test.ts`                         | report     |
| 2   | Add Migrations 25 and 26 and DB layer for metadata | W1   | integrator | packages/supabase/supabase/schemas/99f_mcp_connection_metadata.sql, packages/supabase/supabase/schemas/99g_mcp_connection_metadata_validate.sql, packages/supabase/supabase/migrations/20261226000100_mcp_connection_metadata.sql, packages/supabase/supabase/migrations/20261226000200_mcp_connection_metadata_validate.sql, packages/db/src/oauth.ts | D4, D5         | SQL checks, pgTAP, and DB OAuth tests pass          | `bun run test:pgtap && bun test packages/db/tests/b10-oauth-and-secrets.test.ts` | report     |
| 3   | Wire MCP serverInfo and OAuth discovery and DCR   | W2   | integrator | apps/api/src/mcp.ts, apps/api/src/oauth.ts, packages/application/src/oauth.ts, packages/runtime/src/rls.ts                                                                                                                                                 | D3, D5, D6, D8 | API MCP initialize, discovery, and DCR tests pass   | `bun test apps/api/tests/oauth-mcp.test.ts`                                      | report     |
| 4   | Brand web layouts and OAuth consent UI            | W2   | integrator | apps/web/src/app/layout.tsx, apps/app/src/app/layout.tsx, apps/app/src/lib/api-client.ts, apps/app/src/components/oauth/oauth-consent-view.tsx, apps/app/src/components/oauth/oauth-ready-card.tsx, apps/app/src/components/oauth/oauth-signed-out-card.tsx | D2, D5, D7, D9 | Mounted consent tests and web E2E pass              | `bun test apps/app/tests/b06-admin-auth-web.test.ts`                             | report     |
| 5   | Add formal R4 proof, spec links, and gate pins    | W3   | integrator | formal/McpConnectionMetadata.tla, .astack/proof/mcp-connection-metadata.json, .astack/mcp-connection-metadata-links.json, tests/gates.test.ts                                                                                                              | D1, D5, D8, D9 | R4 proof, spec-drift, and Playwright E2E pass       | `astack check proof --base origin/main`                                          | report     |

## Proof

- Pure contract and URI validation tests in `packages/contracts/tests/mcp-identity.test.ts` check `ImplementationSchema`, decoded PNG dimensions and byte parity, size limits, discovery docs, and hostile URI rejection.
- SQL migration, pgTAP rollout and CHECK constraint tests in `packages/supabase/supabase/tests/rls_isolation.test.sql`, DB tests in `packages/db/tests/b10-oauth-and-secrets.test.ts`, and API tests in `apps/api/tests/oauth-mcp.test.ts`.
- Mounted consent tests in `apps/app/tests/b06-admin-auth-web.test.ts`, Playwright E2E in `apps/web/e2e/b24-web.spec.ts` and `apps/app/e2e/b10-oauth-connections.spec.ts`, and TLC model check in `formal/McpConnectionMetadata.tla`.

## Premises

- Claude custom connectors strip inline SVG icons and enforce inline PNG icons under 10 KB with total `serverInfo` JSON under 16,000 characters. Falsifier is a failure of `ImplementationSchema` or client rejection of inline PNG `data:` URIs.
- Existing `private.register_oauth_client` 5-argument callers and explicit-column `lookup_oauth_client` callers stay compatible across a database-first rollout when the 4 new metadata parameters default to `null`. Falsifier is a pgTAP or `schema:drift --live` failure on old or new callers.
- Serving static `favicon.ico`, `icon.svg`, and `icon-128.png` from `apps/web/public/` and `apps/app/public/` bypasses `apps/app/src/proxy.ts` and `apps/web` rewrites across all three hosts. Falsifier is an HTTP 404 or redirect on any of the nine asset URLs.
- RFC 7591 recommends that HTTPS client metadata URIs share an origin with HTTPS `redirect_uris`, while loopback and `cursor://` native clients use separate HTTPS metadata hosts. Consent shows every destination host and flags host mismatches clearly. Falsifier is a consent view hiding a mismatched host.

## Unresolved questions

None.
