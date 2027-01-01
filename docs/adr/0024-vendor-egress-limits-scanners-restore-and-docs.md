# 0024. Vendor egress, shared limits, live scanners, restore, Fly routing, and the docs site continue M8

Status: Accepted
Date: 2026-12-17
Supersedes: none
Amends: 0004, 0008, 0010, 0012, 0018, 0023
Amended by: 0025, 0034, 0046, 0061

## Context

`B23` added audit reads, redaction, retention, export, and deletion. `B24` must make operations safe before `B25` sets up hosted accounts.

The API runs on one Fly.io machine, and 6 rate limiters keep counts in process memory. `/oauth/token`, `/oauth/revoke`, two invite routes, and three provider webhooks have no limit.
`/health` is the only probe. The API uses the offline AI model, and the worker uses only the local scanner.
An MCP session id is a bare UUID in one process, so a second machine answers 404.

In round `R31`, the owner chose these options:

- vendor SDKs behind the pinned egress
- Upstash limits with a local fallback
- a live AV adapter after the local pre-screen
- the docs site in `apps/web`
- a restore drill with no migration
- session routing on Fly.io

## Decisions

### D1. Send each vendor SDK call through the pinned egress

The repo installs `ai@7.0.187`, `@sentry/node@10.78.2`, and `@upstash/redis@1.41.1`. The lock grows from 378 to 403 resolved packages, and each new license is MIT or Apache-2.0.
`@sentry/node@11` pulls `sentry@0.50.0` under `FSL-1.1-Apache-2.0`, which `0001 D2` refuses, so a test pins the 10.x line.

`packages/runtime/src/egress.ts` adds `createEgressFetch` (amends `0008 D3`). Its type is `typeof globalThis.fetch`, so it takes a `Request`, and its `preconnect` opens no socket.
It accepts only the origins of its allow-list. It reads each body with a cap and follows both abort signals.
The allowed origin of AI Gateway is `https://ai-gateway.vercel.sh`, and the SDK base URL is `https://ai-gateway.vercel.sh/v4/ai`.

Each call resolves DNS once, pins the IP, refuses redirects, caps the body, and maps a failure to a rejected promise.
`createGateway({ fetch })`, `new Redis(requester)`, the Sentry transport, the OTLP exporter, and `HttpMalwareScanner` each take this function. `tooling/check-imports.ts` keeps its one egress module.

### D2. Limit public routes with a shared fixed window and a bounded local fallback

`SharedRateLimitPort.hit(key, budget, now)` charges one request and answers `allowed` or a retry delay in seconds. `peek` answers with no charge, for the adapter flow that charges after the outcome.
The Upstash adapter runs one Lua script with `INCR` and `PEXPIRE` for each hit, so two machines share one count. A hit that times out can still count at Redis.

When Redis is not configured, slow past 250 ms, or down, the port uses a local limiter. That limiter keeps at most 4096 keys and evicts the oldest key. An outage never answers 503.

The port replaces the limiters of `POST /v1/me/workspaces`, `/oauth/register`, Connect, `/a2a`, the adapter webhooks, and `/webhooks/stripe`, and keeps their budgets (amends `0010 D2`).
It adds limits to `/oauth/token`, `/oauth/revoke`, `/v1/invites/preview`, `/v1/invites/redeem`, and the three provider webhook routes.
Each refusal answers 429 with `Retry-After` and keeps the body of its route:

- API JSON with `RATE_LIMITED`
- an OAuth error
- a JSON-RPC error
- an empty body for the adapter webhooks

`private.contact_rate_limits` and `private.policy_buckets` do not change.

### D3. Scan uploads with a live scanner after the local pre-screen

`LocalMalwareScannerLive` runs first and quarantines EICAR, executables, and MIME spoofs with no network call (amends `0012 D2`).
Then `HttpMalwareScanner` sends the bytes over HTTPS to `NECH_AV_SCANNER_URL` and maps the answer:

- When the vendor finds no malware, the result is `clean`. When it finds malware, the result is `quarantined`.
- A 429, a 5xx, or a timeout gives `retry`, which uses the 5-attempt backoff of `0012 D2`.
- A 4xx or a malformed body gives `scan_failed`.

