import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import postgres, { type Sql } from "postgres";
import {
  parseKnownParameterTypesSwitch,
  withKnownParameterTypes,
  type KnownTypesEvent,
} from "../src/known-parameter-types";
import { ADMIN_URL } from "./test-env";

const SCHEMA = `known_types_${crypto.randomUUID().slice(0, 8)}`;
const UUID = "6b56fe1f-e4ea-4f24-9730-41afd8e958fe";

const admin = postgres(ADMIN_URL, {
  max: 1,
  prepare: false,
  onnotice: () => {},
});
const clients: Sql[] = [];
let events: KnownTypesEvent[] = [];

function open(limit?: number, url = ADMIN_URL): Sql {
  const client = postgres(url, {
    max: 1,
    max_pipeline: 1,
    prepare: false,
    fetch_types: false,
    onnotice: () => {},
  });
  clients.push(client);
  return withKnownParameterTypes(client, {
    ...(limit === undefined ? {} : { limit }),
    onEvent: (event) => events.push(event),
  });
}

const codeOf = (error: unknown): unknown =>
  error instanceof Error && "code" in error ? error.code : error;

beforeAll(async () => {
  await admin.unsafe(`create schema ${SCHEMA}`);
});
beforeEach(async () => {
  for (const client of clients.splice(0)) await client.end();
  events = [];
  await admin.unsafe(`drop schema ${SCHEMA} cascade; create schema ${SCHEMA}`);
});
afterAll(async () => {
  for (const client of clients.splice(0)) await client.end();
  await admin.unsafe(`drop schema ${SCHEMA} cascade`);
  await admin.end();
});

const KINDS = [
  ["uuid", UUID],
  ["text", 'it\'s "quoted" \\ and {braced}'],
  ["int4", 7],
  ["int8", 9007199254740993n],
  ["float4", "1.5"],
  ["numeric", "12345678901234567890.123456789"],
  ["boolean", false],
  ["timestamptz", "2026-12-25T05:00:00.123456+02:00"],
  ["timestamptz", new Date("2026-12-25T05:00:00.123Z")],
  ["timestamp", "2026-12-25T05:00:00.123456"],
  ["date", "2026-12-25"],
  ["jsonb", { a: [1, null, "ü"] }],
  ["json", { a: 1 }],
  ["bytea", Buffer.from([0, 255, 92, 39])],
  ["uuid[]", [UUID]],
  ["text[]", ["a", "b c", 'd"e', null]],
  ["int4[]", [1, 2]],
  ["int8[]", "{9007199254740993}"],
] as const;

test("[control:known-types-values] each kind of value, and null, is stored equal in the first run and in the next runs", async () => {
  const client = open();
  for (const [index, [kind, value]] of KINDS.entries()) {
    await admin.unsafe(`create table ${SCHEMA}.t${index} (v ${kind})`);
    const text = `insert into ${SCHEMA}.t${index} values ($1) returning v::text as v`;
    const stored: unknown[] = [];
    for (const sent of [value, value, null, value])
      stored.push((await client.unsafe(text, [sent]))[0]?.v);
    expect(stored[0]).toBeString();
    expect([kind, ...stored]).toEqual([
      kind,
      stored[0],
      stored[0],
      null,
      stored[0],
    ]);
  }
  expect(events.filter((event) => event === "new")).toHaveLength(KINDS.length);
  expect(events.filter((event) => event === "known")).toHaveLength(
    KINDS.length * 3,
  );
});

test("[control:known-types-null-first] a first run with null learns the type for the next value", async () => {
  await admin.unsafe(`create table ${SCHEMA}.t (v timestamptz)`);
  const client = open();
  const text = `insert into ${SCHEMA}.t values ($1) returning v = '2026-12-25T03:00:00Z' as same`;
  const same = async (sent: string | null) =>
    (await client.unsafe(text, [sent]))[0]?.same;
  expect(await same(null)).toBeNull();
  expect(await same("2026-12-25T05:00:00+02:00")).toBe(true);
  expect(events).toEqual(["new", "known"]);
});

