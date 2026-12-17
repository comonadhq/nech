import { randomUUID } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import postgres, { type Sql } from "postgres";
import { ADMIN_URL, SUPABASE_WORKDIR } from "../test-env";

export async function dropTempDatabase(
  admin: Sql,
  name: string,
): Promise<void> {
  if (!/^[a-z0-9_]{1,63}$/u.test(name))
    throw new Error("invalid database name");
  await admin`select pg_terminate_backend(pid) from pg_stat_activity
    where datname = ${name} and pid <> pg_backend_pid() and backend_type = 'client backend'`;
  await admin`drop database if exists ${admin(name)} with (force)`;
}

export function databaseUrl(base: string, name: string) {
  const url = new URL(base);
  url.pathname = "/" + name;
  return url.href;
}

export async function withMigrationDatabase(
  run: (
    db: Sql,
    name: string,
    files: readonly string[],
    apply: (file: string) => Promise<void>,
  ) => Promise<void>,
) {
  const name = "nech_restore_" + randomUUID().replaceAll("-", "");
  const admin = postgres(ADMIN_URL, { max: 1 });
  const db = postgres(databaseUrl(ADMIN_URL, name), {
    max: 1,
    onnotice: () => {},
  });
  const directory = join(SUPABASE_WORKDIR, "supabase", "migrations");
  try {
    await admin`create database ${admin(name)}`;
    await db`create schema extensions`;
    const files = readdirSync(directory)
      .filter((file) => file.endsWith(".sql"))
      .sort();
    await run(db, name, files, async (file) => {
      await db.unsafe(readFileSync(join(directory, file), "utf8"));
    });
  } finally {
    await db.end();
    try {
      await dropTempDatabase(admin, name);
    } finally {
      await admin.end();
    }
  }
}
