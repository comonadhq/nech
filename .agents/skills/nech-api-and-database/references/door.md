# A door: route, tool and command

`git log --oneline -- apps/api/src/router.ts` shows the last doors. Pull request 90 is a small read door with no SQL. Pull request 60 is a write door with SQL and a CLI command.

## Order of the files

| Step | File                                                                | What goes there                                                                |
| ---- | ------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| 1    | `packages/domain/src/`                                              | Input and output schema, the pure rule, the parser. Export it from the index   |
| 2    | `packages/supabase/supabase/migrations/`                            | Only for new SQL. See [A migration](migration.md)                              |
| 3    | `packages/db/src/`                                                  | The query, and one typed failure for each `outcome`                            |
| 4    | `packages/application/src/`                                         | The service. A read uses `readSnapshot`, and a write uses `transaction`        |
| 5    | `packages/application/tests/messaging.test.ts`                      | Add a new scope method to both fakes                                           |
| 6    | `packages/runtime/src/contracts.ts`                                 | The contract bridge, and its rows in `renderContractsGeneratedSource`          |
| 7    | `packages/runtime/src/rls.ts` and `packages/runtime/src/runtime.ts` | Bind the database function, map its failures, and add the `run...` method      |
| 8    | `packages/contracts/src/index.ts`                                   | Export the new types, after `bun run contracts:generate`                       |
| 9    | `apps/api/src/router.ts`                                            | The procedure with its `meta`                                                  |
| 10   | `packages/sdk/cli/src/operations.ts`                                | Only for a CLI command                                                         |
| 11   | `apps/api/tests/`                                                   | The test of the door through REST: success, 400, and 403 for each wrong caller |

## Select the access

| `access`          | Who                                                 | MCP tool | You must also                                         |
| ----------------- | --------------------------------------------------- | -------- | ----------------------------------------------------- |
| `participant`     | People, AI and guests with the scope                | Always   | Refuse a guest in SQL when the door is not for guests |
| `human`           | Each signed-in person                               | Never    | Examine the role in SQL                               |
| `workspace-admin` | Each signed-in person, although the name says admin | Never    | Examine owner or admin in SQL                         |
| `contact`         | A guest                                             | Yes      | Read only what the guest can see                      |

A door that returns a secret has `secretResponse: true`. This flag does not hide the tool. Only the access `human` or `workspace-admin` keeps a secret away from an AI. `tests/secret-tools.test.ts` has the few tools that give one, and a new one is a decision of a person.

## Say what a tool does

Each door with an MCP tool has a `title` in its `mcp` metadata. A client shows it to a person before a call.
A door that is not a `GET` also has `writes`. The compiler refuses a door without it, and a `GET` that has it. `ADR 0059` has the reasons.

| `writes`  | The tool                                                                                     |
| --------- | -------------------------------------------------------------------------------------------- |
| `adds`    | Adds a record or a next step, and nothing of before is lost                                  |
| `changes` | Replaces, ends or decides something, or gives or takes access. Take it when you are not sure |
| `opens`   | Makes a link or an address for somebody outside Nech                                         |

A tool that can do two things has the stronger effect. Then change `apps/api/tests/mcp-tool-hints.test.ts`:

- For `adds` or `opens`, add the name to the reviewed list.
- For a `GET`, add a call to the read test. It compares all tables of a Workspace before and after.

## Traps

- **A missing `.meta` gives no error.** The procedure then works over tRPC only, and nothing examines the access of the caller. Make sure that the number of doors went up by one.
- **GET and DELETE read the query as text.** Only a field with the plain type integer, boolean or array changes its type. A number that can be null stays text and gives 400.
- **Each `{name}` in the path is a required `uuid` field of the input.**
- **Some words are not permitted in the name of a tool,** such as admin, connection, deliver, oauth, confirm, reject and billing. The parity suite takes them as a sign that an admin door went out to an AI.
- **A new error code** goes into `API_ERROR_CODES` and changes two counts. Reuse a present one.
- **The CLI is MIT.** `packages/sdk/cli/src` imports nothing from `@nech`.
- **A new CLI command** also needs its request in `apps/api/tests/cli-wire-golden.test.ts` and in `apps/api/tests/fixtures/cli-wire-golden.v1.json`. The help text there changes too.
- **A write in `readSnapshot`** fails only against a real database.

## Fixed counts

Doors, tools, commands, error codes and the doors of each access kind stand as numbers in many tests. A change of `access` moves a door between two numbers, although the total stays. Pull request 114 missed one file, and its job `rls` was red.

1. Read the present numbers at the top of `apps/api/tests/b22-doors.test.ts`.
2. Run that test. It fails with the new number.
3. Search each old number, and change each hit that counts the same thing:

   ```sh
   git grep -n -w -E "<old total>|<old tools>|<old human>" -- apps/api/tests tests tooling apps/web/tests packages/sdk
   ```

4. Read these files by hand. Some count only a part of the doors, and some have the number in a title.
   - `apps/api/tests/b21-doors.test.ts`, also `humanSecretDoors`
   - `apps/api/tests/b16-doors.test.ts`
   - `apps/api/tests/b02-member-onboarding.test.ts`
   - `apps/api/tests/b17-acceptance.test.ts` and `apps/api/tests/b17-contact-doors.test.ts`
   - `tooling/parity-doors.ts` and `tests/b24-docs-reference.test.ts`
   - for a tool, `apps/web/tests/b24-web.test.ts`
   - for a command, `tests/b21-cli-boundary.test.ts`, `tooling/sdk-pack-smoke.ts`, `apps/api/tests/cli-openapi-conformance.test.ts` and `apps/web/tests/b24-web.test.ts`

A parity case in `apps/api/src/parity.ts` is not necessary for a small door with its own API test. When you add one, its section count in `apps/api/tests/doors.test.ts` changes too.
