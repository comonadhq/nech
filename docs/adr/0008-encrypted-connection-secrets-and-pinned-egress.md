# 0008. Encrypted connection secrets, overlap rotation, and pinned HTTPS egress protect M3 connectivity

Status: Accepted
Date: 2026-12-07
Supersedes: none
Amends: none
Amended by: 0017, 0020, 0022, 0024, 0025, 0028, 0044

## Context

`M3` replaces static `NECH_WEBHOOK_BINDINGS_JSON` webhook bindings (`apps/api/src/webhooks.ts`) with PostgreSQL-backed connections, overlapping machine credentials (`CREDENTIAL-ROTATION-01`), and SSRF-safe outbound HTTPS destinations (`OUTBOUND-DESTINATION-01`).
`public.connections` grants tenant-wide `SELECT` (`packages/supabase/supabase/schemas/10_messaging.sql`), so storing signing ciphertext or capability-bearing URLs there exposes secrets to non-admin members, machine tokens, and External Contacts.
`ADR 0005` forbids `BYPASSRLS`, keeps `nech_auth_helper` narrow, and fixes strict `FOR SHARE` row lock order (`credential` -> `connection` -> `participants` -> `conversation`) to prevent deadlocks with `append_message_in_tx`.
Default `fetch` and `undici` clients honor proxy environment variables or skip IP pins on fallback, and `net.BlockList` fails open when address family metadata is missing.

## Decisions

### D1. Store AES-256-GCM connection secrets in private.connection_secrets behind nech_connection_writer

`private.connection_secrets` (`FORCE ROW LEVEL SECURITY`, zero `nech_tenant` grants) stores versioned AES-256-GCM ciphertext, 12-byte random IVs, 16-byte authentication tags, and key IDs bound by AAD `nech/secret/v1|<workspace_id>|<connection_id>|<purpose>|<secret_id>|<key_id>`.
A dedicated NOLOGIN `NOBYPASSRLS` role `nech_connection_writer` owns all connection, credential, and secret mutation RPCs plus the pre-tenant `private.lookup_webhook_binding` lookup (executable by `nech_runtime` only), and a versioned `NECH_SECRET_KEYS` / `NECH_SECRET_ACTIVE_KEY_ID` key ring encrypts secrets in `packages/auth/src/secret-cipher.ts` with fail-closed boot validation and no built-in dev key.
Each `inbound_verify` secret binds a connection's active hidden `private.credentials` row (`usage = 'webhook_binding'`, `scopes = '{messages:send}'` only, excluded from `lookup_credential` and revoked when the last active inbound secret is revoked), while `outbound_sign` secrets generate 32-byte `whsec_` values; both support dual-secret overlap (`0` to `604800` seconds, default `86400`, at most 2 active secrets, failing closed per unreadable candidate and returning `503` only when zero candidates decrypt) and `private.reseal_connection_secret_in_tx` for master-key rotation.
Because `apps/api` holds both database access and the key ring, compromise of the API runtime itself can decrypt secrets, while SQL-only or cross-tenant leaks cannot; revoking a signing secret linearizes at signature verification while revoking the connection or binding credential cuts off writes under `ADR 0005` row locks.

### D2. Enforce human-admin overlap rotation without credential sweeps on connection revoke

Only human Workspace `owner` and `admin` roles manage connections, credentials, and secrets (checked inside SQL RPCs under row locks and excluded from `/mcp` and `PARTICIPANT_SCOPES`).
Issued bearer tokens use `nech_pat_` plus 32 random bytes (`base64url`, SHA-256 hex stored, 4-character suffix hint), with configurable overlap (`0` to `604800` seconds, default `86400`), immediate-revoke override, and automatic revocation of an active predecessor when rotating a newer token so at most 2 tokens stay live per lineage.
`private.revoke_connection_in_tx` locks and revokes only the connection row (plus leaf `private.connection_secrets`) without sweeping `private.credentials`, avoiding deadlocks against `append_message_in_tx` because `lookup_credential`, `is_active_principal`, `lock_active_connection`, and `auth.connection` triggers already reject every credential on a revoked connection; `verifyRealtimeAccess` returns the live `credentialExpiresAt` so both new and already-open machine SSE streams reschedule `streamExpiresAt` immediately when rotation shortens expiry.

### D3. Enforce single-resolve IP-pinned HTTPS egress with bigint CIDR classification and zero redirects

Pure domain code (`packages/domain/src/egress.ts`) parses canonical HTTPS port-443 URLs (rejecting credentials, fragments, IP literals, single-label names, trailing dots, and reserved suffixes) and classifies resolved IPv4 and IPv6 addresses with an explicit bigint CIDR matcher (deny-list on IPv4; allow-only `2000::/3` minus `2001::/23`, `2001:db8::/32`, `2002::/16`, and `3fff::/20` on IPv6).
`packages/runtime/src/egress.ts` resolves DNS once (rejecting the destination if any returned address is blocked, capped at 16 addresses) and connects through `node:https` directly to the pinned IP with `servername` and `Host` set from the canonical hostname, `agent: false`, `rejectUnauthorized: true`, a failing `lookup` hook, `64 KiB` response cap, `10s`/`15s` timeouts, and `3xx` refusal.
Non-production loopback testing requires both `NODE_ENV === "test"` and `NECH_EGRESS_ALLOW_LOOPBACK === "1"` (failing closed whenever `NODE_ENV` is unset), permitting only `localhost` over TLS with an injected test CA.

## Domain and effects

Terms. Workspace, Participant, Connection, Message, Delivery, External Contact

None. Executable schema, `nech_connection_writer`, encrypted webhook binding lookup, `CREDENTIAL-ROTATION-01`, `OUTBOUND-DESTINATION-01`, and `formal/B08ConnectionCredentialEgress.tla` land in `B08`; `B08.md` defines the executable domain block and checks.

## Consequences

Tenant reads on `public.connections` never expose `destination_url` or ciphertext, webhook intake moves off static `NECH_WEBHOOK_BINDINGS_JSON` onto encrypted DB bindings without scope escalation, credential rotation avoids deadlocks and 30-second SSE expiry drift, and outbound HTTPS blocks DNS rebinding, redirect SSRF, and proxy bypass across Bun 1.4 and Node 22.
IPv6-only hosts reachable only via NAT64 (`64:ff9b::/96`) fail closed by design, and operators must supply `NECH_SECRET_KEYS` and `NECH_SECRET_ACTIVE_KEY_ID` at boot.

## Alternatives considered

- Store signing ciphertext in `public.connections` or encrypt inside SQL with `pgcrypto`. Rejected because `nech_tenant` can read `public.connections` and `pgcrypto` exposes master keys in SQL statements and query logs.
- Sweep and revoke `private.credentials` rows inside `revoke_connection_in_tx`. Rejected because locking `connections` before `credentials` deadlocks against `append_message_in_tx`, which locks `credentials` before `connections`.
- Use `fetch`, `undici`, `net.BlockList`, or a custom `lookup` pin for outbound egress. Rejected because `fetch` honors proxy environment variables, `lookup` falls back across addresses on happy-eyeballs timers, and `net.BlockList` fails open on missing address families.
- Keep static `NECH_WEBHOOK_BINDINGS_JSON` beside DB bindings or add a `connections:admin` machine scope. Rejected because dual registries leave a plaintext bypass path and machine admin scopes let a token mint new tokens.
