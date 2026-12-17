import { expect, test } from "bun:test";
import { randomUUID } from "node:crypto";
import postgres from "postgres";
import { dropTempDatabase } from "./support/temp-db";
import { ADMIN_URL } from "./test-env";

test("[control:b24-tempdb-cleanup] drops a database with a connected client", async () => {
  const name = "nech_cleanup_" + randomUUID().replaceAll("-", "");
  const admin = postgres(ADMIN_URL, { max: 1 });
  const url = new URL(ADMIN_URL);
  url.pathname = "/" + name;
  const client = postgres(url.href, { max: 1 });
  try {
    await admin`create database ${admin(name)}`;
    expect((await client`select current_database() as name`)[0]?.name).toBe(
      name,
    );
    await expect(dropTempDatabase(admin, name + ";")).rejects.toThrow(
      "invalid database name",
    );
    await dropTempDatabase(admin, name);
    expect(
      await admin`select datname from pg_database where datname = ${name}`,
    ).toHaveLength(0);
  } finally {
    await client.end();
    await dropTempDatabase(admin, name);
    await admin.end();
  }
});
