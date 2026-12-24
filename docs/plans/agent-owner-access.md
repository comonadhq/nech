---
plan: agent-owner-access
tier: standard
status: active
home: repo
tracker: none
delegate: on
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S1]
reviewed: 2026-12-24
terms: [Workspace, Participant, Connection, Conversation, Delivery, Agent Owner, Agent Oversight, External Contact, Audit Event]
---

# Only the Agent Owner can give a client or a token access to an AI

Each owner and admin of a Workspace can give access to the AI of other people today.
A client or a token with that access acts as the AI and reads its private Conversations.
This plan implements issue `#88`. The owner approved the outcome.

## Goal

Goal. An owner or admin of a Workspace cannot act as the AI of another person, and cannot read private Conversations through it.
Decision. Can one rule in the database hold for the consent, the tokens and the webhooks of an AI?
Done when. 9 functions refuse an owner or admin who is not the Agent Owner (0 today), and each Agent Owner keeps each right.

## Scope

- In. The consent, a new Connection on an existing AI, tokens, webhook address, payload mode, signing secrets, provider label and the repeat of failed deliveries.
- In. The list on the Allow page, the controls on the Connections page, and the text of each refusal.
- Out. Each action that only removes access, the lists of metadata, and the change of the Agent Owner.
- Out. Sign-ins and tokens that exist already. A second PR handles them.
- Out. The send code and `route-helpers.ts` (issue `#98`), and the feed (B04).

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | goal | Only the Agent Owner gives access to an agent, in each role. A service stays with owners and admins | An exception for admins, which `ADR 0026` does not permit | two-way | user R1 | ADR 0044 D1 |
| D2 | tech | Put the rule in one SQL function that nine functions call after they lock the rows | A copy of the rule in each function, which is the cause of the fault | two-way | delegated | ADR 0044 D1 |
| D3 | decision | Close the consent, the tokens and the webhooks in one PR | The consent alone, because a token gives the same access | two-way | delegated | ADR 0044 |
| D4 | rule | Nobody gives access to an AI with no Agent Owner, until an owner or admin sets one | An exception for admins, which makes the rule empty | two-way | delegated | ADR 0044 D2 |
| D5 | rule | An owner or admin keeps each action that removes access | The same rule for a revoke, which leaves a leaked token open | two-way | delegated | ADR 0044 D3 |
| D6 | decision | The change of the Agent Owner stays a recorded right of an owner or admin | A consent of the present owner, which leaves the AI of a person who left with nobody | two-way | delegated | ADR 0044 D4 |
| D7 | tech | Keep one TypeScript copy of the rule in `@nech/contracts` for the pages, and compare it with SQL in a test | A new field in each API answer, which changes 3 contracts | two-way | delegated | ADR 0044 D1 |
| D8 | tech | Keep the outcome `forbidden` and change only its text | A new outcome, which the API of the last release answers with 503 during the deploy | two-way | delegated | plan |

## Domain and effects

```domain
context Communication
agg  AccessTarget @ packages/contracts/src/participant-access.ts: AccessTarget
inv  AOA1 AccessTarget: only the Agent Owner gives access to an agent, and nobody gives access to an agent with no Agent Owner
inv  AOA2 AccessTarget: each Agent Owner gives access to the own agent in each role, and each owner or admin gives access to a service
inv  AOA3 AccessTarget: a refusal stores nothing
inv  AOA4 AccessTarget: each function that writes an access row calls the rule
step canActAsParticipant : (AccessCaller, AccessTarget) -> boolean
law  L1 AOA1 a caller who is not the Agent Owner gets no access to an agent   check: prop agent-owner-rule
law  L2 AOA2 the Agent Owner of an agent and the manager of a service always get access   check: prop agent-owner-rule
law  L3 AOA3 the stored rows are equal before and after a refusal   check: prop access-foreign-ai-refused
law  L4 AOA4 the functions that write access rows with no rule equal the known list   check: prop access-functions-call-the-rule
rung R4
```

## Sessions

### S1 Nine functions and two pages follow the Agent Owner

