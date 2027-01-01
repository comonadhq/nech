import { randomUUID } from "node:crypto";
import {
  copyFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "bun:test";
import postgres from "postgres";
import { ADMIN_URL, SUPABASE_WORKDIR } from "./test-env";
const admin = postgres(ADMIN_URL, { max: 1, prepare: false });
const tempDbName = `nech_resume_${randomUUID().replace(/-/g, "").slice(0, 12)}`;
const tempWorkdir = mkdtempSync(join(tmpdir(), "nech-supabase-resume-"));

const tempUrl = ADMIN_URL.replace(/\/postgres$/, `/${tempDbName}`);
const tempAdmin = postgres(tempUrl, {
  max: 1,
  prepare: false,
  onnotice: () => {},
});

const MIGRATIONS_SOURCE = join(SUPABASE_WORKDIR, "supabase", "migrations");
const MIGRATIONS_PER_APPLY = 8;
const MIGRATION_VERSIONS = [
  "20261202000100",
  "20261203000100",
  "20261206000100",
  "20261206000200",
  "20261207000100",
  "20261207000200",
  "20261208000100",
  "20261209000100",
  "20261210000100",
  "20261211000100",
  "20261212000100",
  "20261213000100",
  "20261214000100",
  "20261215000100",
  "20261216000100",
  "20261217000100",
  "20261218000100",
  "20261219000100",
  "20261220000100",
  "20261221000100",
  "20261222000100",
  "20261223000100",
  "20261224000100",
  "20261225000100",
  "20261226000100",
  "20261226000200",
  "20261227000100",
  "20261227000200",
  "20261228000100",
  "20261229000100",
  "20261229000200",
  "20261230000100",
  "20261231000100",
  "20270101000100",
  "20270102000100",
  "20270103000100",
  "20270104000100",
  "20270105000100",
  "20270106000100",
  "20270107000100",
  "20270108000100",
  "20270109000100",
  "20270110000100",
  "20270111000100",
  "20270112000100",
  "20270112000200",
  "20270112000300",
  "20270115000100",
  "20270115000200",
  "20270115000300",
  "20270115000400",
  "20270115000500",
  "20270116000100",
  "20270117000100",
  "20270117000200",
  "20270117000300",
  "20270118000100",
  "20270118000200",
  "20270118000300",
  "20270118000350",
  "20270118000400",
  ...versionsAfter("20270118000400"),
];

function versionsAfter(version: string) {
  return readdirSync(MIGRATIONS_SOURCE)
    .map((file) => file.slice(0, file.indexOf("_")))
    .filter((candidate) => candidate > version)
    .sort();
}

function copyMigrations(includes: (version: string) => boolean): void {
  const target = join(tempWorkdir, "supabase", "migrations");
  rmSync(target, { recursive: true });
  mkdirSync(target);
  for (const file of readdirSync(MIGRATIONS_SOURCE)) {
    if (includes(file.slice(0, file.indexOf("_"))))
      copyFileSync(join(MIGRATIONS_SOURCE, file), join(target, file));
  }
}

function applyMigrations() {
  return Bun.spawnSync(
    [
      "supabase",
      "migration",
      "up",
      `--remote=${tempUrl}`,
      "--workdir",
      tempWorkdir,
      "--yes",
    ],
    { stdout: "pipe", stderr: "pipe" },
  );
}

async function recordedVersions(): Promise<string[]> {
  const rows = await tempAdmin<{ version: string }[]>`
    select version
    from supabase_migrations.schema_migrations
    order by version`;
  return rows.map((row) => row.version);
}

beforeAll(async () => {
  await admin.unsafe(`create database ${tempDbName}`);
  await admin.unsafe(
    `alter database ${tempDbName} set synchronous_commit = off`,
  );

  await tempAdmin.unsafe("create schema if not exists extensions");
  cpSync(join(SUPABASE_WORKDIR, "supabase"), join(tempWorkdir, "supabase"), {
    recursive: true,
  });
});
test("[control:migration-resume-rollback] failed migration leaves no tables or versions", async () => {
  const migrationPath = join(
    tempWorkdir,
    "supabase",
    "migrations",
    "20261202000100_m1_foundation.sql",
  );
  const originalSql = readFileSync(migrationPath, "utf8");
  const splitIndex = originalSql.indexOf(
    "create table if not exists public.messages",
  );
  expect(splitIndex).toBeGreaterThan(0);
  writeFileSync(
    migrationPath,
    `${originalSql.slice(0, splitIndex)}\nselect 1 / 0;\n${originalSql.slice(splitIndex)}`,
  );

  const failedApply = applyMigrations();
  expect(failedApply.exitCode).not.toBe(0);

  const partialTables = await tempAdmin<{ count: string }[]>`
        select count(*)::text as count
        from pg_tables
        where schemaname = 'public'`;
  expect(partialTables[0]?.count).toBe("0");

  expect(await recordedVersions()).toEqual([]);
});
for (
  let start = 0;
  start < MIGRATION_VERSIONS.length;
  start += MIGRATIONS_PER_APPLY
) {
  const expected = MIGRATION_VERSIONS.slice(0, start + MIGRATIONS_PER_APPLY);
  test(`[control:migration-resume-converges] resume through ${expected.at(-1)} records each migration once`, async () => {
    copyMigrations((version) => expected.includes(version));
    expect(applyMigrations().exitCode).toBe(0);
    expect(await recordedVersions()).toEqual(expected);
  });
}
test("[control:migration-reapply-noop] reapply of every migration records nothing new and keeps the roles closed", async () => {
  copyMigrations(() => true);
  expect(applyMigrations().exitCode).toBe(0);
  expect(await recordedVersions()).toEqual(MIGRATION_VERSIONS);

  const roleAudit = await tempAdmin<
    {
      readonly rolname: string;
      readonly rolcanlogin: boolean;
      readonly rolinherit: boolean;
      readonly rolbypassrls: boolean;
      readonly runtime_member: boolean;
      readonly worker_member: boolean;
    }[]
  >`
        select
          rolname,
          rolcanlogin,
          rolinherit,
          rolbypassrls,
          pg_has_role('nech_runtime', rolname, 'member') as runtime_member,
          pg_has_role('nech_worker_runtime', rolname, 'member') as worker_member
        from pg_roles
        where rolname in (
          'nech_runtime',
          'nech_worker_runtime',
          'nech_tenant',
          'nech_worker',
          'nech_audit_reader',
          'nech_auth_helper',
          'nech_audit_writer',
          'nech_bootstrap_writer',
          'nech_message_writer',
          'nech_ticket_writer',
          'nech_connection_writer',
          'nech_delivery_writer',
          'nech_oauth_writer',
          'nech_request_writer',
          'nech_artefact_writer',
          'nech_handoff_writer',
          'nech_knowledge_writer',
          'nech_memory_writer',
          'nech_connect_writer',
          'nech_governance_writer','nech_adapter_writer','nech_billing_writer','nech_compliance_writer','nech_mcp_events_writer','nech_oversight_reader'
        )
        order by rolname asc`;
  expect(roleAudit.length).toBe(25);
  for (const row of roleAudit) {
    expect(row.rolinherit).toBe(false);
    expect(row.rolbypassrls).toBe(false);
    const isLoginRole =
      row.rolname === "nech_runtime" || row.rolname === "nech_worker_runtime";
    expect(row.rolcanlogin).toBe(isLoginRole);
    if (row.rolname !== "nech_runtime" && row.rolname !== "nech_tenant") {
      expect(row.runtime_member).toBe(false);
    }
    if (
      row.rolname !== "nech_worker_runtime" &&
      row.rolname !== "nech_worker"
    ) {
      expect(row.worker_member).toBe(false);
    }
  }
});
afterAll(async () => {
  rmSync(tempWorkdir, { recursive: true, force: true });
  await tempAdmin.end({ timeout: 5 });
  await admin.unsafe(`drop database if exists ${tempDbName} with (force)`);
  await admin.end();
});
