---
name: nech-api-and-database
description: Backend of Nech - API routes, MCP tools, CLI commands, domain rules, access rights, SQL migrations, RLS policies, database functions and slow reads. Use when you add or change a door (tRPC, REST, MCP, CLI), a limit, a role check, a table, a column, a migration, a worker job or a contract, or when a read is slow or the rls job is red.
---

# API and database of Nech

A door is one procedure of `apps/api/src/router.ts`. Its `meta` makes the REST route, the MCP tool and the public reference (ADR 0003 D2). The database decides who can read and write, and each tenant row is behind row-level security (ADR 0002).

Two things cost the most time here. Fixed counts stand in more than ten test files. And a green `bun run check` runs no database suite.

## Steps

1. **Find the smallest change.** Reuse a present scope, writer role, error code and function. A new one changes a list in many files.
2. **Read the decision** for the part that you change: `docs/adr/README.md` has the list. The table below names the usual ones.
3. **Follow the order of the files** for your job:

   | Job                                         | Read                                                 |
   | ------------------------------------------- | ---------------------------------------------------- |
   | Add or change a route, a tool or a command  | [A door](references/door.md)                         |
   | Change SQL                                  | [A migration](references/migration.md)               |
   | A read is slow, or a release needs an order | [Speed and release](references/speed-and-release.md) |

4. **Write the failing test first** at the lowest place that can show the fault. A pure rule belongs in `packages/domain`, and a right belongs in a database test.
5. **Write the generated files.**

   ```sh
   bun run contracts:generate
   git fetch origin main:refs/remotes/origin/main
   bun run docs:generate
   ```

6. **Correct the fixed counts,** with the [search](references/door.md#fixed-counts).
7. **Run the [checks](#checks)**, then finish with [from a branch to a pull request](../../../docs/agents/finish-a-change.md).

## Decisions that you meet often

| Decision                 | What it asks                                                                       |
| ------------------------ | ---------------------------------------------------------------------------------- |
| ADR 0002 D1, D2 and D3   | One membership table, SQL by hand, and each query in a transaction with a role     |
| ADR 0003 D1              | `effect` stays in `packages/domain`, `packages/application` and `packages/runtime` |
| ADR 0003 D4              | One operation owns one transaction                                                 |
| ADR 0005 D1              | The order of row locks, so that a revoke and a send cannot pass each other         |
| ADR 0044, ADR 0048       | Only the Agent Owner gives access to an AI, and each access comes from that owner  |
| ADR 0053 D1, ADR 0056 D1 | A read rule asks one time who the caller is and which Conversations they are in    |
| ADR 0057 D2 and D4       | A migration changes no type, and a transaction sends one statement after the other |

## Rules, with the reason

- **Put the right in SQL.** The `access` of a door checks only the kind of caller. `workspace-admin` lets each signed-in member pass, so the SQL function must examine the role.
- **Test each caller.** A guest that holds the scope can call a `participant` door. Test an owner, an admin, a member, a guest and an AI token.
- **Examine the right after the lock.** A right can end while the call waits. The order is the claims, the locks, the right, and then the write.
- **Return a refusal, do not raise it.** A write function returns `outcome`, such as `forbidden` or `conflict`. `packages/db/src` maps it to a typed failure.
- **Never spread a database row into an answer.** Contracts refuse an unknown key. Name each field in a `to...WireRecord` function.
- **Name a new field in each layer.** `apps/app/src/lib/api-client.ts` writes each query parameter by hand. A flag that it does not name goes away with no error.
- **Say the rule of a door in its description.** The public reference shows it. A door for the Workspace owner alone also stands in `OWNER_DOORS` of `apps/api/src/openapi.ts`.
- **Keep the rule of a page and of the database equal.** It stands one time as a pure function in `packages/contracts` and one time in SQL. A test like `packages/db/tests/participant-access.test.ts` compares both.
- **Do not add `fetch` or an HTTP client to a server package.** `packages/runtime/src/egress.ts` is the only way out.

## Checks

These need no database:

```sh
bun run schema:drift
bun test ./apps/api/tests/b22-doors.test.ts
bun test ./apps/api/tests/b21-doors.test.ts -t "b21-door-counts|b21-openapi-secret"
bun test ./apps/api/tests/cli-openapi-conformance.test.ts -t b16-cli-openapi
bun test ./apps/api/tests/cli-wire-golden.test.ts
bun run format
bun run check
```

These need a local stack with exactly the migrations of your branch:

```sh
bun run test:rls
```

- The default stack uses the ports from 55320. On a shared machine, a different session can own it. Do not reset or stop a stack that you did not start.
- The TypeScript tests take other addresses from `NECH_TEST_ADMIN_DB_URL` and the other names in `packages/db/tests/test-env.ts`. The live drift check reads `NECH_DRIFT_DB_URL`. The pgTAP suite reads none of them and always uses the default stack.
- When you have no stack of your own, let the CI job `rls` run the suites. Say so in the pull request, and read the log of the job.
- A count test that fails on a shared stack often sees the migrations of a different branch.
