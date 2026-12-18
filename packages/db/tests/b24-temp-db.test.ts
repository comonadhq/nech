import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { dropTempDatabase } from "./support/temp-db";
import { ADMIN_URL } from "./test-env";

test("[control:b24-tempdb-cleanup] drops a database with a connected client using client-backend termination and FORCE", async () => {
  const name = "nech_cleanup_" + randomUUID().replaceAll("-", "");
  const admin = postgres(ADMIN_URL, { max: 1 });
  const queries: string[] = [];
  const recordedAdmin = new Proxy(admin, {
    apply(target, thisArg, argArray) {
      const first: unknown = argArray[0];
      if (
        Array.isArray(first) &&
        first.every((part) => typeof part === "string")
      )
        queries.push(
          first.join("?").replace(/\s+/gu, " ").trim().toLowerCase(),
        );
      return Reflect.apply(target, thisArg, argArray);
    },
  });
  const url = new URL(ADMIN_URL);
  url.pathname = "/" + name;
  const client = postgres(url.href, { max: 1 });
  try {
    await admin`create database ${admin(name)}`;
    expect((await client`select current_database() as name`)[0]?.name).toBe(
      name,
    );
    await expect(dropTempDatabase(recordedAdmin, name + ";")).rejects.toThrow(
      "invalid database name",
    );
    await dropTempDatabase(recordedAdmin, name);
    expect(
      queries.some(
        (sql) =>
          sql.includes("pg_terminate_backend") &&
          sql.includes("backend_type = 'client backend'"),
      ),
    ).toBe(true);
    expect(
      queries.some(
        (sql) =>
          sql.includes("drop database if exists") &&
          sql.includes("with (force)"),
      ),
    ).toBe(true);
    expect(
      await admin`select datname from pg_database where datname = ${name}`,
    ).toHaveLength(0);
  } finally {
    await client.end();
    await dropTempDatabase(admin, name);
    await admin.end();
  }
});
