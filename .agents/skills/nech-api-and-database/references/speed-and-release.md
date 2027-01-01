# Speed and release

## Find the time before you change a query

**Start with the live parts.** `GET /api/workspaces/<slug>/shell` answers with the header `Server-Timing`, for a signed-in person. The network view of a browser shows it. All numbers are whole milliseconds.

| Part                                            | What it holds                                                                  |
| ----------------------------------------------- | ------------------------------------------------------------------------------ |
| `proxy`, `start`                                | The proxy with its question to the Auth server, and the start of the route     |
| `session`                                       | The second look at the session                                                 |
| `workspaces`, `shell`                           | One call to the API, with the check of its answer                              |
| `workspaces-answer`, `shell-answer`             | The same call until the answer is here                                         |
| `workspaces-total`, `shell-total`               | The time in the API. The rest of `-answer` is the way from Vercel to Fly.io    |
| `workspaces-processor`, `shell-processor`       | The work of the API process, also for other requests at the same time          |
| `workspaces-database`, `shell-database`, `desc` | The wait for each statement, and their number. A transaction adds 2 more trips |
| `total`                                         | The route without `proxy` and `start`                                          |

Read it at a quiet time. When no database connection is free, the wait for one is in `-database` for the first statement, and it has no name for a transaction.

One trip from the API to the database takes about 3 ms in production, so measure it again. A page with 40 trips waits 120 ms or more, although each query is fast. So count two things:

1. **Trips.** Count the statements of one call. Join two reads into one statement when the second one needs the first. Inside a transaction, send one statement after the other (ADR 0057 D4). Two calls of the web app can start together.
2. **Time in the database.** Use `explain (analyze, buffers)` as the role of the caller, with its claims. As `postgres` no policy runs, so the slow part does not show.

Measure with the amount of data of a large Workspace: hundreds of Threads, more than 10,000 Messages and 2,000 memberships. Measure one time with old statistics too. A plan that is fast with 100 rows says nothing.

- Never let an access function run for each row of a large table. Collect the IDs first, and look up rows by ID.
- Give a search one limit for the full call, and not one for each step.
- Set `local lock_timeout` and `local statement_timeout` in a function that writes. `packages/db/src/participants.ts` has the form. Only the worker gets these limits by itself.
- Write the time before and after into the pull request, with the amount of data.

No gate finds a slow read. A test that reaches its limit of 5 seconds in CI is often the first sign.

## The order of a release

`docs/runbooks/rollout-rollback.md` has the steps. The order gives three rules:

1. The migration goes live some minutes before the API. The **old API** must work with the **new database**. Do not remove or change a signature, a column or a type that the live API uses.
2. The API goes live before the web app. The **old web app** must work with the **new API**. It refuses a complete answer when one field is missing. Many of its parsers also refuse one unknown field. So keep each field that it reads, and add none that it does not know.
3. A rollback restores the API and keeps the migration. The old API must work with it again.

A name goes away in two releases: first nobody uses it, and then a later pull request removes it.

| Change                                                         | Safe form                                                                                                                                                                                                                             |
| -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| New field in an answer                                         | First release a web app that takes the field as optional. Send the field in a later release, or only for a new query flag                                                                                                             |
| New word of a known list, or a new kind of block, in an answer | An AI app accepts it, because its tool list names the known words only as examples (`ADR 0059 D5`). A different type, such as `null` in a text, still breaks an old copy. The web app refuses a new word, so release its parser first |
| Field that nobody needs                                        | Keep it with a fixed value, and remove it in a later pull request                                                                                                                                                                     |
| New query flag                                                 | The answer without the flag stays the same                                                                                                                                                                                            |
| New parameter of a function                                    | `default null`                                                                                                                                                                                                                        |
| Different type of a column, a parameter or a result            | A new name (ADR 0057 D2)                                                                                                                                                                                                              |

Write in `Risk and rollback` what a person sees in the minutes between the steps.

## Read a red job

```sh
gh run view <run id> --log-failed
```

- In the job `rls`, look for `(fail)`. A failed part does not stop the next one, so read all of them.
- `timed out after 5000ms` on one test is a question about time. Compare its duration in earlier runs before you change the logic.
- A count that is wrong by one comes from a door or a migration of a branch that merged first.
