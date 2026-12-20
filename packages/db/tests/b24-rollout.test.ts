import { expect, test } from "bun:test";
import postgres, { type Sql } from "postgres";
import { withMigrationDatabase } from "./support/temp-db";
import { ADMIN_URL } from "./test-env";

async function catalog(db: Sql) {
  const schemas = ["public", "private", "util"];
  const tables =
    await db`select schemaname,tablename,rowsecurity from pg_tables where schemaname in ${db(schemas)} order by 1,2`;
  const columns =
    await db`select table_schema,table_name,column_name,data_type,udt_name,is_nullable,column_default
    from information_schema.columns c where table_schema in ${db(schemas)} and exists
    (select 1 from pg_tables t where t.schemaname=c.table_schema and t.tablename=c.table_name) order by 1,2,3`;
  const functions =
    await db`select n.nspname, p.proname,pg_get_function_identity_arguments(p.oid) as signature,pg_get_functiondef(p.oid) as definition
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname in ${db(schemas)}
    and not exists (select 1 from pg_depend d where d.classid='pg_proc'::regclass and d.objid=p.oid and d.deptype='e') order by 1,2,3`;
  const policies =
    await db`select schemaname,tablename,policyname,permissive,roles::text,cmd,qual,with_check from pg_policies
    where schemaname in ${db(schemas)} order by 1,2,3`;
  return {
    tables: [...tables],
    columns: [...columns],
    functions: [...functions],
    policies: [...policies],
  };
}

test("[control:b24-rollout-rollback] the populated B22 database reaches the live B23 catalog and B24 needs no down migration", async () => {
  await withMigrationDatabase(async (db, _name, files, apply) => {
    expect(files).toHaveLength(26);
    const addMetadata = files.at(-2);
    const validateMetadata = files.at(-1);
    if (
      addMetadata !== "20261226000100_mcp_connection_metadata.sql" ||
      validateMetadata !== "20261226000200_mcp_connection_metadata_validate.sql"
    )
      throw new Error(
        "expected MCP Connection Metadata add and validate migrations as 25 and 26",
      );
    for (const file of files.slice(0, -2)) await apply(file);
    const workspaceId = crypto.randomUUID();
    const owner = crypto.randomUUID();
    const legacyClientId = crypto.randomUUID();
    await db`insert into public.workspaces(id,slug,name) values (${workspaceId},'old-workspace','Old Workspace')`;
    await db`insert into public.participants(id,workspace_id,kind,role,user_id,display_name) values (${owner},${workspaceId},'human','owner',gen_random_uuid(),'Owner')`;
    await db`insert into private.oauth_clients(id,client_name,redirect_uris,scopes) values (${legacyClientId},'Legacy Pre-M25',array['http://127.0.0.1/cb'],array['messages:read'])`;
    await apply(addMetadata);
    const metadataConstraintNames = [
      "oauth_clients_client_uri_check",
      "oauth_clients_logo_uri_check",
      "oauth_clients_policy_uri_check",
      "oauth_clients_tos_uri_check",
    ];
    const afterM25 = await db<
      { readonly conname: string; readonly convalidated: boolean }[]
    >`select conname, convalidated from pg_constraint where conrelid = 'private.oauth_clients'::regclass and conname in ${db(metadataConstraintNames)} order by conname`;
    expect([...afterM25]).toEqual(
      metadataConstraintNames.map((conname) => ({
        conname,
        convalidated: false,
      })),
    );
    await apply(validateMetadata);
    const afterM26 = await db<
      { readonly conname: string; readonly convalidated: boolean }[]
    >`select conname, convalidated from pg_constraint where conrelid = 'private.oauth_clients'::regclass and conname in ${db(metadataConstraintNames)} order by conname`;
    expect([...afterM26]).toEqual(
      metadataConstraintNames.map((conname) => ({
        conname,
        convalidated: true,
      })),
    );
    expect([
      ...(await db`select id,display_name from public.participants where workspace_id=${workspaceId}`),
    ]).toEqual([{ id: owner, display_name: "Owner" }]);
    expect([
      ...(await db`select id,logo_uri,client_uri,policy_uri,tos_uri from private.oauth_clients where id=${legacyClientId}`),
    ]).toEqual([
      {
        id: legacyClientId,
        logo_uri: null,
        client_uri: null,
        policy_uri: null,
        tos_uri: null,
      },
    ]);
    const live = postgres(ADMIN_URL, { max: 1 });
    try {
      const expected = await catalog(live);
      const actual = await catalog(db);
      expect(actual.tables).toEqual(expected.tables);
      expect(actual.columns).toEqual(expected.columns);
      expect(actual.functions).toEqual(expected.functions);
      expect(actual.policies).toEqual(expected.policies);
      const liveConstraints = await live<
        { readonly conname: string; readonly convalidated: boolean }[]
      >`select conname, convalidated from pg_constraint where conrelid = 'private.oauth_clients'::regclass and conname in ${live(metadataConstraintNames)} order by conname`;
      expect([...liveConstraints]).toEqual([...afterM26]);
    } finally {
      await live.end();
    }
  });
}, 30000);
