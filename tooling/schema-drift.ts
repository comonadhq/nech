import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { getTableConfig, type PgTable } from "drizzle-orm/pg-core";
import postgres from "postgres";
import { publicSchema } from "../packages/db/src/schema/workspaces";
import type { Result } from "./result";

const REPO_ROOT = resolve(import.meta.dir, "..");
export const DEFAULT_SCHEMAS_DIR = join(
  REPO_ROOT,
  "packages",
  "supabase",
  "supabase",
  "schemas",
);
export const DEFAULT_MIGRATIONS_DIR = join(
  REPO_ROOT,
  "packages",
  "supabase",
  "supabase",
  "migrations",
);

export interface ColumnSpec {
  readonly name: string;
  readonly sqlType: string;
  readonly notNull: boolean;
}

export interface TableSpec {
  readonly schema: string;
  readonly name: string;
  readonly columns: ReadonlyMap<string, ColumnSpec>;
}

export interface SchemaDriftSummary {
  readonly sqlTables: number;
  readonly drizzleTables: number;
  readonly liveChecked: boolean;
}

export interface SchemaDriftOptions {
  readonly schemasDir?: string;
  readonly migrationsDir?: string;
  readonly drizzleTables?: Readonly<Record<string, PgTable>>;
  readonly liveConnectionString?: string;
}

function compareAscii(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function normalizeSqlType(raw: string): string {
  const lowered = raw.trim().toLowerCase().replace(/\s+/g, " ");
  if (lowered === "timestamp with time zone" || lowered === "timestamptz") {
    return "timestamptz";
  }
  if (lowered === "int4" || lowered === "integer") return "integer";
  if (lowered === "int8" || lowered === "bigint") return "bigint";
  if (lowered === "text[]" || lowered === "array") return "text[]";
  return lowered;
}

function loadConcatenatedSql(dir: string): Result<string, string> {
  if (!existsSync(dir)) {
    return { ok: false, error: `SQL directory not found: ${dir}` };
  }
  const files = readdirSync(dir)
    .filter((entry) => entry.endsWith(".sql"))
    .sort(compareAscii);
  if (files.length === 0) {
    return { ok: false, error: `no .sql files found in ${dir}` };
  }
  const parts = files.map((file) =>
    readFileSync(join(dir, file), "utf8").replace(/\r\n/g, "\n").trim(),
  );
  return { ok: true, value: `${parts.join("\n\n")}\n` };
}

function splitTopLevelCommas(body: string): readonly string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < body.length; index += 1) {
    const ch = body[index];
    if (ch === "(") depth += 1;
    else if (ch === ")") depth -= 1;
    else if (ch === "," && depth === 0) {
      parts.push(body.slice(start, index).trim());
      start = index + 1;
    }
  }
  const tail = body.slice(start).trim();
  if (tail !== "") parts.push(tail);
  return parts;
}

