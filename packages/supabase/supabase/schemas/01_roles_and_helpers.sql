create schema if not exists private;
create schema if not exists util;

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'nech_runtime') then
    create role nech_runtime login nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'nech_worker_runtime') then
    create role nech_worker_runtime login nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'nech_tenant') then
    create role nech_tenant nologin nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'nech_worker') then
    create role nech_worker nologin nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'nech_audit_reader') then
    create role nech_audit_reader nologin nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'nech_auth_helper') then
    create role nech_auth_helper nologin nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'nech_audit_writer') then
    create role nech_audit_writer nologin nosuperuser nocreatedb nocreaterole noinherit nobypassrls;
  end if;
end
$$;

grant nech_tenant to nech_runtime with inherit false, set true;
revoke nech_worker from nech_runtime;
revoke nech_audit_reader from nech_runtime;
revoke nech_auth_helper from nech_runtime;
revoke nech_audit_writer from nech_runtime;
grant nech_worker to nech_worker_runtime with inherit false, set true;
revoke nech_tenant from nech_worker_runtime;
revoke nech_audit_reader from nech_worker_runtime;
revoke nech_auth_helper from nech_worker_runtime;
revoke nech_audit_writer from nech_worker_runtime;
grant nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader to postgres with inherit false, set true;
grant nech_auth_helper, nech_audit_writer to postgres with inherit true, set true;

revoke all on schema private from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer;
revoke all on schema util from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer;

grant usage on schema public to nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer;
grant usage on schema private to nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer;
grant usage on schema util to nech_tenant, nech_worker;

create or replace function util.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

revoke all on function util.set_updated_at() from public, anon, authenticated, nech_runtime, nech_worker_runtime, nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper, nech_audit_writer;

create or replace function private.read_uuid_claim(claim_name text)
returns uuid
language plpgsql
stable
set search_path = ''
as $$
declare
  raw_value text;
begin
  raw_value := nullif(pg_catalog.current_setting(claim_name, true), '');
  if raw_value is null then
    return null;
  end if;
  return raw_value::uuid;
exception
  when invalid_text_representation then
    return null;
end;
$$;

create or replace function private.current_workspace_id()
returns uuid
language sql
stable
set search_path = ''
as $$
  select private.read_uuid_claim('nech.workspace_id')
$$;

create or replace function private.current_participant_id()
returns uuid
language sql
stable
set search_path = ''
as $$
  select private.read_uuid_claim('nech.participant_id')
$$;

create or replace function private.current_user_id()
returns uuid
language sql
stable
set search_path = ''
as $$
  select private.read_uuid_claim('nech.user_id')
$$;

create or replace function private.current_credential_id()
returns uuid
language sql
stable
set search_path = ''
as $$
  select private.read_uuid_claim('nech.credential_id')
$$;

create or replace function private.current_connection_id()
returns uuid
language sql
stable
set search_path = ''
as $$
  select private.read_uuid_claim('nech.connection_id')
$$;

create or replace function private.current_contact_id()
returns uuid
language sql
stable
set search_path = ''
as $$
  select private.read_uuid_claim('nech.contact_id')
$$;

create or replace function private.current_outbox_id()
returns uuid
language sql
stable
set search_path = ''
as $$
  select private.read_uuid_claim('nech.outbox_id')
$$;

create or replace function private.current_principal_kind()
returns text
language sql
stable
set search_path = ''
as $$
  select nullif(pg_catalog.current_setting('nech.principal_kind', true), '')
$$;

revoke all on function private.read_uuid_claim(text) from public, anon, authenticated, nech_runtime, nech_worker_runtime;
revoke all on function private.current_workspace_id() from public, anon, authenticated, nech_runtime, nech_worker_runtime;
revoke all on function private.current_participant_id() from public, anon, authenticated, nech_runtime, nech_worker_runtime;
revoke all on function private.current_user_id() from public, anon, authenticated, nech_runtime, nech_worker_runtime;
revoke all on function private.current_credential_id() from public, anon, authenticated, nech_runtime, nech_worker_runtime;
revoke all on function private.current_connection_id() from public, anon, authenticated, nech_runtime, nech_worker_runtime;
revoke all on function private.current_contact_id() from public, anon, authenticated, nech_runtime, nech_worker_runtime;
revoke all on function private.current_outbox_id() from public, anon, authenticated, nech_runtime, nech_worker_runtime;
revoke all on function private.current_principal_kind() from public, anon, authenticated, nech_runtime, nech_worker_runtime;

grant execute on function private.read_uuid_claim(text) to nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper;
grant execute on function private.current_workspace_id() to nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper;
grant execute on function private.current_participant_id() to nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper;
grant execute on function private.current_user_id() to nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper;
grant execute on function private.current_credential_id() to nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper;
grant execute on function private.current_connection_id() to nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper;
grant execute on function private.current_contact_id() to nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper;
grant execute on function private.current_outbox_id() to nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper;
grant execute on function private.current_principal_kind() to nech_tenant, nech_worker, nech_audit_reader, nech_auth_helper;
