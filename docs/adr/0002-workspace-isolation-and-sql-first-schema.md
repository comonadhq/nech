# 0002. Workspaces isolate data through SQL-first migrations, RLS, and one membership table

Status: Accepted
Date: 2026-12-02
Supersedes: none
Amends: none
Amended by: 0005, 0026, 0057

## Context

Nech stores multi-tenant conversations, private channels, personal memory, private artefacts, and restricted external contacts in Supabase PostgreSQL. Direct Drizzle queries do not inherit Supabase Auth context automatically, and duplicate channel and conversation membership tables cause authorization drift. Sibling repos (`almetia` and `sumdoor`) prove declarative SQL schemas, hand-written migrations, `FORCE ROW LEVEL SECURITY`, pgTAP isolation tests, and derived Drizzle drift checks.

## Decisions

### D1. Workspace is the tenant boundary and conversation_members is the single membership source

`workspaces` (`workspace_id`) isolates every tenant record. A `Channel` is a `Conversation` with policy and prompt metadata in `channels`, and `conversation_members` owns all channel and DM membership with no separate `channel_members` table.

### D2. Declarative SQL and hand-written migrations own the schema with Drizzle drift verification

Declarative SQL under `packages/supabase/supabase/schemas/`, hand-written Supabase migrations, `FORCE ROW LEVEL SECURITY`, and pgTAP isolation tests are the schema authority. Drizzle definitions in `packages/db` match the migrated schema and pass `schema:drift` in CI.

### D3. Database access sets transaction-scoped RLS context for humans and machine principals

Every application query runs through a restricted Postgres role inside a transaction that executes `SET LOCAL ROLE` and `set_config` for verified human JWT claims or verified machine participant credentials, with `prepare: false` over Supavisor transaction pooling (port `6543`) and migrations over direct port `5432`.

## Domain and effects

Terms. Workspace, Participant, Conversation, Channel, External Contact

None. Database migrations and pgTAP isolation controls land in `B02`; `B02.md` defines the executable domain block and checks.

## Consequences

Tenant isolation holds at the PostgreSQL engine layer for both human users and external machine credentials, and membership checks read one canonical table. Contributors write SQL migrations by hand instead of running `drizzle-kit generate`, and clean rebuilds run pgTAP tests across two workspaces and pooled connections.

## Alternatives considered

- Rename `Workspace` to `Space` to match `almetia` and `sumdoor`. Rejected because `Workspace` matches the Slack-like user mental model and `/w/[workspace]` routes.
- Keep separate `channel_members` and `conversation_members` tables. Rejected because duplicate membership rows create RLS divergence risks.
- Let `drizzle-kit generate` own migrations. Rejected because custom security-definer helpers, grants, triggers, and `FORCE ROW LEVEL SECURITY` policies stay safer in explicit SQL.
