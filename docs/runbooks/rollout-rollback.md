# Release rollout and rollback

## When

Use this procedure for automated `main` releases through `.github/workflows/deploy.yml`, manual dispatch releases, or rollbacks to the previous release.

## Steps

1. Merge verified pull requests into `main` after `.github/workflows/check.yml` passes (`static`, `test`, `rls`, `web-e2e`, `secret-scan`, `check`). The job `web-e2e` has five parts that run at the same time: `app-1`, `app-2`, `app-3`, `website-1` and `website-2`. `check` needs all five. The `Protect main` ruleset enforces the `check` status and blocks force pushes.
   - The owner gave agents a standing permission to merge on 2026-12-24. The key is `merge.authority` in `.astack/profile.json`. The merge guard still refuses a PR with a check that is not green or an open review thread.
   - A merge with `--admin` always needs the words of the owner.
   - To stop this permission, set `merge.authority` to `turn` in a new PR. Until that PR is on `main`, the permission stays active.
2. GitHub Actions automatically triggers `.github/workflows/deploy.yml` through `workflow_run` when `check` succeeds on a `main` push. All deploy credentials live inside the GitHub `production` environment locked to branch `main`.
3. `deploy.yml` serializes runs with `concurrency: deploy-production` (`cancel-in-progress: false`) and rolls out one verified SHA in order:
   - `prepare` resolves the last successful `deploy.yml` run SHA on `main` and runs `bun tooling/deploy.ts plan` to check trigger authorization, `infrastructure/scanner/**` diffs, and unpublished `@nech/cli` semver versions.
   - `db-migrate` runs `supabase db push` against the session pooler of the project. The address has three parts: the variables `SUPABASE_POOLER_HOST` and `SUPABASE_PROJECT_REF`, and the secret `SUPABASE_DB_PASSWORD`. It needs no access token of a person. Supabase shows the host below `Connect` in the project, as `Session pooler`. Change the variable when the project moves to a different pooler.
   - `deploy-scanner` deploys `nech-scanner` (`infrastructure/scanner/fly.toml`) when `infrastructure/scanner/**` changed since the last successful deploy, when no prior deploy SHA exists, or when `force_scanner` is true.
   - `deploy-api` deploys `nech-api` (`infrastructure/fly/fly.toml`, two `lhr` machines with 30-second `kill_timeout` and 10-second `NECH_DRAIN_SECONDS`) and runs `bun tooling/deploy.ts verify-api`.
     First, a temporary machine draws one picture with the new image. When this fails, the job is red with the reason in its log, and no machine changed.
   - `deploy-worker` deploys `apps/worker` (`node-22`) to Trigger.dev prod.
   - `deploy-app` and `deploy-web` deploy `comonad/nech-app` and `comonad/nech-web` to Vercel `lhr1` in parallel.
   - `publish-cli` builds, runs `bun run test:pack`, and runs `npm publish --provenance --access public` in `packages/sdk/cli` only when the package version is not yet on npm.
   - `smoke` runs `bun tooling/release-smoke.ts --target https://api.nech.ai --docs https://nech.ai` and `bun tooling/deploy.ts verify`. The second command also asks the scanner for 4 minutes at most, and `smoke` is red when it stays down. The first command also reads `/terms.md`, and `/terms` as Markdown and as HTML.
   - `announce-pages` runs `bun tooling/index-now.ts` after a green `smoke`. It tells IndexNow which public pages have new words. A red `announce-pages` does not fail the release.
