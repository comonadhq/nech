# 0022. Free beta billing, declared GBP plans, SQL-enforced quotas, and Stripe ports start M8

Status: Accepted
Date: 2026-12-17
Supersedes: none
Amends: 0008, 0016, 0017, 0019, 0020
Amended by: 0023

## Context

`M7` exited with `B21`. `M8` needs billing, quotas, and a read-only state before hosted launch.
`B17` caps contacts and live Invitations under advisory lock `9170`, and a refusal answers 409 `QUOTA_EXCEEDED` (`0017 D6`).
No other dimension has a limit. Drizzle writes reach some tables with no RPC check, and no path revokes an agent.

Owner round `R28` split `M8` into `B22` to `B25`. Round `R29` chose a free beta mode with starter quotas, declared GBP prices, and a paid lifecycle.
The repo keeps 378 npm packages, so Stripe code must use `node:crypto` and the pinned egress of `0008 D3`.

## Decisions

### D1. Start each workspace in a free beta mode and declare GBP plans for paid mode

`NECH_BILLING_MODE` is `beta` or `paid`, and the default is `beta`. A beta workspace starts on plan `beta` with status `beta_active`, no card, and no trial end.
Beta limits are 25 contacts, 50 live Invitations, 1 GiB, 10 active agents, and 10,000 messages and 250,000 AI tokens for each month.

| Plan       | Price for each month          | Seats | Contacts | Invitations | Storage | Messages  | Agents | Tokens     |
| ---------- | ----------------------------- | ----- | -------- | ----------- | ------- | --------- | ------ | ---------- |
| `personal` | £19                           | 1     | 50       | 100         | 10 GiB  | 50,000    | 25     | 1,000,000  |
| `team`     | £49, £10 for each extra seat  | 5     | 250      | 500         | 100 GiB | 250,000   | 100    | 5,000,000  |
| `business` | £199, £15 for each extra seat | 20    | 1,000    | 2,000       | 1 TiB   | 1,000,000 | 500    | 25,000,000 |

A year costs 80 % of 12 months. In beta mode every plan shows "Free during beta".
Paid mode starts a 14-day `trialing` status. Then the status is `active`, `past_due` with a grace end 7 days after the first failed payment, `expired`, or `canceled`.
The Read-Only Lock holds on `expired`, on `canceled`, on `trialing` past its end, and on `past_due` past its grace end.

### D2. Enforce the Read-Only Lock and six quotas in PostgreSQL with one guard trigger

`98_billing.sql` and its byte copy, migration `20261219000100_b22_billing.sql`, add these objects:

- Role `nech_billing_writer` with the flags and the `create on schema private` window of `0020 D1`.
- Four public tables with Drizzle mirrors (`billing_subscriptions`, `usage_limits`, `usage_counters`, and `usage_storage`), `private.billing_webhook_events`, and `private.billing_retired_subscriptions`. All six have `ENABLE` and `FORCE ROW LEVEL SECURITY`.
- Each function that runs as its owner has `search_path = ''`.

`private.billing_guard_write()` is one `BEFORE` row trigger on 27 tables, so every RPC and Drizzle statement passes it. A refusal raises SQLSTATE `NB402`.
The lock refuses inserts and edits. It allows reads, revocations, cancels, blocks, leaves, read cursors, downloads, audit appends, and billing writes.

Each allowed edit has an exact column list. A revocation or a terminal status changes only the columns in `private.billing_terminal_columns`, so a name change with a revocation gets `NB402`.
A `conversations.last_sequence` change under the lock must add 1. A deferred trigger then needs a message at that sequence in the same transaction, so a bump alone gets `NB402`.
OAuth access-token inserts and the refresh that shortens the old token pass, so an MCP client keeps its reads. New authorization codes and longer expiry times get `NB402`.

| Dimension          | Count                                                   | Checked at                                        |
| ------------------ | ------------------------------------------------------- | ------------------------------------------------- |
| `contacts`         | non-revoked contacts of the inviter workspace           | `contacts` insert                                 |
| `live_invitations` | open Invitations that are not expired                   | `invitations` insert                              |
| `storage`          | `size_bytes` where `storage_deleted_at` is null         | publish preflight and `artefact_versions` insert  |
| `monthly_messages` | all 9 kinds in the UTC month of `posted_at`             | `messages` insert                                 |
| `active_agents`    | `agent` and `service` participants with no `revoked_at` | `participants` insert                             |
| `ai_tokens`        | `input_tokens + output_tokens` in the UTC month         | extraction preflight and `ai_usage_events` insert |

New work admits at the limit and gets `NB402` at the limit plus one. A replay returns before its insert, so it counts zero times.
AI extraction admits on the spend of the current UTC month and meters the actual spend. So each concurrent extraction can pass the limit by its own spend.
A follow-up message counts, but the guard never refuses it, so work can still close.

