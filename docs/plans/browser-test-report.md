---
plan: browser-test-report
tier: standard
status: active
home: repo
tracker: github
delegate: on
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S1]
reviewed: 2026-12-25
terms: [Workspace, Channel]
---

# A failed browser test says what failed first

A browser test stood still for 150 seconds in CI, and nobody saw which step waited (issue 135).
The close of the browser context replaced the first error, and CI kept no files.

## Goal

Goal. A person who reads a red browser job sees the step that failed first, and can open its trace.
Decision. Can the files of a failed test be public?
Done when. A planted failure in CI gives a report with its step, and the files hold no value of the runner.

## Scope

- In. The close of a browser context in `apps/app/e2e`, and one step in `.github/workflows/check.yml`.
- Out. The cause of the stop in issue 135. The next failure shows it.
- Out. A longer limit, a retry or a skip of a test.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | tech | The close never throws. The end of the test reports a failed or waiting close after the first error | A close with a time limit, which guesses a number. A close that drops its error | two-way | delegated | plan |
| D2 | rule | The files of a failed test are public for 7 days. The jobs of a pull request have no production secret | No files, which hides the reason of each random stop | two-way | delegated | plan |

## Domain and effects

```domain
context Platform
agg  BrowserTest @ apps/app/e2e/support/harness.ts: closeContext
inv  BTR1 BrowserTest: the report names each failure, and a failed step stands before a failed close
inv  BTR2 BrowserTest: CI keeps only the files of failed tests, and for 7 days
law  L1 BTR1 the first error of a test stays when the close fails   check: prop e2e-first-error
law  L2 BTR2 the step in the workflow has these limits   check: prop e2e-failure-files
rung R4
```

## Sessions

### S1 The report and the files

State. now
Depends on. None.
Exit.
- `[criterion:BROWSER-REPORT-01]` Given a test whose step fails, when the close of its context fails too, then the report names the step.
- `[criterion:BROWSER-FILES-01]` Given a browser job that fails or reaches its time limit, when it ends, then GitHub keeps the files of its failed tests for 7 days.
Proof. `bun run check`

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Keep the first error, and use one close in each spec | W1 | d | apps/app/e2e/, tests/e2e-failure-report.test.ts | D1 | `[control:e2e-first-error]` and `[control:e2e-one-close]` pass | `bun test ./tests/e2e-failure-report.test.ts` | report |
| 2 | Save the files, and look into real ones | W2 | integrator | .github/workflows/check.yml, .agents/skills/nech-app-ui/ | D2 | `[control:e2e-failure-files]` passes, and one planted run shows no value of the runner | `bun run check` | report |

## Proof

- Seven planted faults run with the real Playwright. The pull request has the report before and after.
- One CI run with two planted failures saves real files. A probe looks for each value of the environment in them.

## Premises

- A step of the workflow gets no token of the runner in its environment. Falsified if the probe names one.

## Risks

- A later change can put a secret into the environment of the browser job. A present unit test refuses each secret in this workflow.
- The website closes one context itself, in `apps/web/e2e/docs-scripts.spec.ts`.

## Gates

- exhaust the design space. n/a. Each choice is a two-way door.

## Unresolved questions

None.