4. To trigger a manual release on `main`, run `workflow_dispatch` on `deploy.yml` with `force_scanner`, `skip_migrations`, or `publish_cli` inputs as needed. Set `publish_cli` to `false` if an npm outage blocks the registry lookup. Set `force_scanner` to `true` to redeploy `nech-scanner`.
5. If a release fails, restore the previous Fly image with `fly deploy -a nech-api -c infrastructure/fly/fly.toml --skip-release-command --image <previous-image>` and revert `nech-scanner` if it changed.
6. Restore each affected Vercel deployment with `vercel rollback <previous-deployment-url>` in `comonad/nech-app` or `comonad/nech-web`. In `apps/worker`, promote the previous Trigger.dev version with `npx trigger.dev@4.9.1 promote <previous-version> --env prod`.
7. End each Vercel rollback when the release with the fix is deployed. A rollback turns off the [automatic assignment of the production domains](https://vercel.com/docs/instant-rollback), so a new deployment does not go live until you do this:
   - Take the address of the new deployment from the job `deploy-app` or `deploy-web` of the newest `deploy` run.
   - Run `vercel promote <new-deployment-url>` in the same project. This also turns the automatic assignment on again.
   - Run the job `smoke` of that run again. `announce-pages` then runs again too, so search engines read the new pages. Before this step, `smoke` read the website of the rollback, so its result says nothing about the new one. Search engines that followed an earlier announcement also read the old pages.
8. Keep additive database migrations in place unless a separate forward-fix migration is approved.

A website from before the Markdown copies has no `/terms.md`. While a rollback keeps such a website live, `smoke` is red for each release. This includes a release that changes only the API or the app.

### Known types of parameters

The API remembers the types of the parameters of each database statement. [ADR 0057](../adr/0057-the-api-remembers-the-parameter-types-that-postgresql-gave.md) gives the rules.
Use this switch when one of these things happens after a release:

- Statements fail with `42883`, `42804` or `22P02`.
- A value in the database is not the value that a person sent.

1. Start the workflow `known-parameter-types` on `main` with the choice `off`. Use the page Actions on GitHub, or this command:
   - `gh workflow run known-parameter-types.yml --ref main -f list=off`
   - It needs no sign-in to Fly. It sets the word, restarts the two machines one after the other with the present image, and builds nothing.
   - A green run means that both machines are healthy and that `/health` and `/ready` answer.
2. Do a check of the failed action. Each read now takes longer, as before ADR 0057. A person sees no other difference.
3. When the fault stays, the list is not its cause. Go on with the rollback steps above.
4. When the repair is live, start the same workflow with the choice `on`.

The workflow and the deploy never run at the same time, so the switch waits for a running deploy. A deploy can take 20 minutes or more.
Merge nothing while the switch waits. GitHub can cancel a waiting run when a new deploy arrives. If that happens, start the workflow again.

The second way needs a sign-in to Fly, and it does not wait for a deploy:

- Run `fly secrets set NECH_KNOWN_PARAMETER_TYPES=off -a nech-api`. Use `on` to go back.
- Read the log of each machine with `fly logs -a nech-api`. After the restart, the line `Parameter types of database statements` has `"enabled":false`.

The same line comes each hour, and `known`, `new` and `forgotten` count from the start of the process:

- `known` is much larger than `new` after some minutes of normal use. If it is not, the list does not work.
- `forgotten` grows with each failed statement. If it grows fast after a release, look for the errors above.

A migration that changes the type of a present column, parameter or result fails in the job `rls`. The message names the column or the function. ADR 0057 D2 gives the three ways out.

A migration that removes a name goes live before a PR adds this name again. Before you merge such a PR:

1. Find the migration that removes the name.
2. Make sure that the `deploy` run of its commit is green, with the jobs `db-migrate` and `deploy-api`.
3. Merge the PR only then. Two merges can go out in one deploy, and the gate does not see that.

### Public pages in two formats

Each Public Page of `nech.ai` gives HTML to a browser and Markdown to a client that asks for it. [ADR 0046](../adr/0046-one-record-for-each-public-page.md) gives the rules.

To see that both formats work on the live site:

1. Run `bun tooling/page-formats.ts https://nech.ai`. It reads pages and missing addresses in both formats.
2. Look at the last lines. The command ends with exit code `0` when each answer has the expected status and format. Otherwise it lists each problem and ends with exit code `1`.
3. Ignore the line about HTML answers that do not name `Accept` in `Vary` while Vercel is the only cache. Vercel removes the name, and its own cache keeps the formats apart. When a different cache is in front of the site, this line is a warning.

When a browser gets Markdown at a page address, or a client that asks for Markdown gets HTML there, a cache mixes the formats:

1. Restore the previous web deployment with `vercel rollback <previous-deployment-url>` in `comonad/nech-web`, if that deployment did not have the fault.
2. Otherwise make a new PR that changes `apps/web/src/proxy.ts`:
   - Remove the lines that answer with `copyOf`, and the entry of `config.matcher` with `has`.
   - Keep the other lines and entries. They answer 404 for the internal addresses, such as `/md/home`. Without them, a browser gets Markdown there and `web-e2e` is red.
   - In the same PR, remove each check that sends `Accept: text/markdown`. These checks are in `tooling/page-formats.ts`, `tooling/release-smoke.ts`, `tests/page-formats.test.ts`, `tests/b24-release-smoke.test.ts`, `apps/web/tests/markdown-delivery.test.ts` and `apps/web/e2e/page-formats.spec.ts`. If a check stays in one of the tests, `check` is red. If it stays in `tooling/release-smoke.ts`, the release fails.
3. After the deploy, open `https://nech.ai/terms` in a browser and `https://nech.ai/terms.md` in a client. Each page address now gives only HTML. The `.md` addresses stay, because they are rewrites in `apps/web/next.config.ts`.

To announce the changed pages to search engines again:

1. Open the `deploy` run and read the output of the job `announce-pages`. It lists each address that it sent, or the reason why it sent nothing.
2. When the job is red, get its number with `gh run view <run-id> --json jobs --jq '.jobs[] | {name, databaseId}'`.
3. When that run is the newest deploy, run the job again with `gh run rerun --job <databaseId>`. It sends the same addresses. If you do nothing, the next deploy sends them.
4. When a newer deploy exists, do not run the old job again. It counts as the newest announcement, so the next deploy compares with the wrong list. Look at the job `announce-pages` of the newest deploy:
   - When it is green, do nothing. It already sent the addresses.
   - When it is red, run that job again.
   - When it did not run, correct the red `smoke` first. The next green `announce-pages` sends the addresses.
5. Do not run a complete `deploy` run again when 30 newer runs exist. `announce-pages` reads only the 30 newest successful runs, so the next deploy does not see the old run. Then a page can keep its old words in the search engines. Use the rollback steps above.

## Verify

Examine the GitHub Actions `deploy` run summary and confirm `smoke` passed on the target commit SHA.
Confirm `bun tooling/release-smoke.ts --target https://api.nech.ai --docs https://nech.ai` and `bun tooling/deploy.ts verify --api https://api.nech.ai --app https://app.nech.ai --web https://nech.ai --scanner https://nech-scanner.fly.dev` return exit code `0`.

For a local round trip, set `NECH_TOKEN` to a local human access token and run `bun tooling/release-smoke.ts` after starting the local API and export workers.
