import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const MIGRATIONS = resolve(
  import.meta.dir,
  "../packages/supabase/supabase/migrations",
);
const LAST_MIGRATION_WITH_NO_LIMIT = "20261228000100_workspace_identity.sql";

const hasALimit = (sql: string) =>
  /^set lock_timeout = '\d+s';\n[^]*\nreset lock_timeout;$/.test(sql.trim());

test("[control:migration-lock-limit] each new migration stops when a lock is not free, and so it does not stop the live API", () => {
  const files = readdirSync(MIGRATIONS)
    .filter((name) => name > LAST_MIGRATION_WITH_NO_LIMIT)
    .map((name) => ({
      name,
      sql: readFileSync(join(MIGRATIONS, name), "utf8"),
    }));
  expect(files.length).toBeGreaterThan(12);
  expect(
    files.filter(({ sql }) => !hasALimit(sql)).map(({ name }) => name),
    "Start the migration with set lock_timeout = '5s'; and end it with reset lock_timeout;",
  ).toEqual([]);
});

test.each([
  "create table public.x ();\nreset lock_timeout;",
  "set lock_timeout = '5s';\ncreate table public.x ();",
  "create table public.x ();\nset lock_timeout = '5s';\nreset lock_timeout;",
])(
  "a migration with no limit around all its statements is a problem: %j",
  (sql) => {
    expect(hasALimit(sql)).toBe(false);
  },
);
