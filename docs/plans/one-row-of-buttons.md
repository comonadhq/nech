---
plan: one-row-of-buttons
tier: standard
status: active
home: repo
tracker: none
delegate: on
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S1]
reviewed: 2026-12-27
terms: [Participant, Message, Conversation]
---

# The buttons of a waiting text take one row on a phone

A text of an AI waits for the yes of its person. On a phone, its buttons took 208 px in four rows.
At 320 x 640 px this is a third of the screen, and the person sees less of the text before the decision.

## Goal

Goal. A person on a phone sees more of the text that they decide about.
Decision. Which buttons stand in the row, and which ones in the menu?
Done when. The buttons take 56 px at 390 px, and no choice in the menu goes around a rule of the row.

## Scope

- In. The foot of a waiting text on Home, on a page below 40rem.
- In. A button to try again when the page cannot read the own profile.
- In. A double press on the button of a chosen file.
- Out. A wide page, the card on the page of an AI, an Approval and an item of Work.
- Out. The lower edge of an iPhone.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | rule | "Send message" and "Do not send" stay in the row, because they are the decision | A row that scrolls sideways, because a button can then be out of view | two-way | delegated | ADR 0065 D4 |
| D2 | rule | The menu stays also when it has only "Change it" | "Change it" in the row then, because three buttons need 371 px and have 358 px | two-way | delegated | ADR 0065 D4 |
| D3 | rule | The line that says why stays above the row, and the menu repeats it | The words only in the menu, because a person must open it to know why | two-way | delegated | ADR 0065 D4 |

## Domain and effects

```domain
context Surface
agg  WaitingText @ apps/app/src/components/knowledge/pending-answer-menu.tsx: AnswerChoice
inv  ANM1 WaitingText: no text goes out before its person saw this form of it
inv  ANM2 WaitingText: a text gets one decision
law  L1 ANM1 both ways to send wait for the end of the text   check: prop held-foot-menu-waits
law  L2 ANM2 a second press decides nothing   check: prop held-foot-menu-press
rung R4
```

## Sessions

### S1 One row, and two small repairs

State. now
Depends on. None.
Exit.
- `[criterion:ONE-ROW-01]` Given a phone of 320 to 430 px, when a waiting text opens, then its buttons take one row.
- `[criterion:ONE-ROW-02]` Given a text whose end the person did not see, when they open the menu, then Send is off there with its reason.
- `[criterion:ONE-ROW-03]` Given an open menu, when a second press, Escape or a press outside comes, then it decides nothing.
- `[criterion:ONE-ROW-04]` Given a profile that the page cannot read, when the person selects Try again, then its form opens.
- `[criterion:ONE-ROW-05]` Given two chosen files, when the person presses two times on the button of one, then one file goes away.
Proof. `bun run check:all && bun run build && bun run test:e2e:ui`
Baseline. On `main`, the buttons take 208 px in 4 rows at 390 px.

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | The menu takes two buttons of the row | W1 | d | apps/app/src/components/knowledge/pending-answer-menu.tsx, apps/app/src/components/knowledge/pending-answer-foot.tsx | D1, D2, D3 | `[control:held-foot-one-row]` passes | `bun run test:e2e:ui` | report |
| 2 | The profile has Try again, and a chosen file goes away one time | W1 | d | apps/app/src/components/people/use-profile.ts, apps/app/src/components/files/file-tile.tsx | D1 | `[control:field-file-double-press]` passes | `bun run test:e2e:ui` | report |
| 3 | Record the model and the proof | W2 | integrator | docs/, formal/, .astack/ | D1, D2, D3 | All gates pass | `bun run check:all` | report |

## Proof

- `bun run check:all && bun run build && bun run test:e2e:ui` passes on the session branch.

## Premises

- A menu of the UI kit gives a press outside to nothing else. Falsified if `held-foot-menu-press` fails after an upgrade of the kit.

## Risks

- A person does not find "Change it". The three points have the name "More actions", as each other menu of an item.

## Gates

- exhaust the design space. n/a. The form was drawn and measured on the real page before the build.

## Unresolved questions

None.
