---
plan: mutation-cache-secrets
tier: standard
status: active
home: repo
tracker: none
delegate: on
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S1]
reviewed: 2026-12-20
terms: [Workspace, Workspace Invite, Channel, Message, Thread, Memory Record]
---

# Keep invite URLs and idempotency keys out of React Query MutationCache in pre-B06 dialogs and views

`WorkspaceInvitesDialog` returns the raw invite URL from `useMutation`, so React Query stores the secret in `MutationCache` `state.data`.
`WorkspaceShellClient`, `ThreadDrawer`, and `MemoryEditor` pass `idempotencyKey` inside mutation variables without calling `reset()` on settlement.
This plan implements issue `#44` through a pure ref-handoff state machine, session-scoped invite state, and an `R4` proof.

## Goal

Goal. Remove raw invite URLs and idempotency keys from React Query `MutationCache` in all four components, and clear invite links on dialog close.
Decision. How should pre-B06 mutations pass idempotency keys, isolate invite URLs, and reset `MutationCache` safely across closes, switches, and offline runs?
Done when. `bun run check`, `bun run test:e2e:ui`, `astack check-plan --strict`, `astack check spec-drift`, and `astack check proof --base origin/main` pass.

## Scope

- In. Add `apps/app/src/lib/ephemeral-mutation.ts` for `EphemeralMutationState`, `InviteSecretSessionState`, and `EPHEMERAL_MUTATION_OPTIONS`.
- In. Update `workspace-invites-dialog.tsx`, `workspace-shell-client.tsx`, `thread-drawer.tsx`, and `memory-editor.tsx` to keep secrets out of `MutationCache` and reset on settlement.
- In. Add pure law tests in `apps/app/tests/ephemeral-mutation.test.ts`, mounted DOM tests in `apps/app/tests/b06-admin-auth-web.test.ts`, and `formal/EphemeralMutationCache.tla`.
- Out. Server API routes, database schema, React Query `QueryCache` policies, and unrelated components outside issue `#44`.

## Decisions

| #   | Kind | Decision                                                                                                                                                                                                                                            | Rejected                                                                                                           | Door    | Settled   | Record |
| --- | ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ------- | --------- | ------ |
| D1  | tech | Extract pure `EphemeralMutationState` and `InviteSecretSessionState` transitions in `apps/app/src/lib/ephemeral-mutation.ts` shared across all four components                                                                                      | Duplicating ad hoc refs, run-sequence guards, and open-session checks in four components                           | two-way | delegated | plan   |
| D2  | tech | Pass `void` variables to all four sensitive `useMutation` hooks, set `gcTime: 0` and `networkMode: "always"`, keep raw invite URLs out of `mutationFn` return values, and call `reset()` in `finally` when the run still owns the active generation | Relying solely on `createAppQueryClient` defaults or calling `reset()` inside `onSettled` before status dispatches | two-way | delegated | plan   |
| D3  | tech | Track a monotonic open dialog session in `WorkspaceInvitesDialog` so closing or unmounting clears `issuedLink` immediately and drops late raw tokens from earlier open sessions without aborting server invite list invalidation                    | Setting `issuedLink` unconditionally in `onSuccess` or resetting a pending `gcTime: 0` mutation while in flight    | two-way | delegated | plan   |

## Domain and effects

```domain
context Surface
agg  EphemeralMutationRunState @ apps/app/src/lib/ephemeral-mutation.ts: EphemeralMutationRunState
inv  MCI1 EphemeralMutationRunState: MutationCache variables and data never contain raw invite tokens, invite URLs, or idempotency keys
inv  MCI2 EphemeralMutationRunState: Local ref handoff payloads clear immediately on consume, settlement, or cancel and stale runs never reset an active run
inv  MCI3 EphemeralMutationRunState: Closing or unmounting the invite dialog clears issuedLink and drops late tokens from earlier dialog sessions
inv  MCI4 EphemeralMutationRunState: Every ephemeral mutation uses zero cache retention and resets on settlement when it owns the active run
cap  EphemeralMutationClient [network, random] @ apps/app/src/components/dialogs/workspace-invites-dialog.tsx: WorkspaceInvitesDialog(write)
step beginEphemeralRun : EphemeralMutationRunState -> EphemeralMutationRunBeginResult
step settleEphemeralRun : EphemeralMutationRunState -> EphemeralMutationRunSettleResult
step receiveIssuedInviteLink : InviteSecretSessionState -> InviteSecretSessionState
law  L1 MCI1 handoff state never passes payloads to MutationCache and clears payload on consume   check: prop mc-idem-slot
law  L2 MCI2 overlapping starts reject and stale settlements never reset a newer active run   check: prop mc-cancel-reset
law  L3 MCI3 closing the invite dialog clears issuedLink and drops late tokens from closed sessions   check: prop mc-invite-session
law  L4 MCI4 settling the active run requests mutation reset and returns the slot to idle   check: prop mc-idem-slot
rung R4
```