The guard never locks an operator role (`SUPERUSER` or `BYPASSRLS`). It records operator rows in `operator_messages` and `operator_ai_tokens`, not in the metered counts.
It meters worker roles but never locks them, so accepted work can finish.
The migration seeds the counters of the current UTC month from existing rows under a `SHARE` lock, so a second apply gives the same counts.
`private.reconcile_workspace_usage_counters` recounts one month from the source tables and subtracts the operator columns, as `reconcile_storage_usage_in_tx` does for bytes.

`create_workspace_for_human` provisions the billing rows in its transaction. The migration backfills old workspaces, and a deferred trigger covers a direct insert.
A plan change syncs the ceilings of `0017 D6` under lock `9170` and clamps each lower max. `set_workspace_connect_limits_in_tx` keeps the current ceilings in its upsert.

### D3. Answer every quota refusal with HTTP 402 and tRPC PAYMENT_REQUIRED

`QuotaExceeded` moves to `packages/domain/src/billing.ts` with a `QuotaRefusal` union of `dimension` and `read_only`. The old class in `packages/application/src/agent-connect.ts` goes.
`withRlsTransaction` maps `NB402` once, and `apps/api/src/errors.ts` gives `QUOTA_EXCEEDED`, HTTP 402, and `PAYMENT_REQUIRED`.
The `B17` caps also answer 402, because their ceilings now come from the plan (amends `0017 D6`). `API_ERROR_CODES` stays at 43 codes.
`@nech/cli` exits with code 5 on a 402 and removes the replay file of that write.

### D4. Accept only signed Stripe events, and apply each one once to the current Subscription

`packages/protocols/src/stripe.ts` accepts a `Stripe-Signature` only with HMAC-SHA256 and `timingSafeEqual`, in a 300 s window, with up to four `v1` secrets.
`packages/runtime/src/egress.ts` adds the origin `https://api.stripe.com` to the pinned egress (amends `0008 D3`, `0020 D5`).
`POST /webhooks/stripe` caps the body at 64 KiB, limits each IP, sends `Cache-Control: no-store`, and examines the signature before it parses the body.

The parser gives a `subscription` fact with plan, seats, and status, or a `deletion` fact with no plan and no seats.
`private.apply_billing_webhook_event_in_tx` claims the event id in the transaction of the state change, under lock `9170` and the Subscription row lock.

- A duplicate id with the same content answers 200 `duplicate`.
- An event for a retired Subscription, or for one older than the current Subscription, answers 200 `ignored` and changes nothing.
- An event for a newer Subscription replaces the current one and retires the old id.
- An older event of the current Subscription answers 200 `stale`. On a tie, the higher status rank and event id win.
- A deletion keeps the stored plan and seats and sets `canceled`.
- Each `stale` or `ignored` event appends one audit event. A transient failure answers 503 and keeps no claim.

### D5. Add four billing doors, an agent revoke door, MIT CLI billing reads, and a billing page

`billing.get` and `billing.plans` are `human` doors. `billing.checkout` and `billing.portal` are `workspace-admin` doors with secret responses.

`participants.revokeAgent` is a `workspace-admin` door over `private.revoke_agent_participant_in_tx`. It accepts only a local `agent` or `service`, and answers 404 for another workspace.
It takes the row locks in the order of `0015 D1`, then lock `9092`. It revokes the connections, credentials, secrets, OAuth codes, refresh tokens, and held wakes.
It writes one audit event, and a repeat answers `already_revoked`. The freed slot is open at commit, and an agent create waits on `9092`.

No new door is an MCP tool, and adapter sessions get 403. The five doors work under the Read-Only Lock.
Doors become 141, with 40 `workspace-admin` doors and 12 `human` doors. MCP tools stay 89, and parity cases become 147.
In beta mode, checkout answers 409 `CONFLICT`.

Under the MIT license, `@nech/cli` adds `nech billing get` and `nech billing plans`, with no dependency and its 6-file tarball (amends `0016 D5`).
`/w/[workspaceSlug]/billing` shows the Subscription status, six usage rows, and the plan cards with UI SDK primitives only.

### D6. Expire lazily on each write, sweep each minute, and keep one lock order

`private.is_workspace_writable` reads the effective status with the clock, so the lock holds before any sweep.
A worker task runs each minute. It calls `private.sweep_billing_subscriptions_in_tx` as `nech_worker` with `FOR UPDATE SKIP LOCKED`.

Billing locks follow the global order of `0019 D1` (amends `0019 D1`). The order is the webhook claim, lock `9170`, the connect limit row, the Subscription row, and the limits row.
The storage and counter rows lock at the insert of their own table. No path takes both groups, so no cycle exists.

