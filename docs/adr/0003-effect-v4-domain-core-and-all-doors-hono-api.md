# 0003. Effect 4 runs domain logic behind an all-doors Hono API and Node 22 workers

Status: Accepted
Date: 2026-12-02
Supersedes: none
Amends: none
Amended by: 0006, 0018, 0020, 0059

## Context

Nech exposes the same domain capabilities to the Next.js web app, REST `/v1` with OpenAPI, stateless MCP `/mcp`, MCP Events webhooks, Grok webhooks, A2A, and durable Trigger.dev delivery jobs. Effect `4.x` LTS (`4.2.0`) is the current stable release with unified `Context.Service` and `effect/Schema`. Sibling repos (`almetia`, `sumdoor`, `cadae`) prove one Hono-on-Bun app projecting `.meta({ rest, mcp, scope })` tRPC procedures with `parity:doors`, and Trigger.dev v4 on `runtime: "node-22"` with IDs-only payloads while avoiding Bun `1.4` `node:http2` worker regressions (`oven-sh/bun#39796`).

## Decisions

### D1. Effect 4 LTS owns domain and runtime packages and never enters client apps

`packages/domain`, `packages/application`, and `packages/runtime` pin Effect `4.x` LTS (`4.2.0`), model domain errors as tagged unions, and validate domain contracts with `effect/Schema`. Client apps (`apps/web`, `apps/marketing`, `packages/ui`) never import `effect`.

> Note 2026-12-06: Client app directories use `apps/app` (`@nech/app`) for the web portal and `apps/web` (`@nech/web`) for the marketing website. D1 still applies to both.

### D2. One Hono API projects all capability doors and hosts dedicated protocol routes

`apps/api` runs on Hono and Bun `1.4.x`, verifies Supabase ES256 JWKS with `jose` or scoped machine credentials, and projects tRPC procedures carrying `.meta({ rest, mcp, scope })` to REST `/v1`, OpenAPI, and stateless `/mcp`, verified by `parity:doors`. Dedicated Hono routes handle MCP Events webhooks, provider webhooks (`/webhooks/{connectionId}`), and `/a2a`, calling the same Effect application services.

> Note 2026-12-06: `GET /v1/me/workspaces` runs as an explicit pre-tenant human-JWT bootstrap route beside `/health` and `/openapi.json` so browsers can discover Workspace slugs before sending `x-nech-workspace-id`. All tenant-scoped capabilities stay on the projected tRPC router. D2 still applies.
>
> Note 2026-12-07: Human workspace-admin doors (`access: "workspace-admin"`, such as connection, credential, and signing-secret management in `B08`) project to tRPC, REST `/v1`, and OpenAPI (`x-nech-access: workspace-admin`) while staying excluded from stateless `/mcp` (`tools/list` and `doorsByToolName`) so one-time credentials never enter LLM tool context. D2 still applies.

### D3. Trigger.dev v4 runs durable jobs on Node 22 with IDs-only payloads

`apps/worker` runs Trigger.dev v4 (`@trigger.dev/sdk` `4.9.1`) with `runtime: "node-22"` and invokes the same Effect application services through its own composition root. Job payloads carry entity identifiers only, never secrets or raw personal context.

### D4. Operations own one UnitOfWork over process-scoped Layers and ContractBridge emits Effect-free contracts

Hono and Trigger.dev each build one process-scoped Effect Layer, and each invocation supplies an opaque verified `Principal` (`human`, `machine`, `external-contact`, or task-scoped `worker`). Application operations own one `UnitOfWork` transaction binding `workspace_id` with `SET LOCAL ROLE` and committing Message, Inbox, Outbox, and Audit Event rows together. One `effect/Schema` pair per capability adapts input and output through `ContractBridge` (`Schema.toStandardSchemaV1`, `Schema.toCodecJson`, `Schema.toJsonSchemaDocument`) and generates standalone Effect-free TypeScript DTOs in `packages/contracts`.

## Domain and effects

Terms. Participant, Connection, Message, Delivery, Request

None. Executable Effect service ports, `parity:doors`, and boundary import controls landed in `B03` (`PR #3`); `packages/runtime/tests/runtime.test.ts`, `tooling/parity-doors.ts`, and `tooling/check-imports.ts` enforce D1 through D4.

## Consequences

Greenfield Nech starts on Effect 4 LTS without a future v3-to-v4 migration, rollback and replay invariants stay local to the persistence seam, capability parity across UI, REST, and MCP stays mechanically verified, and durable delivery workers avoid Bun HTTP/2 regressions. `B03` must verify Effect 4 JSON Schema draft 2020-12 interop with tRPC v11, OpenAPI, and MCP tool definitions.

## Alternatives considered

- Pin Effect `3.21.2` to match `almetia` and `meulyn`. Rejected because it forces a breaking v3-to-v4 rewrite across every domain service later.
- Hand-wire separate Hono REST routes and MCP handlers without tRPC projection. Rejected because separate registries drift in schemas, auth scopes, and error mapping.
- Open one request-owned transaction at ingress middleware across all routes. Rejected because every HTTP route, tRPC batch, dedicated webhook, and worker entry would have to manage transaction lifetimes.
- Run Trigger.dev v4 on `runtime: "bun-1.4"` immediately. Rejected because Bun `1.4` has open `node:http2` regressions in worker environments.