test("[control:known-types-trips] a known statement needs one trip to the database, and a new one needs two", async () => {
  let trips = 0;
  const database = new URL(ADMIN_URL);
  const proxy = Bun.listen<{
    lastSender: "client" | "server";
    waiting: Uint8Array[];
    upstream: Bun.Socket<undefined> | null;
  }>({
    hostname: "127.0.0.1",
    port: 0,
    socket: {
      async open(client) {
        client.data = { lastSender: "server", waiting: [], upstream: null };
        const upstream = await Bun.connect<undefined>({
          hostname: database.hostname,
          port: Number(database.port),
          socket: {
            data(_socket, bytes) {
              client.data.lastSender = "server";
              client.write(new Uint8Array(bytes));
            },
            close: () => {
              client.end();
            },
          },
        });
        for (const bytes of client.data.waiting.splice(0))
          upstream.write(bytes);
        client.data.upstream = upstream;
      },
      data(client, bytes) {
        if (client.data.lastSender === "server") trips += 1;
        client.data.lastSender = "client";
        if (client.data.upstream === null)
          client.data.waiting.push(new Uint8Array(bytes));
        else client.data.upstream.write(new Uint8Array(bytes));
      },
      close(client) {
        client.data.upstream?.end();
      },
    },
  });
  try {
    const address = new URL(ADMIN_URL);
    address.port = String(proxy.port);
    const client = open(undefined, address.href);
    await client.unsafe("select 1");
    const counted: number[] = [];
    for (let run = 0; run < 3; run += 1) {
      trips = 0;
      await client.unsafe("select $1::uuid as id", [UUID]);
      counted.push(trips);
    }
    expect(counted).toEqual([2, 1, 1]);
    await client.end();
  } finally {
    proxy.stop(true);
  }
});

test("[control:known-types-transaction] a transaction and a savepoint use the list, and a rollback stores nothing", async () => {
  await admin.unsafe(`create table ${SCHEMA}.t (v int4)`);
  const client = open();
  const text = `insert into ${SCHEMA}.t values ($1)`;
  await client.begin(async (tx) => {
    await tx.unsafe(text, [1]);
    await tx
      .savepoint(async (nested) => {
        await nested.unsafe(text, [2]);
        throw new Error("undo");
      })
      .catch(() => undefined);
    await tx.unsafe(text, [3]);
  });
  await client
    .begin(async (tx) => {
      await tx.unsafe(text, [4]);
      throw new Error("undo");
    })
    .catch(() => undefined);
  const stored = await admin.unsafe(`select v from ${SCHEMA}.t order by v`);
  expect(stored.map((row) => row.v)).toEqual([1, 3]);
  expect(events).toEqual(["new", "known", "known", "known"]);
});

test("[control:known-types-forget] an error forgets the text, sends nothing again, and the next call asks the server", async () => {
  await admin.unsafe(
    `create table ${SCHEMA}.t (v text); insert into ${SCHEMA}.t values ('${UUID}')`,
  );
  const client = open();
  const text = `select v::text as v from ${SCHEMA}.t where v = $1`;
  const read = () =>
    client.unsafe(text, [UUID]).then((rows) => rows[0]?.v, codeOf);
  expect([await read(), await read()]).toEqual([UUID, UUID]);
  await admin.unsafe(
    `alter table ${SCHEMA}.t alter column v type uuid using v::uuid`,
  );
  expect([await read(), await read(), await read()]).toEqual([
    "42883",
    UUID,
    UUID,
  ]);
  expect(events).toEqual([
    "new",
    "known",
    "known",
    "forgotten",
    "new",
    "known",
  ]);
});

test("[control:known-types-limit] the text that nobody used for the longest time goes first", async () => {
  const client = open(2);
  const ask = async (name: string) => {
    events = [];
    await client.unsafe(`select $1::int4 as ${name}`, [1]);
    return events[0];
  };
  expect(await ask("a")).toBe("new");
  expect(await ask("b")).toBe("new");
  expect(await ask("a")).toBe("known");
  expect(await ask("c")).toBe("new");
  expect(await ask("a")).toBe("known");
  expect(await ask("b")).toBe("new");
});

