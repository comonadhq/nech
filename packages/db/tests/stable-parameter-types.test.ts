import { afterAll, beforeAll, expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import postgres, { type Sql, type TransactionSql } from "postgres";
import {
  ADMIN_URL,
  RUNTIME_URL,
  SUPABASE_WORKDIR,
  WORKER_RUNTIME_URL,
} from "./test-env";

const LAST_MIGRATION_OF_AN_EARLIER_RELEASE = "20270108000100";

interface Types {
  readonly columns: ReadonlyMap<string, string>;
  readonly functions: ReadonlyMap<string, readonly (readonly string[])[]>;
}

const WAYS_OUT =
  "The API that still runs sends the old type. Add a new column or a function with a new name. " +
  "Or remove this one now, and add it again in a later PR. " +
  "The migration that removes a name must be live before a PR adds this name again. " +
  "See ADR 0057 D2.";

async function readTypes(sql: Sql | TransactionSql): Promise<Types> {
  const columns = await sql<{ name: string; type: string }[]>`
    select format('%s.%s.%s', n.nspname, c.relname, a.attname) as name,
      format_type(a.atttypid, null) as type
    from pg_attribute a
    join pg_class c on c.oid = a.attrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname in ('public', 'private', 'util')
      and c.relkind in ('r', 'p', 'v', 'm')
      and a.attnum > 0 and not a.attisdropped`;
  const functions = await sql<{ name: string; types: string[] }[]>`
    select format('%s.%s', n.nspname, p.proname) as name,
      array(select format_type(t.type, null)
        from unnest(p.proargtypes) with ordinality as t(type, place)
        order by t.place)::text[] as types
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname in ('public', 'private', 'util')`;
  const versions = new Map<string, (readonly string[])[]>();
  for (const { name, types } of functions)
    versions.set(name, [...(versions.get(name) ?? []), types]);
  return {
    columns: new Map(columns.map(({ name, type }) => [name, type])),
    functions: versions,
  };
}

function refusalsOf(releases: readonly Types[]): readonly string[] {
  const columnTypes = new Map<string, string>();
  const functionVersions = new Map<string, Map<string, readonly string[]>>();
  const refusals: string[] = [];
  for (const { columns, functions } of releases) {
    for (const [name, type] of columns) {
      const earlier = columnTypes.get(name) ?? type;
      if (earlier !== type)
        refusals.push(
          `The column ${name} changes from ${earlier} to ${type}. ${WAYS_OUT}`,
        );
      columnTypes.set(name, type);
    }
    for (const [name, present] of functions) {
      const known = functionVersions.get(name) ?? new Map();
      for (const earlier of known.values())
        if (
          !present.some((version) =>
            earlier.every((type: string, place: number) => {
              return version[place] === type;
            }),
          )
        )
          refusals.push(
            `The function ${name}(${earlier.join(", ")}) changes to ${present
              .map((version) => `(${version.join(", ")})`)
              .join(" or ")}. ${WAYS_OUT}`,
          );
      functionVersions.set(
        name,
        new Map([
          ...known,
          ...present.map((version) => [version.join(), version] as const),
        ]),
      );
    }
  }
  return refusals;
}

const admin = postgres(ADMIN_URL, {
  max: 1,
  prepare: false,
  onnotice: () => {},
});
const database = `nech_types_${crypto.randomUUID().replace(/-/gu, "").slice(0, 12)}`;
const databaseUrl = ADMIN_URL.replace(/\/postgres$/u, `/${database}`);
const migrations = readdirSync(join(SUPABASE_WORKDIR, "supabase", "migrations"))
  .filter((name) => name.endsWith(".sql"))
  .sort();
const isReleased = (name: string) =>
  name.slice(0, 14) <= LAST_MIGRATION_OF_AN_EARLIER_RELEASE;
let copy: Sql;

function apply(files: readonly string[]): void {
  const run = Bun.spawnSync(
    [
      "psql",
      "-X",
      "-q",
      "-v",
      "ON_ERROR_STOP=1",
      databaseUrl,
      "-c",
      "set client_min_messages = error",
      "-c",
      "set synchronous_commit = off",
      "-c",
      "create schema if not exists extensions",
      "-c",
      "begin",
      ...files.flatMap((name) => [
        "-f",
        join(SUPABASE_WORKDIR, "supabase", "migrations", name),
      ]),
      "-c",
      "commit",
    ],
    { stdout: "pipe", stderr: "pipe" },
  );
  expect(run.exitCode, run.stderr.toString()).toBe(0);
}

beforeAll(async () => {
  await admin.unsafe(`create database ${database}`);
  apply(migrations.filter(isReleased));
  copy = postgres(databaseUrl, {
    max: 1,
    prepare: false,
    onnotice: () => {},
  });
}, 60_000);
afterAll(async () => {
  await copy.end({ timeout: 5 });
  await admin.unsafe(`drop database if exists ${database} with (force)`);
  await admin.end({ timeout: 5 });
});

class Undo extends Error {}

async function refusalsAfter(
  steps: readonly string[],
): Promise<readonly string[]> {
  const releases: Types[] = [];
  await copy
    .begin(async (tx) => {
      for (const step of steps) {
        await tx.unsafe(step);
        releases.push(await readTypes(tx));
      }
      throw new Undo();
    })
    .catch((error: unknown) => {
      if (!(error instanceof Undo)) throw error;
    });
  return refusalsOf(releases);
}

const table = (type: string) => `create table public.gate_table (v ${type})`;
const callable = (parameters: string) =>
  `create function private.gate_call(${parameters}) returns int language sql as 'select 1'`;

test("[control:stable-types-gate] no migration after the last release changes the type of a present column or parameter", async () => {
  const present = await readTypes(copy);
  expect(present.columns.get("public.messages.blocks")).toBe("jsonb");
  expect(
    present.functions.get("private.member_conversation_ids"),
  ).toBeDefined();
  const releases = [present];
  for (const name of migrations.filter((file) => !isReleased(file))) {
    apply([name]);
    releases.push(await readTypes(copy));
  }
  expect(refusalsOf(releases)).toEqual([]);
}, 60_000);

test("[control:stable-types-refused] the gate refuses each way to change a type, and names the column or the function", async () => {
  const columnChanges = [
    ["text", "json"],
    ["text", "jsonb"],
    ["text", "bytea"],
    ["timestamp with time zone", "timestamp without time zone"],
    ["integer", "bigint"],
  ] as const;
  for (const [from, to] of columnChanges)
    expect(
      await refusalsAfter([
        table(from),
        `alter table public.gate_table alter column v type ${to} using null`,
      ]),
    ).toEqual([
      `The column public.gate_table.v changes from ${from} to ${to}. ${WAYS_OUT}`,
    ]);

  const column = `The column public.gate_table.v changes from text to jsonb. ${WAYS_OUT}`;
  for (const steps of [
    [
      "alter table public.gate_table drop column v; alter table public.gate_table add column v jsonb",
    ],
    [
      "alter table public.gate_table drop column v",
      "alter table public.gate_table add column v jsonb",
    ],
    [`drop table public.gate_table; ${table("jsonb")}`],
    [
      "do $$ begin execute 'alter table public.gate_table alter column v ' || 'type jsonb using null'; end $$",
    ],
  ])
    expect([steps, await refusalsAfter([table("text"), ...steps])]).toEqual([
      steps,
      [column],
    ]);

  for (const [from, to, earlier, later] of [
    ["a text", "a jsonb", "text", "jsonb"],
    ["a uuid, b text", "a text, b uuid", "uuid, text", "text, uuid"],
    ["a uuid, b text", "a uuid", "uuid, text", "uuid"],
  ] as const)
    expect(
      await refusalsAfter([
        callable(from),
        `drop function private.gate_call; ${callable(to)}`,
      ]),
    ).toEqual([
      `The function private.gate_call(${earlier}) changes to (${later}). ${WAYS_OUT}`,
    ]);
});

test("[control:stable-types-allowed] the gate permits each way out", async () => {
  for (const [first, ...later] of [
    [table("text"), "alter table public.gate_table add column w jsonb"],
    [table("text"), "alter table public.gate_table drop column v"],
    [table("text"), "drop table public.gate_table"],
    [
      callable("a text"),
      "create function private.gate_call_json(a jsonb) returns int language sql as 'select 1'",
    ],
    [callable("a text"), callable("a jsonb")],
    [
      callable("a text"),
      `drop function private.gate_call; ${callable("a text, b int default 1")}`,
    ],
    [callable("a text"), "drop function private.gate_call"],
  ] as const)
    expect([first, later, await refusalsAfter([first, ...later])]).toEqual([
      first,
      later,
      [],
    ]);
  const [removed, addedAgain] = await Promise.all([
    refusalsAfter([
      table("text"),
      "alter table public.gate_table drop column v",
    ]),
    refusalsAfter([
      "create table public.gate_table (w int)",
      "alter table public.gate_table add column v jsonb",
    ]),
  ]);
  expect([removed, addedAgain]).toEqual([[], []]);
});

test("[control:known-types-same-names] a name means the same for each role that sends our statements", async () => {
  for (const [url, roles] of [
    [RUNTIME_URL, ["nech_runtime", "nech_tenant"]],
    [WORKER_RUNTIME_URL, ["nech_worker_runtime", "nech_worker"]],
  ] as const) {
    const client = postgres(url, { max: 1, prepare: false });
    try {
      for (const role of roles) {
        const rows = await client.begin(async (tx) => {
          await tx.unsafe(`set local role ${role}`);
          return tx`select current_user::text as role, current_schemas(true)::text[] as path`;
        });
        expect(rows.map((row) => [row.role, row.path])).toEqual([
          [role, ["pg_catalog", "public"]],
        ]);
      }
    } finally {
      await client.end({ timeout: 5 });
    }
  }
});
