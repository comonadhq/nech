import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { getTableConfig, PgDialect, type PgTable } from "drizzle-orm/pg-core";
import postgres from "postgres";
import { publicSchema } from "../packages/db/src/schema/workspaces";
import type { Result } from "./result";
import { stackSetting } from "./stack-settings";
import {
  renderWorkspaceBlockedTermsBody,
  WORKSPACE_BLOCKED_TERMS_FUNCTION_SIGNATURE,
} from "./workspace-naming-sql";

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

const RESTRICTED_ROLES = [
  "nech_runtime",
  "nech_worker_runtime",
  "nech_tenant",
  "nech_worker",
  "nech_audit_reader",
  "nech_auth_helper",
  "nech_audit_writer",
  "nech_bootstrap_writer",
  "nech_message_writer",
  "nech_ticket_writer",
  "nech_connection_writer",
  "nech_delivery_writer",
  "nech_oauth_writer",
  "nech_request_writer",
  "nech_artefact_writer",
  "nech_handoff_writer",
  "nech_knowledge_writer",
  "nech_memory_writer",
  "nech_connect_writer",
  "nech_governance_writer",
  "nech_adapter_writer",
  "nech_billing_writer",
  "nech_compliance_writer",
  "nech_mcp_events_writer",
  "nech_oversight_reader",
] as const;

const LOGIN_RESTRICTED_ROLES = new Set<string>([
  "nech_runtime",
  "nech_worker_runtime",
]);

const POLICY_CHECKED_ROLES = new Set<string>([
  "nech_tenant",
  "nech_worker",
  "nech_audit_reader",
  "nech_auth_helper",
  "nech_audit_writer",
  "nech_bootstrap_writer",
  "nech_message_writer",
  "nech_ticket_writer",
  "nech_connection_writer",
  "nech_delivery_writer",
  "nech_oauth_writer",
  "nech_request_writer",
  "nech_artefact_writer",
  "nech_handoff_writer",
  "nech_knowledge_writer",
  "nech_memory_writer",
  "nech_connect_writer",
  "nech_governance_writer",
  "nech_adapter_writer",
  "nech_billing_writer",
  "nech_compliance_writer",
  "nech_mcp_events_writer",
  "nech_oversight_reader",
]);

const AUDITED_ROLES = [
  "public",
  "anon",
  "authenticated",
  "nech_runtime",
  "nech_worker_runtime",
  "nech_tenant",
  "nech_worker",
  "nech_audit_reader",
  "nech_auth_helper",
  "nech_audit_writer",
  "nech_bootstrap_writer",
  "nech_message_writer",
  "nech_ticket_writer",
  "nech_connection_writer",
  "nech_delivery_writer",
  "nech_oauth_writer",
  "nech_request_writer",
  "nech_artefact_writer",
  "nech_handoff_writer",
  "nech_knowledge_writer",
  "nech_memory_writer",
  "nech_connect_writer",
  "nech_governance_writer",
  "nech_adapter_writer",
  "nech_billing_writer",
  "nech_compliance_writer",
  "nech_mcp_events_writer",
  "nech_oversight_reader",
] as const;

const AUDITED_ROLE_SET = new Set<string>(AUDITED_ROLES);

export interface GrantSpecs {
  readonly tableGrants: ReadonlySet<string>;
  readonly columnGrants: ReadonlySet<string>;
  readonly policyRequiredActions: ReadonlySet<string>;
}

export interface FunctionSpec {
  readonly signature: string;
  readonly schema: string;
  readonly name: string;
  readonly securityDefiner: boolean;
  readonly owner: string;
  readonly hasEmptySearchPath: boolean;
  readonly body: string;
  readonly executeRoles: ReadonlySet<string>;
}

export interface TriggerSpec {
  readonly key: string;
  readonly definition: string;
}

export interface ColumnSpec {
  readonly name: string;
  readonly sqlType: string;
  readonly notNull: boolean;
}

export interface TableSpec {
  readonly schema: string;
  readonly name: string;
  readonly columns: ReadonlyMap<string, ColumnSpec>;
  readonly primaryKey: string | null;
  readonly uniqueConstraints: ReadonlySet<string>;
  readonly foreignKeys: ReadonlySet<string>;
  readonly uniqueIndexes: ReadonlySet<string>;
}

export interface PolicySpec {
  readonly schema: string;
  readonly table: string;
  readonly name: string;
  readonly permissive: "PERMISSIVE" | "RESTRICTIVE";
  readonly cmd: "ALL" | "SELECT" | "INSERT" | "UPDATE" | "DELETE";
  readonly roles: readonly string[];
  readonly usingExpr: string | null;
  readonly withCheckExpr: string | null;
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
  if (lowered === "bool" || lowered === "boolean") return "boolean";
  if (lowered === "text[]" || lowered === "array") return "text[]";
  return lowered;
}

function formatForeignKey(
  columns: readonly string[],
  refSchema: string,
  refTable: string,
  refColumns: readonly string[],
): string {
  const cols = columns.map((col) => col.trim().toLowerCase()).join(",");
  const refs = refColumns.map((col) => col.trim().toLowerCase()).join(",");
  return `(${cols})->${refSchema.toLowerCase()}.${refTable.toLowerCase()}(${refs})`;
}

const DOLLAR_TAG_STICKY =
  /\$(?:[A-Za-z_\u0080-\uFFFF][A-Za-z0-9_\u0080-\uFFFF]*)?\$/y;

function readSqlQuotedTokenEnd(
  text: string,
  start: number,
): number | undefined {
  const code = text.charCodeAt(start);
  if ((code === 101 || code === 69) && text.charCodeAt(start + 1) === 39) {
    let cursor = start + 2;
    const len = text.length;
    while (cursor < len) {
      const c = text.charCodeAt(cursor);
      if (c === 92) {
        cursor += 2;
      } else if (c === 39) {
        if (text.charCodeAt(cursor + 1) === 39) {
          cursor += 2;
        } else {
          return cursor + 1;
        }
      } else {
        cursor += 1;
      }
    }
    return len;
  }
  if (code === 39 || code === 34) {
    const quoteChar = code === 39 ? "'" : '"';
    let cursor = start + 1;
    const len = text.length;
    while (cursor < len) {
      const nextQuote = text.indexOf(quoteChar, cursor);
      if (nextQuote === -1) return len;
      if (text.charCodeAt(nextQuote + 1) === code) {
        cursor = nextQuote + 2;
      } else {
        return nextQuote + 1;
      }
    }
    return len;
  }
  if (code === 36) {
    DOLLAR_TAG_STICKY.lastIndex = start;
    const tagMatch = DOLLAR_TAG_STICKY.exec(text);
    if (tagMatch !== null) {
      const tag = tagMatch[0];
      const endPos = text.indexOf(tag, start + tag.length);
      if (endPos !== -1) {
        return endPos + tag.length;
      }
    }
  }
  return undefined;
}

function stripSqlQuotedLiterals(text: string): string {
  const parts: string[] = [];
  let chunkStart = 0;
  let index = 0;
  const len = text.length;
  while (index < len) {
    const code = text.charCodeAt(index);
    if (
      code === 39 ||
      code === 34 ||
      code === 36 ||
      code === 101 ||
      code === 69
    ) {
      const tokenEnd = readSqlQuotedTokenEnd(text, index);
      if (tokenEnd !== undefined) {
        if (code !== 34) {
          if (index > chunkStart) {
            parts.push(text.slice(chunkStart, index));
          }
          parts.push("''");
          chunkStart = tokenEnd;
        }
        index = tokenEnd;
        continue;
      }
    }
    index += 1;
  }
  if (chunkStart === 0) return text;
  if (chunkStart < len) {
    parts.push(text.slice(chunkStart));
  }
  return parts.join("");
}

export function stripSqlComments(sqlText: string): string {
  const parts: string[] = [];
  let chunkStart = 0;
  let index = 0;
  const len = sqlText.length;

  while (index < len) {
    const code = sqlText.charCodeAt(index);

    if (code === 45 && sqlText.charCodeAt(index + 1) === 45) {
      if (index > chunkStart) {
        parts.push(sqlText.slice(chunkStart, index));
      }
      const nl = sqlText.indexOf("\n", index + 2);
      index = nl === -1 ? len : nl;
      chunkStart = index;
      continue;
    }

    if (code === 47 && sqlText.charCodeAt(index + 1) === 42) {
      if (index > chunkStart) {
        parts.push(sqlText.slice(chunkStart, index));
      }
      index += 2;
      let depth = 1;
      while (index < len && depth > 0) {
        const c = sqlText.charCodeAt(index);
        if (c === 47 && sqlText.charCodeAt(index + 1) === 42) {
          depth += 1;
          index += 2;
        } else if (c === 42 && sqlText.charCodeAt(index + 1) === 47) {
          depth -= 1;
          index += 2;
        } else {
          index += 1;
        }
      }
      parts.push(" ");
      chunkStart = index;
      continue;
    }

    if (
      code === 39 ||
      code === 34 ||
      code === 36 ||
      code === 101 ||
      code === 69
    ) {
      const tokenEnd = readSqlQuotedTokenEnd(sqlText, index);
      if (tokenEnd !== undefined) {
        index = tokenEnd;
        continue;
      }
    }

    index += 1;
  }

  if (chunkStart === 0) return sqlText;
  if (chunkStart < len) {
    parts.push(sqlText.slice(chunkStart));
  }
  return parts.join("");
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
  let index = 0;
  while (index < body.length) {
    const tokenEnd = readSqlQuotedTokenEnd(body, index);
    if (tokenEnd !== undefined) {
      index = tokenEnd;
      continue;
    }
    const ch = body[index];
    if (ch === "(") depth += 1;
    else if (ch === ")") depth -= 1;
    else if (ch === "," && depth === 0) {
      parts.push(body.slice(start, index).trim());
      start = index + 1;
    }
    index += 1;
  }
  const tail = body.slice(start).trim();
  if (tail !== "") parts.push(tail);
  return parts;
}

function formatUniqueIndex(
  indexName: string,
  columns: readonly string[],
  predicate: string | null,
): string {
  const cols = columns.map((col) => col.trim().toLowerCase()).join(",");
  const normalized = normalizePolicyExpr(predicate);
  const arrayComparison = normalized?.match(
    /^([a-z_][a-z_0-9]*) = any array\[('[^']*'(?:, '[^']*')*)\]$/,
  );
  const normPred = arrayComparison
    ? `${arrayComparison[1]} in ${arrayComparison[2]}`
    : normalized;
  return normPred === null || normPred === ""
    ? `${indexName.toLowerCase()}(${cols})`
    : `${indexName.toLowerCase()}(${cols}) where ${normPred}`;
}