test("[control:known-types-own-type] a text with a type that is not built into PostgreSQL asks each time", async () => {
  await admin.unsafe(
    `create type ${SCHEMA}.mood as enum ('good', 'bad'); create table ${SCHEMA}.t (v ${SCHEMA}.mood)`,
  );
  const client = open();
  const text = `insert into ${SCHEMA}.t values ($1) returning v::text as v`;
  for (const value of ["good", "bad"])
    expect((await client.unsafe(text, [value]))[0]?.v).toBe(value);
  expect(events).toEqual(["new", "new"]);
});

test("[control:known-types-one-meaning] a transaction that can give a name a different meaning asks the server, and teaches nothing", async () => {
  await admin.unsafe(
    `create table ${SCHEMA}.t (v timestamptz); create schema ${SCHEMA}_b; create table ${SCHEMA}_b.t (v timestamp)`,
  );
  try {
    const client = open();
    const text = "insert into t values ($1) returning v::text as v";
    const instant = "2026-12-25T05:00:00+02:00";
    const local = "2026-12-25 05:00:00";
    const stored = (setup: string) =>
      client.begin(async (tx) => {
        await tx.unsafe(setup);
        return (await tx.unsafe(text, [instant]))[0]?.v;
      });
    const first = `set local search_path = ${SCHEMA}`;
    const second = `set local search_path = ${SCHEMA}_b`;
    const byConfig = `select set_config('search_path', '${SCHEMA}_b', true)`;
    const temporary = "create temp table t (v timestamp) on commit drop";
    const zoned = await stored(first);
    expect(zoned).not.toBe(local);
    expect(await stored(first)).toBe(zoned);
    for (const setup of [second, byConfig, temporary])
      expect([setup, await stored(setup)]).toEqual([setup, local]);
    expect(await stored(first)).toBe(zoned);
    expect(new Set(events)).toEqual(new Set(["new"]));
  } finally {
    await admin.unsafe(`drop schema ${SCHEMA}_b cascade`);
  }
});

test("[control:known-types-order] statements of one transaction reach the database in the order of the code", async () => {
  const client = open();
  for (const run of ["new", "known", "known"])
    expect(
      await client.begin(async (tx) => {
        const [, rows] = await Promise.all([
          tx.unsafe("set local nech.probe = 'set'"),
          tx.unsafe(
            "select current_setting('nech.probe', true) as probe, $1::int4 as n",
            [7],
          ),
        ]);
        return [run, rows[0]?.probe];
      }),
    ).toEqual([run, "set"]);
});

test("[control:known-types-second-version] a second version of a function leaves the known statement at the first version", async () => {
  await admin.unsafe(
    `create function ${SCHEMA}.f(a text) returns text language sql as 'select ''text'''`,
  );
  const client = open();
  const call = async () =>
    (await client.unsafe(`select ${SCHEMA}.f($1) as v`, ["{}"]))[0]?.v;
  expect([await call(), await call()]).toEqual(["text", "text"]);
  await admin.unsafe(
    `create function ${SCHEMA}.f(a jsonb) returns text language sql as 'select ''jsonb'''`,
  );
  expect(await call()).toBe("text");
});

test("[control:known-types-switch] the switch knows on and off, and refuses each different word", () => {
  for (const [value, enabled] of [
    [undefined, true],
    ["", true],
    ["on", true],
    ["off", false],
    [" OFF ", false],
  ] as const)
    expect(parseKnownParameterTypesSwitch(value)).toEqual({
      ok: true,
      value: enabled,
    });
  for (const value of ["0", "false", "no", "of"])
    expect(parseKnownParameterTypesSwitch(value)).toEqual({
      ok: false,
      error: "NECH_KNOWN_PARAMETER_TYPES must be on or off",
    });
});
