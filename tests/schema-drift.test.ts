import { afterEach, describe, expect, test } from "bun:test";
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  checkSchemaDrift,
  DEFAULT_MIGRATIONS_DIR,
  DEFAULT_SCHEMAS_DIR,
  extractFunctionSpecs,
  extractPolicySpecs,
  extractTriggerSpecs,
  normalizePolicyExpr,
  parseSqlTables,
  stripSqlComments,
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
  readonly schemaPath: string;
  readonly migrationPath: string;
  readonly originalSchema: string;
  readonly originalMigration: string;
} {
  const root = mkdtempSync(join(tmpdir(), "nech-schema-drift-"));
  tempDirs.push(root);
  const schemasDir = join(root, "schemas");
  const migrationsDir = join(root, "migrations");
  cpSync(DEFAULT_SCHEMAS_DIR, schemasDir, { recursive: true });
  cpSync(DEFAULT_MIGRATIONS_DIR, migrationsDir, { recursive: true });
  const schemaPath = join(schemasDir, "10_messaging.sql");
  const migrationPath = join(migrationsDir, "20261202000100_m1_foundation.sql");
  return {
    root,
    schemasDir,
    migrationsDir,
    schemaPath,
    migrationPath,
    originalSchema: readFileSync(schemaPath, "utf8"),
    originalMigration: readFileSync(migrationPath, "utf8"),
  };
}

