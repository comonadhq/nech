# 0058. Only the roles that need it can make temporary objects

Status: Accepted
Date: 2026-12-25
Supersedes: none
Amends: none

## Context

PostgreSQL gives each role the right to make temporary tables, types and functions in a new database.
No function, no API door and no worker of Nech makes such an object. Only the tests make one, and they run as the owner of the database.
A right that nobody uses is one more thing to prove for each access rule.

## Decisions

### D1. The right belongs to the owner of the database

The migration takes the right `TEMPORARY` on the database away from `PUBLIC`.
The roles of the application, `anon`, `authenticated` and `authenticator` then have no such right. Roles with a grant of their own keep it.

### D2. The migration proves its result or stops

Only the owner of a database can take this right away. PostgreSQL only warns when a different role tries it.
The migration therefore reads the rights again. If one role of the application still has the right, it stops, and the deploy stops with it.

### D3. A check finds a right that came back

The rights of a database do not go into a copy. A restore into a new project, or a database from a template, starts with the right for each role.
The live part of `schema:drift` fails when `PUBLIC` has the right, and one pgTAP test reads each role.
The restore runbook runs the live check after each restore.

## Domain and effects

Terms. Workspace, Participant

None. The decision changes a right of the database and no domain type.

## Consequences

- A role that needs a temporary object later gets a grant of its own, and an ADR says why.
- The services of Supabase keep their work. Auth, storage and REST start on a local stack without this right.
- An upgrade of Supabase in place keeps the rights of a database. A move into a new project does not.
- A rollback needs `grant temporary on database postgres to public`. The API and the web app do not depend on it.

## Alternatives considered

- `pg_temp` as the last entry in the `search_path` of each function. This is a good second layer, but it changes 371 functions. A later decision can add it.
- The name `pg_catalog` in front of each type. Rejected for now, because 340 functions need it and a new one can forget it.
- A grant for each service role of Supabase. Rejected because no function of these roles makes a temporary object.