function parseSqlTablesFromStripped(
  stripped: string,
  statements: readonly string[],
): readonly TableSpec[] {
  const tables: TableSpec[] = [];
  const namedUniques = new Map<string, string>();
  const uniquePattern =
    /^(?:constraint\s+([a-z_][a-z0-9_]*)\s+)?unique(?:\s+nulls\s+(?:not\s+)?distinct)?\s*\(([^)]+)\)/i;
  function recordUnique(
    table: string,
    clause: string,
    uniques: Set<string>,
  ): boolean {
    const match = uniquePattern.exec(clause);
    if (!match?.[2]) return false;
    const columns = "(" + match[2].replace(/\s/g, "").toLowerCase() + ")";
    uniques.add(columns);
    if (match[1])
      namedUniques.set(table + "." + match[1].toLowerCase(), columns);
    return true;
  }
  const headerPattern =
    /create\s+table\s+(?:if\s+not\s+exists\s+)?([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)\s*\(/gi;

  for (const match of stripped.matchAll(headerPattern)) {
    const schema = match[1]?.toLowerCase();
    const name = match[2]?.toLowerCase();
    const startIndex = match.index;
    if (schema === undefined || name === undefined || startIndex === undefined)
      continue;

    const openParen = stripped.indexOf("(", startIndex);
    if (openParen === -1) continue;
    let depth = 0;
    let closeParen = -1;
    let cursor = openParen;
    while (cursor < stripped.length) {
      const tokenEnd = readSqlQuotedTokenEnd(stripped, cursor);
      if (tokenEnd !== undefined) {
        cursor = tokenEnd;
        continue;
      }
      const ch = stripped[cursor];
      if (ch === "(") depth += 1;
      else if (ch === ")") {
        depth -= 1;
        if (depth === 0) {
          closeParen = cursor;
          break;
        }
      }
      cursor += 1;
    }
    if (closeParen === -1) continue;

    const body = stripped.slice(openParen + 1, closeParen);
    const columns = new Map<string, ColumnSpec>();
    let primaryKey: string | null = null;
    const uniqueConstraints = new Set<string>();
    const foreignKeys = new Set<string>();
    for (const rawItem of splitTopLevelCommas(body)) {
      const normalized = rawItem.replace(/\s+/g, " ").trim();
      if (normalized === "") continue;

      const fkMatch =
        /^(?:constraint\s+[a-z_][a-z0-9_]*\s+)?foreign\s+key\s*\(([^)]+)\)\s+references\s+([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)\s*\(([^)]+)\)/i.exec(
          normalized,
        );
      if (fkMatch !== null) {
        const localCols = fkMatch[1]?.split(",") ?? [];
        const refSchema = fkMatch[2];
        const refTable = fkMatch[3];
        const refCols = fkMatch[4]?.split(",") ?? [];
        if (refSchema !== undefined && refTable !== undefined) {
          foreignKeys.add(
            formatForeignKey(localCols, refSchema, refTable, refCols),
          );
        }
        continue;
      }

      const pkMatch =
        /^(?:constraint\s+[a-z_][a-z0-9_]*\s+)?primary\s+key\s*\(([^)]+)\)/i.exec(
          normalized,
        );
      if (pkMatch !== null) {
        primaryKey = (pkMatch[1] ?? "")
          .split(",")
          .map((col) => col.trim().toLowerCase())
          .join(",");
        continue;
      }

      if (recordUnique(schema + "." + name, normalized, uniqueConstraints))
        continue;
      if (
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
      const rest = stripSqlQuotedLiterals(colMatch[3] ?? "");
      if (colName === undefined || rawType === undefined) continue;
      if (/\bprimary\s+key\b/i.test(rest)) {
        primaryKey = colName;
      }
      if (/\bunique\b/i.test(rest)) {
        uniqueConstraints.add(`(${colName})`);
      }
      columns.set(colName, {
        name: colName,
        sqlType: normalizeSqlType(rawType),
        notNull:
          /\bnot\s+null\b/i.test(rest) || /\bprimary\s+key\b/i.test(rest),
      });
    }
    tables.push({
      schema,
      name,
      columns,
      primaryKey,
      uniqueConstraints,
      foreignKeys,
      uniqueIndexes: new Set<string>(),
    });
  }

  const indexPattern =
    /^create\s+unique\s+index\s+(?:concurrently\s+)?(?:if\s+not\s+exists\s+)?([a-z_][a-z0-9_]*)\s+on\s+(?:only\s+)?([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)\s*(?:using\s+[a-z_][a-z0-9_]*\s*)?\(([^)]+)\)(?:\s+include\s*\([^)]+\))?(?:\s+nulls\s+(?:not\s+)?distinct)?(?:\s+with\s*\([^)]+\))?(?:\s+tablespace\s+[a-z_][a-z0-9_]*)?(?:\s+where\s+([\s\S]+))?$/i;
  const byKey = new Map(
    tables.map((table) => [`${table.schema}.${table.name}`, table]),
  );

  const alterTablePattern =
    /^alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)\s+([\s\S]+)$/i;

  for (const stmt of statements) {
    const alterMatch = alterTablePattern.exec(stmt);
    if (alterMatch !== null) {
      const schema = alterMatch[1]?.toLowerCase();
      const tableName = alterMatch[2]?.toLowerCase();
      const clausesRaw = alterMatch[3];
      if (
        schema !== undefined &&
        tableName !== undefined &&
        clausesRaw !== undefined
      ) {
        const target = byKey.get(`${schema}.${tableName}`);
        if (target !== undefined) {
          const mutableColumns = new Map(target.columns);
          const mutableUniques = new Set(target.uniqueConstraints);
          const mutableFks = new Set(target.foreignKeys);
          for (const rawClause of splitTopLevelCommas(clausesRaw)) {
            const clause = rawClause.replace(/\s+/g, " ").trim();
            const addColMatch =
              /^add\s+(?:column\s+)?(?:if\s+not\s+exists\s+)?([a-z_][a-z0-9_]*)\s+([a-z0-9_]+(?:\[\])?(?:\s+with\s+time\s+zone)?)(.*)$/i.exec(
                clause,
              );
            if (
              addColMatch !== null &&
              !/^add\s+(?:constraint|unique|foreign|primary|check)\b/i.test(
                clause,
              )
            ) {
              const colName = addColMatch[1]?.toLowerCase();
              const rawType = addColMatch[2];
              const rest = stripSqlQuotedLiterals(addColMatch[3] ?? "");
              if (colName !== undefined && rawType !== undefined) {
                if (/\bunique\b/i.test(rest)) {
                  mutableUniques.add(`(${colName})`);
                }
                mutableColumns.set(colName, {
                  name: colName,
                  sqlType: normalizeSqlType(rawType),
                  notNull:
                    /\bnot\s+null\b/i.test(rest) ||
                    /\bprimary\s+key\b/i.test(rest),
                });
              }
              continue;
            }
            const alterColNullMatch =
              /^alter\s+(?:column\s+)?([a-z_][a-z0-9_]*)\s+(drop|set)\s+not\s+null$/i.exec(
                clause,
              );
            if (alterColNullMatch !== null) {
              const colName = alterColNullMatch[1]?.toLowerCase();
              const action = alterColNullMatch[2]?.toLowerCase();
              if (colName !== undefined && action !== undefined) {
                const existingCol = mutableColumns.get(colName);
                if (existingCol !== undefined) {
                  mutableColumns.set(colName, {
                    ...existingCol,
                    notNull: action === "set",
                  });
                }
              }
              continue;
            }
            const drop =
              /^drop\s+constraint\s+(?:if\s+exists\s+)?([a-z_][a-z0-9_]*)/i.exec(
                clause,
              );
            const table = schema + "." + tableName;
            if (drop?.[1]) {
              const key = table + "." + drop[1].toLowerCase();
              const columns = namedUniques.get(key);
              if (columns) mutableUniques.delete(columns);
              namedUniques.delete(key);
              continue;
            }
            if (
              /^add /i.test(clause) &&
              recordUnique(table, clause.slice(4), mutableUniques)
            )
              continue;
            const addFkMatch =
              /^add\s+(?:constraint\s+[a-z_][a-z0-9_]*\s+)?foreign\s+key\s*\(([^)]+)\)\s+references\s+([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)\s*\(([^)]+)\)/i.exec(
                clause,
              );
            if (addFkMatch !== null) {
              const localCols = addFkMatch[1]?.split(",") ?? [];
              const refSchema = addFkMatch[2];
              const refTable = addFkMatch[3];
              const refCols = addFkMatch[4]?.split(",") ?? [];
              if (refSchema !== undefined && refTable !== undefined) {
                mutableFks.add(
                  formatForeignKey(localCols, refSchema, refTable, refCols),
                );
              }
            }
          }
          byKey.set(`${schema}.${tableName}`, {
            ...target,
            columns: mutableColumns,
            uniqueConstraints: mutableUniques,
            foreignKeys: mutableFks,
          });
        }
      }
      continue;
    }

    const match = indexPattern.exec(stmt);
    if (match === null) continue;
    const indexName = match[1]?.toLowerCase();
    const schema = match[2]?.toLowerCase();
    const tableName = match[3]?.toLowerCase();
    const cols = (match[4] ?? "").split(",");
    const predicate = match[5] ?? null;
    if (
      indexName === undefined ||
      schema === undefined ||
      tableName === undefined
    ) {
      continue;
    }
    const target = byKey.get(`${schema}.${tableName}`);
    if (target !== undefined) {
      const mutable = new Set(target.uniqueIndexes);
      mutable.add(formatUniqueIndex(indexName, cols, predicate));
      byKey.set(`${schema}.${tableName}`, {
        ...target,
        uniqueIndexes: mutable,
      });
    }
  }
  return [...byKey.values()];
}

export function parseSqlTables(sqlText: string): readonly TableSpec[] {
  const stripped = stripSqlComments(sqlText);
  return parseSqlTablesFromStripped(
    stripped,
    splitTopLevelStatements(stripped),
  );
}

function extractDrizzleTables(
  tablesObj: Readonly<Record<string, PgTable>>,
): ReadonlyMap<string, TableSpec> {
  const dialect = new PgDialect();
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
    const foreignKeys = new Set<string>();
    for (const fk of config.foreignKeys) {
      const ref = fk.reference();
      const refTableConfig = getTableConfig(ref.foreignTable);
      foreignKeys.add(
        formatForeignKey(
          ref.columns.map((col) => col.name),
          refTableConfig.schema ?? "public",
          refTableConfig.name,
          ref.foreignColumns.map((col) => col.name),
        ),
      );
    }
    const uniqueIndexes = new Set<string>();
    for (const idx of config.indexes) {
      if (!idx.config.unique) continue;
      const idxName = idx.config.name?.toLowerCase();
      if (idxName === undefined) continue;
      const cols = idx.config.columns
        .map((col) =>
          "name" in col && typeof col.name === "string"
            ? col.name.toLowerCase()
            : "",
        )
        .filter((name) => name !== "");
      const whereSql =
        idx.config.where !== undefined
          ? dialect.sqlToQuery(idx.config.where).sql
          : null;
      uniqueIndexes.add(formatUniqueIndex(idxName, cols, whereSql));
    }
    let primaryKey: string | null = null;
    if (config.primaryKeys.length > 0) {
      const firstPk = config.primaryKeys[0];
      if (firstPk !== undefined) {
        primaryKey = firstPk.columns
          .map((col) => col.name.toLowerCase())
          .join(",");
      }
    } else {
      const colPks = config.columns
        .filter((col) => col.primary)
        .map((col) => col.name.toLowerCase());
      if (colPks.length > 0) primaryKey = colPks.join(",");
    }

    const uniqueConstraints = new Set<string>();
    for (const uniq of config.uniqueConstraints) {
      uniqueConstraints.add(
        `(${uniq.columns.map((col) => col.name.toLowerCase()).join(",")})`,
      );
    }
    for (const column of config.columns) {
      if (column.isUnique) {
        uniqueConstraints.add(`(${column.name.toLowerCase()})`);
      }
    }

    result.set(config.name, {
      schema: config.schema ?? "public",
      name: config.name,
      columns,
      primaryKey,
      uniqueConstraints,
      foreignKeys,
      uniqueIndexes,
    });
  }
  return result;
}