describe("SQL and Drizzle schema:drift gate", () => {
  test("[control:schema-security-drift] passes clean repo and fails on commented FORCE RLS, partial policy loss, column drift, FK drift, or channel_members", async () => {
    const clean = await checkSchemaDrift();
    expect(clean).toEqual({
      ok: true,
      value: { sqlTables: 84, drizzleTables: 52, liveChecked: false },
    });

    const schema = stripSqlComments(
      readdirSync(DEFAULT_SCHEMAS_DIR)
        .filter((name) => name.endsWith(".sql"))
        .sort()
        .map((name) => readFileSync(join(DEFAULT_SCHEMAS_DIR, name), "utf8"))
        .join("\n"),
    );
    const roles = new Set(
      Array.from(
        schema.matchAll(/create\s+role\s+(nech_\w+)/gi),
        (match) => match[1],
      ),
    );
    const owners = new Set(
      [...extractFunctionSpecs(schema).values()]
        .filter((fn) => fn.schema === "private" && fn.securityDefiner)
        .map((fn) => fn.owner),
    );
    expect(roles.size).toBe(25);
    expect(owners.size).toBe(21);
    expect(roles.has("nech_adapter_writer")).toBe(true);
    expect(owners.has("nech_adapter_writer")).toBe(true);

    expect(roles.has("nech_billing_writer")).toBe(true);
    expect(owners.has("nech_billing_writer")).toBe(true);
    expect(roles.has("nech_compliance_writer")).toBe(true);
    expect(owners.has("nech_compliance_writer")).toBe(true);
    expect(roles.has("nech_mcp_events_writer")).toBe(true);
    expect(owners.has("nech_mcp_events_writer")).toBe(true);
    expect(roles.has("nech_oversight_reader")).toBe(true);
    expect(owners.has("nech_oversight_reader")).toBe(true);
    expect(owners.has("nech_audit_reader")).toBe(true);
    const commentedForce = cloneSqlDirs();
    writeFileSync(
      commentedForce.schemaPath,
      commentedForce.originalSchema.replace(
        "alter table public.workspaces force row level security;",
        "-- alter table public.workspaces force row level security;",
      ),
    );
    writeFileSync(
      commentedForce.migrationPath,
      commentedForce.originalMigration.replace(
        "alter table public.workspaces force row level security;",
        "-- alter table public.workspaces force row level security;",
      ),
    );
    const forceVerdict = await checkSchemaDrift({
      schemasDir: commentedForce.schemasDir,
      migrationsDir: commentedForce.migrationsDir,
    });
    expect(forceVerdict).toEqual({
      ok: false,
      error: ["missing FORCE ROW LEVEL SECURITY on public.workspaces"],
    });

    const partialPolicy = cloneSqlDirs();
    const stripInsertPolicy = (text: string): string =>
      text.replace(
        /create policy messages_insert_message_writer[\s\S]*?;\n/,
        "",
      );
    const b06SchemaPath = join(
      partialPolicy.schemasDir,
      "40_threads_mentions_revisions_search_unread.sql",
    );
    const b06MigrationPath = join(
      partialPolicy.migrationsDir,
      "20261207000100_b06_threads_mentions_revisions_search_unread.sql",
    );
    writeFileSync(
      b06SchemaPath,
      stripInsertPolicy(readFileSync(b06SchemaPath, "utf8")),
    );
    writeFileSync(
      b06MigrationPath,
      stripInsertPolicy(readFileSync(b06MigrationPath, "utf8")),
    );
    const partialPolicyVerdict = await checkSchemaDrift({
      schemasDir: partialPolicy.schemasDir,
      migrationsDir: partialPolicy.migrationsDir,
    });
    expect(partialPolicyVerdict).toEqual({
      ok: false,
      error: [
        "missing RLS policy on public.messages for role nech_message_writer action insert",
      ],
    });

    const columnDrift = cloneSqlDirs();
    writeFileSync(
      columnDrift.schemaPath,
      columnDrift.originalSchema.replace(
        "name text not null,",
        "name text not null,\n  extra_col text,",
      ),
    );
    writeFileSync(
      columnDrift.migrationPath,
      columnDrift.originalMigration.replace(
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

    const fkDrift = cloneSqlDirs();
    writeFileSync(
      fkDrift.schemaPath,
      fkDrift.originalSchema.replace(
        "foreign key (workspace_id, conversation_id, message_id) references public.messages (workspace_id, conversation_id, id)",
        "foreign key (workspace_id, message_id) references public.messages (workspace_id, id)",
      ),
    );
    writeFileSync(
      fkDrift.migrationPath,
      fkDrift.originalMigration.replace(
        "foreign key (workspace_id, conversation_id, message_id) references public.messages (workspace_id, conversation_id, id)",
        "foreign key (workspace_id, message_id) references public.messages (workspace_id, id)",
      ),
    );
    const fkVerdict = await checkSchemaDrift({
      schemasDir: fkDrift.schemasDir,
      migrationsDir: fkDrift.migrationsDir,
    });
    expect(fkVerdict.ok).toBe(false);
    if (!fkVerdict.ok) {
      expect(fkVerdict.error.some((msg) => msg.includes("foreign key"))).toBe(
        true,
      );
    }

    const indexDrift = cloneSqlDirs();
    const indexRegex =
      /create unique index if not exists participants_workspace_human_user_key[\s\S]*?;\n/;
    writeFileSync(
      indexDrift.schemaPath,
      indexDrift.originalSchema.replace(indexRegex, ""),
    );
    writeFileSync(
      indexDrift.migrationPath,
      indexDrift.originalMigration.replace(indexRegex, ""),
    );
    const indexVerdict = await checkSchemaDrift({
      schemasDir: indexDrift.schemasDir,
      migrationsDir: indexDrift.migrationsDir,
    });
    expect(indexVerdict).toEqual({
      ok: false,
      error: [
        "Drizzle unique index on participants participants_workspace_human_user_key(workspace_id,user_id) where kind = 'human' missing from SQL",
      ],
    });

    const partialPredicateDrift = cloneSqlDirs();
    writeFileSync(
      partialPredicateDrift.schemaPath,
      partialPredicateDrift.originalSchema.replace(
        "where kind = 'human';",
        "where false;",
      ),
    );
    writeFileSync(
      partialPredicateDrift.migrationPath,
      partialPredicateDrift.originalMigration.replace(
        "where kind = 'human';",
        "where false;",
      ),
    );
    const partialPredicateVerdict = await checkSchemaDrift({
      schemasDir: partialPredicateDrift.schemasDir,
      migrationsDir: partialPredicateDrift.migrationsDir,
    });
    expect(partialPredicateVerdict.ok).toBe(false);
    if (!partialPredicateVerdict.ok) {
      expect(partialPredicateVerdict.error).toContain(
        "Drizzle unique index on participants participants_workspace_human_user_key(workspace_id,user_id) where kind = 'human' missing from SQL",
      );
    }

    const uniqueConstraintDrift = cloneSqlDirs();
    const idempotencyConstraintLine =
      "  constraint messages_workspace_sender_idempotency_key unique (workspace_id, conversation_id, sender_participant_id, idempotency_key),\n";
    writeFileSync(
      uniqueConstraintDrift.schemaPath,
      uniqueConstraintDrift.originalSchema.replace(
        idempotencyConstraintLine,
        "",
      ),
    );
    writeFileSync(
      uniqueConstraintDrift.migrationPath,
      uniqueConstraintDrift.originalMigration.replace(
        idempotencyConstraintLine,
        "",
      ),
    );
    const uniqueConstraintVerdict = await checkSchemaDrift({
      schemasDir: uniqueConstraintDrift.schemasDir,
      migrationsDir: uniqueConstraintDrift.migrationsDir,
    });
    expect(uniqueConstraintVerdict).toEqual({
      ok: false,
      error: [
        "Drizzle unique constraint on messages (workspace_id,conversation_id,sender_participant_id,idempotency_key) missing from SQL",
      ],
    });

    const forbiddenTable = cloneSqlDirs();
    const channelMembersSql =
      "\ncreate table if not exists public.channel_members (id uuid primary key);\nalter table public.channel_members enable row level security;\nalter table public.channel_members force row level security;\ncreate policy cm_sel on public.channel_members for select to nech_tenant using (true);\n";
    writeFileSync(
      forbiddenTable.schemaPath,
      `${forbiddenTable.originalSchema}${channelMembersSql}`,
    );
    writeFileSync(
      forbiddenTable.migrationPath,
      `${forbiddenTable.originalMigration}${channelMembersSql}`,
    );
    const forbiddenVerdict = await checkSchemaDrift({
      schemasDir: forbiddenTable.schemasDir,
      migrationsDir: forbiddenTable.migrationsDir,
    });
    expect(forbiddenVerdict.ok).toBe(false);
    if (!forbiddenVerdict.ok) {
      expect(
        forbiddenVerdict.error.some((msg) =>
          msg.includes("forbidden table channel_members"),
        ),
      ).toBe(true);
    }

    const committedPassword = cloneSqlDirs();
    const roleSchemaPath = join(
      committedPassword.schemasDir,
      "01_roles_and_helpers.sql",
    );
    const originalRoleSchema = readFileSync(roleSchemaPath, "utf8");
    writeFileSync(
      roleSchemaPath,
      originalRoleSchema.replace(
        "create role nech_runtime login nosuperuser",
        "create role nech_runtime login password 'committed_secret' nosuperuser",
      ),
    );
    writeFileSync(
      committedPassword.migrationPath,
      committedPassword.originalMigration.replace(
        "create role nech_runtime login nosuperuser",
        "create role nech_runtime login password 'committed_secret' nosuperuser",
      ),
    );
    const passwordVerdict = await checkSchemaDrift({
      schemasDir: committedPassword.schemasDir,
      migrationsDir: committedPassword.migrationsDir,
    });
    expect(passwordVerdict).toEqual({
      ok: false,
      error: [
        "committed role password forbidden in declarative SQL or migrations",
      ],
    });

    const userPassword = cloneSqlDirs();
    const userRoleSchemaPath = join(
      userPassword.schemasDir,
      "01_roles_and_helpers.sql",
    );
    writeFileSync(
      userRoleSchemaPath,
      `${readFileSync(userRoleSchemaPath, "utf8")}\nalter user nech_runtime with password 'leaked_user_pw';\n`,
    );
    writeFileSync(
      userPassword.migrationPath,
      `${userPassword.originalMigration}\nalter user nech_runtime with password 'leaked_user_pw';\n`,
    );
    const userPasswordVerdict = await checkSchemaDrift({
      schemasDir: userPassword.schemasDir,
      migrationsDir: userPassword.migrationsDir,
    });
    expect(userPasswordVerdict.ok).toBe(false);
    if (!userPasswordVerdict.ok) {
      expect(userPasswordVerdict.error).toContain(
        "committed role password forbidden in declarative SQL or migrations",
      );
    }
  });

  test("preserves quoted SQL string literals when normalizing function bodies, triggers, and policy predicates", async () => {
    const fnSpaced = extractFunctionSpecs(
      "create function private.f() returns text language sql as $$ select 'a  b' $$;",
    ).get("private.f()");
    const fnSingle = extractFunctionSpecs(
      "create function private.f() returns text language sql as $$ select 'a b' $$;",
    ).get("private.f()");
    expect(fnSpaced?.body).not.toBe(fnSingle?.body);

    const trigMixed = extractTriggerSpecs(
      "create trigger t before insert on public.messages for each row execute function private.f('MixedCase  Arg');",
    ).get("public.messages.t");
    const trigLower = extractTriggerSpecs(
      "create trigger t before insert on public.messages for each row execute function private.f('mixedcase arg');",
    ).get("public.messages.t");
    expect(trigMixed?.definition).not.toBe(trigLower?.definition);
    const trigReplaced = extractTriggerSpecs(
      "create or replace trigger t before insert on public.messages for each row execute function private.f('mixedcase arg');",
    ).get("public.messages.t");
    expect(trigReplaced).toEqual(trigLower);

    expect(normalizePolicyExpr("status = 'Active  User'::text")).not.toBe(
      normalizePolicyExpr("status = 'active user'::text"),
    );

    const fnDollarSpaced = extractFunctionSpecs(
      "create function private.f() returns text language sql as $fn$ select $q$a  b$q$ $fn$;",
    ).get("private.f()");
    const fnDollarSingle = extractFunctionSpecs(
      "create function private.f() returns text language sql as $fn$ select $q$a b$q$ $fn$;",
    ).get("private.f()");
    expect(fnDollarSpaced?.body).not.toBe(fnDollarSingle?.body);

    expect(normalizePolicyExpr("\"role (name)\" = 'x'")).not.toBe(
      normalizePolicyExpr("\"role name\" = 'x'"),
    );

    const fnNonAsciiSpaced = extractFunctionSpecs(
      "create function private.f() returns text language sql as $fn$ select $é$a  b$é$ $fn$;",
    ).get("private.f()");
    const fnNonAsciiSingle = extractFunctionSpecs(
      "create function private.f() returns text language sql as $fn$ select $é$a b$é$ $fn$;",
    ).get("private.f()");
    expect(fnNonAsciiSpaced?.body).not.toBe(fnNonAsciiSingle?.body);

    const strippedPolicy = stripSqlComments(
      "create policy p on public.workspaces for select to nech_tenant using (\"col--x\" = 'ok');",
    );
    expect(
      extractPolicySpecs(strippedPolicy).get("public.workspaces.p")?.usingExpr,
    ).toBe("\"col--x\" = 'ok'");

    const parsedDefaults = parseSqlTables(
      "create table public.t (id uuid primary key, a text default 'unique', b text default 'primary key', c text default 'not null'); create unique index t_a_idx on public.t using btree (a) with (fillfactor = 90) where a = 'ok';",
    )[0];
    expect(parsedDefaults?.primaryKey).toBe("id");
    expect(parsedDefaults?.uniqueConstraints.size).toBe(0);
    expect(parsedDefaults?.columns.get("c")?.notNull).toBe(false);
    expect(parsedDefaults?.uniqueIndexes).toEqual(
      new Set(["t_a_idx(a) where a = 'ok'"]),
    );

    const parsedNullability = parseSqlTables(
      "create table public.a (id uuid primary key, actor_id uuid not null, note text); alter table public.a alter column actor_id drop not null, alter column note set not null;",
    )[0];
    expect(parsedNullability?.columns.get("actor_id")?.notNull).toBe(false);
    expect(parsedNullability?.columns.get("note")?.notNull).toBe(true);

    const dollarMismatch = cloneSqlDirs();
    writeFileSync(
      dollarMismatch.schemaPath,
      dollarMismatch.originalSchema.replace(
        "'audit_events is append-only'",
        "$q$audit_events  is append-only$q$",
      ),
    );
    writeFileSync(
      dollarMismatch.migrationPath,
      dollarMismatch.originalMigration.replace(
        "'audit_events is append-only'",
        "$q$audit_events is append-only$q$",
      ),
    );
    const dollarMismatchVerdict = await checkSchemaDrift({
      schemasDir: dollarMismatch.schemasDir,
      migrationsDir: dollarMismatch.migrationsDir,
    });
    expect(dollarMismatchVerdict.ok).toBe(false);
    if (!dollarMismatchVerdict.ok) {
      expect(dollarMismatchVerdict.error[0]).toContain(
        "drifted from declarative",
      );
    }

    const revokedGrantDrift = cloneSqlDirs();
    const revokeLine =
      "revoke select, insert on table public.messages from nech_tenant;\n";
    const b06SchemaFile = join(
      revokedGrantDrift.schemasDir,
      "40_threads_mentions_revisions_search_unread.sql",
    );
    const b06SchemaText = readFileSync(b06SchemaFile, "utf8");
    expect(b06SchemaText.includes(revokeLine)).toBe(true);
    writeFileSync(b06SchemaFile, b06SchemaText.replace(revokeLine, ""));
    const revokeVerdict = await checkSchemaDrift({
      schemasDir: revokedGrantDrift.schemasDir,
      migrationsDir: revokedGrantDrift.migrationsDir,
    });
    expect(revokeVerdict.ok).toBe(false);
    if (!revokeVerdict.ok) {
      expect(
        revokeVerdict.error.some((msg) => msg.includes("public.messages")),
      ).toBe(true);
    }
  });
});

test("a replaced unique constraint tracks its new columns including nullable keys", () => {
  const [table] = parseSqlTables(`
    create table private.events (id uuid, request_id uuid, constraint deliveries unique (id));
    alter table private.events drop constraint if exists deliveries,
      add constraint deliveries unique nulls not distinct (id, request_id);`);
  expect(table?.uniqueConstraints).toEqual(new Set(["(id,request_id)"]));
});
