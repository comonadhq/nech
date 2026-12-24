# Release rollout and rollback

## When

Use this procedure for automated `main` releases through `.github/workflows/deploy.yml`, manual dispatch releases, or rollbacks to the previous release.

## Steps

1. Merge verified pull requests into `main` after `.github/workflows/check.yml` passes (`static`, `test`, `rls`, `web-e2e`, `secret-scan`, `check`). The job `web-e2e` has three parts that run at the same time: `app-1`, `app-2` and `website`. `check` needs all three. The `Protect main` ruleset enforces the `check` status and blocks force pushes.
   - The owner gave agents a standing permission to merge on 2026-12-24. The key is `merge.authority` in `.astack/profile.json`. The merge guard still refuses a PR with a check that is not green or an open review thread.
   - A merge with `--admin` always needs the words of the owner.
   - To stop this permission, set `merge.authority` to `turn` in a new PR. Until that PR is on `main`, the permission stays active.
2. GitHub Actions automatically triggers `.github/workflows/deploy.yml` through `workflow_run` when `check` succeeds on a `main` push. All deploy credentials live inside the GitHub `production` environment locked to branch `main`.
3. `deploy.yml` serializes runs with `concurrency: deploy-production` (`cancel-in-progress: false`) and rolls out one verified SHA in order:
   - `prepare` resolves the last successful `deploy.yml` run SHA on `main` and runs `bun tooling/deploy.ts plan` to check trigger authorization, `infrastructure/scanner/**` diffs, and unpublished `@nech/cli` semver versions.
   - `db-migrate` runs `supabase db push --workdir packages/supabase --remote "$SUPABASE_PROJECT_REF" --password "$SUPABASE_DB_PASSWORD" --yes`.
   - `deploy-scanner` deploys `nech-scanner` (`infrastructure/scanner/fly.toml`) when `infrastructure/scanner/**` changed since the last successful deploy, when no prior deploy SHA exists, or when `force_scanner` is true.
   - `deploy-api` deploys `nech-api` (`infrastructure/fly/fly.toml`, two `lhr` machines with 30-second `kill_timeout` and 10-second `NECH_DRAIN_SECONDS`) and runs `bun tooling/deploy.ts verify-api`.
   - `deploy-worker` deploys `apps/worker` (`node-22`) to Trigger.dev prod.
   - `deploy-app` and `deploy-web` deploy `comonad/nech-app` and `comonad/nech-web` to Vercel `lhr1` in parallel.
   - `publish-cli` builds, runs `bun run test:pack`, and runs `npm publish --provenance --access public` in `packages/sdk/cli` only when the package version is not yet on npm.
   - `smoke` runs `bun tooling/release-smoke.ts --target https://api.nech.ai --docs https://nech.ai` and `bun tooling/deploy.ts verify`.
4. To trigger a manual release on `main`, run `workflow_dispatch` on `deploy.yml` with `force_scanner`, `skip_migrations`, or `publish_cli` inputs as needed. Set `publish_cli` to `false` if an npm outage blocks the registry lookup. Set `force_scanner` to `true` to redeploy `nech-scanner`.
5. If a release fails, restore the previous Fly image with `fly deploy -a nech-api -c infrastructure/fly/fly.toml --image <previous-image>` and revert `nech-scanner` if it changed.
6. Restore each affected Vercel deployment with `vercel rollback <previous-deployment-url>` in `comonad/nech-app` or `comonad/nech-web`. In `apps/worker`, promote the previous Trigger.dev version with `npx trigger.dev@4.9.1 promote <previous-version> --env prod`.
7. Keep additive database migrations in place unless a separate forward-fix migration is approved.

## Verify

Examine the GitHub Actions `deploy` run summary and confirm `smoke` passed on the target commit SHA.
Confirm `bun tooling/release-smoke.ts --target https://api.nech.ai --docs https://nech.ai` and `bun tooling/deploy.ts verify --api https://api.nech.ai --app https://app.nech.ai --web https://nech.ai` return exit code `0`.

For a local round trip, set `NECH_TOKEN` to a local human access token and run `bun tooling/release-smoke.ts` after starting the local API and export workers.
