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

# The first pages keep a text that comes before the page is ready

A person sees the fields of `/login` before the scripts of the page run. On a slow phone or a slow connection, this time is long.
The person types an email and a password, and then the page empties both. The pages for a new Workspace and for an invite do the same.

After a wrong password, the focus leaves the field, and the next letters go nowhere.
This plan is for the issues `#168`, `#174` and `#176`. The owner gave a delegation grant for this programme.

## Goal

Goal. A person types at once and goes on with this text.
Decision. When does the page take the text of the field into its own state?
Done when. Six early texts stay in Chromium and in WebKit (0 of 6 today).

## Scope

- In. The forms "Sign in" and "Create account" of `/login`, also with the button of a password manager in the form.
- In. The name and the display name on `/onboarding`, and the display name on the page of an invite.
- In. The focus after a refused sign-in or a refused new account.
- In. The list of questions for a page with layers, in the skill for pages.
- Out. A press on "Sign in" before the scripts run. The browser then opens the same page with empty fields, as before.
- Out. The page of a share link. It has no state for its field, and one check with held scripts showed that the name stays.
- Out. The page of a guest. It draws its fields only after its scripts ran.
- Out. The focus. When a password manager changes the form, the text stays, and the person must press into the field again.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | tech | One hook takes the text of a field one time, before the first drawing in the browser. When React draws the page new, the hook reads the old field first | Fields that nobody types into until the scripts run, which makes the person wait | two-way | delegated | product document |
| D2 | rule | The fields stay in use while the page sends, and only their text is locked. After a refusal, the focus goes to the password | Fields that the page turns off, because a browser takes the focus away from them | two-way | delegated | product document |

## Domain and effects

```domain
context Surface
agg  EarlyText @ apps/app/src/components/use-early-text.ts: useEarlyText
inv  EAT1 EarlyText: the field always has the last text of the person
inv  EAT2 EarlyText: the page sends the text that the person sees
law  L1 EAT1 an early text stays when the page gets ready, and when the person types more   check: prop sign-in-early-text
law  L3 EAT1 an early name of a Workspace also gives its address   check: prop workspace-early-text
law  L2 EAT2 the state of the page equals the field   check: prop sign-in-early-text
rung R4
```

## Sessions

### S1 An early text stays

State. now
Depends on. None.
Exit.
- `[criterion:EARLY-TEXT-01]` Given an early email and an early password, when the page gets ready, then both fields keep the text.
- `[criterion:EARLY-TEXT-02]` Given an early name of a new Workspace or an early display name, when the page gets ready, then the field keeps it.
- `[criterion:SIGN-IN-FOCUS-01]` Given a refused sign-in or a refused new account, when the person types on, then the letters go into the password.
Proof. `bun run check:all && bun run build && bun run test:e2e:ui`
Baseline. 0 of 6 tests with an early text pass.

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Hold the scripts back in a test and type | W1 | d | apps/app/e2e/early-text.spec.ts | D1 | `[control:sign-in-early-text]` fails | `bun run test:e2e:ui` | report |
| 2 | Take the text into the state | W1 | d | apps/app/src/components/use-early-text.ts, apps/app/src/components/auth/ | D1 | `[control:sign-in-early-text]` passes | `bun run test:e2e:ui` | report |
| 3 | Lock the text of the fields while the page sends, and give the focus back | W2 | d | apps/app/src/components/auth/login-form.tsx, apps/app/e2e/sign-in-focus.spec.ts | D2 | `[control:sign-in-focus]` passes | `bun run test:e2e:ui` | report |
| 4 | Record the model and the proof | W3 | integrator | docs/, formal/, .astack/ | D1 | All gates pass | `bun run check:all` | report |

## Proof

- `bun run check:all && bun run build && bun run test:e2e:ui` passes on the session branch.

## Premises

- The old field is still in the page while React draws a new one. Falsified if a new version of React removes it first, and the test with the password manager then fails.

## Risks

- A password manager can fill the fields before the scripts run. The page then keeps this text too, which is right.

## Gates

- exhaust the design space. n/a. The choice is a two-way door.

## Unresolved questions

None.
