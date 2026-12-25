import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Sql, TransactionSql } from "postgres";
import { withMigrationDatabase } from "./support/temp-db";
import { SUPABASE_WORKDIR } from "./test-env";

const FIRST_VERSION = "20270116";
const LOCK_BLOCK =
  /^do \$\$ begin\n(?: {2}perform .*\n)? {2}for attempt in[\s\S]*?^end \$\$;$/mu;
const STRONG_MODES = [
  "ShareLock",
  "ShareRowExclusiveLock",
  "ExclusiveLock",
  "AccessExclusiveLock",
];

const textOf = (file: string) =>
  readFileSync(join(SUPABASE_WORKDIR, "supabase", "migrations", file), "utf8");

async function locksAfter(tx: TransactionSql, sql: string) {
  const present = await tx<{ readonly oid: number }[]>`
    select oid::int from pg_class where relkind in ('r', 'p')`;
  await tx.unsafe(sql);
  const rows = await tx<{ readonly name: string; readonly mode: string }[]>`
    select n.nspname || '.' || c.relname as name, l.mode
      from pg_locks l
      join pg_class c on c.oid = l.relation
      join pg_namespace n on n.oid = c.relnamespace
     where l.pid = pg_backend_pid()
       and l.mode in ${tx(STRONG_MODES)}
       and l.relation::int in ${tx(present.map(({ oid }) => oid))}`;
  const strongest = new Map<string, string>();
  for (const { name, mode } of rows) {
    const before = STRONG_MODES.indexOf(strongest.get(name) ?? "");
    if (STRONG_MODES.indexOf(mode) > before) strongest.set(name, mode);
  }
  return Object.fromEntries([...strongest].sort());
}

async function locksOfBlock(db: Sql, block: string) {
  let locks = {};
  await db
    .begin(async (tx) => {
      locks = await locksAfter(tx, block);
      throw new Error("only a look");
    })
    .catch((error: unknown) => {
      if (!(error instanceof Error && error.message === "only a look"))
        throw error;
    });
  return locks;
}

test("[control:migration-locks] a migration that locks more than one present table takes all of its locks in its first block", async () => {
  await withMigrationDatabase(async (db, _name, files, apply) => {
    for (const file of files) {
      if (file < FIRST_VERSION) {
        await apply(file);
        continue;
      }
      const text = textOf(file);
      const block = LOCK_BLOCK.exec(text)?.[0];
      const promised = block === undefined ? {} : await locksOfBlock(db, block);
      const taken = await db.begin((tx) => locksAfter(tx, text));
      if (block !== undefined || Object.keys(taken).length > 1)
        expect({ file, locks: promised }).toEqual({ file, locks: taken });
    }
  });
}, 60_000);