In production, `scan-artefact-version` refuses to start with no scanner URL. The flag `NECH_AV_LOCAL_ONLY=1` allows a local-only scan only outside production.
The caps of the scan task and the scan sweep go from 60 s to 360 s. A remote scan takes a lease of 300 s, so the scan of a 100 MiB ZIP ends inside one lease.
Two sweeps can overlap, and the leases keep them apart.

The machine of the scanner has 2 GB, and one virus list needs 1 GB (added on 2026-12-25).

- ClamAV loads a new list in place of the old one. A scan of that time waits, and `/health` answers `503` for less than 1 minute.
- The start script watches ClamAV and the HTTP server. When one of them ends, the script ends with a failure, and Fly starts the machine again.
- An image without the main list or the daily list does not build. Without this rule, ClamAV starts with a small part of the signatures and calls an old virus clean.
- The end of each release asks the scanner. A scanner that stays down makes the release red.

### D4. Call AI Gateway behind a circuit breaker that records provider_error

`VercelGatewayAiModel` calls `generateText` with `Output` through `createGateway`. It is the `AiModel` of `InternalAiLive` when `AI_GATEWAY_API_KEY` is set.
The pure `nextBreakerState` opens the breaker after 5 failures in a row. After 30 s, one call is the probe, and its result closes or opens the breaker.

Each call during the open or half-open state fails with `AiModelFailure` `provider_error` and no provider call. A probe that the timeout interrupts counts as a failure.
`InternalAiPort` keeps its error channel `never`. The row of `ai_usage_events` records `provider_error`, so the SQL CHECK stays.
Production with no key refuses to start, unless `NECH_AI_OFFLINE=1` keeps the offline model.

### D5. Reconcile a restored database and Storage with a dry run first

`tooling/restore-drill.ts` reads a snapshot and runs the pure `planRestoreReconcile`. A dry run uses a read-only transaction and a store with no write method.
`--apply` makes these changes through the existing worker functions:

- A due `pending` or `scanning` version with no blob ends as `scan_failed`, with the verdict `RESTORE_BLOB_MISSING`. A row that is not due, or that has a live lease, waits for the next run.
- The existing claims reclaim each expired scan lease and each expired handoff export lease, one row at a time. A live lease stays.
- The drill reports an expired delivery lease as deferred, because only `claim_delivery_in_tx` reclaims it, and `sweep-deliveries` runs that claim every minute.
- `claim_workspace_export_in_tx` has no workspace parameter. So only an apply with no `--workspace` claims a workspace export, and a scoped apply reports it as deferred.
- `reconcileStorageUsage` and `reconcileUsageCounters` run only for a counter that differs.
- An orphan blob goes only when its age is at least the grace of 24 hours.

A `clean` version with no blob stays, because the guard trigger freezes terminal artefact rows. A `ready` export with no blob stays, because no function moves it to `failed`, and it expires within 7 days.
The drill reports these rows and exits 3.
After one `--apply`, the next `--apply` finds no fix and writes nothing. A deferred row is not a fix.

### D6. Route each MCP session to its machine with a signed id and Fly-Replay

With `FLY_MACHINE_ID` set, a session id is `v1.<keyId>.<machineId>.<uuid>.<mac>`. The MAC is HMAC-SHA256 over the version, the key id, the machine, and the UUID (amends `0018 D4`).
The key comes from the named key of `NECH_SECRET_KEYS` through HKDF with the info `nech-mcp-session-v1`, so a key rotation keeps live sessions.

The API examines the MAC before it reads the machine id. A bad MAC answers 404.
A valid id of another machine gets an empty answer with `Fly-Replay: instance=<machineId>`. The owner machine runs the request.
A request that carries `Fly-Replay-Src` never replays again. With `FLY_MACHINE_ID` unset, the id stays a UUID.

