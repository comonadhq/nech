---
plan: encoded-address
tier: standard
status: active
home: repo
tracker: none
delegate: on
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S1]
reviewed: 2026-12-25
terms: [Workspace]
---

# An encoded address of a page asks a person to sign in

Some programs encode a letter of a link, such as `/%77/team` in place of `/w/team`. A person with no session then gets an error 404 or 500.
The plain address gives the sign-in page. This plan is for issue `#119`. The owner gave a delegation grant for this programme.

## Goal

Goal. A person with no session gets the sign-in page for a protected address, also with an encoded letter or slash.
Decision. Where does Nech decode the address?
Done when. 11 encoded addresses give the same answer as their plain form (0 today).

## Scope

- In. The part of the proxy that decides if an address needs a session.
- Out. The answer for a signed-in person. It stays a 404, because Next does not open an encoded address.
- Out. An address with two layers of encoding. Next decodes one time, and so does the proxy.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | tech | The proxy decodes the address one time before it compares it | A redirect to the plain address, which changes links with an encoded slug | two-way | delegated | ADR 0003 D2 |

## Domain and effects

```domain
context Surface
agg  SignInPage @ apps/app/src/lib/supabase-server.ts: AuthSessionResult
inv  EAD1 SignInPage: a protected address asks a person with no session to sign in, in each spelling that Next decodes
inv  EAD2 SignInPage: an open page asks nobody to sign in
law  L1 EAD1 the encoded and the plain address give the same answer   check: prop encoded-address
law  L2 EAD2 the encoded sign-in page itself stays open   check: prop encoded-address
rung R4
```

## Sessions

### S1 The same answer for each spelling

State. now
Depends on. None.
Exit.
- `[criterion:ADDRESS-SPELLING-01]` Given a protected address with an encoded letter, when nobody is signed in, then the answer is that of the plain address.
Proof. `bun run check:all && bun run build && bun run test:e2e:ui`
Baseline. 0 of 11 encoded addresses give the answer of their plain form.

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Compare each spelling in a test | W1 | d | apps/app/tests/proxy-encoded-address.test.ts | D1 | `[control:encoded-address]` fails | `bun run test` | report |
| 2 | Decode the address in the proxy | W1 | d | apps/app/src/proxy.ts | D1 | `[control:encoded-address]` passes | `bun run test` | report |
| 3 | Record the model and the proof | W2 | integrator | docs/plans/encoded-address.md, formal/, .astack/ | D1 | All gates pass | `bun run check:all` | report |

## Proof

- `bun run check:all && bun run build && bun run test:e2e:ui` passes on the session branch.

## Premises

- Vercel calls the proxy for an encoded address. Falsified if `/%77/team` still gives an error in the live app after the release.

## Risks

- A route of the web app also gives 401 for an encoded address, and not 404. A program that reads the 404 sees a different number.

## Gates

- exhaust the design space. n/a. The choice is a two-way door.

## Unresolved questions

None.
