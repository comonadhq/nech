import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";

const MIGRATIONS = resolve(
  import.meta.dir,
  "../packages/supabase/supabase/migrations",
);
const FIRST_MIGRATION_WITH_THE_RULE = "20270115000100";

const TABLES_THAT_ARE_NEW_AND_SMALL: Readonly<Record<string, string>> = {
  "20270117000100_pending_messages.sql private.pending_answers":
    "The migration before it makes this table, and it has one row for each text that waited (ADR 0065)",
  "20270117000300_message_files.sql private.pending_answers":
    "It still has one row for each text that waited, and a held Message can now have only files (ADR 0070)",
  "20270127000100_app_uploads.sql private.upload_addresses":
    "It has one row for each upload link, a day at most for a link that nobody used, and the links are new (ADR 0069)",
};

const WAY_OUT =
  "A check or a foreign key on a present table reads all its rows and holds a lock that stops the live API. " +
  "Add it with NOT VALID, and validate it in the next migration (ADR 0033 D1). " +
  "A check inside ADD COLUMN cannot have NOT VALID, so add it as a constraint of its own. " +
  "For a table that is new and small, write '<file> <table>' and the reason into this test.";

function splitOutsideBrackets(text: string, separator: string): string[] {
  const parts = [""];
  let depth = 0;
  for (const letter of text) {
    if (letter === "(") depth += 1;
    if (letter === ")") depth -= 1;
    if (letter === separator && depth === 0) parts.push("");
    else parts[parts.length - 1] += letter;
  }
  return parts.map((part) => part.trim());
}

function readsOldRows(action: string): boolean {
  if (/^add (constraint \S+ )?(check|foreign key)\b/.test(action))
    return !action.endsWith(" not valid");
  return (
    /^add (?!constraint\b|unique\b|primary key\b|exclude\b)/.test(action) &&
    / (check ?\(|references )/.test(action)
  );
}

function tablesWithReadRows(sql: string): readonly string[] {
  const plain = sql
    .toLowerCase()
    .replace(/--[^\n]*|\/\*[^]*?\*\//g, " ")
    .replace(/'(?:[^']|'')*'/g, "''")
    .replace(/\s+/g, " ");
  const created = new Set(
    [...plain.matchAll(/create table (?:if not exists )?([^\s(]+)/g)].map(
      ([, table]) => table,
    ),
  );
  const refused = plain.split(";").flatMap((statement) => {
    const [, table = "", actions = ""] =
      /\balter table (?:if exists )?(?:only )?(\S+) (.*)$/.exec(statement) ??
      [];
    const changes = splitOutsideBrackets(actions, ",");
    const added = changes.flatMap(
      (change) => /^add constraint (\S+)/.exec(change)?.[1] ?? [],
    );
    const isValidatedHere = added.some((name) =>
      plain.includes(`validate constraint ${name};`),
    );
    return !created.has(table) &&
      (changes.some(readsOldRows) || isValidatedHere)
      ? [table]
      : [];
  });
  return [...new Set(refused)];
}

test("[control:migration-old-rows] a new migration reads the old rows of a present table only in a step of its own", () => {
  const files = readdirSync(MIGRATIONS)
    .filter((name) => name >= FIRST_MIGRATION_WITH_THE_RULE)
    .sort();
  expect(files.length).toBeGreaterThan(0);
  const refused = files.flatMap((name) =>
    tablesWithReadRows(readFileSync(join(MIGRATIONS, name), "utf8")).map(
      (table) => `${name} ${table}`,
    ),
  );
  expect(refused, WAY_OUT).toEqual(Object.keys(TABLES_THAT_ARE_NEW_AND_SMALL));
});

test.each([
  "alter table public.x add constraint x_check check (a > 0);",
  "alter table public.x add check (a > 0);",
  "alter table only public.x\n  add constraint x_fkey foreign key (a)\n  references public.y (id) on delete cascade;",
  "alter table public.x add constraint a_check check (a > 0) not valid, add constraint b_check check (b > 0);",
  "alter table public.x add column a integer check (a > 0);",
  "alter table public.x add column if not exists a uuid references public.y (id);",
  "alter table public.x add constraint x_check check (a <> 'not valid');",
  "do $$ begin\n  alter table public.x add constraint x_check check (a > 0);\nend $$;",
  "alter table public.x add constraint x_check check (a > 0) not valid;\nalter table public.x validate constraint x_check;",
])("a step that reads the old rows is a problem: %j", (sql) => {
  expect(tablesWithReadRows(sql)).toEqual(["public.x"]);
});

test.each([
  "alter table public.x add constraint x_check check (a in ('b', 'c')) not valid;",
  "alter table public.x add constraint x_fkey foreign key (a) references public.y (id) not valid;",
  "alter table public.x validate constraint x_check;",
  "alter table public.x drop constraint if exists x_check;",
  "alter table public.x add column if not exists a integer, add column b text;",
  "alter table public.x add constraint x_key unique (a, b);",
  "-- alter table public.x add constraint x_check check (a > 0);",
  "create table if not exists public.x (a integer check (a > 0));\nalter table public.x add constraint x_check check (a > 1);",
])("a step that leaves the old rows alone is no problem: %j", (sql) => {
  expect(tablesWithReadRows(sql)).toEqual([]);
});
