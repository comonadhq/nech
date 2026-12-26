---
plan: cicd-auto-deploy
tier: standard
status: active
home: repo
tracker: none
delegate: off
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: none
reviewed: 2026-12-19
terms: [Data Residency, Readiness Check, Drain, Live Scanner, Status Page, Release Smoke]
---

# Automated CI/CD deploys every verified main commit to production

Every merge to `main` currently relies on manual CLI deploys for Supabase, Fly.io, Trigger.dev, Vercel, and `@nech/cli`.
This plan adds `.github/workflows/deploy.yml` and `tooling/deploy.ts` to deploy every verified `main` commit in strict order behind the `production` GitHub environment.
`.github/workflows/check.yml` stays secret-free and read-only for pull requests.

## Goal

Goal. Deploy every verified `main` commit across Supabase, Fly.io, Trigger.dev, Vercel, and npm automatically with zero manual CLI steps.
Decision. Can GitHub Actions deploy all production targets in strict rollout order without exposing deploy secrets to pull requests or deploying unverified commits?
Done when. `bun run check`, `bun run build`, `astack check-plan --all --strict`, `astack check spec-drift`, `astack check proof`, and a live `main` deploy run pass.

## Scope

- In. `.github/workflows/deploy.yml`, `packages/sdk/cli/package.json`, `tooling/deploy.ts`, `tests/deploy.test.ts`, `tests/gates.test.ts`, `docs/runbooks/rollout-rollback.md`, `docs/plans/cicd-auto-deploy.md`, `formal/DeployPipeline.{tla,cfg}`, `.astack/{cicd-auto-deploy-s1-links,proof/cicd-auto-deploy-s1}.json`, and retirement of `.astack/proof/b04-s1.json`.
- Out. Changes to `.github/workflows/check.yml`, application runtime code, database schemas, or Milestone `M2` (`B05` and `B06`) UI refactors.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | decision | Trigger `.github/workflows/deploy.yml` on `workflow_run` after `check` succeeds on `main` plus `workflow_dispatch`, serialized with `cancel-in-progress: false`, while `.github/workflows/check.yml` stays secret-free | Triggering deploys directly on `push` without post-merge `check`, or putting secrets in `check.yml` | two-way | user R1 | plan |
| D2 | decision | Roll out in order: Supabase `db push`, Fly `nech-scanner` when `infrastructure/scanner/**` changes or forced, Fly `nech-api` with `/ready`, Trigger.dev `apps/worker` (`node-22`), Vercel `nech-app` and `nech-web`, npm `@nech/cli` on version bump, then `release-smoke.ts` and health probes | Path-filtering every core service or keeping `@nech/cli` publishes manual | two-way | user R1 | plan |
| D3 | rule | Lock GitHub `production` environment to branch `main`, mint separate single-app Fly deploy tokens (`nech-api`, `nech-scanner`), pin every action SHA and CLI version, and protect `main` with a `check` ruleset | Repo-wide deploy secrets, org-wide Fly tokens, floating action tags, or unprotected `main` | two-way | user R1 | plan |
| D4 | rule | `db-migrate` asks the connection pooler with the database password, so no release needs an access token of a person | A personal Supabase access token, which can end between two releases and then gives a false error about IPv6 | two-way | delegated | plan |

## Domain and effects

```domain
context Platform
agg  DeploySurfaceState @ tooling/deploy.ts: DeploySurfaceState
inv  CD1 DeploySurfaceState: production deploy runs only after check succeeds on main push or explicit main workflow_dispatch, never on pull requests or failed checks
inv  CD2 DeploySurfaceState: database migrations finish, or skip only on explicit main workflow_dispatch with skip_migrations, and scanner updates finish before nech-api deploys, and nech-api passes Readiness Check before worker, web apps, and CLI promote
inv  CD3 DeploySurfaceState: Live Scanner deploys only when infrastructure/scanner files change since the last successful deploy, the diff base is unavailable, or force_scanner is true, and @nech/cli publishes only when its semver is unpublished on npm
inv  CD4 DeploySurfaceState: deploy.yml pins every action to a 40-char SHA, isolates all deploy secrets inside the production environment, serializes runs with cancel-in-progress false, and keeps check.yml secret-free
cap  DeployTargets [network] @ tooling/deploy.ts: checkNpmVersionPublished(read), verifyApiReadiness(read), verifyLiveHealthAndReadiness(read)
step isAuthorizedDeployTrigger : DeployTriggerInput -> DeployTriggerAuth
step shouldDeployScanner : ScannerDeployInput -> boolean
step planProductionDeploy : DeployPlanInput -> DeployPlan
law  L1 CD1 unauthorized, non-main, pull_request, or non-success triggers disable every deploy target   check: prop cd-plan-logic
law  L2 CD2 rollout order gates API on DB and scanner, gates worker, web, and CLI on API readiness, and runs Release Smoke last   check: prop cd-workflow-security
law  L3 CD3 scanner deploys only on scanner diff or force flag, and CLI publishes only for unpublished semver versions   check: prop cd-plan-logic
law  L4 CD4 live readiness verifier rejects non-200, non-ok, or degraded service probes across API, app, and web   check: prop cd-live-verify
rung R4
```

