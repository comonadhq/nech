# Release rollout and rollback

## When

Use this procedure to deploy B24 or to recover the previous release.

## Steps

1. Run `bun test packages/db/tests/b24-rollout.test.ts` against the local stack. It applies 19 additive migrations and compares the catalogs.
2. Save the current Fly configuration and image reference. Record the current Vercel deployment URL for each web project.
3. Examine `infrastructure/fly/fly.toml`. The 30-second `kill_timeout` gives the API its 10-second drain (`NECH_DRAIN_SECONDS`) plus time to close connections.
4. Start two Fly machines in `lhr`. Deploy the API from the repository root with `fly deploy -a <app> -c infrastructure/fly/fly.toml`.
5. Examine `/ready` on the new machines. Promote the web deployment in `lhr1` when the API returns HTTP 200.
6. Run `bun tooling/release-smoke.ts --target <https-api-origin> --docs <https-docs-origin>`. The public probe tests the Connect rate limit from your IP address.
7. If the release fails, deploy the recorded Fly image with `fly deploy -a <app> -c <previous-fly-config> --image <previous-image>`.
8. Restore each affected Vercel deployment with `vercel rollback <previous-deployment-url>` in its linked project.
9. Keep the B23 database schema. There are no new migrations in B24. A rollback to B23 needs no down migration.

## Verify

Examine the active Fly image and Vercel deployment against the recorded versions.
Examine the probes that the restored release supports.
For B24, require a successful public smoke run. For B23, require HTTP 200 from `/health`.

For the local round trip, set `NECH_TOKEN` to a local human access token.
Run `bun tooling/release-smoke.ts` after you start the local API and export workers.
The run creates a workspace for the drill.