The `Dockerfile` holds no secret and builds `apps/api`. The file `infrastructure/fly/fly.toml` sets `primary_region = "lhr"` and `kill_timeout = 30`, and its probes call `/health` and `/ready` (amends `0004 D2`).
Before a release changes a machine, Fly runs `check-first-picture.ts` in a temporary machine of the new image. When this image cannot draw a picture there, the release stops, and the present machines go on.
The strategy is `rolling`, because it keeps the IDs of the machines, and each session ID names one. The strategies `canary` and `bluegreen` replace or add machines with new IDs. A session of a machine that is gone gets an error of the proxy and not the 404 that starts a new session.
`pgvector` stays out of Release 1, and `0015 D4` keeps weighted FTS.

### D7. Answer readiness without secrets and log through one redacted logger

`GET /health` answers 200 with `{ ok: true }`. `GET /ready` answers `{ ok, checks: { db, realtime, storage, pictures, draining } }` with 200 or 503. Both send `Cache-Control: no-store`.
`SIGTERM` or `SIGINT` sets `draining`. New requests then get 503 with `Retry-After: 1`, and the process stops after the in-flight requests end or 10 s pass.
`apps/app` and `apps/web` add `/api/health` and `/api/ready`.

`@nech/observability` has no Effect dependency. It holds the JSON logger, the `X-Request-Id` and `traceparent` context, metric counters, the Sentry wrapper, and the OTLP/HTTP JSON exporter.
Each part takes an injected transport and the redaction of `packages/runtime/src/redaction.ts`, which adds patterns for the new vendor keys.
The worker logs through the same logger, and `trigger.config.ts` adds `onFailure`.

`residency.ts` also examines `AI_GATEWAY_URL`, `NECH_AV_SCANNER_URL`, `UPSTASH_REDIS_REST_URL`, `OTEL_EXPORTER_OTLP_ENDPOINT`, and `SENTRY_DSN` (amends `0023 D6`).
It reads the host of a DSN, and the report never holds the DSN key.

### D8. Serve the public site, the docs, and the status page from apps/web

`apps/web` (`@nech/web`) uses Next.js `16.5.0`, React `19.3.1`, Tailwind v4, and `@nech/ui` on port 3702, with no new UI dependency.
It serves `/`, `/docs`, `/docs/api`, `/docs/mcp`, `/docs/cli`, `/docs/quickstarts`, `/docs/security`, and `/status`.

`tooling/generate-docs-reference.ts` writes the OpenAPI document, the MCP tools, and the CLI operations into one generated file. A test makes sure that the file is fresh.
`/status` reads `/ready` of each configured origin and shows only the flags.
`check-imports --require-web-build` covers both web apps. The gate of the UI SDK scans `apps/web/src`. Playwright with axe-core examines each page for WCAG 2 A and AA.

### D9. Prove the rules in formal/B24OperationsResilience.tla at R4 as block 3 of 4 of M8

`B24` changes no SQL schema. The pins stay at 68 tables, 23 roles, 19 owners, 151 doors, 89 MCP tools, 43 error codes, and `plan(858)`.
Five runbooks go under `docs/runbooks/`, and `tooling/release-smoke.ts` runs the Release 1 round trip locally or with `--target <url>`.
A temp database helper terminates only client backends and drops with `force`, and `b08-connections.test.ts` replays all 19 migrations.
In wave W5, `B24` retires the `B23` brief and its proof records, and keeps `formal/B23ComplianceRetention.tla` and ADR 0023.

#### Formal claim

TLC examines `TypeOK`, 61 safety invariants, and 43 reachability witnesses in every step order within the bounds:

- Readiness: 200 only when each check is up and no drain runs. A request below capacity starts when no drain runs, and a drain starts no new request.
- Drain: each completion step finishes exactly one request. The process exits when each accepted request is complete or at the drain deadline.
- AI: the breaker opens only after the threshold of failures in a row, never calls the provider while open, and runs one probe at a time. Each fallback records `provider_error`.
- AV: EICAR never leaves the process, a remote `clean` needs a clean file, each vendor answer maps as stated, and production needs a scanner.
- Limits: a window admits at most its budget while Redis is up. An outage or a slow call never answers 503, and the fallback stays inside its own budget.
- Restore: a dry run writes nothing, a terminal row never changes, and only a due row with no blob fails. A referenced or young blob stays, and a second apply plans zero fixes.
- Restore: after an apply, no orphan at or past the grace age stays. The drill never writes a delivery lease, and a scoped apply never claims a workspace export. Each run reports its orphans and each deferred item by kind.
- Fly routing: a bad MAC never runs, also on a replayed hop. A replay needs Fly routing and names the owner, and a valid session never answers 404 when routing is on.
- Fly routing: the queued replay reaches the named owner with its token, and the owner runs a valid replayed session that it holds.