export function parseSqlTables(sqlText: string): readonly TableSpec[] {
  const tables: TableSpec[] = [];
  const headerPattern =
    /create\s+table\s+(?:if\s+not\s+exists\s+)?([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)\s*\(/gi;

  for (const match of sqlText.matchAll(headerPattern)) {
    const schema = match[1]?.toLowerCase();
    const name = match[2]?.toLowerCase();
    const startIndex = match.index;
    if (schema === undefined || name === undefined || startIndex === undefined)
      continue;

    const openParen = sqlText.indexOf("(", startIndex);
    if (openParen === -1) continue;
    let depth = 0;
    let closeParen = -1;
    for (let cursor = openParen; cursor < sqlText.length; cursor += 1) {
      const ch = sqlText[cursor];
      if (ch === "(") depth += 1;
      else if (ch === ")") {
        depth -= 1;
        if (depth === 0) {
          closeParen = cursor;
          break;
        }
      }
    }
    if (closeParen === -1) continue;

    const body = sqlText.slice(openParen + 1, closeParen);
    const columns = new Map<string, ColumnSpec>();
    for (const rawItem of splitTopLevelCommas(body)) {
      const normalized = rawItem.replace(/\s+/g, " ").trim();
      if (
        normalized === "" ||
        /^(constraint|primary\s+key|unique|foreign\s+key|check)\b/i.test(
          normalized,
        )
      ) {
        continue;
      }
      const colMatch =
        /^([a-z_][a-z0-9_]*)\s+([a-z0-9_]+(?:\[\])?(?:\s+with\s+time\s+zone)?)(.*)$/i.exec(
          normalized,
        );
      if (colMatch === null) continue;
      const colName = colMatch[1]?.toLowerCase();
      const rawType = colMatch[2];
      const rest = colMatch[3] ?? "";
      if (colName === undefined || rawType === undefined) continue;
      columns.set(colName, {
        name: colName,
        sqlType: normalizeSqlType(rawType),
        notNull:
          /\bnot\s+null\b/i.test(rest) || /\bprimary\s+key\b/i.test(rest),
      });
    }
    tables.push({ schema, name, columns });
  }
  return tables;
}

function extractDrizzleTables(
  tablesObj: Readonly<Record<string, PgTable>>,
): ReadonlyMap<string, TableSpec> {
  const result = new Map<string, TableSpec>();
  for (const table of Object.values(tablesObj)) {
    const config = getTableConfig(table);
    const columns = new Map<string, ColumnSpec>();
    for (const column of config.columns) {
      const rawType = column.getSQLType();
      columns.set(column.name, {
        name: column.name,
        sqlType: normalizeSqlType(rawType),
        notNull: column.notNull || column.primary,
      });
    }
    result.set(config.name, {
      schema: config.schema ?? "public",
      name: config.name,
      columns,
    });
  }
  return result;
}

function checkSqlSecurityInvariants(
  sqlText: string,
  tables: readonly TableSpec[],
): readonly string[] {
  const errors: string[] = [];

  for (const table of tables) {
    const qualified = `${table.schema}.${table.name}`;
    if (table.name === "channel_members") {
      errors.push("forbidden table channel_members found (ADR 0002 D1)");
    }
    const enablePattern = new RegExp(
      `alter\\s+table\\s+${qualified.replace(".", "\\.")}\\s+enable\\s+row\\s+level\\s+security`,
      "i",
    );
    const forcePattern = new RegExp(
      `alter\\s+table\\s+${qualified.replace(".", "\\.")}\\s+force\\s+row\\s+level\\s+security`,
      "i",
    );
    if (!enablePattern.test(sqlText)) {
      errors.push(`missing ENABLE ROW LEVEL SECURITY on ${qualified}`);
    }
    if (!forcePattern.test(sqlText)) {
      errors.push(`missing FORCE ROW LEVEL SECURITY on ${qualified}`);
    }
    if (table.schema === "public") {
      const policyPattern = new RegExp(
        `create\\s+policy\\s+[a-z_][a-z0-9_]*\\s+on\\s+${qualified.replace(".", "\\.")}\\b`,
        "i",
      );
      if (!policyPattern.test(sqlText)) {
        errors.push(`missing RLS policy on ${qualified}`);
      }
    }
  }

  const fnBlocks = sqlText
    .split(/create\s+or\s+replace\s+function\s+/i)
    .slice(1);
  for (const block of fnBlocks) {
    const headerEnd = block.indexOf("as $$");
    const header = headerEnd === -1 ? block : block.slice(0, headerEnd);
    const fnName = header.split("(")[0]?.trim() ?? "(unknown)";
    if (
      /\bsecurity\s+definer\b/i.test(header) &&
      !/\bset\s+search_path\s*=\s*''/i.test(header)
    ) {
      errors.push(
        `SECURITY DEFINER function ${fnName} must set search_path = ''`,
      );
    }
  }

  return errors;
}

function compareTables(
  sqlTables: readonly TableSpec[],
  drizzleMap: ReadonlyMap<string, TableSpec>,
): readonly string[] {
  const errors: string[] = [];
  const publicSqlTables = sqlTables.filter(
    (table) => table.schema === "public",
  );
  const publicSqlMap = new Map(
    publicSqlTables.map((table) => [table.name, table]),
  );

  for (const [name, drizzleTable] of drizzleMap) {
    if (name === "channel_members") {
      errors.push(
        "forbidden Drizzle table channel_members found (ADR 0002 D1)",
      );
    }
    const sqlTable = publicSqlMap.get(name);
    if (sqlTable === undefined) {
      errors.push(
        `Drizzle table public.${name} is missing from declarative SQL`,
      );
      continue;
    }
    for (const [colName, drizzleCol] of drizzleTable.columns) {
      const sqlCol = sqlTable.columns.get(colName);
      if (sqlCol === undefined) {
        errors.push(`Drizzle column ${name}.${colName} missing from SQL`);
        continue;
      }
      if (sqlCol.sqlType !== drizzleCol.sqlType) {
        errors.push(
          `column type drift on ${name}.${colName}: SQL=${sqlCol.sqlType}, Drizzle=${drizzleCol.sqlType}`,
        );
      }
      if (sqlCol.notNull !== drizzleCol.notNull) {
        errors.push(
          `column nullability drift on ${name}.${colName}: SQL notNull=${String(sqlCol.notNull)}, Drizzle notNull=${String(drizzleCol.notNull)}`,
        );
      }
    }
    for (const colName of sqlTable.columns.keys()) {
      if (!drizzleTable.columns.has(colName)) {
        errors.push(
          `SQL column ${name}.${colName} missing from Drizzle schema`,
        );
      }
    }
  }

  for (const sqlTable of publicSqlTables) {
    if (!drizzleMap.has(sqlTable.name)) {
      errors.push(
        `SQL table public.${sqlTable.name} missing from Drizzle schema`,
      );
    }
  }

  return errors;
}

async function checkLiveDatabase(
  connectionString: string,
  sqlTables: readonly TableSpec[],
): Promise<readonly string[]> {
  const errors: string[] = [];
  const client = postgres(connectionString, { max: 1, prepare: false });
  try {
    const rlsRows = await client<
      {
        nspname: string;
        relname: string;
        relrowsecurity: boolean;
        relforcerowsecurity: boolean;
      }[]
    >`select n.nspname, c.relname, c.relrowsecurity, c.relforcerowsecurity
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname in ('public', 'private')
        and c.relkind = 'r'`;

    const rlsMap = new Map(
      rlsRows.map((row) => [`${row.nspname}.${row.relname}`, row]),
    );
    for (const table of sqlTables) {
      const key = `${table.schema}.${table.name}`;
      const live = rlsMap.get(key);
      if (live === undefined) {
        errors.push(`live database missing table ${key}`);
      } else if (!live.relrowsecurity || !live.relforcerowsecurity) {
        errors.push(
          `live database table ${key} lacks FORCE ROW LEVEL SECURITY`,
        );
      }
    }

    const roleRows = await client<
      {
        rolname: string;
        rolsuper: boolean;
        rolbypassrls: boolean;
        rolinherit: boolean;
      }[]
    >`select rolname, rolsuper, rolbypassrls, rolinherit
      from pg_roles
      where rolname in ('nech_runtime', 'nech_tenant', 'nech_worker', 'nech_audit_reader')`;

    if (roleRows.length !== 4) {
      errors.push(
        `expected 4 restricted nech_* roles in live DB, found ${roleRows.length}`,
      );
    }
    for (const role of roleRows) {
      if (role.rolsuper || role.rolbypassrls || role.rolinherit) {
        errors.push(
          `restricted role ${role.rolname} has forbidden privilege flags`,
        );
      }
    }
  } finally {
    await client.end({ timeout: 5 });
  }
  return errors;
}

export async function checkSchemaDrift(
  options: SchemaDriftOptions = {},
): Promise<Result<SchemaDriftSummary, readonly string[]>> {
  const schemasDir = options.schemasDir ?? DEFAULT_SCHEMAS_DIR;
  const migrationsDir = options.migrationsDir ?? DEFAULT_MIGRATIONS_DIR;
  const drizzleTables = options.drizzleTables ?? publicSchema;

  const schemaSqlResult = loadConcatenatedSql(schemasDir);
  if (!schemaSqlResult.ok) {
    return { ok: false, error: [schemaSqlResult.error] };
  }
  const migrationSqlResult = loadConcatenatedSql(migrationsDir);
  if (!migrationSqlResult.ok) {
    return { ok: false, error: [migrationSqlResult.error] };
  }

  const errors: string[] = [];
  const normalizeBody = (text: string): string =>
    text.replace(/\s+/g, " ").trim();
  if (
    normalizeBody(schemaSqlResult.value) !==
    normalizeBody(migrationSqlResult.value)
  ) {
    errors.push(
      "hand-written migrations under packages/supabase/supabase/migrations drifted from declarative schemas/*.sql",
    );
  }

  const sqlTables = parseSqlTables(schemaSqlResult.value);
  const drizzleMap = extractDrizzleTables(drizzleTables);

  errors.push(...checkSqlSecurityInvariants(schemaSqlResult.value, sqlTables));
  errors.push(...compareTables(sqlTables, drizzleMap));

  let liveChecked = false;
  if (options.liveConnectionString !== undefined) {
    liveChecked = true;
    const liveErrors = await checkLiveDatabase(
      options.liveConnectionString,
      sqlTables,
    );
    errors.push(...liveErrors);
  }

  if (errors.length > 0) {
    return { ok: false, error: errors };
  }
  return {
    ok: true,
    value: {
      sqlTables: sqlTables.length,
      drizzleTables: drizzleMap.size,
      liveChecked,
    },
  };
}

async function main(args: readonly string[]): Promise<number> {
  const liveFlag = args.includes("--live");
  const liveUrl = liveFlag
    ? (process.env.NECH_DRIFT_DB_URL ??
      "postgresql://postgres:postgres@127.0.0.1:55322/postgres")
    : process.env.NECH_DRIFT_DB_URL;

  const verdict = await checkSchemaDrift(
    liveUrl !== undefined ? { liveConnectionString: liveUrl } : {},
  );
  if (!verdict.ok) {
    for (const issue of verdict.error) {
      process.stderr.write(`FAIL schema:drift: ${issue}\n`);
    }
    return 1;
  }
  process.stdout.write(
    `PASS schema:drift (${verdict.value.sqlTables} SQL tables, ${verdict.value.drizzleTables} Drizzle tables, live=${String(verdict.value.liveChecked)}).\n`,
  );
  return 0;
}

if (import.meta.main) {
  process.exit(await main(Bun.argv.slice(2)));
}