## Sessions

### S1 Automated main-to-production CI/CD workflow, planner, tests, runbook, and R4 proof

State. now
Depends on. None.
Exit.
- Given pure `tooling/deploy.ts` planner and verifier with unit tests, W1 passes `[criterion:CD-PLAN-01]` and `[criterion:CD-VERIFY-01]`.
- Given `.github/workflows/deploy.yml` with pinned 40-char SHAs, `production` environment isolation, serialized concurrency, strict rollout order, and workflow security tests, W2 passes `[criterion:CD-WORKFLOW-01]`.
- Given updated `docs/runbooks/rollout-rollback.md`, `formal/DeployPipeline.{tla,cfg}`, `.astack/cicd-auto-deploy-s1-links.json`, `.astack/proof/cicd-auto-deploy-s1.json`, and green `bun run check`, `bun run build`, and `astack` gates, W3 passes `[criterion:CD-RUNBOOK-01]` and `[criterion:CD-PROOF-01]`.
Proof. `bun run check && bun run build && astack check proof --base main`
Baseline. `bun run check` passes 570 unit tests across 106 files with 0 automated deployment workflows and 0 `production` secrets on trunk today.

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Configure GitHub `production` environment locked to `main`, `Protect main` ruleset, non-secret variables, scoped Fly tokens, and deploy secrets, and write `docs/plans/cicd-auto-deploy.md` and `tooling/deploy.ts` | W1 | a | docs/plans/cicd-auto-deploy.md, tooling/deploy.ts, tooling/deploy.ts#isAuthorizedDeployTrigger, tooling/deploy.ts#shouldDeployDatabase, tooling/deploy.ts#shouldDeployScanner, tooling/deploy.ts#planProductionDeploy | D1, D2, D3 | `tooling/deploy.ts` passes `bun run check:static` with 0 errors | `bun run check:static` | report |
| 2 | Add `.github/workflows/deploy.yml` with pinned action SHAs, strict job dependency order, least-privilege tokens, npm provenance repository metadata, and post-deploy smoke checks, and update `docs/runbooks/rollout-rollback.md` | W2 | a | .github/workflows/deploy.yml, packages/sdk/cli/package.json, docs/runbooks/rollout-rollback.md | D1, D2, D3 | `tests/deploy.test.ts` and `tests/gates.test.ts` pass with 0 findings | `bun test tests/deploy.test.ts tests/gates.test.ts` | report |
| 3 | Add `tests/deploy.test.ts`, `formal/DeployPipeline.{tla,cfg}`, `.astack/cicd-auto-deploy-s1-links.json`, `.astack/proof/cicd-auto-deploy-s1.json`, retire `.astack/proof/b04-s1.json`, update `tests/gates.test.ts`, and verify all checks and live deploy | W3 | a | tests/deploy.test.ts, tests/gates.test.ts, formal/DeployPipeline.tla, formal/DeployPipeline.cfg, .astack/cicd-auto-deploy-s1-links.json, .astack/proof/cicd-auto-deploy-s1.json | D1, D2, D3 | All unit tests, static gates, builds, and `astack` gates pass | `bun run check && bun run build && astack check proof --base main` | report |

## Proof

- `bun run check && bun run build` passes with zero errors and zero skipped tests.
- `astack check-plan --all --strict --base main`, `astack check spec-drift .astack/cicd-auto-deploy-s1-links.json`, and `astack check proof --base main` pass.
- After merge to `main`, GitHub Actions runs `check` then `deploy` end-to-end and passes all live smoke and readiness probes.

## Premises

- Triggering `deploy.yml` on `workflow_run` for `check` (`push` to `main`, `conclusion == success`) prevents untrusted pull requests and failed `main` commits from reaching production credentials. Falsified if `tests/deploy.test.ts` or `DeployPipeline.tla` finds any unauthorized trigger path.
- Running `supabase db push` before `nech-api`, checking `/ready` on `nech-api` before `deploy-worker`, `deploy-app`, `deploy-web`, and `publish-cli`, and finishing with `release-smoke.ts` preserves zero-downtime compatibility. Falsified if any downstream job can run after an upstream failure.
- Gating `@nech/cli` npm publish on HTTP 404 from `registry.npmjs.org/%40nech%2Fcli/<version>` prevents duplicate publish failures on commits that do not bump `packages/sdk/cli/package.json`. Falsified if `publish-cli` runs on an already published version.

## Unresolved questions

None.