## Sessions

### S1 Ref-backed ephemeral mutations, invite dialog secret isolation, regression tests, and R4 proof

State. now
Depends on. None.
Exit.

- [criterion:MC-INVITE-01] `WorkspaceInvitesDialog` keeps invite URLs out of `MutationCache`, calls `reset()` on settlement, clears `issuedLink` on close, and drops late tokens.
- [criterion:MC-IDEM-01] `WorkspaceShellClient`, `ThreadDrawer`, and `MemoryEditor` pass idempotency keys through local refs, use `gcTime: 0`, and call `reset()` on settlement.
- [criterion:MC-REGRESSION-01] Mounted regression tests fail if any of the four components writes an invite token or idempotency key into `MutationCache`.
- [criterion:MC-PROOF-01] The `mutation-cache-secrets` R4 ChangeProof, spec-links matrix, and `formal/EphemeralMutationCache.tla` verify all invariants and negative controls.

Proof. `bun run check && bun run test:e2e:ui && astack check spec-drift .astack/mutation-cache-secrets-links.json && astack check proof --base origin/main`

| #   | Step                                       | Wave | Lane       | Files                                                                                                                                                                                                                                                                               | Covers     | Exit                                     | Proof                                                | Checkpoint |
| --- | ------------------------------------------ | ---- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | ---------------------------------------- | ---------------------------------------------------- | ---------- |
| 1   | Add ref-handoff mutation begin and consume | W1   | integrator | apps/app/src/lib/ephemeral-mutation.ts#beginEphemeralRun                                                                                                                                                                                                                            | D1         | Pure handoff start and consume pass      | `bun test apps/app/tests/ephemeral-mutation.test.ts` | report     |
| 2   | Add active-run settle and cancel rules     | W1   | integrator | apps/app/src/lib/ephemeral-mutation.ts#settleEphemeralRun                                                                                                                                                                                                                           | D1, D2     | Stale runs never reset newer runs        | `bun test apps/app/tests/ephemeral-mutation.test.ts` | report     |
| 3   | Add session-scoped invite link visibility  | W1   | integrator | apps/app/src/lib/ephemeral-mutation.ts#receiveIssuedInviteLink                                                                                                                                                                                                                      | D1, D3     | Closed sessions drop late invite tokens  | `bun test apps/app/tests/ephemeral-mutation.test.ts` | report     |
| 4   | Harden invite dialog and idempotent views  | W2   | integrator | apps/app/src/components/dialogs/workspace-invites-dialog.tsx#WorkspaceInvitesDialog, apps/app/src/components/workspace-shell-client.tsx#WorkspaceShellClient, apps/app/src/components/thread-drawer.tsx#ThreadDrawer, apps/app/src/components/memory/memory-editor.tsx#MemoryEditor | D2, D3     | Zero secrets or keys enter MutationCache | `bun test apps/app/tests/b06-admin-auth-web.test.ts` | report     |
| 5   | Add mounted regressions and R4 proof       | W3   | integrator | formal/EphemeralMutationCache.tla, apps/app/tests/b06-admin-auth-web.test.ts, tests/gates.test.ts                                                                                                                                                                                   | D1, D2, D3 | Mounted tests and TLC pass               | `astack check proof --base origin/main`              | report     |

## Proof

- Pure state-machine laws and exhaustive bounded transition checks in `apps/app/tests/ephemeral-mutation.test.ts`.
- Mounted DOM regression tests in `apps/app/tests/b06-admin-auth-web.test.ts` cover all four components on `createAppQueryClient()` and plain `new QueryClient()`.
- TLC model check and negative controls in `formal/EphemeralMutationCache.tla`, pinned by `tests/gates.test.ts` and verified with `bun run test:e2e:ui`.

## Unresolved questions

None.
