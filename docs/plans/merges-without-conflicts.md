---
plan: merges-without-conflicts
tier: standard
status: active
home: repo
tracker: none
delegate: on
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S1]
reviewed: 2026-12-27
terms: [Public Page]
---

# A merge makes no conflict in the other pull requests

On 26 December, 25 pull requests went into `main`. Each one made a conflict in all other open pull requests, always in the same four lists.
Issue 230 has the numbers. The owner gave a delegation grant for this programme.

## Goal

Goal. Two pull requests with different code join without a conflict.
Decision. Where does a fact stand that each pull request adds?
Done when. No list has a line that each pull request changes.

## Scope

- In. The changelog, the list of merged pull requests, the date of `/changelog` and the list of closed records.
- Out. The fixed counts of doors and migrations. Only a change of a door or of the database changes them.
- Out. The date of a reference page, such as `/docs/api`. It changes only with a door.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | tech | The entries of the changelog stand in the order of their names, and the page groups them by day | The newest entry at the top, because each pull request then writes at the same place | two-way | delegated | ADR 0046 D4 |
| D2 | tech | The tests read the merged pull requests from git | A generated list, because each pull request adds a line at its end | two-way | delegated | ADR 0046 D4 |
| D3 | rule | An entry can stand one day beside its merge | The exact day, because a merge after midnight then needs a new round | two-way | delegated | ADR 0046 D4 |

## Domain and effects

```domain
context Platform
agg  Change @ apps/web/src/content/public-document.ts: Change
inv  MWC1 Change: each merged pull request has an entry or a line in the list of changes without one
inv  MWC2 Change: a closed record of main stays closed
law  L1 MWC1 the run of a pull request asks for its own number   check: prop public-changelog
law  L2 MWC2 the run reads the closed records of main   check: prop records-stay-closed
rung R4
```

## Sessions

### S1 No line that each pull request changes

State. now
Depends on. None.
Exit.
- `[criterion:NO-CONFLICT-01]` Given two branches with an entry each, when they join, then git makes no conflict.
- `[criterion:NO-CONFLICT-02]` Given a pull request with no entry, when its tests run, then they ask for it before the merge.
- `[criterion:NO-CONFLICT-03]` Given a closed record of `main`, when a branch loses it, then a test is red.
- `[criterion:NO-CONFLICT-04]` Given a new entry, when it is live, then search engines hear about the page of the changelog.
Proof. `bun run check`
Baseline. On `main`, 4 lists change in each pull request, and `bun run check` passes 0 of these 4 criteria.

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | The order of the entries, the reader of git and the rule for closed records | W1 | d | apps/web/src/content/changelog.ts, apps/web/tests/changelog.test.ts, tooling/merged-pull-requests.ts, tests/gates.test.ts | D1, D2, D3 | `[control:changelog-no-conflict]` passes | `bun test ./apps/web/tests/changelog.test.ts` | report |
| 2 | Record the model, the decision and the proof | W2 | integrator | docs/, formal/, .astack/ | D1, D2, D3 | All gates pass | `bun run check` | report |

## Proof

- `bun run check` passes on the session branch.

## Premises

- The names of two new entries seldom stand beside each other. Falsified if two pull requests of one day meet again in `changelog.ts`.

## Risks

- A day of the changelog now shows its entries by the number of the pull request. Older days change their order.
- An entry with a wrong day turns `main` red after the merge. The run of the pull request compares the day with its own day first.

## Gates

- exhaust the design space. n/a. Lists for tests and one page, and the way back is a revert.

## Unresolved questions

None.