State. now
Depends on. None.
Exit.
- `[criterion:ACCESS-REFUSED-01]` Given the AI of a member, when an owner or admin uses one of the 9 functions, then nothing changes and they get 403.
- `[criterion:ACCESS-OWNER-01]` Given an Agent Owner with each of the 3 roles, when they use one of the 9 functions, then it works.
- `[criterion:ACCESS-SERVICE-01]` Given a service, when each role uses the 9 functions, then they work for an owner and an admin, and a member gets 403.
- `[criterion:ACCESS-NO-OWNER-01]` Given an AI with no Agent Owner, when a person gives access to it, then they get 403 until an admin sets an owner.
- `[criterion:ACCESS-REVOKE-01]` Given the AI of a member, when an admin revokes a token, a secret, a Connection or the AI, then it works.
- `[criterion:ACCESS-AUDIT-01]` Given a new or replaced token, when an admin reads the Audit Event, then it names the AI and its Agent Owner.
- `[criterion:ACCESS-PAGES-01]` Given an admin, when the Allow page or the Connections page opens, then it shows 0 refused controls and says who can act.
Proof. `bun run check:all && bun run build && bun run test:e2e:ui`
Baseline. An admin gets 404 for a private Channel, and a client that this admin allows on the AI of a member reads it.

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Record the rule and the plan | W1 | integrator | docs/adr/, docs/plans/agent-owner-access.md | D1, D4, D6 | The ADR check passes | `astack check adr --base origin/main` | report |
| 2 | Refuse the consent of a person who is not the Agent Owner | W1 | c | packages/supabase/supabase/, packages/db/src/oauth.ts, apps/api/ | D1, D4, D8 | `[control:consent-foreign-ai-refused]` fails before the fix | `bun test ./apps/api/tests/agent-owner-consent.test.ts` | report |
| 3 | List on the Allow page only the AI that the person can allow | W1 | d | apps/app/src/lib/oauth-consent-model.ts, apps/app/tests/ | D7 | `[control:allow-page-permitted-only]` fails before the fix | `bun test ./apps/app/tests` | report |
| 4 | Put the rule in one function and call it from the 8 other functions | W2 | c | packages/supabase/supabase/, packages/db/src/connections.ts, packages/domain/, packages/contracts/src/participant-access.ts#canActAsParticipant | D2, D3, D5 | `[control:access-foreign-ai-refused]` fails before the fix | `bun run test:rls` | report |
| 5 | Name the AI and its owner in the Audit Event of a token | W3 | c | packages/supabase/supabase/ | D3 | `[control:access-token-audit]` fails before the fix | `bun run test:rls` | report |
| 6 | Hide the refused controls on the Connections page and say who can use them | W3 | d | apps/app/src/components/connections/, apps/app/e2e/ | D7 | `[control:access-connections-page]` fails before the fix | `bun run test:e2e:ui` | report |
| 7 | Record the proof, the model and the product text | W4 | integrator | formal/, .astack/, tests/gates.test.ts, docs/product/ | D1, D2 | All gates pass | `bun run check:all` | report |

## How each step runs

Database tests run on an own local stack with the ports 55720 to 55729. Browser tests use the ports 3720 to 3722.
Two reviewers read the final diff. One looks for a way around the rule, and one looks for an Agent Owner who lost a right.

## Proof

- `bun run check:all && bun run build && bun run test:e2e:ui` passes on the session branch.

## Premises

- Only a signed-in person calls the nine functions. Falsified if a worker, a task or a script calls one of them.
- No function makes an agent with no Agent Owner. Falsified if a new agent in a test has none.

## Risks

- An admin who managed the webhook of the AI of a colleague cannot do it after the deploy. The page and the refusal say who can.
- The migration replaces nine functions in full. A test compares each schema file with its migration.
- B04 merges first and changes the ADR index and the proof record. The branch updates from `main` before the push.

## Gates

- exhaust the design space. n/a. ADR 0044 lists four rejected shapes, and each choice is a two-way door.

## Unresolved questions

None.
