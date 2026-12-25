---
plan: named-test-database
tier: standard
status: active
home: repo
tracker: github
delegate: on
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S1]
reviewed: 2026-12-25
terms: [Workspace, Participant]
---

# A test run stops when nobody names its database

A test run with no address took the address of the shared local stack and gave no warning (issue 111).
It occurred two times in two days. The second time, tests of the API wrote approximately 35 Workspaces there.

## Goal

Goal. A run that writes to a local stack knows which one, or it stops before its first write.
Decision. How does a person with one stack start all tests with one command?
Done when. Each kind of run stops with no address, and CI passes with the documented command.

## Scope

- In. Each test, each tool and the browser run that took a local database, a file store or a sign-in key by default.
- In. One command that reads a running stack and gives its addresses and keys to a run.
- In. The documents and the skills that name these values.
- In. The unit tests of the app, which compared the address of a browser run.
- In. The browser tests of the docs parts, which looked at a hidden second copy (issue 132).
- Out. The ports of the first local stack.
- Out. `apps/api` and `apps/worker`. They already stop with no address.
- Out. The default sign-in address of a local `apps/app`. The app stops with no key, and a ticket has the rest.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | tech | A missing setting stops the run with a text that names it and the command | A warning, which nobody reads in a long log. A question to the person, which stops an agent | two-way | delegated | plan |
| D2 | tech | `bun run with-stack` reads the stack and starts the run with all values. CI uses the same command | A file with the values, which goes stale when the stack changes. Addresses in the workflow, which nobody tests on a machine | two-way | delegated | plan |
| D3 | tech | The command refuses a setting that names a different stack | The setting wins, or the command wins. Both can mix two stacks | two-way | delegated | plan |
| D4 | tech | The browser run holds its three ports from its start. One setting gives it different ports | One look before the build, which misses a second run that starts at that time. Free ports by themselves, which nobody can find again | two-way | delegated | plan |
| D5 | tech | With more than one stack, the command stops and lists them | The stack of the checkout, which is the shared one on a busy machine | two-way | delegated | plan |
| D6 | tech | A test reads only its own names. `SUPABASE_URL` and the names of the app give no value to it | The old names as a second source, which can name a different stack than the database | two-way | delegated | plan |
| D7 | tech | The setup of the unit tests removes the three addresses of a browser run | The command removes them, and a direct browser run then tests the server on port 3700 | two-way | delegated | plan |

## Domain and effects

```domain
context Platform
agg  StackRun @ tooling/stack-settings.ts: StackSetting
inv  NST1 StackRun: a run with no name of its stack writes nothing
inv  NST2 StackRun: a run writes only to the stack that it names
law  L1 NST1 each kind of run stops with no setting   check: prop stack-run-stops
law  L2 NST2 the command refuses a setting of a different stack   check: prop stack-no-mix
rung R4
```

## Sessions

### S1 One name for each stack

State. now
Depends on. None.
Exit.
- `[criterion:NAMED-STACK-01]` Given no setting, when a run starts, then it stops before its first connection and names what is missing.
- `[criterion:NAMED-STACK-02]` Given one running stack, when a person starts a run with the documented command, then the run gets each value of that stack.
- `[criterion:NAMED-STACK-03]` Given two stacks, when two runs start, then no run writes to the stack of the other one.
Proof. `bun run with-stack bun run check:all`

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Replace each default with a stop | W1 | d | tooling/stack-settings.ts, packages/, apps/api/tests/, apps/worker/tests/, apps/app/e2e/ | D1, D6 | `[control:stack-run-stops]`, `[control:stack-stops-first]` and `[control:stack-no-default]` pass | `bun test ./tests/named-stack.test.ts` | report |
| 2 | Write the command, and use it in CI | W1 | d | tooling/with-stack.ts, tooling/pgtap.ts, .github/workflows/check.yml | D2, D3, D5 | `[control:stack-one-command]`, `[control:stack-choice]`, `[control:stack-no-mix]`, `[control:stack-pgtap]` and `[control:stack-in-ci]` pass | `bun test ./tests/named-stack.test.ts` | report |
| 3 | Guard the ports of the browser run | W1 | d | tooling/run-web-e2e.ts | D4 | `[control:stack-own-ports]`, `[control:stack-other-ports]` and `[control:stack-unit-origins]` pass | `bun test ./tests/named-stack.test.ts` | report |
| 4 | Correct the documents and the skills | W2 | integrator | docs/agents/finish-a-change.md, .agents/skills/ | D2 | Each named command exists | `bun test ./tests/repository-skills.test.ts` | report |

## Proof

- A record of the connections shows that a run with no setting tries no database port.
- A run with the values of a different stack tries only the ports of that stack.
- The jobs `rls` and `web-e2e` of CI pass with the command.
- One run of CI has two stacks and tests only the second one, on different ports. The first one has the same rows before and after.

## Premises

- `supabase status` gives the addresses and the keys of a running stack. Falsified if a new version changes the names of its fields. The command then stops and names the field.

## Risks

- A script of a different session sets only a part of the names. It now stops, and the text says what is missing.
- Two sessions that both use the first stack still see the rows of each other. The document says so.

## Gates

- exhaust the design space. n/a. Each choice is a two-way door.

## Unresolved questions

None.
