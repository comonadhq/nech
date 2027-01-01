set lock_timeout = '5s';

do $$
declare
  v_database text := pg_catalog.current_database();
  v_roles text;
begin
  execute pg_catalog.format('revoke temporary on database %I from public', v_database);

  select pg_catalog.string_agg(r.rolname, ', ' order by r.rolname)
    into v_roles
    from pg_catalog.pg_roles r
   where (r.rolname ~ '^nech_' or r.rolname in ('anon', 'authenticated', 'authenticator'))
     and pg_catalog.has_database_privilege(r.oid, v_database, 'TEMPORARY');

  if v_roles is not null then
    raise exception 'these roles can still make temporary objects: %', v_roles
      using errcode = '42501',
            hint = (select pg_catalog.format('Run this migration as %s, the owner of the database.', pg_catalog.pg_get_userbyid(d.datdba))
                      from pg_catalog.pg_database d where d.datname = v_database);
  end if;
end
$$;

reset lock_timeout;
