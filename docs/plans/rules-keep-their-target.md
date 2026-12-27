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
| D1 | rule | Reload keeps the version shown and applies only the changes the person made | The draft on the newer version, because a save replaces all rules | two-way | delegated | ADR 0021 D6 |
| D2 | rule | A fixed list shows both values for every conflict. Each row needs an answer before Apply choices can change the draft | The own value first, because a rule then gets looser with no press | two-way | delegated | ADR 0021 D6 |
| D3 | rule | The page selects no AI and no Channel by itself | The first name of the list, because this name can change below an open draft | two-way | delegated | ADR 0021 D6 |

## Domain and effects

```domain
context Surface
agg  RuleDraft @ apps/app/src/lib/governance-model.ts: PolicyDraftState
inv  RUL1 RuleDraft: nobody replaces a value that they did not see
inv  RUL2 RuleDraft: every disputed rule has an answer before the draft changes
law  L1 RUL1 only the own changes go on top of the newest rules   check: prop rules-merge-other
law  L2 RUL2 a partial list of choices cannot change the draft   check: prop rules-merge-same
rung R4
```

## Sessions

### S1 Four faults of the present page

State. now
Depends on. None.
Exit.
- `[criterion:RULES-01]` The selected Channel, Participant or Request stays the target after a refresh. The editor opens only for a selected target. A handle distinguishes matching names. A different Request ID clears the previous editor. Only the Request scope reads that ID.
- `[criterion:RULES-02]` Reload starts from the displayed version, keeps removals and stricter limits, and adds only the changes the person made. Action order alone makes no difference. A quiet window is one rule.
- `[criterion:RULES-03]` Each disputed rule shows both values. A double press can never answer a different question. Rows stay in place. Apply choices needs all answers and sends no write. If another person saves again, the next Save starts a fresh comparison.
- `[criterion:RULES-04]` Given a save, when an edit starts at once, then it starts with the saved rules.
- `[criterion:RULES-05]` Given an old link, when the page cannot read its target, then one sentence says so and the tabs stay.
- `[criterion:RULES-06]` If the right ends during an edit, keep the draft and explain why editing stopped. Discard still works. A refused save waits for a fresh read even when the right returns immediately. Loss of access to a preview chat affects only its Channel or Request.
- `[criterion:RULES-07]` If a read fails, keep the form and offer Try again. Two rapid retries of a comparison start one read and send no write.
Proof. `bun run check:all && bun run build && bun run test:e2e:ui`
Baseline. On `main`, 5 of 5 initial browser tests failed. Further tests reproduced mixed links, matching names, lost rights during a read, a failed preview, overlapping retries and a second press on Save that answered a new question.

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Reload and Apply choices build a draft from the displayed version | W1 | d | apps/app/src/lib/policy-merge.ts, apps/app/src/lib/governance-model.ts | D1, D2 | `[control:rules-merge-same]` passes | `bun run test` | report |
| 2 | Keep the selected target and the draft when a read or a save fails | W1 | d | apps/app/src/components/governance/use-governance-data.ts, apps/app/src/components/governance/governance-view.tsx | D3 | `[control:rules-target]` passes | `bun run test:e2e:ui` | report |
| 3 | Record the model and the proof | W2 | integrator | docs/, formal/, .astack/ | D1, D2, D3 | All gates pass | `bun run check:all` | report |

## Proof

- `bun run check:all && bun run build && bun run test:e2e:ui` passes on the session branch.

## Premises

- The server replaces all rules of a scope and refuses an old version. Falsified if a save with an old version is stored.

## Risks

- A new field could go missing from a comparison. The type check stops, because the list of the fields must be complete.

## Gates

- exhaust the design space. n/a. Fixed rows let someone check or change each answer without moving the other choices. A separate Save protects the stored rules.

## Unresolved questions

None.
