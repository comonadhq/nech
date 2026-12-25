---
plan: invite-and-sign-out
tier: standard
status: active
home: repo
tracker: none
delegate: on
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: S1
reviewed: 2026-12-24
terms: [Workspace, Workspace Invite, Participant, External Contact]
---

# Join follows the page, and a sign-out ends one browser

Two actions of the web app reached further than the person can see.
"Join workspace" used the invite of the shared cookie, which a different tab can replace.
"Sign out" ended the session of the person on each device.
This plan also gives each form one rule, for a browser that sends it before the scripts of the page are ready.

## Context

- The tickets are `comonadhq/nech#105` and `comonadhq/nech#106`. The work on `#98` found both faults.
- A browser test proved each fault on `main` after `#101`. The page showed "Join Board" and the person joined "Other". The second device lost its session.
- `POST /api/invites/redeem` read the token from the cookie and did not know what the page showed.
- `ADR 0031` D2 and `ADR 0045` D2 have the rule. A call of a tab names what its page shows, and the server refuses a mismatch before it changes data.
- `signOut()` of Supabase ends all sessions of the person when the caller names no scope.

## Goal

Goal. A join adds the person to the Workspace that the page shows, and a sign-out ends only the session of this browser.
Decision. Does "Sign out" end the sessions on the other devices of the person?
Done when. Zero joins to a different Workspace and zero ended sessions on a second device (1 of each today).

## Scope

- In. The join from `/invite/continue` and from `/invite/<token>`, and the stored invite of the browser.
- In. The sign-out of the web app.
- In. The tests that read a notice of the server directly after its answer. One of them stopped the check of `main`.
- In. Each `<form>` of the web apps, the answer of a page to a form, and the gate that examines the forms.
- Out. "Sign out on all devices". The ticket is `comonadhq/nech#104`.
- Out. The API of agents, MCP and tokens. No migration.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | rule | "Sign out" ends only the session of this browser | The end of each session of the person, which nobody asked for with that button | two-way | user R1 | product document |
| D2 | tech | The page sends a hash of its stored invite, and the server compares it with the cookie | The token in the page, which gives a script the secret of the invite | two-way | delegated | plan |
| D3 | rule | A join by a link keeps the stored invite of a different tab | A cookie that each join deletes, which stops the join of the other tab | two-way | delegated | plan |
| D4 | rule | Each refusal of the comparison has its own text with the next step, and a final answer turns the button off | One text for all cases, which gave a false reason | two-way | delegated | plan |
| D5 | tech | A test waits for a notice through a promise and compares it with the outbox row | A sleep or a longer limit, which fails again on a slower runner | two-way | delegated | plan |
| D6 | rule | Each form names `method="post"`, and the UI gate refuses a form that does not | A review by hand, which misses the next form | two-way | delegated | ADR 0027 D2 |
| D7 | tech | The proxy answers a form of a browser with 303 to the same page | The answer of the page itself, because `/connect/<token>` refuses a POST with 405 | two-way | delegated | plan |
| D8 | rule | `/login` keeps only `next`, `error` and `mode` when its address has a field of the form | An address that stays as it is | two-way | delegated | plan |

## Domain and effects

```domain
context Surface
agg  InviteJoin @ apps/app/src/components/auth/auth-api.ts: RedeemInviteOutcome
inv  INV1 InviteJoin: a join adds the person only to the Workspace that the page shows
inv  INV2 InviteJoin: a join by a link keeps the stored invite of a different tab
inv  INV3 InviteJoin: a sign-out ends only the session of its own browser
inv  INV4 InviteJoin: a form that a browser sends itself puts no field in an address and opens the same page
law  L1 INV1 a join gives 409 for a different stored invite, 428 for no hash and 404 for no stored invite   check: prop invite-shown
law  L2 INV2 a tab joins its own Workspace after a second tab joined by a link   check: prop invite-shown
law  L3 INV3 a second device keeps its session until the server removes it   check: prop sign-out-one-device
law  L4 INV4 each kind of page answers a form with its own address   check: prop form-page-returns
rung R4
```

## Sessions

### S1 Join and sign-out reach only what the person can see

State. now
Depends on. None.
Exit.
- `[criterion:INVITE-SHOWN-01]` Given a page that shows one invite, when a different tab stores a second invite, then "Join workspace" joins nothing and names the next step.
- `[criterion:SIGN-OUT-ONE-01]` Given one person on two devices, when they sign out on one, then the other device stays signed in.
- `[criterion:FORM-BODY-01]` Given a page without its scripts, when the person sends a form, then no address has a field and the same page opens.
- `[criterion:FORM-GATE-01]` Given a new form with no `method="post"`, when the gate runs, then it fails and names the file.
- `[criterion:NOTICE-WAIT-01]` Given a notice that comes after the answer, when a test needs it, then the test waits for it and finds a wrong one.
Proof. `bun run check:all && bun run build && bun run test:e2e:ui`
Baseline. `main` after `#101` joins the wrong Workspace and ends the session of the second device.

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Compare the invite of the page with the stored one, and keep the invite of a different tab | W1 | integrator | apps/app/src/app/api/invites/, apps/app/src/app/invite/, apps/app/src/components/auth/, apps/app/src/lib/invite-cookie.ts, apps/app/e2e/ | D2, D3, D4 | `[control:invite-shown]` fails before the fix | `bun run test:e2e:ui` | report |
| 2 | End only the session of this browser | W1 | integrator | apps/app/src/app/api/auth/logout/, docs/product/ | D1 | `[control:sign-out-one-device]` fails before the fix | `bun run test:e2e:ui` | report |
| 3 | Wait for each notice in the API, worker and runtime tests | W1 | integrator | apps/api/tests/, apps/worker/tests/, packages/runtime/tests/ | D5 | The tests pass with a late notice and fail with a double notice. The handoff test sends one export, so it cannot find a double one | `bun run test:rls` | report |
| 4 | Name the method on each form, answer an early form with the same page, and examine it in the gate | W1 | integrator | apps/app/src/, apps/app/e2e/, apps/app/tests/, tooling/ui-sdk.ts, tests/ui-sdk.test.ts, AGENTS.md | D6, D7, D8 | `[control:form-sign-in]` fails before the fix | `bun run test:e2e:ui` | report |
| 5 | Record the model and the proof | W2 | integrator | docs/plans/, formal/, .astack/, tests/gates.test.ts | D1, D2, D3, D6 | All gates pass | `bun run check:all` | report |

## How each step runs

- Browser tests use the ports 3740 to 3742. The database of the tests is an own local stack on 55820 to 55829.
- Two independent reviewers read the join and the sign-out. A third one tried to prove each finding wrong.

## Proof

- `bun run check:all && bun run build && bun run test:e2e:ui` passes on the session branch.

## Premises

- The page and the join of one tab read the same token as long as the cookie does not change. Falsified if a proxy changes the cookie.
- The server starts its notices in the order of the calls. Falsified if the scheduler of Effect changes its order.

- No page uses a Server Action. Falsified by a file with `"use server"`, because the proxy answers its form before the action runs.

## Risks

- A person who sends a form before the scripts are ready must enter the text again. This was the same before.
- A page of `/invite/continue` from before the deploy gets 428. Its text says to load the page again.
- A tab can store a new invite while a join of a different tab runs. The answer of that join then deletes the new invite, and the person must open its link again. `main` has the same limit.
- A person who used "Sign out" to end a session on a lost device cannot do that now. `comonadhq/nech#104` gives them an own action.

## Gates

- exhaust the design space. n/a. Each choice is a two-way door, and the table names the rejected shapes.

## Unresolved questions

None.