function expandTablePrivilegeActions(action: string): readonly string[] {
  if (action === "all" || action === "all privileges") {
    return [
      "select",
      "insert",
      "update",
      "delete",
      "truncate",
      "references",
      "trigger",
    ];
  }
  if (
    action === "select" ||
    action === "insert" ||
    action === "update" ||
    action === "delete" ||
    action === "truncate" ||
    action === "references" ||
    action === "trigger"
  ) {
    return [action];
  }
  return [];
}

function extractGrantSpecsFromStatements(
  statements: readonly string[],
): GrantSpecs {
  const tableGrants = new Set<string>();
  const columnGrants = new Set<string>();
  const grantTablePattern =
    /^grant\s+([\s\S]+?)\s+on\s+table\s+([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)\s+to\s+([\s\S]+)$/i;
  const revokeTablePattern =
    /^revoke\s+([\s\S]+?)\s+on\s+table\s+([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)\s+from\s+([\s\S]+)$/i;
  const revokeAllSchemaTablesPattern =
    /^revoke\s+([\s\S]+?)\s+on\s+all\s+tables\s+in\s+schema\s+([a-z_][a-z0-9_]*)\s+from\s+([\s\S]+)$/i;

  for (const stmt of statements) {
    const revokeAllMatch = revokeAllSchemaTablesPattern.exec(stmt);
    if (revokeAllMatch !== null) {
      const privList = revokeAllMatch[1] ?? "";
      const schema = revokeAllMatch[2]?.toLowerCase();
      const roleList = revokeAllMatch[3] ?? "";
      if (schema === undefined) continue;
      const roles = new Set(
        roleList
          .split(",")
          .map((raw) => raw.trim().toLowerCase())
          .filter((role) => AUDITED_ROLE_SET.has(role)),
      );
      const actions = new Set<string>();
      for (const rawPriv of splitTopLevelCommas(privList)) {
        for (const act of expandTablePrivilegeActions(
          rawPriv.trim().toLowerCase(),
        )) {
          actions.add(act);
        }
      }
      for (const key of tableGrants) {
        const [qualified, role, act] = key.split("|");
        if (
          qualified?.startsWith(`${schema}.`) &&
          role !== undefined &&
          roles.has(role) &&
          act !== undefined &&
          actions.has(act)
        ) {
          tableGrants.delete(key);
        }
      }
      for (const key of columnGrants) {
        const [qualified, role, act] = key.split("|");
        if (
          qualified?.startsWith(`${schema}.`) &&
          role !== undefined &&
          roles.has(role) &&
          act !== undefined &&
          actions.has(act)
        ) {
          columnGrants.delete(key);
        }
      }
      continue;
    }

    const revokeMatch = revokeTablePattern.exec(stmt);
    if (revokeMatch !== null) {
      const privList = revokeMatch[1];
      const schema = revokeMatch[2]?.toLowerCase();
      const table = revokeMatch[3]?.toLowerCase();
      const roleList = revokeMatch[4];
      if (
        privList === undefined ||
        schema === undefined ||
        table === undefined ||
        roleList === undefined
      ) {
        continue;
      }
      const qualified = `${schema}.${table}`;
      const roles = roleList
        .split(",")
        .map((raw) => raw.trim().toLowerCase())
        .filter((role) => AUDITED_ROLE_SET.has(role));

      for (const rawPriv of splitTopLevelCommas(privList)) {
        const colMatch =
          /^(select|insert|update|references)\s*\(([^)]+)\)$/i.exec(
            rawPriv.trim(),
          );
        if (colMatch !== null) {
          const action = colMatch[1]?.toLowerCase();
          const cols = (colMatch[2] ?? "")
            .split(",")
            .map((col) => col.trim().toLowerCase())
            .filter((col) => col !== "");
          if (action === undefined) continue;
          for (const role of roles) {
            for (const col of cols) {
              columnGrants.delete(`${qualified}|${role}|${action}|${col}`);
            }
          }
          continue;
        }
        const expandedActions = expandTablePrivilegeActions(
          rawPriv.trim().toLowerCase(),
        );
        for (const role of roles) {
          for (const act of expandedActions) {
            tableGrants.delete(`${qualified}|${role}|${act}`);
            const prefix = `${qualified}|${role}|${act}|`;
            for (const colKey of columnGrants) {
              if (colKey.startsWith(prefix)) {
                columnGrants.delete(colKey);
              }
            }
          }
        }
      }
      continue;
    }

    const grantMatch = grantTablePattern.exec(stmt);
    if (grantMatch === null) continue;
    const privList = grantMatch[1];
    const schema = grantMatch[2]?.toLowerCase();
    const table = grantMatch[3]?.toLowerCase();
    const roleList = grantMatch[4];
    if (
      privList === undefined ||
      schema === undefined ||
      table === undefined ||
      roleList === undefined
    ) {
      continue;
    }

    const qualified = `${schema}.${table}`;
    const roles = roleList
      .split(",")
      .map((raw) => raw.trim().toLowerCase())
      .filter((role) => AUDITED_ROLE_SET.has(role));

    for (const rawPriv of splitTopLevelCommas(privList)) {
      const colMatch =
        /^(select|insert|update|references)\s*\(([^)]+)\)$/i.exec(
          rawPriv.trim(),
        );
      if (colMatch !== null) {
        const action = colMatch[1]?.toLowerCase();
        const cols = (colMatch[2] ?? "")
          .split(",")
          .map((col) => col.trim().toLowerCase())
          .filter((col) => col !== "");
        if (action === undefined) continue;
        for (const role of roles) {
          for (const col of cols) {
            columnGrants.add(`${qualified}|${role}|${action}|${col}`);
          }
        }
        continue;
      }

      const expandedActions = expandTablePrivilegeActions(
        rawPriv.trim().toLowerCase(),
      );
      for (const role of roles) {
        for (const act of expandedActions) {
          tableGrants.add(`${qualified}|${role}|${act}`);
        }
      }
    }
  }

  const policyRequiredActions = new Set<string>();
  for (const key of tableGrants) {
    const [qualified, role, act] = key.split("|");
    if (
      qualified !== undefined &&
      role !== undefined &&
      act !== undefined &&
      POLICY_CHECKED_ROLES.has(role) &&
      (act === "select" ||
        act === "insert" ||
        act === "update" ||
        act === "delete")
    ) {
      policyRequiredActions.add(`${qualified}|${role}|${act}`);
    }
  }
  for (const key of columnGrants) {
    const [qualified, role, act] = key.split("|");
    if (
      qualified !== undefined &&
      role !== undefined &&
      act !== undefined &&
      POLICY_CHECKED_ROLES.has(role) &&
      (act === "select" || act === "insert" || act === "update")
    ) {
      policyRequiredActions.add(`${qualified}|${role}|${act}`);
    }
  }

  return { tableGrants, columnGrants, policyRequiredActions };
}