Assumptions: each step is atomic, and the clock only moves forward.
Bounds: three checks, two callers, threshold 2, cooldown 2, two machines, budget 2, three versions, six blobs, and three session tokens. The model does not include eviction of the local limiter.

#### Category composition

The carrier is `pure`, with ordinary composition `o` and no effects.
Arrows: `planRestoreReconcile`, `settleSnapshot`, and `replayBreaker`.
Composites: `settleSnapshot o settleSnapshot`, `planRestoreReconcile o settleSnapshot`, and `replayBreaker o replayBreaker`.
Laws: left identity, right identity, and associativity, in `tests/b24-category.test.ts`, with the typed witness `tests/b24-category.test-d.ts`.

#### Implementation correspondence

- `apps/api/src/readiness.ts` maps to `Probe`, `Health`, `Begin`, `Finish`, `Sigterm`, and `DrainLate`. The shutdown of `main.ts` maps to `Exit`.
- `nextBreakerState` maps to `CallClosed`, `CallOpen`, `CallBusy`, and `ProbeDone`.
- `packages/runtime/src/av-scanner.ts` maps to `Boot`, `Prescreen`, `ScanLocal`, and `ScanRemote`. `isArtefactVersionDownloadable` maps to `Download`.
- `packages/runtime/src/rate-limit.ts` maps to `HitShared`, `HitLocal`, `HitSlow`, and `RedisFlip`. `decideRateWindow` maps to `Window`.
- `planRestoreReconcile` and `applyRestorePlan` map to `Run`.
- `apps/api/src/mcp-session-id.ts` maps to `Request`, `Inject`, and `Arrive`.

#### Verification

- Model: `formal/B24OperationsResilience.tla` (SHA-256 `a7fc1b503cec7addb803b75655cb851417c4951e74d078568dbf8a5077df3826`) and `formal/B24OperationsResilience.cfg` (SHA-256 `c1f16b84ab2980eff9fcc95f5635a71cef211ccc41b54b0f9ef5d7ee8ccc8b03`).
- Receipt: TLC2 2.19 gives 130,067 generated states, 28,315 distinct states, depth 14, and 0 states left, twice with identical counts.
- Proof matrix: `.astack/proof/b24-s1.json` with 114 negative controls, and the links matrix `.astack/b24-s1-links.json` with 28 criteria.

## Domain and effects

Terms. Workspace, Artefact, AI Usage Event, Workspace Export, Data Residency, Readiness Check, Drain, Circuit Breaker, Shared Rate Limit, Fallback Limiter, Live Scanner, Restore Drill, Orphan Blob, Session Affinity, Status Page, Release Smoke

None. `B24.md` holds the domain block, and this record makes no domain claim of its own.

## Consequences

- More than one machine of the API serves `/mcp`, and each public limit holds across machines.
- A Redis outage relaxes limits to the local budget of each machine, but never stops the API.
- Production refuses to start without a scanner. An outage of the vendor puts scans back in the queue and never gives `clean`.
- An AI outage falls back to deterministic output, and each fallback shows in `ai_usage_events`.
- After a restore, an operator sees each fix before an apply, and terminal rows with missing blobs need the runbook.

## Alternatives considered

- Direct HTTPS calls with no vendor SDK: rejected by the owner in `R31` for SDK coverage of AI Gateway, Sentry, and Upstash.
- Rate limits in PostgreSQL: rejected because flood traffic then loads the database.
- A 503 during a Redis outage: rejected because a Redis blip then stops the API.
- Automatic reconciliation at worker start: rejected because it can delete blobs during an active restore.
- One Fly.io machine for `/mcp`: rejected because it caps the API at one machine.
