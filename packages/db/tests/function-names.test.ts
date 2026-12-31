import { afterAll, describe, expect, test } from "bun:test";
import postgres from "postgres";
import { ADMIN_URL } from "./test-env";

class Undo extends Error {}

describe("the functions with no search path of their own", () => {
  const admin = postgres(ADMIN_URL, { max: 1, prepare: false });
  afterAll(async () => {
    await admin.end({ timeout: 5 });
  });

  const createWithEmptyPath = (definition: string) =>
    admin
      .begin(async (tx) => {
        await tx`set local search_path = ''`;
        await tx`set local check_function_bodies = on`;
        await tx.unsafe(definition);
        throw new Undo();
      })
      .catch((error: unknown) =>
        error instanceof Undo ? "each name is found" : String(error),
      );

  test("[control:function-names] each of them reads with the rights of the caller, and each table and function in it has its schema", async () => {
    const functions = await admin<
      { name: string; language: string; definer: boolean; definition: string }[]
    >`
      select p.proname as name, l.lanname as language, p.prosecdef as definer, pg_get_functiondef(p.oid) as definition
        from pg_proc p
        join pg_namespace n on n.oid = p.pronamespace
        join pg_language l on l.oid = p.prolang
       where n.nspname in ('private', 'util', 'public')
         and p.prokind = 'f'
         and not exists (select 1 from unnest(p.proconfig) as setting where setting like 'search\\_path=%')
         and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
       order by p.proname`;
    const found = [];
    for (const { name, language, definer, definition } of functions)
      found.push({
        name,
        language,
        definer,
        names: await createWithEmptyPath(definition),
      });
    expect(found).toEqual(
      [
        "author_of_text",
        "channel_group_matches_prefix",
        "describe_facts",
        "find_reply_to_question",
        "open_disagreement",
      ].map((name) => ({
        name,
        language: "sql",
        definer: false,
        names: "each name is found",
      })),
    );
  });

  test("[control:function-names-missing] the check sees a table and a function with no schema", async () => {
    for (const [body, missing] of [
      ["select count(*) from memory_records", 'relation "memory_records"'],
      ["select has_scope('memory:read')", "function has_scope(unknown)"],
    ])
      expect(
        await createWithEmptyPath(
          `create function private.name_with_no_schema() returns setof record language sql as $$ ${body} $$`,
        ),
      ).toContain(`${missing} does not exist`);
  });
});
