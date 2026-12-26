import type { Fixture } from "./b17-schema-counts.test";

export async function untilBlocked(f: Fixture, sessions = 1) {
  for (let look = 0; look < 400; look += 1) {
    const [row] = await f.admin`
      select count(*)::int as count from pg_stat_activity
       where datname = current_database() and cardinality(pg_blocking_pids(pid)) > 0`;
    if (row?.count >= sessions) return;
    await new Promise((done) => setTimeout(done, 5));
  }
  throw new Error("expected the second transaction to wait for the first");
}
