# 0007. Realtime updates stream over API SSE with PostgreSQL notifications and scoped tickets

Status: Accepted
Date: 2026-12-06
Supersedes: none
Amends: none
Amended by: 0017, 0018, 0019, 0021, 0026

## Context

Nech enforces `HttpOnly` cookies in `apps/app` (`apps/app/src/lib/supabase-server.ts`) so browser JavaScript cannot read Supabase tokens.
Every Nech table in `public` and `private` revokes access from Supabase `anon` and `authenticated` roles (`packages/supabase/supabase/schemas/10_messaging.sql`) and enforces tenant isolation through transaction-scoped `nech_tenant` RLS (`ADR 0002 D3`, `ADR 0005 D1`).
`apps/api` runs stateless Bun instances on Fly.io (`ADR 0003 D2`, `ADR 0004 D2`), while `apps/app` deploys to Vercel serverless functions and local Supabase keeps `[realtime]` off (`packages/supabase/supabase/config.toml`).
Supabase Realtime private broadcast forces browser clients to hold a Supabase JWT.
It also duplicates membership checks in `authenticated` RLS policies and excludes machine and external-contact principals.

## Decisions

### D1. Realtime events stream over authenticated API SSE backed by PostgreSQL notifications and scoped tickets

When `B07` builds Realtime, `apps/api` serves authenticated `SSE` streams on Fly.io backed by one dedicated PostgreSQL `LISTEN` connection per API instance.
Database commit triggers emit IDs-only `pg_notify` notifications with workspace, conversation, event type, sequence, or revocation identifiers and zero message bodies.
A browser client gets a short-lived single-use read-only stream ticket from a same-origin `apps/app` route using the `HttpOnly` cookie.
The client then opens the `apps/api` `SSE` stream with that ticket in the `Authorization` header.
Machine and external-contact principals connect to the same `SSE` endpoint with their scoped bearer credentials under `messages:read`.
`apps/api` verifies active membership and scope through `nech_tenant` RLS before each event and terminates streams at once on revocation notifications.

> Note 2026-12-07: Stream tickets use the distinct `nech_rt_` prefix (rejected fail-closed on every non-SSE door), a fixed 60-second SQL TTL, optional immutable `conversationId` binding, and human-only issuance through `POST /v1/realtime/tickets`; raw human JWTs are rejected on `GET /v1/realtime/events`, and every human stream enforces a maximum lifetime of `least(15 minutes, source JWT exp)` with fresh-ticket reconnect. Production startup fails closed when `DATABASE_DIRECT_URL` is missing or points to transaction-pooler port `6543`, and the server performs no `Last-Event-ID` event replay (clients resync through existing HTTP reads after `event: resync`). D1 still applies.

## Domain and effects

Terms. Workspace, Participant, Conversation, Message

None. Executable `SSE` stream tickets, PostgreSQL notification triggers, and `REALTIME-SCOPE-01` isolation controls land in `B07`. The `B07` brief defines the executable domain block and checks before implementation.

## Consequences

Browser JavaScript never receives Supabase session JWTs, which keeps the `HttpOnly` session boundary from `B04` intact.
Human, machine, and external-contact principals share one `nech_tenant` authorization path across HTTP, MCP, and Realtime with immediate revocation cutoff and sequence-based resync.
Local development and CI require no `supabase_realtime` container.
Each Fly.io API instance holds one direct PostgreSQL connection (port `5432`) for `LISTEN` beside its transaction-pooled query connection (`ADR 0002 D3`).
Clients reconnect with sequence cursors when an API instance restarts.

## Alternatives considered

- Enable Supabase Realtime and authorize `realtime.messages` through `authenticated` RLS policies. Rejected because browser clients need a readable Supabase JWT, authorization splits away from `nech_tenant`, machine principals cannot subscribe, and CI must run an extra container.
- Proxy long-lived `SSE` streams through Next.js route handlers on Vercel. Rejected because serverless execution ceilings interrupt long-lived streams while Fly.io supports persistent HTTP streams natively.
