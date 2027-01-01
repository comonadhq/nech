# Backup and restore

## When

Use this drill after you restore the database and object storage to the recovery environment.

## Steps

1. Make sure that the database and storage settings point to the restored copies.
2. Run `bun run schema:drift` with the restored database as `NECH_DRIFT_DB_URL`. If it reports `TEMPORARY`, run `revoke temporary on database postgres from public` as `postgres` (`ADR 0058`).
3. Use `NECH_RESTORE_ADMIN_DATABASE_URL` for snapshot reads. Use `WORKER_DATABASE_URL` for repairs.
4. Run `bun tooling/restore-drill.ts > restore-plan.json` for a dry run. By default, the drill keeps orphan blobs for 24 hours.
5. Add `--workspace <uuid>` to limit the drill to one workspace. Keep the same scope for each run.
6. Inspect `fixes`, `deferred`, and `unrecoverable` in `restore-plan.json`. Compare each proposed deletion with the backup.
7. For exit code `3`, find each missing blob for a `clean` version or a `ready` export. Restore the blob from backup.
8. Ask the administrator to revoke access if recovery fails. Keep the incident open for each missing blob.
9. Leave expired delivery leases marked `delivery_sweep` for the delivery worker. A scoped drill defers workspace exports with `unscoped_claim`.
10. Run `bun tooling/restore-drill.ts --apply --plan restore-plan.json` with the reviewed scope. Save the JSON receipt.

## Verify

Run `bun tooling/restore-drill.ts --apply --plan restore-plan.json` again with the same scope.
Run a dry run without `--apply` with the same scope.
Look for zero entries in `fixes` and exit code `0`.
Track deferred work until the responsible worker finishes it.
