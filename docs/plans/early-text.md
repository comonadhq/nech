---
plan: early-text
tier: standard
status: active
home: repo
tracker: none
delegate: on
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S1]
reviewed: 2026-12-26
terms: [Workspace]
---

# The sign-in page keeps a text that comes before the page is ready

A person sees the fields of `/login` before the scripts of the page run. On a slow phone or a slow connection, this time is long.
The person types an email and a password, and then the page empties both. This plan is for issue `#168`. The owner gave a delegation grant for this programme.

## Goal

Goal. A person types at once and signs in with this text.
Decision. When does the page take the text of the field into its own state?
Done when. The two forms of `/login` keep an early email and an early password in Chromium and in WebKit (0 of 4 today).

## Scope

- In. The forms "Sign in" and "Create account" of `/login`.
- In. The list of questions for a page with layers, in the skill for pages.
- Out. A press on "Sign in" before the scripts run. The browser then opens the same page with empty fields, as before.
- Out. The first page after a new account, which asks for the name of the Workspace.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | tech | The form takes the text of its fields one time, before the first drawing in the browser | Fields that nobody types into until the scripts run, which makes the person wait | two-way | delegated | product document |

## Domain and effects

```domain
context Surface
agg  SignInForm @ apps/app/src/components/auth/login-form.tsx: LoginFormProps
inv  EAT1 SignInForm: the field always has the last text of the person
inv  EAT2 SignInForm: the page sends the text that the person sees
law  L1 EAT1 an early text stays when the page gets ready, and when the person types more   check: prop sign-in-early-text
law  L2 EAT2 the state of the page equals the field   check: prop sign-in-early-text
rung R4
```

## Sessions

### S1 An early text stays

State. now
Depends on. None.
Exit.
- `[criterion:EARLY-TEXT-01]` Given an early email and an early password, when the page gets ready, then both fields keep the text.
Proof. `bun run check:all && bun run build && bun run test:e2e:ui`
Baseline. 0 of 4 early texts stay, two forms in two engines.

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Hold the scripts back in a test and type | W1 | d | apps/app/e2e/sign-in-early-text.spec.ts | D1 | `[control:sign-in-early-text]` fails | `bun run test:e2e:ui` | report |
| 2 | Take the text into the state | W1 | d | apps/app/src/components/auth/login-form.tsx | D1 | `[control:sign-in-early-text]` passes | `bun run test:e2e:ui` | report |
| 3 | Record the model and the proof | W2 | integrator | docs/, formal/, .astack/ | D1 | All gates pass | `bun run check:all` | report |

## Proof

- `bun run check:all && bun run build && bun run test:e2e:ui` passes on the session branch.

## Premises

- The browser keeps the text of a field while React takes the page over. Falsified if a new version of React empties the field first.

## Risks

- A password manager can fill the fields before the scripts run. The page then keeps this text too, which is right.

## Gates

- exhaust the design space. n/a. The choice is a two-way door.

## Unresolved questions

None.