function normalizePgArgType(rawParam: string): string {
  const withoutDefault = rawParam
    .replace(/\s+(?:default|=)\s+[\s\S]*$/i, "")
    .replace(/^(?:in|out|inout|variadic)\s+/i, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
  const knownTypePattern =
    /^(?:uuid|text|bytea|integer|int4|bigint|int8|boolean|bool|jsonb|tsvector|tsquery|timestamptz|timestamp\s+with\s+time\s+zone|timestamp\s+without\s+time\s+zone|double\s+precision|character\s+varying)(?:\[\])?$/;
  const typePart = knownTypePattern.test(withoutDefault)
    ? withoutDefault
    : withoutDefault.replace(/^[a-z_][a-z0-9_]*\s+/, "");
  if (typePart === "timestamptz") return "timestamp with time zone";
  if (typePart === "int4") return "integer";
  if (typePart === "int8") return "bigint";
  if (typePart === "bool") return "boolean";
  return typePart;
}

function normalizeFunctionArgs(rawArgs: string): string {
  const trimmed = rawArgs.trim();
  if (trimmed === "") return "";
  return splitTopLevelCommas(trimmed).map(normalizePgArgType).join(", ");
}

function normalizeSqlOutsideStrings(
  text: string,
  options: { readonly lowercase: boolean; readonly policyMode?: boolean },
): string {
  const parts: string[] = [];
  let hasOutput = false;
  let lastChar = "";
  let index = 0;
  const len = text.length;
  let pendingSpace = false;

  const pushPart = (segment: string): void => {
    if (segment.length === 0) return;
    parts.push(segment);
    hasOutput = true;
    lastChar = segment[segment.length - 1] ?? lastChar;
  };

  const flushOutside = (chunk: string): void => {
    if (chunk.length === 0) return;
    let normalized = options.lowercase ? chunk.toLowerCase() : chunk;
    if (!options.policyMode) {
      const collapsed = normalized.trim().replace(/\s+/g, " ");
      if (collapsed === "") {
        if (hasOutput) {
          pendingSpace = true;
        }
        return;
      }
      if (hasOutput && (pendingSpace || /^\s/.test(normalized))) {
        pushPart(" ");
      }
      pushPart(collapsed);
      pendingSpace = /\s$/.test(normalized);
      return;
    }

    normalized = normalized
      .replace(/!=/g, "<>")
      .replace(/\b(from|join)\s+public\./g, "$1 ")
      .replace(/\s*,\s*/g, ", ")
      .replace(/\(\s+/g, "(")
      .replace(/\s+\)/g, ")");
    for (let cursor = 0; cursor < normalized.length; cursor += 1) {
      const ch = normalized[cursor];
      if (ch === undefined) continue;
      if (/\s/.test(ch)) {
        if (hasOutput && lastChar !== "(") {
          pendingSpace = true;
        }
      } else {
        if (pendingSpace && ch !== ")" && ch !== ",") {
          pushPart(" ");
        }
        pendingSpace = false;
        pushPart(ch);
        if (ch === ",") {
          pendingSpace = true;
        }
      }
    }
  };

  let outsideStart = 0;
  while (index < len) {
    const code = text.charCodeAt(index);
    if (
      code === 39 ||
      code === 34 ||
      code === 36 ||
      code === 101 ||
      code === 69
    ) {
      const tokenEnd = readSqlQuotedTokenEnd(text, index);
      if (tokenEnd !== undefined) {
        flushOutside(text.slice(outsideStart, index));
        if (pendingSpace) {
          pushPart(" ");
          pendingSpace = false;
        }
        pushPart(text.slice(index, tokenEnd));
        index = tokenEnd;
        if (
          options.policyMode &&
          (code === 39 || code === 36) &&
          text.slice(index, index + 6).toLowerCase() === "::text"
        ) {
          index += 6;
        }
        outsideStart = index;
        continue;
      }
    }
    index += 1;
  }
  flushOutside(text.slice(outsideStart));
  return parts.join("");
}

function normalizeSqlBody(rawBody: string): string {
  return normalizeSqlOutsideStrings(stripSqlComments(rawBody), {
    lowercase: false,
  });
}

function extractFunctionSpecsFromStatements(
  statements: readonly string[],
): ReadonlyMap<string, FunctionSpec> {
  interface MutableFunctionSpec {
    readonly signature: string;
    readonly schema: string;
    readonly name: string;
    readonly securityDefiner: boolean;
    owner: string;
    readonly hasEmptySearchPath: boolean;
    readonly body: string;
    readonly executeRoles: Set<string>;
  }

  const specs = new Map<string, MutableFunctionSpec>();
  const createFnPattern =
    /^create\s+(?:or\s+replace\s+)?function\s+([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)\s*\(([^)]*)\)([\s\S]+?)\bas\s+(\$(?:[A-Za-z_\u0080-\uFFFF][A-Za-z0-9_\u0080-\uFFFF]*)?\$)([\s\S]+)$/i;
  const dropFnPattern =
    /^drop\s+function\s+(?:if\s+exists\s+)?([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)\s*\(([^)]*)\)/i;
  const alterOwnerPattern =
    /^alter\s+function\s+([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)\s*\(([^)]*)\)\s+owner\s+to\s+([a-z_][a-z0-9_]*)$/i;
  const revokeFnPattern =
    /^revoke\s+all(?:\s+privileges)?\s+on\s+function\s+([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)\s*\(([^)]*)\)\s+from\s+(.+)$/i;
  const grantFnPattern =
    /^grant\s+execute\s+on\s+function\s+([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)\s*\(([^)]*)\)\s+to\s+(.+)$/i;

  for (const stmt of statements) {
    const createMatch = createFnPattern.exec(stmt);
    if (createMatch !== null) {
      const schema = createMatch[1]?.toLowerCase();
      const name = createMatch[2]?.toLowerCase();
      const rawArgs = createMatch[3] ?? "";
      const header = createMatch[4] ?? "";
      const tag = createMatch[5];
      const rest = createMatch[6] ?? "";
      if (
        schema === undefined ||
        name === undefined ||
        tag === undefined ||
        (schema !== "public" && schema !== "private" && schema !== "util")
      ) {
        continue;
      }
      const closeIdx = rest.indexOf(tag);
      if (closeIdx === -1) continue;
      const body = normalizeSqlBody(rest.slice(0, closeIdx));
      const signature = `${schema}.${name}(${normalizeFunctionArgs(rawArgs)})`;
      const existing = specs.get(signature);
      specs.set(signature, {
        signature,
        schema,
        name,
        securityDefiner: /\bsecurity\s+definer\b/i.test(header),
        owner: existing?.owner ?? "postgres",
        hasEmptySearchPath: /\bset\s+search_path\s*=\s*''/i.test(header),
        body,
        executeRoles: new Set<string>(existing?.executeRoles ?? []),
      });
      continue;
    }

    const dropMatch = dropFnPattern.exec(stmt);
    if (dropMatch !== null) {
      const schema = dropMatch[1]?.toLowerCase();
      const name = dropMatch[2]?.toLowerCase();
      const rawArgs = dropMatch[3] ?? "";
      if (schema !== undefined && name !== undefined) {
        const sig = `${schema}.${name}(${normalizeFunctionArgs(rawArgs)})`;
        specs.delete(sig);
      }
      continue;
    }

    const alterMatch = alterOwnerPattern.exec(stmt);
    if (alterMatch !== null) {
      const schema = alterMatch[1]?.toLowerCase();
      const name = alterMatch[2]?.toLowerCase();
      const rawArgs = alterMatch[3] ?? "";
      const owner = alterMatch[4]?.toLowerCase();
      if (schema !== undefined && name !== undefined && owner !== undefined) {
        const sig = `${schema}.${name}(${normalizeFunctionArgs(rawArgs)})`;
        const target = specs.get(sig);
        if (target !== undefined) target.owner = owner;
      }
      continue;
    }

    const revokeMatch = revokeFnPattern.exec(stmt);
    if (revokeMatch !== null) {
      const schema = revokeMatch[1]?.toLowerCase();
      const name = revokeMatch[2]?.toLowerCase();
      const rawArgs = revokeMatch[3] ?? "";
      const roleList = revokeMatch[4] ?? "";
      if (schema !== undefined && name !== undefined) {
        const sig = `${schema}.${name}(${normalizeFunctionArgs(rawArgs)})`;
        const target = specs.get(sig);
        if (target !== undefined) {
          for (const rawRole of roleList.split(",")) {
            target.executeRoles.delete(rawRole.trim().toLowerCase());
          }
        }
      }
      continue;
    }

    const grantMatch = grantFnPattern.exec(stmt);
    if (grantMatch !== null) {
      const schema = grantMatch[1]?.toLowerCase();
      const name = grantMatch[2]?.toLowerCase();
      const rawArgs = grantMatch[3] ?? "";
      const roleList = grantMatch[4] ?? "";
      if (schema !== undefined && name !== undefined) {
        const sig = `${schema}.${name}(${normalizeFunctionArgs(rawArgs)})`;
        const target = specs.get(sig);
        if (target !== undefined) {
          for (const rawRole of roleList.split(",")) {
            const role = rawRole.trim().toLowerCase();
            if (AUDITED_ROLE_SET.has(role)) target.executeRoles.add(role);
          }
        }
      }
    }
  }

  for (const spec of specs.values()) {
    if (AUDITED_ROLE_SET.has(spec.owner)) {
      spec.executeRoles.add(spec.owner);
    }
  }
  return specs;
}

export function extractFunctionSpecs(
  strippedSql: string,
): ReadonlyMap<string, FunctionSpec> {
  return extractFunctionSpecsFromStatements(
    splitTopLevelStatements(strippedSql),
  );
}

function normalizeTriggerDef(rawDef: string): string {
  const collapsed = normalizeSqlOutsideStrings(rawDef, {
    lowercase: true,
  }).replace(/^create or replace trigger /, "create trigger ");
  return collapsed.replace(
    /^(create trigger [a-z_][a-z0-9_]* (?:before|after|instead of) )(.+?)( on [a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*\b)/,
    (_full, prefix: string, events: string, suffix: string) => {
      const sortedEvents = events
        .split(/\s+or\s+/)
        .map((part) => part.trim())
        .sort(compareAscii)
        .join(" or ");
      return `${prefix}${sortedEvents}${suffix}`;
    },
  );
}

function extractTriggerSpecsFromStatements(
  statements: readonly string[],
): ReadonlyMap<string, TriggerSpec> {
  const specs = new Map<string, TriggerSpec>();
  const triggerPattern =
    /^create\s+(?:or\s+replace\s+)?(?:constraint\s+)?trigger\s+([a-z_][a-z0-9_]*)\s+(?:before|after|instead\s+of)\s+[\s\S]+?\s+on\s+([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)\b/i;

  for (const stmt of statements) {
    const match = triggerPattern.exec(stmt);
    if (match === null) continue;
    const name = match[1]?.toLowerCase();
    const schema = match[2]?.toLowerCase();
    const table = match[3]?.toLowerCase();
    if (name === undefined || schema === undefined || table === undefined) {
      continue;
    }
    const key = `${schema}.${table}.${name}`;
    specs.set(key, {
      key,
      definition: normalizeTriggerDef(stmt),
    });
  }
  return specs;
}

export function extractTriggerSpecs(
  strippedSql: string,
): ReadonlyMap<string, TriggerSpec> {
  return extractTriggerSpecsFromStatements(
    splitTopLevelStatements(strippedSql),
  );
}

function stripGroupingParens(expr: string): string {
  const keepStack: boolean[] = [];
  let out = "";

  let index = 0;
  while (index < expr.length) {
    const tokenEnd = readSqlQuotedTokenEnd(expr, index);
    if (tokenEnd !== undefined) {
      out += expr.slice(index, tokenEnd);
      index = tokenEnd;
      continue;
    }
    const ch = expr[index];
    if (ch === "(") {
      const prev = out.length > 0 ? out[out.length - 1] : "";
      const isCallParen = prev !== undefined && /[a-z0-9_"]/i.test(prev);
      keepStack.push(isCallParen);
      if (isCallParen) out += "(";
      index += 1;
      continue;
    }
    if (ch === ")") {
      const keep = keepStack.pop() ?? false;
      if (keep) out += ")";
      index += 1;
      continue;
    }
    out += ch;
    index += 1;
  }
  return out;
}

export function normalizePolicyExpr(raw: string | null): string | null {
  if (raw === null) return null;
  return normalizeSqlOutsideStrings(stripGroupingParens(raw.trim()), {
    lowercase: true,
    policyMode: true,
  });
}

function readBalancedParenExpr(
  text: string,
  openIndex: number,
): { readonly expr: string; readonly endIndex: number } | undefined {
  if (text[openIndex] !== "(") return undefined;
  let depth = 0;
  let cursor = openIndex;
  while (cursor < text.length) {
    const tokenEnd = readSqlQuotedTokenEnd(text, cursor);
    if (tokenEnd !== undefined) {
      cursor = tokenEnd;
      continue;
    }
    const ch = text[cursor];
    if (ch === "(") depth += 1;
    else if (ch === ")") {
      depth -= 1;
      if (depth === 0) {
        return {
          expr: text.slice(openIndex + 1, cursor).trim(),
          endIndex: cursor + 1,
        };
      }
    }
    cursor += 1;
  }
  return undefined;
}

function splitTopLevelStatements(strippedSql: string): readonly string[] {
  const statements: string[] = [];
  let start = 0;
  let index = 0;
  const len = strippedSql.length;

  while (index < len) {
    const code = strippedSql.charCodeAt(index);
    if (code === 59) {
      const stmt = strippedSql.slice(start, index).trim();
      if (stmt !== "") statements.push(stmt);
      start = index + 1;
      index += 1;
      continue;
    }
    if (
      code === 39 ||
      code === 34 ||
      code === 36 ||
      code === 101 ||
      code === 69
    ) {
      const tokenEnd = readSqlQuotedTokenEnd(strippedSql, index);
      if (tokenEnd !== undefined) {
        index = tokenEnd;
        continue;
      }
    }
    index += 1;
  }
  const tail = strippedSql.slice(start).trim();
  if (tail !== "") statements.push(tail);
  return statements;
}

function extractPolicySpecsFromStatements(
  statements: readonly string[],
): ReadonlyMap<string, PolicySpec> {
  const specs = new Map<string, PolicySpec>();
  const dropPattern =
    /^drop\s+policy\s+(?:if\s+exists\s+)?([a-z_][a-z0-9_]*)\s+on\s+([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)$/i;
  const headerPattern =
    /^create\s+policy\s+([a-z_][a-z0-9_]*)\s+on\s+([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)\s+(?:as\s+(permissive|restrictive)\s+)?(?:for\s+(all|select|insert|update|delete)\s+)?to\s+([a-z0-9_,\s]+?)(?=\s+using\s*\(|\s+with\s+check\s*\(|$)/i;

  for (const stmt of statements) {
    const dropMatch = dropPattern.exec(stmt);
    if (dropMatch !== null) {
      const name = dropMatch[1]?.toLowerCase();
      const schema = dropMatch[2]?.toLowerCase();
      const table = dropMatch[3]?.toLowerCase();
      if (name !== undefined && schema !== undefined && table !== undefined) {
        specs.delete(`${schema}.${table}.${name}`);
      }
      continue;
    }

    const match = headerPattern.exec(stmt);
    if (match === null) continue;
    const name = match[1]?.toLowerCase();
    const schema = match[2]?.toLowerCase();
    const table = match[3]?.toLowerCase();
    const permissiveRaw = (match[4] ?? "permissive").toUpperCase();
    const cmdRaw = (match[5] ?? "all").toUpperCase();
    const roleList = match[6];
    if (
      name === undefined ||
      schema === undefined ||
      table === undefined ||
      roleList === undefined
    ) {
      continue;
    }

    const permissive: PolicySpec["permissive"] =
      permissiveRaw === "RESTRICTIVE" ? "RESTRICTIVE" : "PERMISSIVE";
    const cmd: PolicySpec["cmd"] =
      cmdRaw === "SELECT" ||
      cmdRaw === "INSERT" ||
      cmdRaw === "UPDATE" ||
      cmdRaw === "DELETE"
        ? cmdRaw
        : "ALL";
    const roles = roleList
      .split(",")
      .map((role) => role.trim().toLowerCase())
      .filter((role) => role !== "")
      .sort(compareAscii);

    let rest = stmt.slice(match[0].length).trim();
    let usingExpr: string | null = null;
    let withCheckExpr: string | null = null;

    const usingMatch = /^using\s*\(/i.exec(rest);
    if (usingMatch !== null) {
      const openIdx = rest.indexOf("(", usingMatch.index);
      const parsed = readBalancedParenExpr(rest, openIdx);
      if (parsed !== undefined) {
        usingExpr = normalizePolicyExpr(parsed.expr);
        rest = rest.slice(parsed.endIndex).trim();
      }
    }

    const checkMatch = /^with\s+check\s*\(/i.exec(rest);
    if (checkMatch !== null) {
      const openIdx = rest.indexOf("(", checkMatch.index);
      const parsed = readBalancedParenExpr(rest, openIdx);
      if (parsed !== undefined) {
        withCheckExpr = normalizePolicyExpr(parsed.expr);
      }
    }

    specs.set(`${schema}.${table}.${name}`, {
      schema,
      table,
      name,
      permissive,
      cmd,
      roles,
      usingExpr,
      withCheckExpr,
    });
  }
  return specs;
}

export function extractPolicySpecs(
  strippedSql: string,
): ReadonlyMap<string, PolicySpec> {
  return extractPolicySpecsFromStatements(splitTopLevelStatements(strippedSql));
}

function extractPolicyActions(
  policySpecs: ReadonlyMap<string, PolicySpec>,
): ReadonlySet<string> {
  const covered = new Set<string>();
  for (const spec of policySpecs.values()) {
    const commands =
      spec.cmd === "ALL"
        ? ["select", "insert", "update", "delete"]
        : [spec.cmd.toLowerCase()];
    for (const role of spec.roles) {
      for (const cmd of commands) {
        covered.add(`${spec.schema}.${spec.table}|${role}|${cmd}`);
      }
    }
  }
  return covered;
}

function checkSqlSecurityInvariants(
  stripped: string,
  statements: readonly string[],
  tables: readonly TableSpec[],
  grantSpecs: GrantSpecs,
  policySpecs: ReadonlyMap<string, PolicySpec>,
): readonly string[] {
  const errors: string[] = [];

  const enabledRlsTables = new Set<string>();
  const forcedRlsTables = new Set<string>();
  const enableRlsPattern =
    /^alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)\s+enable\s+row\s+level\s+security$/i;
  const forceRlsPattern =
    /^alter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?([a-z_][a-z0-9_]*)\.([a-z_][a-z0-9_]*)\s+force\s+row\s+level\s+security$/i;
  for (const stmt of statements) {
    const enableMatch = enableRlsPattern.exec(stmt);
    if (enableMatch !== null) {
      enabledRlsTables.add(
        `${enableMatch[1]?.toLowerCase() ?? ""}.${enableMatch[2]?.toLowerCase() ?? ""}`,
      );
      continue;
    }
    const forceMatch = forceRlsPattern.exec(stmt);
    if (forceMatch !== null) {
      forcedRlsTables.add(
        `${forceMatch[1]?.toLowerCase() ?? ""}.${forceMatch[2]?.toLowerCase() ?? ""}`,
      );
    }
  }

  const tablesWithPolicies = new Set<string>();
  for (const spec of policySpecs.values()) {
    tablesWithPolicies.add(`${spec.schema}.${spec.table}`);
  }

  for (const table of tables) {
    const qualified = `${table.schema}.${table.name}`;
    if (table.name === "channel_members") {
      errors.push("forbidden table channel_members found (ADR 0002 D1)");
    }
    if (!enabledRlsTables.has(qualified)) {
      errors.push(`missing ENABLE ROW LEVEL SECURITY on ${qualified}`);
    }
    if (!forcedRlsTables.has(qualified)) {
      errors.push(`missing FORCE ROW LEVEL SECURITY on ${qualified}`);
    }
    if (table.schema === "public" && !tablesWithPolicies.has(qualified)) {
      errors.push(`missing RLS policy on ${qualified}`);
    }
  }

  const coveredActions = extractPolicyActions(policySpecs);
  for (const grantKey of grantSpecs.policyRequiredActions) {
    if (!coveredActions.has(grantKey)) {
      const [qualified, role, action] = grantKey.split("|");
      errors.push(
        `missing RLS policy on ${qualified} for role ${role} action ${action}`,
      );
    }
  }

  const fnBlocks = stripped
    .split(/\bcreate\s+(?:or\s+replace\s+)?function\s+/i)
    .slice(1);
  for (const block of fnBlocks) {
    const headerMatch =
      /\bas\s+\$(?:[A-Za-z_\u0080-\uFFFF][A-Za-z0-9_\u0080-\uFFFF]*)?\$/i.exec(
        block,
      );
    const header =
      headerMatch === null ? block : block.slice(0, headerMatch.index);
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

  if (
    /\b(?:create|alter)\s+(?:role|user)\b[^;]*\bpassword\s+'/i.test(stripped)
  ) {
    errors.push(
      "committed role password forbidden in declarative SQL or migrations",
    );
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
    for (const sqlFk of sqlTable.foreignKeys) {
      if (!drizzleTable.foreignKeys.has(sqlFk)) {
        errors.push(
          `SQL foreign key on ${name} ${sqlFk} missing from Drizzle schema`,
        );
      }
    }
    for (const drizzleFk of drizzleTable.foreignKeys) {
      if (!sqlTable.foreignKeys.has(drizzleFk)) {
        errors.push(
          `Drizzle foreign key on ${name} ${drizzleFk} missing from SQL`,
        );
      }
    }
    if (sqlTable.primaryKey !== drizzleTable.primaryKey) {
      errors.push(
        `primary key drift on ${name}: SQL=(${sqlTable.primaryKey ?? "none"}), Drizzle=(${drizzleTable.primaryKey ?? "none"})`,
      );
    }
    for (const sqlUniq of sqlTable.uniqueConstraints) {
      if (!drizzleTable.uniqueConstraints.has(sqlUniq)) {
        errors.push(
          `SQL unique constraint on ${name} ${sqlUniq} missing from Drizzle schema`,
        );
      }
    }
    for (const drizzleUniq of drizzleTable.uniqueConstraints) {
      if (!sqlTable.uniqueConstraints.has(drizzleUniq)) {
        errors.push(
          `Drizzle unique constraint on ${name} ${drizzleUniq} missing from SQL`,
        );
      }
    }
    for (const sqlIdx of sqlTable.uniqueIndexes) {
      if (!drizzleTable.uniqueIndexes.has(sqlIdx)) {
        errors.push(
          `SQL unique index on ${name} ${sqlIdx} missing from Drizzle schema`,
        );
      }
    }
    for (const drizzleIdx of drizzleTable.uniqueIndexes) {
      if (!sqlTable.uniqueIndexes.has(drizzleIdx)) {
        errors.push(
          `Drizzle unique index on ${name} ${drizzleIdx} missing from SQL`,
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
  expectedGrants: GrantSpecs,
  expectedPolicySpecs: ReadonlyMap<string, PolicySpec>,
  expectedFunctionSpecs: ReadonlyMap<string, FunctionSpec>,
  expectedTriggerSpecs: ReadonlyMap<string, TriggerSpec>,
): Promise<readonly string[]> {
  const errors: string[] = [];
  const client = postgres(connectionString, { max: 1, prepare: false });
  try {
    const publicTemporary = await client`
      select from pg_database d
      cross join lateral aclexplode(coalesce(d.datacl, acldefault('d', d.datdba))) held
      where d.datname = current_database() and held.grantee = 0 and held.privilege_type = 'TEMPORARY'`;
    if (publicTemporary.length > 0)
      errors.push("live database gives TEMPORARY to PUBLIC");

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

    const expectedTables = new Map(
      sqlTables.map((table) => [`${table.schema}.${table.name}`, table]),
    );
    const rlsMap = new Map(
      rlsRows.map((row) => [`${row.nspname}.${row.relname}`, row]),
    );

    for (const key of rlsMap.keys()) {
      if (!expectedTables.has(key)) {
        errors.push(
          `unexpected live table ${key} missing from declarative SQL`,
        );
      }
    }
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

    const liveColRows = await client<
      {
        table_schema: string;
        table_name: string;
        column_name: string;
        formatted_type: string;
        not_null: boolean;
      }[]
    >`select
        n.nspname as table_schema,
        c.relname as table_name,
        a.attname as column_name,
        pg_catalog.format_type(a.atttypid, a.atttypmod) as formatted_type,
        a.attnotnull as not_null
      from pg_attribute a
      join pg_class c on c.oid = a.attrelid
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname in ('public', 'private')
        and c.relkind in ('r', 'p')
        and a.attnum > 0
        and not a.attisdropped`;

    const liveColsByTable = new Map<string, Map<string, ColumnSpec>>();
    for (const row of liveColRows) {
      const key = `${row.table_schema}.${row.table_name}`;
      let cols = liveColsByTable.get(key);
      if (cols === undefined) {
        cols = new Map<string, ColumnSpec>();
        liveColsByTable.set(key, cols);
      }
      cols.set(row.column_name, {
        name: row.column_name,
        sqlType: normalizeSqlType(row.formatted_type),
        notNull: row.not_null,
      });
    }

    for (const table of sqlTables) {
      const key = `${table.schema}.${table.name}`;
      const liveCols = liveColsByTable.get(key);
      if (liveCols === undefined) continue;
      for (const [colName, sqlCol] of table.columns) {
        const liveCol = liveCols.get(colName);
        if (liveCol === undefined) {
          errors.push(`live column ${key}.${colName} missing`);
          continue;
        }
        if (liveCol.sqlType !== sqlCol.sqlType) {
          errors.push(
            `live column type drift on ${key}.${colName}: live=${liveCol.sqlType}, SQL=${sqlCol.sqlType}`,
          );
        }
        if (liveCol.notNull !== sqlCol.notNull) {
          errors.push(
            `live column nullability drift on ${key}.${colName}: live=${String(liveCol.notNull)}, SQL=${String(sqlCol.notNull)}`,
          );
        }
      }
      for (const liveColName of liveCols.keys()) {
        if (!table.columns.has(liveColName)) {
          errors.push(
            `extra live column ${key}.${liveColName} missing from SQL`,
          );
        }
      }
    }

    const liveFkRows = await client<
      {
        src_schema: string;
        src_table: string;
        src_cols: string[];
        ref_schema: string;
        ref_table: string;
        ref_cols: string[];
      }[]
    >`select
        sn.nspname as src_schema,
        sc.relname as src_table,
        array(
          select a.attname
          from unnest(con.conkey) with ordinality as k(attnum, ord)
          join pg_attribute a on a.attrelid = con.conrelid and a.attnum = k.attnum
          order by k.ord
        ) as src_cols,
        rn.nspname as ref_schema,
        rc.relname as ref_table,
        array(
          select a.attname
          from unnest(con.confkey) with ordinality as k(attnum, ord)
          join pg_attribute a on a.attrelid = con.confrelid and a.attnum = k.attnum
          order by k.ord
        ) as ref_cols
      from pg_constraint con
      join pg_class sc on sc.oid = con.conrelid
      join pg_namespace sn on sn.oid = sc.relnamespace
      join pg_class rc on rc.oid = con.confrelid
      join pg_namespace rn on rn.oid = rc.relnamespace
      where con.contype = 'f'
        and sn.nspname in ('public', 'private')`;

    const liveFksByTable = new Map<string, Set<string>>();
    for (const row of liveFkRows) {
      const key = `${row.src_schema}.${row.src_table}`;
      let fks = liveFksByTable.get(key);
      if (fks === undefined) {
        fks = new Set<string>();
        liveFksByTable.set(key, fks);
      }
      fks.add(
        formatForeignKey(
          row.src_cols,
          row.ref_schema,
          row.ref_table,
          row.ref_cols,
        ),
      );
    }

    for (const table of sqlTables) {
      const key = `${table.schema}.${table.name}`;
      const liveFks = liveFksByTable.get(key) ?? new Set<string>();
      for (const sqlFk of table.foreignKeys) {
        if (!liveFks.has(sqlFk)) {
          errors.push(`live foreign key on ${key} ${sqlFk} missing`);
        }
      }
      for (const liveFk of liveFks) {
        if (!table.foreignKeys.has(liveFk)) {
          errors.push(`extra live foreign key on ${key} ${liveFk}`);
        }
      }
    }

    const liveKeyRows = await client<
      {
        schema_name: string;
        table_name: string;
        contype: string;
        cols: string[];
      }[]
    >`select
        n.nspname as schema_name,
        c.relname as table_name,
        con.contype::text as contype,
        array(
          select a.attname
          from unnest(con.conkey) with ordinality as k(attnum, ord)
          join pg_attribute a on a.attrelid = con.conrelid and a.attnum = k.attnum
          order by k.ord
        ) as cols
      from pg_constraint con
      join pg_class c on c.oid = con.conrelid
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname in ('public', 'private')
        and con.contype in ('p', 'u')`;

    const livePkByTable = new Map<string, string>();
    const liveUniquesByTable = new Map<string, Set<string>>();
    for (const row of liveKeyRows) {
      const key = `${row.schema_name}.${row.table_name}`;
      const colList = row.cols.map((col) => col.toLowerCase()).join(",");
      if (row.contype === "p") {
        livePkByTable.set(key, colList);
      } else {
        let uniqSet = liveUniquesByTable.get(key);
        if (uniqSet === undefined) {
          uniqSet = new Set<string>();
          liveUniquesByTable.set(key, uniqSet);
        }
        uniqSet.add(`(${colList})`);
      }
    }
    for (const table of sqlTables) {
      const key = `${table.schema}.${table.name}`;
      const livePk = livePkByTable.get(key) ?? null;
      if (livePk !== table.primaryKey) {
        errors.push(
          `live primary key drift on ${key}: live=(${livePk ?? "none"}), SQL=(${table.primaryKey ?? "none"})`,
        );
      }
      const liveUniques = liveUniquesByTable.get(key) ?? new Set<string>();
      for (const sqlUniq of table.uniqueConstraints) {
        if (!liveUniques.has(sqlUniq)) {
          errors.push(`live unique constraint on ${key} ${sqlUniq} missing`);
        }
      }
      for (const liveUniq of liveUniques) {
        if (!table.uniqueConstraints.has(liveUniq)) {
          errors.push(`extra live unique constraint on ${key} ${liveUniq}`);
        }
      }
    }

    const liveIndexRows = await client<
      {
        schemaname: string;
        tablename: string;
        indexname: string;
        cols: string[];
        predicate: string | null;
      }[]
    >`select
        ns.nspname as schemaname,
        t.relname as tablename,
        i.relname as indexname,
        array(
          select a.attname
          from unnest(ix.indkey) with ordinality as k(attnum, ord)
          join pg_attribute a on a.attrelid = t.oid and a.attnum = k.attnum
          order by k.ord
        ) as cols,
        pg_get_expr(ix.indpred, ix.indrelid) as predicate
      from pg_index ix
      join pg_class i on i.oid = ix.indexrelid
      join pg_class t on t.oid = ix.indrelid
      join pg_namespace ns on ns.oid = t.relnamespace
      left join pg_constraint con
        on con.conindid = i.oid
       and con.contype in ('p', 'u', 'x')
      where ns.nspname in ('public', 'private')
        and ix.indisunique = true
        and con.oid is null`;

    const liveIndexesByTable = new Map<string, Set<string>>();
    for (const row of liveIndexRows) {
      const key = `${row.schemaname}.${row.tablename}`;
      let idxSet = liveIndexesByTable.get(key);
      if (idxSet === undefined) {
        idxSet = new Set<string>();
        liveIndexesByTable.set(key, idxSet);
      }
      idxSet.add(formatUniqueIndex(row.indexname, row.cols, row.predicate));
    }
    for (const table of sqlTables) {
      const key = `${table.schema}.${table.name}`;
      const liveIdxs = liveIndexesByTable.get(key) ?? new Set<string>();
      for (const sqlIdx of table.uniqueIndexes) {
        if (!liveIdxs.has(sqlIdx)) {
          errors.push(`live unique index on ${key} ${sqlIdx} missing`);
        }
      }
      for (const liveIdx of liveIdxs) {
        if (!table.uniqueIndexes.has(liveIdx)) {
          errors.push(`extra live unique index on ${key} ${liveIdx}`);
        }
      }
    }

    const auditedRoleList = [...AUDITED_ROLES];

    const liveTableGrants = await client<
      {
        table_schema: string;
        table_name: string;
        grantee: string;
        privilege_type: string;
      }[]
    >`select distinct
        n.nspname as table_schema,
        c.relname as table_name,
        lower(case when acl.grantee = 0 then 'public' else pg_get_userbyid(acl.grantee) end) as grantee,
        acl.privilege_type
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      cross join lateral aclexplode(c.relacl) as acl
      where n.nspname in ('public', 'private')
        and c.relkind in ('r', 'p', 'v', 'm', 'f')
        and c.relacl is not null
        and acl.privilege_type in ('SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER')
        and lower(case when acl.grantee = 0 then 'public' else pg_get_userbyid(acl.grantee) end) = any(${auditedRoleList}::text[])`;

    const [accountView] = await client<
      { required: boolean; secure: boolean; definition: string | null }[]
    >`
      select to_regclass('auth.users') is not null as required,
        c.relkind='v' and c.reloptions @> array['security_barrier=true'] and c.relowner='postgres'::regrole as secure,
        pg_get_viewdef(c.oid,true) as definition
      from (select to_regclass('private.confirmed_account_email') as id) v
      left join pg_class c on c.oid=v.id`;
    const accountGrant =
      "private.confirmed_account_email|nech_adapter_writer|select";
    const accountDefinition =
      "SELECT id AS user_id, lower(btrim(email::text)) AS email, email_confirmed_at IS NOT NULL AND (is_sso_user OR confirmation_sent_at IS NOT NULL AND email_confirmed_at >= confirmation_sent_at OR invited_at IS NOT NULL AND email_confirmed_at >= invited_at OR email_change_sent_at IS NOT NULL AND email_confirmed_at >= email_change_sent_at) AS email_confirmed FROM auth.users u WHERE deleted_at IS NULL AND (banned_until IS NULL OR banned_until <= clock_timestamp());";
    const verifiedView =
      accountView?.required === true &&
      accountView.secure &&
      accountView.definition?.trim().replace(/\s+/g, " ") === accountDefinition;
    if (accountView?.required && !verifiedView)
      errors.push("Confirmed account email view is missing or has changed");
    const liveTableGrantSet = new Set(
      liveTableGrants.map(
        (grant) =>
          `${grant.table_schema}.${grant.table_name}|${grant.grantee}|${grant.privilege_type.toLowerCase()}`,
      ),
    );
    if (verifiedView && !liveTableGrantSet.has(accountGrant))
      errors.push("Missing confirmed account email view grant");
    for (const expectedGrant of expectedGrants.tableGrants) {
      if (!liveTableGrantSet.has(expectedGrant)) {
        const [qualified, role, action] = expectedGrant.split("|");
        errors.push(
          `live database missing table grant on ${qualified} for role ${role} action ${action}`,
        );
      }
    }
    for (const liveGrant of liveTableGrantSet) {
      if (
        !expectedGrants.tableGrants.has(liveGrant) &&
        !(verifiedView && liveGrant === accountGrant)
      ) {
        const [qualified, role, action] = liveGrant.split("|");
        errors.push(
          `unexpected live table grant on ${qualified} for role ${role} action ${action}`,
        );
      }
    }

    const liveColumnGrants = await client<
      {
        table_schema: string;
        table_name: string;
        column_name: string;
        grantee: string;
        privilege_type: string;
      }[]
    >`select distinct
        n.nspname as table_schema,
        c.relname as table_name,
        a.attname as column_name,
        lower(case when acl.grantee = 0 then 'public' else pg_get_userbyid(acl.grantee) end) as grantee,
        acl.privilege_type
      from pg_attribute a
      join pg_class c on c.oid = a.attrelid
      join pg_namespace n on n.oid = c.relnamespace
      cross join lateral aclexplode(a.attacl) as acl
      where n.nspname in ('public', 'private')
        and c.relkind in ('r', 'p', 'v', 'm', 'f')
        and a.attnum > 0
        and not a.attisdropped
        and a.attacl is not null
        and lower(case when acl.grantee = 0 then 'public' else pg_get_userbyid(acl.grantee) end) = any(${auditedRoleList}::text[])`;

    const liveColumnGrantSet = new Set(
      liveColumnGrants.map(
        (grant) =>
          `${grant.table_schema}.${grant.table_name}|${grant.grantee}|${grant.privilege_type.toLowerCase()}|${grant.column_name.toLowerCase()}`,
      ),
    );
    for (const expectedColGrant of expectedGrants.columnGrants) {
      if (!liveColumnGrantSet.has(expectedColGrant)) {
        const [qualified, role, action, col] = expectedColGrant.split("|");
        errors.push(
          `live database missing column grant on ${qualified}(${col}) for role ${role} action ${action}`,
        );
      }
    }
    for (const liveColGrant of liveColumnGrantSet) {
      if (!expectedGrants.columnGrants.has(liveColGrant)) {
        const [qualified, role, action, col] = liveColGrant.split("|");
        errors.push(
          `unexpected live column grant on ${qualified}(${col}) for role ${role} action ${action}`,
        );
      }
    }

    const livePolicyRequiredActions = new Set<string>();
    for (const grant of liveTableGrants) {
      const action = grant.privilege_type.toLowerCase();
      if (
        POLICY_CHECKED_ROLES.has(grant.grantee) &&
        (action === "select" ||
          action === "insert" ||
          action === "update" ||
          action === "delete")
      ) {
        livePolicyRequiredActions.add(
          `${grant.table_schema}.${grant.table_name}|${grant.grantee}|${action}`,
        );
      }
    }
    for (const grant of liveColumnGrants) {
      const action = grant.privilege_type.toLowerCase();
      if (
        POLICY_CHECKED_ROLES.has(grant.grantee) &&
        (action === "select" || action === "insert" || action === "update")
      ) {
        livePolicyRequiredActions.add(
          `${grant.table_schema}.${grant.table_name}|${grant.grantee}|${action}`,
        );
      }
    }

    const livePolicies = await client<
      {
        schemaname: string;
        tablename: string;
        policyname: string;
        permissive: string;
        cmd: string;
        roles: string[];
        qual: string | null;
        with_check: string | null;
      }[]
    >`select schemaname, tablename, policyname, permissive, cmd, roles, qual, with_check
      from pg_policies
      where schemaname in ('public', 'private')`;

    const livePolicyMap = new Map<string, (typeof livePolicies)[number]>();
    const livePolicyActions = new Set<string>();
    for (const policy of livePolicies) {
      const policyKey = `${policy.schemaname.toLowerCase()}.${policy.tablename.toLowerCase()}.${policy.policyname.toLowerCase()}`;
      livePolicyMap.set(policyKey, policy);
      const cmds =
        policy.cmd.toUpperCase() === "ALL"
          ? ["select", "insert", "update", "delete"]
          : [policy.cmd.toLowerCase()];
      for (const role of policy.roles) {
        for (const cmd of cmds) {
          livePolicyActions.add(
            `${policy.schemaname}.${policy.tablename}|${role}|${cmd}`,
          );
        }
      }
    }

    for (const liveKey of livePolicyMap.keys()) {
      if (!expectedPolicySpecs.has(liveKey)) {
        errors.push(`unexpected live RLS policy ${liveKey}`);
      }
    }

    for (const [policyKey, expected] of expectedPolicySpecs) {
      const live = livePolicyMap.get(policyKey);
      if (live === undefined) {
        errors.push(`live database missing RLS policy ${policyKey}`);
        continue;
      }
      if (live.permissive.toUpperCase() !== expected.permissive) {
        errors.push(
          `live RLS policy ${policyKey} permissiveness drift: live=${live.permissive}, SQL=${expected.permissive}`,
        );
      }
      if (live.cmd.toUpperCase() !== expected.cmd) {
        errors.push(
          `live RLS policy ${policyKey} command drift: live=${live.cmd}, SQL=${expected.cmd}`,
        );
      }
      const liveRoles = [...live.roles]
        .map((role) => role.toLowerCase())
        .sort(compareAscii);
      if (liveRoles.join(",") !== expected.roles.join(",")) {
        errors.push(
          `live RLS policy ${policyKey} roles drift: live=[${liveRoles.join(",")}], SQL=[${expected.roles.join(",")}]`,
        );
      }
      const liveUsing = normalizePolicyExpr(live.qual);
      if (liveUsing !== expected.usingExpr) {
        errors.push(
          `live RLS policy ${policyKey} USING predicate drift: live="${liveUsing ?? "null"}", SQL="${expected.usingExpr ?? "null"}"`,
        );
      }
      const liveCheck = normalizePolicyExpr(live.with_check);
      if (liveCheck !== expected.withCheckExpr) {
        errors.push(
          `live RLS policy ${policyKey} WITH CHECK predicate drift: live="${liveCheck ?? "null"}", SQL="${expected.withCheckExpr ?? "null"}"`,
        );
      }
    }

    for (const actionKey of livePolicyRequiredActions) {
      if (verifiedView && actionKey === accountGrant) continue;
      if (!livePolicyActions.has(actionKey)) {
        const [qualified, role, action] = actionKey.split("|");
        errors.push(
          `live database missing RLS policy on ${qualified} for role ${role} action ${action}`,
        );
      }
    }

    const liveFnRows = await client<
      {
        signature: string;
        owner: string;
        security_definer: boolean;
        proconfig: string[] | null;
        body: string;
      }[]
    >`select
        n.nspname || '.' || p.proname || '(' || oidvectortypes(p.proargtypes) || ')' as signature,
        pg_get_userbyid(p.proowner) as owner,
        p.prosecdef as security_definer,
        p.proconfig,
        p.prosrc as body
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      where n.nspname in ('public', 'private', 'util')`;

    const liveFnExecRows = await client<
      { signature: string; role_name: string }[]
    >`select
        n.nspname || '.' || p.proname || '(' || oidvectortypes(p.proargtypes) || ')' as signature,
        r as role_name
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      cross join unnest(${auditedRoleList}::text[]) as r
      where n.nspname in ('public', 'private', 'util')
        and has_function_privilege(r, p.oid, 'EXECUTE') = true`;

    const liveFnExecBySig = new Map<string, Set<string>>();
    for (const row of liveFnExecRows) {
      const sig = row.signature.toLowerCase();
      let set = liveFnExecBySig.get(sig);
      if (set === undefined) {
        set = new Set<string>();
        liveFnExecBySig.set(sig, set);
      }
      set.add(row.role_name.toLowerCase());
    }

    const liveFnMap = new Map(
      liveFnRows.map((fn) => [fn.signature.toLowerCase(), fn]),
    );
    for (const signature of [
      "private.lock_active_guest_contact(uuid, uuid)",
      "private.contact_history_mode(uuid, uuid)",
      "private.can_replace_contact_credential(uuid, uuid)",
    ]) {
      const governanceLock =
        signature === "private.lock_active_guest_contact(uuid, uuid)";
      const helper = liveFnMap.get(signature);
      const roles = liveFnExecBySig.get(signature);
      if (
        helper?.owner !== "nech_connect_writer" ||
        !helper.security_definer ||
        roles?.size !== (governanceLock ? 3 : 2) ||
        roles.has("nech_governance_writer") !== governanceLock ||
        !roles.has("nech_tenant") ||
        !roles.has(helper.owner)
      ) {
        errors.push(
          `unexpected execution grants or owner for ${signature} under nech_connect_writer`,
        );
      }
    }
    for (const liveSig of liveFnMap.keys()) {
      if (!expectedFunctionSpecs.has(liveSig)) {
        errors.push(`unexpected live function ${liveSig}`);
      }
    }
    for (const [sig, expected] of expectedFunctionSpecs) {
      const live = liveFnMap.get(sig);
      if (live === undefined) {
        errors.push(`live database missing function ${sig}`);
        continue;
      }
      if (live.security_definer !== expected.securityDefiner) {
        errors.push(
          `live function ${sig} security_definer drift: live=${String(live.security_definer)}, SQL=${String(expected.securityDefiner)}`,
        );
      }
      if (live.owner.toLowerCase() !== expected.owner) {
        errors.push(
          `live function ${sig} owner drift: live=${live.owner}, SQL=${expected.owner}`,
        );
      }
      if (
        live.security_definer &&
        live.owner !== "nech_auth_helper" &&
        live.owner !== "nech_audit_writer" &&
        live.owner !== "nech_bootstrap_writer" &&
        live.owner !== "nech_message_writer" &&
        live.owner !== "nech_ticket_writer" &&
        live.owner !== "nech_connection_writer" &&
        live.owner !== "nech_delivery_writer" &&
        live.owner !== "nech_oauth_writer" &&
        live.owner !== "nech_request_writer" &&
        live.owner !== "nech_artefact_writer" &&
        live.owner !== "nech_handoff_writer" &&
        live.owner !== "nech_knowledge_writer" &&
        live.owner !== "nech_memory_writer" &&
        live.owner !== "nech_connect_writer" &&
        live.owner !== "nech_governance_writer" &&
        live.owner !== "nech_adapter_writer" &&
        live.owner !== "nech_billing_writer" &&
        live.owner !== "nech_compliance_writer" &&
        live.owner !== "nech_mcp_events_writer" &&
        live.owner !== "nech_oversight_reader" &&
        live.owner !== "nech_audit_reader"
      ) {
        errors.push(
          `live SECURITY DEFINER function ${sig} has forbidden owner ${live.owner}`,
        );
      }
      const hasEmptySearchPath =
        live.proconfig?.some(
          (entry) => entry === "search_path=" || entry === 'search_path=""',
        ) ?? false;
      if (expected.hasEmptySearchPath && !hasEmptySearchPath) {
        errors.push(`live function ${sig} lacks search_path=''`);
      }
      if (normalizeSqlBody(live.body) !== expected.body) {
        errors.push(`live function ${sig} body drifted from declarative SQL`);
      }
      const liveExec = liveFnExecBySig.get(sig) ?? new Set<string>();
      for (const expectedRole of expected.executeRoles) {
        if (!liveExec.has(expectedRole)) {
          errors.push(
            `live function ${sig} missing EXECUTE grant for role ${expectedRole}`,
          );
        }
      }
      for (const liveRole of liveExec) {
        if (!expected.executeRoles.has(liveRole)) {
          errors.push(
            `unexpected EXECUTE grant on live function ${sig} for role ${liveRole}`,
          );
        }
      }
    }

    const liveTriggerRows = await client<
      {
        table_schema: string;
        table_name: string;
        trigger_name: string;
        enabled_state: string;
        trigger_def: string;
      }[]
    >`select
        ns.nspname as table_schema,
        c.relname as table_name,
        t.tgname as trigger_name,
        t.tgenabled as enabled_state,
        pg_get_triggerdef(t.oid) as trigger_def
      from pg_trigger t
      join pg_class c on c.oid = t.tgrelid
      join pg_namespace ns on ns.oid = c.relnamespace
      where not t.tgisinternal
        and ns.nspname in ('public', 'private')`;

    const liveTriggerMap = new Map(
      liveTriggerRows.map((trig) => [
        `${trig.table_schema.toLowerCase()}.${trig.table_name.toLowerCase()}.${trig.trigger_name.toLowerCase()}`,
        trig,
      ]),
    );
    for (const liveKey of liveTriggerMap.keys()) {
      if (!expectedTriggerSpecs.has(liveKey)) {
        errors.push(`unexpected live trigger ${liveKey}`);
      }
    }
    for (const [trigKey, expected] of expectedTriggerSpecs) {
      const live = liveTriggerMap.get(trigKey);
      if (live === undefined) {
        errors.push(`live database missing trigger ${trigKey}`);
        continue;
      }
      if (live.enabled_state !== "O") {
        errors.push(
          `live trigger ${trigKey} is not enabled in origin mode (tgenabled=${live.enabled_state})`,
        );
      }
      const normalizedLiveDef = normalizeTriggerDef(live.trigger_def);
      if (normalizedLiveDef !== expected.definition) {
        errors.push(
          `live trigger ${trigKey} definition drift: live="${normalizedLiveDef}", SQL="${expected.definition}"`,
        );
      }
    }

    const roleRows = await client<
      {
        rolname: string;
        rolsuper: boolean;
        rolbypassrls: boolean;
        rolinherit: boolean;
        rolcanlogin: boolean;
      }[]
    >`select rolname, rolsuper, rolbypassrls, rolinherit, rolcanlogin
      from pg_roles
      where rolname = any(${[...RESTRICTED_ROLES]}::text[])`;

    if (roleRows.length !== RESTRICTED_ROLES.length) {
      errors.push(
        `expected ${RESTRICTED_ROLES.length} restricted nech_* roles in live DB, found ${roleRows.length}`,
      );
    }
    for (const role of roleRows) {
      if (role.rolsuper || role.rolbypassrls || role.rolinherit) {
        errors.push(
          `restricted role ${role.rolname} has forbidden privilege flags`,
        );
      }
      if (!LOGIN_RESTRICTED_ROLES.has(role.rolname) && role.rolcanlogin) {
        errors.push(
          `non-login restricted role ${role.rolname} must have rolcanlogin = false`,
        );
      }
    }

    const forbiddenMemberships = await client<
      { login_role: string; target_role: string; is_member: boolean }[]
    >`select
        login_role,
        target_role,
        pg_has_role(login_role, target_role, 'member') as is_member
      from (
        values
          ('nech_runtime', 'nech_worker'),
          ('nech_runtime', 'nech_audit_reader'),
          ('nech_runtime', 'nech_compliance_writer'),
          ('nech_runtime', 'nech_auth_helper'),
          ('nech_runtime', 'nech_audit_writer'),
          ('nech_runtime', 'nech_bootstrap_writer'),
          ('nech_runtime', 'nech_message_writer'),
          ('nech_runtime', 'nech_ticket_writer'),
          ('nech_runtime', 'nech_connection_writer'),
          ('nech_runtime', 'nech_delivery_writer'),
          ('nech_runtime', 'nech_oauth_writer'),
          ('nech_runtime', 'nech_request_writer'),
          ('nech_runtime', 'nech_artefact_writer'),
          ('nech_runtime', 'nech_handoff_writer'),
          ('nech_runtime', 'nech_knowledge_writer'),
          ('nech_runtime', 'nech_memory_writer'),
          ('nech_runtime', 'nech_connect_writer'),
          ('nech_runtime', 'nech_governance_writer'),
          ('nech_runtime', 'nech_adapter_writer'),
          ('nech_runtime', 'nech_billing_writer'),
          ('nech_runtime', 'nech_mcp_events_writer'),
          ('nech_runtime', 'nech_oversight_reader'),
          ('nech_worker_runtime', 'nech_tenant'),
          ('nech_worker_runtime', 'nech_audit_reader'),
          ('nech_worker_runtime', 'nech_compliance_writer'),
          ('nech_worker_runtime', 'nech_auth_helper'),
          ('nech_worker_runtime', 'nech_audit_writer'),
          ('nech_worker_runtime', 'nech_bootstrap_writer'),
          ('nech_worker_runtime', 'nech_message_writer'),
          ('nech_worker_runtime', 'nech_ticket_writer'),
          ('nech_worker_runtime', 'nech_connection_writer'),
          ('nech_worker_runtime', 'nech_delivery_writer'),
          ('nech_worker_runtime', 'nech_oauth_writer'),
          ('nech_worker_runtime', 'nech_request_writer'),
          ('nech_worker_runtime', 'nech_artefact_writer'),
          ('nech_worker_runtime', 'nech_handoff_writer'),
          ('nech_worker_runtime', 'nech_knowledge_writer'),
          ('nech_worker_runtime', 'nech_memory_writer'),
          ('nech_worker_runtime', 'nech_connect_writer'),
          ('nech_worker_runtime', 'nech_governance_writer'),
          ('nech_worker_runtime', 'nech_adapter_writer'),
          ('nech_worker_runtime', 'nech_billing_writer'),
          ('nech_worker_runtime', 'nech_mcp_events_writer'),
          ('nech_worker_runtime', 'nech_oversight_reader')
      ) as checks(login_role, target_role)`;
    for (const membership of forbiddenMemberships) {
      if (membership.is_member) {
        errors.push(
          `${membership.login_role} must not be a member of ${membership.target_role}`,
        );
      }
    }
  } finally {
    await client.end({ timeout: 5 });
  }
  return errors;
}

interface CachedStaticSchemaAnalysis {
  readonly schemaSql: string;
  readonly migrationSql: string;
  readonly drizzleTables: Readonly<Record<string, PgTable>>;
  readonly statements: readonly string[];
  readonly sqlTables: readonly TableSpec[];
  readonly drizzleTableCount: number;
  readonly staticErrors: readonly string[];
  readonly expectedGrants: GrantSpecs;
  readonly expectedPolicySpecs: ReadonlyMap<string, PolicySpec>;
  expectedFunctionSpecs?: ReadonlyMap<string, FunctionSpec>;
  expectedTriggerSpecs?: ReadonlyMap<string, TriggerSpec>;
}

let cachedStaticAnalysis: CachedStaticSchemaAnalysis | undefined;

function analyzeStaticSchema(
  schemaSql: string,
  migrationSql: string,
  drizzleTables: Readonly<Record<string, PgTable>>,
): CachedStaticSchemaAnalysis {
  if (
    cachedStaticAnalysis !== undefined &&
    cachedStaticAnalysis.schemaSql === schemaSql &&
    cachedStaticAnalysis.migrationSql === migrationSql &&
    cachedStaticAnalysis.drizzleTables === drizzleTables
  ) {
    return cachedStaticAnalysis;
  }

  const staticErrors: string[] = [];
  const strippedSchema = stripSqlComments(schemaSql);
  if (schemaSql !== migrationSql) {
    const normalizedSchema = normalizeSqlOutsideStrings(strippedSchema, {
      lowercase: false,
    });
    const normalizedMigration = normalizeSqlOutsideStrings(
      stripSqlComments(migrationSql),
      { lowercase: false },
    );
    if (normalizedSchema !== normalizedMigration) {
      staticErrors.push(
        "hand-written migrations under packages/supabase/supabase/migrations drifted from declarative schemas/*.sql",
      );
    }
  }

  const statements = splitTopLevelStatements(strippedSchema);
  const migrationStatements = splitTopLevelStatements(
    stripSqlComments(migrationSql),
  );
  const sqlTables = parseSqlTablesFromStripped(strippedSchema, statements);
  const drizzleMap = extractDrizzleTables(drizzleTables);
  const expectedGrants = extractGrantSpecsFromStatements(statements);
  const expectedPolicySpecs = extractPolicySpecsFromStatements(statements);
  const expectedFunctionSpecs = extractFunctionSpecsFromStatements(statements);
  const migrationFunctionSpecs =
    extractFunctionSpecsFromStatements(migrationStatements);

  const expectedTermsBody = normalizeSqlBody(renderWorkspaceBlockedTermsBody());
  const schemaTermsFn = expectedFunctionSpecs.get(
    WORKSPACE_BLOCKED_TERMS_FUNCTION_SIGNATURE,
  );
  if (schemaTermsFn === undefined) {
    staticErrors.push(
      `declarative schema is missing ${WORKSPACE_BLOCKED_TERMS_FUNCTION_SIGNATURE}`,
    );
  } else if (schemaTermsFn.body !== expectedTermsBody) {
    staticErrors.push(
      `declarative schema ${WORKSPACE_BLOCKED_TERMS_FUNCTION_SIGNATURE} drifted from packages/contracts/src/workspace-naming-terms.ts`,
    );
  }
  const migrationTermsFn = migrationFunctionSpecs.get(
    WORKSPACE_BLOCKED_TERMS_FUNCTION_SIGNATURE,
  );
  if (migrationTermsFn === undefined) {
    staticErrors.push(
      `migrations are missing ${WORKSPACE_BLOCKED_TERMS_FUNCTION_SIGNATURE}`,
    );
  } else if (migrationTermsFn.body !== expectedTermsBody) {
    staticErrors.push(
      `migrations ${WORKSPACE_BLOCKED_TERMS_FUNCTION_SIGNATURE} drifted from packages/contracts/src/workspace-naming-terms.ts`,
    );
  }

  staticErrors.push(
    ...checkSqlSecurityInvariants(
      strippedSchema,
      statements,
      sqlTables,
      expectedGrants,
      expectedPolicySpecs,
    ),
  );
  staticErrors.push(...compareTables(sqlTables, drizzleMap));

  const analysis: CachedStaticSchemaAnalysis = {
    schemaSql,
    migrationSql,
    drizzleTables,
    statements,
    sqlTables,
    drizzleTableCount: drizzleMap.size,
    staticErrors,
    expectedGrants,
    expectedPolicySpecs,
    expectedFunctionSpecs,
  };
  cachedStaticAnalysis = analysis;
  return analysis;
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

  const analysis = analyzeStaticSchema(
    schemaSqlResult.value,
    migrationSqlResult.value,
    drizzleTables,
  );
  const errors = [...analysis.staticErrors];

  let liveChecked = false;
  if (options.liveConnectionString !== undefined) {
    liveChecked = true;
    const expectedFunctionSpecs =
      analysis.expectedFunctionSpecs ??
      extractFunctionSpecsFromStatements(analysis.statements);
    analysis.expectedFunctionSpecs = expectedFunctionSpecs;
    const expectedTriggerSpecs =
      analysis.expectedTriggerSpecs ??
      extractTriggerSpecsFromStatements(analysis.statements);
    analysis.expectedTriggerSpecs = expectedTriggerSpecs;
    const liveErrors = await checkLiveDatabase(
      options.liveConnectionString,
      analysis.sqlTables,
      analysis.expectedGrants,
      analysis.expectedPolicySpecs,
      expectedFunctionSpecs,
      expectedTriggerSpecs,
    );
    errors.push(...liveErrors);
  }

  if (errors.length > 0) {
    return { ok: false, error: errors };
  }
  return {
    ok: true,
    value: {
      sqlTables: analysis.sqlTables.length,
      drizzleTables: analysis.drizzleTableCount,
      liveChecked,
    },
  };
}

async function main(args: readonly string[]): Promise<number> {
  const liveFlag = args.includes("--live");
  const liveUrl = liveFlag ? stackSetting("NECH_TEST_ADMIN_DB_URL") : undefined;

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
