---
plan: rules-keep-their-target
tier: standard
status: active
home: repo
tracker: none
delegate: on
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S1]
reviewed: 2026-12-27
terms: [Workspace, Channel, Participant, Request]
---

# A draft of a rule keeps its target and the newer rules

The page for rules could write wrong rules. A draft went to a different AI, and a reload put old rules over newer ones.
The new page of Settings comes later, so the present page gets the repairs now.

## Goal

Goal. A save changes only the rules that its person changed, and only for the target that they chose.
Decision. What does a reload do with the rules of a second person?
Done when. No save replaces a value that its person did not see.

## Scope

- In. The target, the reload after a conflict, an edit directly after a save, old links and a right that ends.
- Out. The names of the rules, a new form for a phone and the new page of Settings.
- Out. A new address of the Workspace. It gets its own change.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | rule | A reload takes the newest rules, and only the own changes go on top | The draft on the newer version, because a save replaces all rules | two-way | delegated | ADR 0021 D6 |
| D2 | rule | When both changed the same rule, the newest value stands until a press takes the own one | The own value first, because a rule then gets looser with no press | two-way | delegated | ADR 0021 D6 |
| D3 | rule | The page selects no AI and no Channel by itself | The first name of the list, because this name can change below an open draft | two-way | delegated | ADR 0021 D6 |

## Domain and effects

```domain
context Surface
agg  RuleDraft @ apps/app/src/lib/governance-model.ts: PolicyDraftState
inv  RUL1 RuleDraft: nobody replaces a value that they did not see
inv  RUL2 RuleDraft: a question names two different values
law  L1 RUL1 only the own changes go on top of the newest rules   check: prop rules-merge-other
law  L2 RUL2 the newest value stands until a press   check: prop rules-merge-same
rung R4
```

## Sessions

### S1 Four faults of the present page

State. now
Depends on. None.
Exit.
- `[criterion:RULES-01]` Given no target in the address, when the page opens, then it asks for one and shows no form.
- `[criterion:RULES-02]` Given newer rules of a second person, when a reload comes, then they stay, and only the own changes go on top.
- `[criterion:RULES-03]` Given the same rule from two people, when a reload comes, then the newest value stands until the person takes their own.
- `[criterion:RULES-04]` Given a save, when an edit starts at once, then it starts with the saved rules.
- `[criterion:RULES-05]` Given an old link, when the page cannot read its target, then one sentence says so and the tabs stay.
- `[criterion:RULES-06]` Given an open draft, when the right ends, then the text stays with the reason, and Discard leads out.
Proof. `bun run check:all && bun run build && bun run test:e2e:ui`
Baseline. On `main`, 5 of 5 new browser tests fail.

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | The reload merges the draft with the newest rules | W1 | d | apps/app/src/lib/policy-merge.ts, apps/app/src/lib/governance-model.ts | D1, D2 | `[control:rules-merge-same]` passes | `bun run test` | report |
| 2 | The target comes only from the address | W1 | d | apps/app/src/components/governance/use-governance-data.ts, apps/app/src/components/governance/governance-view.tsx | D3 | `[control:rules-target]` passes | `bun run test:e2e:ui` | report |
| 3 | Record the model and the proof | W2 | integrator | docs/, formal/, .astack/ | D1, D2, D3 | All gates pass | `bun run check:all` | report |

## Proof

- `bun run check:all && bun run build && bun run test:e2e:ui` passes on the session branch.

## Premises

- The server replaces all rules of a scope and refuses an old version. Falsified if a save with an old version is stored.

## Risks

- A new rule field that the merge does not know gets lost. The type check stops, because the list of the fields must be complete.

## Gates

- exhaust the design space. n/a. The page for storage times has the same pattern, and this change follows it.

## Unresolved questions

None.
