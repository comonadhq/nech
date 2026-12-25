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

interface FunctionVersion {
  readonly parameters: readonly string[];
  readonly results: Readonly<Record<string, string>>;
}

interface Types {
  readonly columns: ReadonlyMap<string, string>;
  readonly functions: ReadonlyMap<string, readonly FunctionVersion[]>;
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
    where n.nspname <> 'information_schema' and n.nspname not like 'pg\\_%'
      and c.relkind in ('r', 'p', 'v', 'm', 'c')
      and a.attnum > 0 and not a.attisdropped`;
  const functions = await sql<({ name: string } & FunctionVersion)[]>`
    select format('%s.%s', n.nspname, p.proname) as name,
      array(select format_type(t.type, null)
        from unnest(p.proargtypes) with ordinality as t(type, place)
        order by t.place)::text[] as parameters,
      coalesce(
        (select jsonb_object_agg(r.name, format_type(r.type, null))
          from unnest(p.proallargtypes, p.proargmodes, p.proargnames)
            as r(type, mode, name)
          where r.mode in ('t', 'o', 'b')),
        jsonb_build_object('', format_type(p.prorettype, null))
      ) as results
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname <> 'information_schema' and n.nspname not like 'pg\\_%'`;
  const versions = new Map<string, FunctionVersion[]>();
  for (const { name, parameters, results } of functions)
    versions.set(name, [
      ...(versions.get(name) ?? []),
      { parameters, results },
    ]);
  return {
    columns: new Map(columns.map(({ name, type }) => [name, type])),
    functions: versions,
  };
}

function columnRefusals(steps: readonly Types[]): readonly string[] {
  const earlier = new Map<string, string>();
  return steps.flatMap(({ columns }) =>
    [...columns].flatMap(([name, type]) => {
      const before = earlier.get(name) ?? type;
      earlier.set(name, type);
      return before === type
        ? []
        : [`The column ${name} changes from ${before} to ${type}. ${WAYS_OUT}`];
    }),
  );
}

function parameterRefusals(steps: readonly Types[]): readonly string[] {
  const earlier = new Map<string, Map<string, readonly string[]>>();
  return steps.flatMap(({ functions }) =>
    [...functions].flatMap(([name, versions]) => {
      const known = earlier.get(name) ?? new Map<string, readonly string[]>();
      const refused = [...known.values()].filter(
        (before) =>
          !versions.some(({ parameters }) =>
            before.every((type, place) => parameters[place] === type),
          ),
      );
      for (const { parameters } of versions)
        known.set(parameters.join(), parameters);
      earlier.set(name, known);
      const present = versions
        .map(({ parameters }) => `(${parameters.join(", ")})`)
        .join(" or ");
      return refused.map(
        (before) =>
          `The function ${name}(${before.join(", ")}) changes to ${present}. ${WAYS_OUT}`,
      );
    }),
  );
}

function resultRefusals(steps: readonly Types[]): readonly string[] {
  const earlier = new Map<string, string>();
  return steps.flatMap(({ functions }) =>
    [...functions].flatMap(([name, versions]) => {
      const present = new Map<string, Set<string>>();
      for (const { results } of versions)
        for (const [result, type] of Object.entries(results))
          present.set(
            result,
            (present.get(result) ?? new Set<string>()).add(type),
          );
      return [...present].flatMap(([result, types]) => {
        const key = `${name}() ${result}`;
        const type = [...types].sort().join(" or ");
        const before = earlier.get(key) ?? type;
        earlier.set(key, type);
        return before.split(" or ").every((one) => types.has(one))
          ? []
          : [
              `The result ${result === "" ? "" : `${result} `}of the function ${name} changes from ${before} to ${type}. ${WAYS_OUT}`,
            ];
      });
    }),
  );
}

const refusalsOf = (steps: readonly Types[]): readonly string[] => [
  ...columnRefusals(steps),
  ...parameterRefusals(steps),
  ...resultRefusals(steps),
];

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

test("[control:stable-types-results] the gate refuses a changed result of a function, a changed composite type and a change in each schema", async () => {
  const rows = (columns: string) =>
    `create function private.gate_rows() returns table (${columns}) language sql as 'select ${columns
      .split(", ")
      .map((column) => `null::${column.replace(/^\w+ /u, "")}`)
      .join(", ")}'`;
  const scalar = (type: string) =>
    `create function private.gate_result() returns ${type} language sql as 'select null::${type}'`;
  for (const [steps, refusal] of [
    [
      [
        rows("at timestamp with time zone, n integer"),
        `drop function private.gate_rows; ${rows("at timestamp without time zone, n integer")}`,
      ],
      "The result at of the function private.gate_rows changes from timestamp with time zone to timestamp without time zone.",
    ],
    [
      [scalar("text"), "drop function private.gate_result", scalar("uuid")],
      "The result of the function private.gate_result changes from text to uuid.",
    ],
    [
      [
        "create type public.gate_pair as (at timestamp with time zone)",
        "alter type public.gate_pair alter attribute at type timestamp without time zone",
      ],
      "The column public.gate_pair.at changes from timestamp with time zone to timestamp without time zone.",
    ],
    [
      [
        "create schema gate_other; create table gate_other.t (v text)",
        "alter table gate_other.t alter column v type jsonb using null",
      ],
      "The column gate_other.t.v changes from text to jsonb.",
    ],
  ] as const)
    expect(await refusalsAfter(steps)).toEqual([`${refusal} ${WAYS_OUT}`]);
  expect(
    await refusalsAfter([
      rows("at timestamp with time zone, n integer"),
      `drop function private.gate_rows; ${rows("at timestamp with time zone, n integer, more text")}`,
      `drop function private.gate_rows; ${rows("more text")}`,
    ]),
  ).toEqual([]);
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
