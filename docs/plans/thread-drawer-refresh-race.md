---
plan: thread-drawer-refresh-race
tier: standard
status: active
home: repo
tracker: none
delegate: off
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S1]
reviewed: 2026-12-20
terms: [Thread, Message, Conversation, Channel]
---

# Preserve ThreadDrawer pagination and drain progress across superseded refresh ticks

On `main`, `ThreadDrawer` clears `pendingLoadMoreTargetRef` and advances `drainDoneRef` inside `queryFn` before React commits the refreshed snapshot.
An SSE event can advance `refreshTick` right after `queryFn(1)` resolves and before React renders tick 1.
Tick 2 then reads stale 100-reply `threadRef.current` with zero pending target and drops page-2 replies.

## Goal

Goal. Fix the `ThreadDrawer` superseded-`refreshTick` race that failed post-merge `web-e2e` (`apps/app/e2e/web-shell.spec.ts:2290`) and blocked production deploy on `main`.
Decision. How should `ThreadDrawer` track pagination targets, reply drain tickets, and partial-failure recovery across overlapping `refreshTick` updates?
Done when. `bun run check`, `bun tooling/run-web-e2e.ts e2e/web-shell.spec.ts`, `astack check-plan --strict docs/plans/thread-drawer-refresh-race.md`, `astack check spec-drift .astack/thread-drawer-refresh-race-links.json`, and `astack check proof --base origin/main` pass.

## Scope

- In. Extract pure `ThreadRefreshProgressState` transitions in `apps/app/src/lib/list-sync.ts` and wire post-commit updates in `apps/app/src/components/thread-drawer.tsx`.
- In. Add pure law tests, mounted DOM regression tests, and `R4` proof in `formal/ThreadDrawerRefresh.tla`.
- Out. Server pagination API changes, workspace shell SSE transport changes, and unrelated drawer styling changes.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | tech | Move `pendingLoadMoreTarget` clearing and `drainDoneTicket` advancement out of `queryFn` into a pure `commitThreadRefreshProgress` transition invoked only from the post-commit `useEffect` | Clearing refs at the end of `queryFn` or adding artificial delays to `web-shell.spec.ts` | two-way | user R1 | plan |
| D2 | tech | Unify `pendingLoadMoreTarget`, `drainRequestTicket`, and `drainDoneTicket` in `ThreadRefreshProgressState`, save `loadedCount` above `pageSize` on refresh start, guard target-pagination cleanup by `reqSeq`, reject incomplete cursors, and reject mismatched roots in `fetchThreadPage` | Keeping three separate mutable refs or ignoring partial page-2 errors on already-expanded threads | two-way | user R1 | plan |
| D3 | tech | Model multi-tick supersede, partial page-2 recovery, and independent load-more vs drain obligations in `formal/ThreadDrawerRefresh.tla` with seven negative controls verified by TLC and `tests/gates.test.ts` | Sharing one disjunctive invariant where an open drain hides a lost pending target | two-way | user R1 | plan |

## Domain and effects

```domain
context Surface
agg  ThreadRefreshProgressState @ apps/app/src/lib/list-sync.ts: ThreadRefreshProgressState
inv  TDR1 ThreadRefreshProgressState: Pending reply drain tickets never exceed requested drain tickets
inv  TDR2 ThreadRefreshProgressState: Pending load-more targets stay preserved independently of open reply drains until page 2 commits
inv  TDR3 ThreadRefreshProgressState: Reply drain tickets advance only after a complete page-2 commit with no page error
inv  TDR4 ThreadRefreshProgressState: Cleanly committed refreshes preserve expanded page-2 replies once load-more or reply drain was requested
cap  ThreadDrawerRefresh [network, clock, random] @ apps/app/src/components/thread-drawer.tsx: ThreadDrawer(read)
step planThreadRefreshFetch : ThreadRefreshProgressState -> ThreadRefreshPlan
step requestThreadDrain : ThreadRefreshProgressState -> ThreadRefreshProgressState
step commitThreadRefreshProgress : ThreadRefreshProgressState -> ThreadRefreshProgressState
law  L1 TDR1 drain tickets stay bounded and non-committed snapshots are identity   check: prop td-refresh-laws
law  L2 TDR3 superseded refreshes, incomplete cursors, and page errors retain open reply drains   check: prop td-refresh-drain
law  L3 TDR2 expanded loaded counts survive partial page-2 errors until clean commit   check: prop td-refresh-partial-recovery
law  L4 TDR4 clean commits preserve page-2 replies once load-more or drain was requested   check: prop td-refresh-laws
rung R4
```

## Sessions

### S1 ThreadDrawer post-commit refresh progress

State. now
Depends on. None.
Exit.

- [criterion:TD-REFRESH-01] Superseded, fetching, errored, placeholder, or mismatched `ThreadDrawer` refresh ticks preserve `pendingLoadMoreTarget` until a matching active tick commits.
- [criterion:TD-DRAIN-01] Open reply drain tickets stay open across superseded ticks, bad cursors, and page-2 errors until a matching tick commits with `!hasMore`.
- [criterion:TD-RECOVERY-01] Refreshing an expanded thread saves `loadedCount` above `pageSize` so transient page-2 errors recover. Target-pagination cleanup preserves newer manual requests.
- [criterion:TD-PROOF-01] The `thread-drawer-refresh-race` R4 ChangeProof, spec-links matrix, and `formal/ThreadDrawerRefresh.tla` verify all invariants and negative controls against real exported functions.

Proof. `bun run check && bun tooling/run-web-e2e.ts e2e/web-shell.spec.ts && astack check spec-drift .astack/thread-drawer-refresh-race-links.json && astack check proof --base origin/main`

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Plan refresh fetch targets | W1 | integrator | apps/app/src/lib/list-sync.ts#planThreadRefreshFetch | D1, D2 | Preserve expanded target across ticks | `bun test apps/app/tests/thread-drawer-refresh.test.ts` | report |
| 2 | Track pending reply drains | W1 | integrator | apps/app/src/lib/list-sync.ts#requestThreadDrain | D1, D2 | Keep drain tickets open | `bun test apps/app/tests/thread-drawer-refresh.test.ts` | report |
| 3 | Commit refresh progress safely | W2 | integrator | apps/app/src/lib/list-sync.ts#commitThreadRefreshProgress | D1, D2 | Gate commit on active tick and !hasMore | `bun test apps/app/tests/thread-drawer-refresh.test.ts` | report |
| 4 | Wire post-commit drawer state | W2 | integrator | apps/app/src/components/thread-drawer.tsx#ThreadDrawer | D1, D2 | Pass mounted race regressions | `bun test apps/app/tests/b06-admin-auth-web.test.ts` | report |
| 5 | Admit R4 model and gates | W3 | integrator | formal/ThreadDrawerRefresh.tla | D3 | Pass TLC and gates | `astack check proof --base origin/main` | report |

## Proof

- Pure state-machine laws and exhaustive bounded state-space checks in `apps/app/tests/thread-drawer-refresh.test.ts`.
- Mounted DOM regressions in `apps/app/tests/b06-admin-auth-web.test.ts` cover superseded `loadMore` and reply drains, S1 recovery, S2 cleanup, S3 cursors, and S4 roots.
- TLC model check and negative controls in `formal/ThreadDrawerRefresh.tla` plus `tests/gates.test.ts` and Playwright `apps/app/e2e/web-shell.spec.ts`.

## Unresolved questions

None.