### D7. Prove the quota rules in formal/B22BillingQuotas.tla at R4 as the first of four M8 blocks

`B22` holds billing and quotas. `B23` holds the audit views, the GDPR export, retention, correlated redaction, and residency. `B24` holds operations, and `B25` holds hosted launch.
In wave W5, `B22` retires the `B21` brief and its proof records, and keeps `formal/B21GovernanceSurface.tla` and ADR 0021.

#### Formal claim

TLC examines `TypeOK`, 34 safety invariants, and 36 reachability witnesses in every order of steps within the bounds:

- Lock: a locked workspace refuses each write that changes data, and reads, revocations, and audit appends pass.
- Expiry: a trial or a grace period expires only after its end, once, with one audit event.
- Webhooks: only the current Subscription changes the status, a retired one never comes back, and the ledger outcome matches the applied events.
- Quotas: an admit stays below the limit on a writable workspace, a refusal has a cause, and redemption consumes its Invitation.
- Agents: a revoke frees one slot once with one audit event, and the lock never refuses it.
- Ceilings: a plan change sets each ceiling to the plan cap and keeps each lower max.
- Usage: counters equal the spend and the undeleted bytes, and the roll to a new UTC month resets messages and tokens.

Assumptions: each test and its write run in one transaction, lazy expiry changes no row, and Stripe can deliver an event twice or out of order.
Bounds: 1 beta and 2 team slots, two Subscriptions, six events with one tie, and three agent ids. The model also has two concurrent extractions and one month roll.

#### Category composition

The carrier is `pure`, with ordinary composition `o` and no effects.
Arrows: `parseBillingMode`, `effectiveStatus`, `writability`, and `clampConnectLimits`.
Composites: `writability o effectiveStatus` with a fixed clock, and `clampConnectLimits o clampConnectLimits`.
Laws: left identity, right identity, and associativity, in `tests/b22-category.test.ts`, with the typed witness `tests/b22-category.test-d.ts`.

#### Implementation correspondence

- `private.is_workspace_writable` maps to `Locked`. The guard maps to `Write`, `InviteCheck`, `InviteCommit`, `Redeem`, `CreateAgent`, `Publish`, `ExportRequest`, and `PostMessage`.
- `private.apply_billing_webhook_event_in_tx` maps to `Webhook`, and `private.sweep_billing_subscriptions_in_tx` maps to `Sweep`.
- `private.revoke_agent_participant_in_tx` maps to `RevokeAgent`, and `private.sync_workspace_plan_limits` maps to `ChangePlan`.
- The publish preflight maps to `Preflight`, the extraction preflight maps to `Find`, and the token meter maps to `Record`.

#### Verification

- Model: `formal/B22BillingQuotas.tla` (SHA-256 `5e3de48d492b55aec2d70ce1088636c9804489c44f7b3dd5057a489219d9c2f4`) and `formal/B22BillingQuotas.cfg` (SHA-256 `9d605d82a113bf753126679c82cbadd8fa82d4d5a4fce4bfae4acbc623cd47eb`).
- Receipt: TLC2 2.19 gives 2,054,240 generated states, 213,524 distinct states, depth 20, and 0 states left, twice with identical counts.
- Proof matrix: `.astack/proof/b22-s1.json` with 95 negative controls, and the links matrix `.astack/b22-s1-links.json` with 21 criteria.

## Domain and effects

Terms. Workspace, Participant, Message, Invitation, External Contact, Artefact, AI Usage Event, Billing Mode, Plan, Subscription, Quota, Usage Counter, Read-Only Lock, Grace Period, Billing Webhook Event, Billing Portal

None. `B22.md` holds the domain block, and this record makes no domain claim of its own.

## Consequences

- A beta workspace has limits and needs no card. An owner sees the paid prices before paid mode starts.
- Each write path, also direct Drizzle DML, meets one SQL guard. A locked workspace keeps its reads, revocations, OAuth refresh, and billing recovery.
- A late event of a replaced Subscription cannot cancel or lock the workspace.
- A client that expected 409 for a `B17` cap now gets 402.
- An admin frees an agent slot with `participants.revokeAgent`, also on a locked workspace.

## Alternatives considered

- A guard line in each of approximately 40 RPC bodies: rejected because it copies approximately 15,000 lines and misses Drizzle DML.
- 409 for the `B17` caps and a new code for 402: rejected because one concept gets two codes.
- The `stripe` npm package: rejected because the repo adds no dependency, and egress must stay pinned.
- Event time across Subscriptions: rejected because a late deletion of a replaced Subscription then cancels the new one.
- Count active connections for the agent quota: rejected because it changes the R29 rule.
- A permanent free tier with no limits: rejected because it raises abuse and support costs.
