const readMigration = (): Promise<string> =>
  Bun.file(
    "packages/supabase/supabase/migrations/20270129000100_redacted_facts.sql",
  ).text();

const PARTS = {
  lock: /\n(do \$\$ begin\n[\s\S]+?\nend \$\$;)/,
  olderRows: /\n(do \$\$\ndeclare\n {2}v_older[\s\S]+?\nend \$\$;)/,
} as const;

export async function readPartOfMigration(
  part: keyof typeof PARTS,
): Promise<string> {
  const [, sql] = PARTS[part].exec(await readMigration()) ?? [];
  if (sql === undefined) throw new Error(`expected the part ${part}`);
  return sql;
}
