# A migration

Write the SQL by hand (ADR 0002 D2). `drizzle-kit` and `supabase db diff` do not know the owners, the grants and the forced policies.

`packages/supabase/supabase/migrations/20270108000100_message_read_rule.sql` is a short and complete example.

## Name

1. Look at the open pull requests and at the project channel first. A different branch can hold the next number.
2. The number is the day after the newest migration, with `000100`. It can be in the future, because the files apply in the order of their names. Use `000200` for a second step.
3. The numbers follow the order of the merges. The release refuses a migration with an older number than the newest one on the server. When a different migration merges first, give yours a new number before the merge.
4. The schema file in `packages/supabase/supabase/schemas/` has the next free letter after `99`.
5. Both files have the same bytes. Copy the file. Never edit an earlier migration or schema file.

## Form

```sql
set lock_timeout = '5s';

create or replace function private.<name>(<parameters>)
returns table (outcome text)
language plpgsql
security definer
set search_path = ''
as $$ ... $$;

grant create on schema private to <writer role>;
alter function private.<name>(<types>) owner to <writer role>;
revoke create on schema private from <writer role>;

revoke all on function private.<name>(<types>) from public, anon, authenticated, service_role;
grant execute on function private.<name>(<types>) to nech_tenant;

reset lock_timeout;
```

| Part                                                          | Reason                                                                                                                                                               |
| ------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `set lock_timeout = '5s'`                                     | A lock that is not free stops the migration, and not the live API. `tests/migration-lock-timeout.test.ts` wants it in the first line, and the reset in the last line |
| `set search_path = ''` and full names                         | A definer function must not find a table of a different schema                                                                                                       |
| A writer role as the owner                                    | `postgres` as the owner skips each policy. `tooling/schema-drift.ts` has the list of roles                                                                           |
| `revoke all ... from public`                                  | PostgreSQL lets each role run a new function. The static drift check cannot see this fault                                                                           |
| `create or replace`, `if not exists`, `drop policy if exists` | A test applies each file two times and wants no difference                                                                                                           |

A `create or replace` with the same parameters keeps its owner and grants.

## Traps

- **An old body comes back.** Many functions have more than one definition. Take the last one in the order of the names:

  ```sh
  grep -n "function private.<name>" packages/supabase/supabase/schemas/*.sql
  ```

- **Two versions of one function.** For a new parameter, drop the old signature, create the new one with `default null`, and write owner, revoke and grant again.
- **A lock on more than one table.** A policy, a trigger or an `alter table` locks its table until the file ends. A page reads several tables in one transaction and in its own order. A file that locks two of them one after the other can stop page reads, or be stopped by them (ADR 0066 D4).
  - Make one file for each table when the parts are independent.
  - If not, take all locks at once or none, directly after `set lock_timeout`:

    ```sql
    do $$ begin
      perform pg_catalog.set_config('lock_timeout', '100ms', true);
      for attempt in 1..60 loop
        begin
          lock table public.a, public.b in access exclusive mode;
          lock table public.c in share row exclusive mode;
          perform pg_catalog.set_config('lock_timeout', '5s', true);
          return;
        exception when lock_not_available then perform pg_catalog.pg_sleep(0.01);
        end;
      end loop;
      raise exception 'the tables are in use' using errcode = '55P03';
    end $$;
    ```

  - An `alter table`, a policy and a `drop trigger` need `access exclusive`. A new trigger, an index and the target of a new foreign key need `share row exclusive`.
  - Do not use `nowait`. With 8 busy readers, it never got its locks. The wait of 100 ms is shorter than the 1 second after which PostgreSQL looks for a deadlock.

- **A check on a full table.** Add it as `not valid`, and validate it in a second migration. One step holds the lock for the full scan. `tests/migration-old-rows.test.ts` refuses it, also for a foreign key.
- **Rows that already break the new rule.** The second migration then stops the release, and the first one already refuses each change of such a row. Look for them at the start of the first migration, and stop there with a clear text. Then nothing is half done.
- **Test the old state too.** A database test starts with a row from before the rule. Then it tests an insert and an update, at the limit and one above it.
- **Rows that a test leaves behind.** A database test ends each open Request that it makes. The files share one database, so an open row makes the sweep of the worker or the pgTAP suite red in a different file.
- **A helper needs its own grant.** A writer role that calls `private.is_workspace_admin` or a similar function needs `grant execute` on it.
- **The words of a grant.** The drift check reads `grant select on table public.x to role;`. Other forms, such as one grant for two functions, look like no grant.
- **The order of locks** is credential, connection or contact, participants, conversation, channel, members, messages, dependent rows, and then the outbox (ADR 0005 D1). Prove a new write with two sessions.
- **The type of a present column, parameter or result does not change** (ADR 0057 D2). The live API remembers the types, and PostgreSQL can then store a wrong value with no error. Add a new column or a new function name. `packages/db/tests/stable-parameter-types.test.ts` refuses the rest. A removed name can come back only after the migration that removed it is live. Then set `LAST_MIGRATION_OF_AN_EARLIER_RELEASE` in that test.

## A new table

- `workspace_id`, `enable` and `force row level security`, and a unique `(workspace_id, id)` for foreign keys.
- A policy for each role and action. For a public table, also the Drizzle table in `packages/db/src/schema/workspaces.ts`.
- Its place in `private.finalize_workspace_deletion_in_tx`, before each table that it refers to. Without it, nobody can delete a Workspace.
- A decision about the export in `packages/domain/src/export-entities.json`.

## A read rule

A policy asks about the caller one time for each statement and not for each row (ADR 0053 D1, ADR 0056 D1):

```sql
conversation_id in (select private.member_conversation_ids_without_window('<scope>'))
```

- The function answers three questions in one call: the Conversations of the caller, the scope, and that the caller is no guest.
- A guest gets an empty list. When guests can read the table, add the complete check of the row as a second case. The policy `messages_select_member` is the model.
- A check for each row made Home take 2.6 seconds.
- Keep such a function `volatile`, because an access that ends must stop the next statement.
- A change of `private.is_conversation_member` needs the same change in `private.member_conversation_ids`.
- Two read policies on one table for one role run in an order that you cannot decide. Write one policy, with the cheap list in front (ADR 0066 D2).
- The read rules also decide about an `update` and a `returning`. Compare the writes of the old and the new rule too.

`packages/db/tests/message-read-rule.test.ts` compares an old and a new rule for each kind of caller. Copy it for a new rule.

## Lists that each migration changes

Each of these files applies or counts all migrations by itself.

- `apps/api/tests/b22-doors.test.ts`: the count and the last name. This one runs with no database
- `packages/db/tests/b17-schema-counts.test.ts`: the count and the pair of equal files
- `packages/db/tests/b24-rollout.test.ts`: each index from the end moves by one, and one more `apply`
- `packages/db/tests/b20-migration-resume.test.ts`: the version in the list. Do not change the size of a group
- `packages/db/tests/rls-pool.test.ts`: the file, two times
- `packages/db/tests/b09-delivery-inbox.test.ts`: one more block
- `packages/db/tests/b02-oversight.test.ts`, `packages/db/tests/b19-governance-sql.test.ts` and `packages/db/tests/b20-adapters-sql.test.ts`: the count
- `tests/migration-old-rows.test.ts`: the file, the table and a reason, but only for a check or a foreign key on a table that is new and small
- `packages/supabase/supabase/tests/rls_isolation.test.sql`: `select plan(...)`, and one row for each new function with its owner and its roles

Pull request 116 changes all of them for one small migration. Copy its form.
