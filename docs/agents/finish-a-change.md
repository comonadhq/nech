# From a branch to a pull request

These steps are the same for each kind of change. The [repository skills](../../AGENTS.md#skills-of-this-repository) hold the rules of one kind of work and end here.

## Before you change a file

1. Make a branch from the newest `origin/main`, in your own worktree.
2. Read the project channel, as `AGENTS.md` says. Another agent can already change the same file, or hold the next ADR or migration number.
3. Do not use a local database, a port or a container that you did not start. Other work runs on the same machine.

## Before you push

1. Write the generated files again. A test compares them with the words and the contracts.

   ```sh
   git fetch origin main:refs/remotes/origin/main
   bun run docs:generate
   ```

   Commit each file that this command changes. Never edit a `*.generated.ts` file by hand.

2. Add the changelog entry, or say that nobody can notice the change. The [changelog rules](../../.agents/skills/nech-marketing-pages/references/changelog.md) give the form.
3. Change the document in `docs/product/workflows/<area>.md` when a person sees a different page, button or rule.
4. Run the gates.

   ```sh
   bun run format
   bun run check
   ```

5. Know what `bun run check` leaves out. CI runs these suites:

   | Suite                                    | It matters after a change of                                                                                                   | Local stack |
   | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ----------- |
   | `bun run with-stack bun run test:rls`    | SQL, a door, a text that an AI reads over MCP, and all code in `apps/api`, `apps/worker`, `packages/db` and `packages/runtime` | Necessary   |
   | `bun run with-stack bun run test:e2e:ui` | A page, a label or a flow in `apps/app` or `apps/web`                                                                          | Necessary   |
   | `bun run test:pack`                      | The CLI in `packages/sdk/cli`                                                                                                  | No          |

   A green `bun run check` says nothing about them. Write in the pull request which suites you did not run.

   The first two write to a database, so they stop when nobody names the stack. See [Local stack](#local-stack).

6. Read `git status --short`, and add each file by its name. A type check or a dev server inside an app folder leaves files there, such as `tsconfig.tsbuildinfo` and an `AGENTS.md`. Remove them.
7. When a test stops at its limit of 5 seconds on a busy machine, run its file alone. Do not raise the limit, skip the test or add a retry.

## Local stack

A run that uses a local database needs the addresses of its stack. With no address it stops before its first connection, and its text names what is missing. `bun run with-stack <command>` reads a running stack and gives all values to the command. It prints the project and the port of the stack. When more than one stack of Nech runs, it stops and lists them with their folders.

| You have                                | Command                                                       |
| --------------------------------------- | ------------------------------------------------------------- |
| One stack on the machine                | `bun run supabase:start`, then `bun run with-stack <command>` |
| A stack of your own on a shared machine | `bun run with-stack --workdir=<folder> <command>`             |
| Your own script                         | It sets the names in `tooling/stack-settings.ts`              |

- All checkouts of a machine share the first stack, on the ports from 55320. Two sessions on it see the rows and the migrations of each other. Do not reset or stop a stack that you did not start.
- For your own stack, copy `packages/supabase` to a folder outside the repository. In its `supabase/config.toml`, set `project_id` to `nech-<your name>` and give it different ports. Start it with `supabase start --workdir <folder>`. When your branch gets a new migration, copy it there too.
- The browser run uses three ports, from 3700. For two runs at the same time, use two checkouts with two stacks. Give one of them different ports with `NECH_E2E_FIRST_PORT=3730`. A run holds its ports from its start, and it stops when one of them is in use.

## The record of the change

Each merged pull request adds one change record, and moves the record before it to the archive. The command `astack check proof --base origin/main` examines it. The newest merged pull request shows the form.

- Add the archived file to the list in `tests/gates.test.ts`.
- When you do not have the `astack` tool, write that in the pull request. The person who merges adds the record.
- Name the change and never the path of its record in a commit, a pull request or a comment. A merge guard refuses the path.

## The pull request

- The title says what a person can see or do now. The squash commit keeps it.
- The text has four parts: `Why`, `What changes`, `Verification` and `Risk and rollback`. `Verification` has a line `Not checked`.
- One commit holds one finding. For a fault, show the test that fails before the correction.
- The repository is public. Write no secret, no private message, no name of a customer and no open security fault.

## After each merge of `main` into your branch

A merge without a conflict can still be wrong, because counts, dates and rules come from the other change. Look at these again:

- `bun run docs:generate`, also when you changed no page
- the changelog, `docs/adr/README.md` and `tests/gates.test.ts`
- each fixed count of doors and migrations, when your change has one
- `bun run check`
