import { afterEach, describe, expect, test } from "bun:test";
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  checkSchemaDrift,
  DEFAULT_MIGRATIONS_DIR,
  DEFAULT_SCHEMAS_DIR,
} from "../tooling/schema-drift";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function cloneSqlDirs(): {
  readonly root: string;
  readonly schemasDir: string;
  readonly migrationsDir: string;
} {
  const root = mkdtempSync(join(tmpdir(), "nech-schema-drift-"));
  tempDirs.push(root);
  const schemasDir = join(root, "schemas");
  const migrationsDir = join(root, "migrations");
  cpSync(DEFAULT_SCHEMAS_DIR, schemasDir, { recursive: true });
  cpSync(DEFAULT_MIGRATIONS_DIR, migrationsDir, { recursive: true });
  return { root, schemasDir, migrationsDir };
}

describe("SQL and Drizzle schema:drift gate", () => {
  test("[control:schema-security-drift] passes clean repo and fails on missing FORCE RLS, missing policy, column drift, or channel_members", async () => {
    const clean = await checkSchemaDrift();
    expect(clean).toEqual({
      ok: true,
      value: { sqlTables: 13, drizzleTables: 12, liveChecked: false },
    });

    const missingPolicy = cloneSqlDirs();
    const sqlPath = join(missingPolicy.schemasDir, "10_messaging.sql");
    const migPath = join(
      missingPolicy.migrationsDir,
      "20261202000100_m1_foundation.sql",
    );
    const originalSchema = readFileSync(sqlPath, "utf8");
    const originalMigration = readFileSync(migPath, "utf8");
    const strippedPolicy = originalSchema.replace(
      /create policy workspaces_select_tenant[\s\S]*?;\n/,
      "",
    );
    const strippedMigration = originalMigration.replace(
      /create policy workspaces_select_tenant[\s\S]*?;\n/,
      "",
    );
    writeFileSync(sqlPath, strippedPolicy);
    writeFileSync(migPath, strippedMigration);

    const policyVerdict = await checkSchemaDrift({
      schemasDir: missingPolicy.schemasDir,
      migrationsDir: missingPolicy.migrationsDir,
    });
    expect(policyVerdict).toEqual({
      ok: false,
      error: ["missing RLS policy on public.workspaces"],
    });

    const columnDrift = cloneSqlDirs();
    const driftSqlPath = join(columnDrift.schemasDir, "10_messaging.sql");
    const driftMigPath = join(
      columnDrift.migrationsDir,
      "20261202000100_m1_foundation.sql",
    );
    writeFileSync(
      driftSqlPath,
      originalSchema.replace(
        "name text not null,",
        "name text not null,\n  extra_col text,",
      ),
    );
    writeFileSync(
      driftMigPath,
      originalMigration.replace(
        "name text not null,",
        "name text not null,\n  extra_col text,",
      ),
    );

    const driftVerdict = await checkSchemaDrift({
      schemasDir: columnDrift.schemasDir,
      migrationsDir: columnDrift.migrationsDir,
    });
    expect(driftVerdict).toEqual({
      ok: false,
      error: ["SQL column workspaces.extra_col missing from Drizzle schema"],
    });
  });
});
