---
plan: access-rules-of-channels-guests-events-adapters
tier: standard
status: active
home: repo
tracker: none
delegate: on
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S1]
reviewed: 2026-12-24
terms: [Workspace, Channel, Policy, Request, Participant, External Contact, Connection, MCP Event Subscription, Adapter, Adapter Binding, Audit Event]
---

# Four access rules live in one place each

This plan puts four rules into the database. They cover the Policy of a private Channel, the token of a guest, event subscriptions and the account of an Adapter.
The owner approved the work and each product choice.

## Goal

Goal. Each of the four rules has one place in the database, and each page and each answer follows it.
Decision. Can each rule ask one question that the database already answers, with no new table and no new role?
Done when. Each of the 4 rules has 1 ADR and its controls pass, and each page offers only what the server accepts.

## Scope

- In. The Policy of a Channel and of its Requests, the token of a guest, event subscriptions, and the account of an Adapter.
- In. The id of the mail as the event id of an email reply.
- In. One data step, so that Nech makes each webhook token of Telegram.
- Out. Each rule that the four ADRs do not name.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | rule | The person who manages a Channel decides its Policy and the Policy of its Requests | Admins decide the Policy of each Request | two-way | user R1 | ADR 0049 D1 |
| D2 | rule | An admin keeps the pause of the Workspace, the pause of a participant and the Wake Mode of the Workspace | A tighter-only right on each private Channel | two-way | user R1 | ADR 0049 D2 |
| D3 | rule | A person who manages each Channel of a guest replaces its token | Only the private Channels count | two-way | user R1 | ADR 0050 D1 |
| D4 | rule | An event subscription lives as long as the token or the sign-in that made it | End it with each refresh of a sign-in | two-way | delegated | ADR 0051 D1 |
| D5 | tech | The worker asks at the moment of each delivery | A step in each function that ends an access | two-way | delegated | ADR 0051 D1 |
| D6 | goal | An Adapter with linked persons keeps its account, and a different account gets a new Adapter | End all links and send Messages | two-way | user R1 | ADR 0052 D1 |
| D7 | goal | Approvals in Telegram stay, with a plain text on the link page | Decide only in Nech or by email | two-way | user R1 | ADR 0052 D7 |
| D8 | tech | An email reply has the id of its mail as the event id | The id of the webhook call | two-way | delegated | ADR 0052 D8 |

## Domain and effects

```domain
context Communication
agg  PolicyAnswer @ packages/db/src/governance.ts: GovernanceDbFailure
agg  GuestAnswer @ packages/db/src/agent-connect.ts: AgentConnectFailure
agg  EventSubscription @ packages/db/src/mcp-events.ts: UpsertMcpEventSubscriptionOutcome
agg  AdapterLink @ packages/db/src/adapters.ts: AdapterEvent
inv  AR1 PolicyAnswer: the Policy of a Channel changes only through a person who manages it
inv  AR2 GuestAnswer: a guest gets a new token only from a person who manages each of its Channels
inv  AR3 EventSubscription: an event leaves Nech only while the access that made its subscription lives
inv  AR4 AdapterLink: an Adapter with linked persons keeps its account
law  L1 AR1 a refused save stores nothing for each expected version   check: prop policy-channel-owner
law  L2 AR2 a guest that joins a Channel during the call counts   check: prop guest-token-race-join
law  L3 AR3 a refresh keeps the subscription and an end stops it   check: prop event-access-life
law  L4 AR4 a new link and a new account at the same moment end in one of two orders   check: prop adapter-account-order
rung R4
```

## Sessions

### S1 Four rules, one PR

State. now
Depends on. None.
Exit.
- `[criterion:RULE-POLICY-01]` Given a private Channel, when a person who does not manage it saves its Policy, then the server answers 403 and stores 0 rows.
- `[criterion:RULE-GUEST-01]` Given a guest in 2 Channels, when a person who manages 1 of them asks for a new token, then the server answers 403.
- `[criterion:RULE-EVENTS-01]` Given an event subscription, when its token or sign-in ends, then the worker sends 0 more events.
- `[criterion:RULE-EVENTS-02]` Given a sign-in that refreshed 2 times, when a Message arrives, then its subscription sends 1 event.
- `[criterion:RULE-ADAPTER-01]` Given an Adapter with 1 linked person, when an admin saves a different account, then the server answers 409.
- `[criterion:RULE-STOPS-01]` Given each refused case, when an admin pauses, revokes or turns off, then Nech saves it.
- `[criterion:RULE-EMAIL-01]` Given one mail that arrives 2 times, when Nech reads it, then it posts 1 Message.
Proof. `bun run check:all && bun run build && bun run test:e2e:ui`
Baseline. 0 of the 4 rules has its own ADR.

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | The Policy of a private Channel | W1 | integrator | packages/supabase/supabase/, packages/db/, apps/api/tests/, apps/app/ | D1, D2 | `[control:policy-channel-owner]` passes | `bun run test:rls` | report |
| 2 | The token of a guest | W1 | integrator | packages/supabase/supabase/, packages/db/, packages/domain/, packages/runtime/, apps/app/ | D3 | `[control:guest-token-managers]` passes | `bun run test:rls` | report |
| 3 | The life of an event subscription | W1 | integrator | packages/supabase/supabase/, packages/db/tests/, packages/domain/, packages/runtime/, apps/web/ | D4, D5 | `[control:event-access-life]` passes | `bun run test:rls` | report |
| 4 | The account of an Adapter, and the id of an email reply | W1 | integrator | packages/supabase/supabase/, packages/db/, packages/application/, packages/runtime/, apps/api/, apps/app/ | D6, D7, D8 | `[control:adapter-one-account]` passes | `bun run test:rls` | report |
| 5 | Record the proof and the model | W2 | integrator | formal/, docs/product/ | D1, D3, D4, D6 | All gates pass | `bun run check:all` | report |

## How each step runs

Database tests run on an own local stack with the ports 55720 to 55729. Browser tests use the ports 3720 to 3722.
Independent reviewers read the final diff. One of them looks only for a person who loses a right.

## Proof

- `bun run check:all && bun run build && bun run test:e2e:ui` passes on the session branch.
- Each migration runs 2 times with 0 drift.

## Premises

- Each access token of a sign-in has one row in the refresh tokens. Falsified if a flow makes a `nech_mcp_` token without that row.
- A Telegram bot keeps its number when it gets a new token. Falsified if `getMe` gives a different number for a new token of the same bot.

## Risks

- No call goes to a real Telegram bot or a real Resend account. A local receiver stands in for both.
- In the deploy, the database is new some minutes before the API. In that time, a refused save shows a general text.

## Gates

- exhaust the design space. n/a. Each ADR lists its rejected shapes.

## Unresolved questions

None.
