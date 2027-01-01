import { afterAll, describe, expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import postgres from "postgres";
import { checkSchemaDrift } from "../../../tooling/schema-drift";
import { withMigrationDatabase } from "./support/temp-db";
import { ADMIN_URL } from "./test-env";

const MIGRATION = readFileSync(
  join(
    import.meta.dir,
    "../../supabase/supabase/migrations/20270111000100_temporary_objects.sql",
  ),
  "utf8",
);

describe("the roles that can make temporary objects", () => {
  const admin = postgres(ADMIN_URL, {
    max: 2,
    prepare: false,
    onnotice: () => {},
  });
  afterAll(() => admin.end({ timeout: 5 }));

  test("[control:temporary-objects-roles] no role of the application has the right", async () => {
    const roles = await admin<{ role: string; hasRight: boolean }[]>`
      select rolname as role, has_database_privilege(oid, current_database(), 'TEMPORARY') as "hasRight"
      from pg_roles where rolname ~ '^nech_' or rolname in ('anon', 'authenticated', 'authenticator', 'service_role')`;
    expect(roles.length).toBeGreaterThan(20);
    expect(
      roles.filter(({ hasRight }) => hasRight).map(({ role }) => role),
    ).toEqual([]);
  });

  test("[control:temporary-objects-tenant] the tenant role makes no temporary table, type or function", async () => {
    for (const statement of [
      "create temporary table note (id int)",
      "create type pg_temp.note as enum ('a')",
      "create function pg_temp.note() returns int language sql as 'select 1'",
    ]) {
      const attempt = admin.begin(async (tx) => {
        await tx`set local role nech_tenant`;
        await tx.unsafe(statement);
      });
      await expect(attempt).rejects.toThrow(
        /permission denied to create temporary tables/,
      );
    }
  });

  test("[control:temporary-objects-live-check] the live check sees a database that gives the right to each role", async () => {
    await withMigrationDatabase(async (db, name, files, apply) => {
      for (const file of files) await apply(file);
      const liveConnectionString = ADMIN_URL.replace(/\/postgres$/, `/${name}`);
      expect((await checkSchemaDrift({ liveConnectionString })).ok).toBe(true);
      await db.unsafe(`grant temporary on database ${name} to public`);
      expect(await checkSchemaDrift({ liveConnectionString })).toEqual({
        ok: false,
        error: ["live database gives TEMPORARY to PUBLIC"],
      });
    });
  }, 60_000);

  test("[control:temporary-objects-owner] the migration stops when it runs as a role that cannot take the right away", async () => {
    const name = `nech_owner_${randomUUID().slice(0, 8)}`;
    await admin.unsafe(`create role ${name}`);
    await admin.unsafe(`grant ${name} to current_user with set true`);
    await admin.unsafe(`create database ${name} owner ${name}`);
    await admin.unsafe(`revoke ${name} from current_user`);
    const other = postgres(ADMIN_URL.replace(/\/postgres$/, `/${name}`), {
      max: 1,
      onnotice: () => {},
    });
    try {
      await expect(other.unsafe(MIGRATION)).rejects.toThrow(
        /can still make temporary objects/,
      );
    } finally {
      await other.end({ timeout: 5 });
      await admin.unsafe(`grant ${name} to current_user with set true`);
      await admin.unsafe(`drop database ${name}`);
      await admin.unsafe(`drop role ${name}`);
    }
  });
});
