---
plan: expected-person
tier: standard
status: active
home: repo
tracker: none
delegate: on
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: S1
reviewed: 2026-12-24
terms: [Workspace, Participant, Message, Thread, Workspace Invite, External Contact]
---

# A browser tab never writes in the name of a person who signed in later

Two people can use one browser. The first person leaves a tab open, and the second person signs in with a different tab.
Today the old tab stores its text as a Message of the second person.
Each call of the web app will name the person of its tab, and one rule on the server compares it with the session.

## Context

- The ticket is `comonadhq/nech#98`. A browser test proved the fault on `main` after B03 (#93). `main` stored a Retry, a new Message and a Thread reply.
- The root cause is a missing fact. The web app sends the expected Workspace with a write, but not the expected person. The server takes the person from the cookie, which all tabs share.
- `apps/app/src/proxy.ts` already asks who is signed in for each `/api/workspaces`, invite and OAuth decision call, before the route runs.
- The guest pages already have this rule, with the code `GUEST_SESSION_REPLACED`.
- The user ID of the session is the same in each Workspace. A Participant ID is different in each one, and "Create workspace" has none.

### Write routes

| Routes | Check |
|---|---|
| 69 of the 70 write methods below `/api/workspaces/[workspaceSlug]` | Yes. A missing person gets 428, a different person gets 409 |
| `POST /api/workspaces/[workspaceSlug]/realtime/ticket` | A different person gets 409. A missing person passes (D4) |
| `POST /api/workspaces`, `POST /api/invites/redeem` and `POST /api/oauth/decision` | Yes, as in the first row |
| `POST /api/oauth/pending`, `POST /api/invites/pending` | No. They store a cookie for the browser and use no person |
| `POST /api/auth/*` | No. They start or end a session, and a sign-out must work from an old tab |
| `/api/guest/*` | They have their own check of the guest tab |
| `POST /api/connect/[token]/redeem` | No. It creates a new External Contact and uses no person |

A test reads the route files and fails when a new write is not in this table.

### Reads

An old tab keeps the pages of the first person until its next call. The server refuses that call, and the tab loads again.
A download link cannot name its person, and the user ID must not be in an address. Its audit row names the person who is signed in.
A link in the old tab opens a page of the second person inside the frame of the first person. The next call of that page repairs it.

## Goal

Goal. The server refuses a text from an old tab, and the old tab then shows the account of the person who is signed in.
Decision. Does the server refuse a write of the web app that does not name its person?
Done when. Zero of the three send paths store a text of the first person (3 of 3 today).

## Scope

- In. Each call of `apps/app` to its own server that needs a session, also "Create workspace", the join by invite and the Allow page.
- In. The load of the old tab after a refusal, and one notice in plain words.
- Out. The API of agents, MCP and tokens. No migration.
- Out. The frame around a page that the old tab opens by a link. The next call repairs it.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | tech | Compare the person in the proxy, before each route runs | The comparison in `resolveWorkspaceRouteContext`, which does not know the method and misses "Create workspace" and invites | two-way | delegated | ADR 0045 D1 |
| D2 | tech | Name the person by the user ID of the session | The Participant ID, which changes with the Workspace, so a tab that moved to a second Workspace hides a new person | two-way | evidence | ADR 0045 D1 |
| D3 | rule | Refuse a write with no expected person with 428 and tell the person to copy the text and reload | Silence for old tabs, which keeps the fault for each open tab | two-way | delegated | ADR 0045 D2 |
| D4 | rule | Permit the live ticket with no expected person, because it writes nothing for the person | A refusal, which stops the live data of each old tab with no message | two-way | delegated | ADR 0045 D2 |
| D5 | rule | One page load belongs to one person. A different person makes the tab load again | To clear each draft, query and queue by hand, which misses the next one | two-way | delegated | ADR 0045 D3 |
| D6 | tech | Send the header from `fetchWorkspaceApi` only | A copy in each file, which is the cause of this fault | two-way | delegated | plan |
| D7 | rule | Refuse a read with a different person by the same line | A read that mixes two accounts on one page | two-way | delegated | plan |
| D8 | rule | Load a refused tab again one time, and then only after the server accepted a call | A load after each refusal, which can go on without an end | two-way | delegated | ADR 0045 D3 |
| D9 | tech | Divide the browser job of CI into two app parts and one website part, with the shards of Playwright | A longer time limit, or a list of files by hand, which can lose a new file | two-way | delegated | plan |

## Domain and effects

```domain
context Surface
agg  TabPerson @ apps/app/src/lib/tab-person.ts: PersonCheck
inv  E98I1 PersonCheck: a write passes only when the tab and the session have the same person
inv  E98I2 PersonCheck: a tab of the person who is signed in is never refused
step checkTabPerson : PersonClaim -> PersonCheck
law  L1 E98I1 each write route gives a refusal for a different and for a missing person   check: prop person-each-write
law  L2 E98I2 each route passes for the same person   check: prop person-same
rung R4
```

## Sessions

### S1 An old tab cannot write, and it loads again as the person who is signed in

State. now
Depends on. None.
Exit.
- `[criterion:PERSON-REFUSE-01]` Given an old tab of member A and a session of member B, when the tab sends a text, then the server stores nothing.
- `[criterion:PERSON-EACH-WRITE-01]` Given each write route, when the person is different or missing, then the server refuses it before the route runs.
- `[criterion:PERSON-RELOAD-01]` Given a refusal, when the tab loads again, then it shows member B, no text of member A and one notice.
- `[criterion:PERSON-SAME-01]` Given one member with two tabs, when both send, then the server stores both texts.
- `[criterion:PERSON-OLD-CLIENT-01]` Given a tab from before the deploy, when it sends, then it shows how to keep the text and reload.
Proof. `bun run check:all && bun run build && bun run test:e2e:ui`
Baseline. `main` after B03 (#93) stores the text of all three send paths under the wrong person.

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Compare the person in the proxy, bind each page load to its person and send the header from one helper | W1 | integrator | apps/app/src/lib/tab-person.ts#checkTabPerson, apps/app/src/proxy.ts, apps/app/src/lib/workspace-fetch.ts, apps/app/src/components/tab-person.tsx, apps/app/src/app/, apps/app/src/components/dialogs/, apps/app/src/components/auth/, apps/app/src/components/chrome/, apps/app/tests/ | D1, D2, D5, D6, D7 | A call from a different person gets 409 and the tab loads again | `bun test ./apps/app/tests` | report |
| 2 | After #94, connect the queue, Retry, the Thread reply and the chat reads | W2 | integrator | apps/app/src/lib/send-message.ts, apps/app/src/components/thread-drawer.tsx, apps/app/src/components/workspace-shell-client.tsx, apps/app/src/components/workspace-chrome.tsx, apps/app/src/components/message-feed.tsx, apps/app/e2e/expected-person.spec.ts | D5, D6 | The browser tests of the ticket pass | `bun run test:e2e:ui` | report |
| 3 | After #88, name the person on the Allow page, and refuse a write with no expected person | W3 | integrator | apps/app/src/proxy.ts, apps/app/src/components/oauth/, apps/app/e2e/ | D3, D4 | Each write route gives 428 with no person | `bun test ./apps/app/tests` | report |
| 4 | Record the ADR, the product documents, the model and the proof | W4 | integrator | docs/, formal/, .astack/, tests/gates.test.ts | D1, D2, D3, D4, D5, D8 | All gates pass | `bun run check:all && bun run test:e2e:ui` | report |
| 5 | Divide the browser job of CI, because the complete suite is as long as its limit | W5 | integrator | .github/workflows/check.yml, tooling/run-web-e2e.ts, tests/e2e-parts.test.ts, docs/runbooks/ | D9 | The app parts are all shards of one division, and no spec file is left out | `bun test ./tests/e2e-parts.test.ts` | report |

## How each step runs

- Browser tests run on ports 3740 and 3741 with an own database on 55820 to 55829, in two parts at most.
- Step 1 does not edit a file of #94. Step 2 starts after its merge, and step 3 after the merge of #88.

## Proof

- `bun run check:all && bun run build && bun run test:e2e:ui` passes on the session branch.

## Premises

- The proxy and the route read the same cookie of one request. Falsified if a request can change its session between them.
- Each write of the web app that needs a session goes through the matcher of the proxy. Falsified by the test that reads the route files.

## Risks

- A tab that was open before the deploy gets 428 for each write until it loads again. D3 gives the text for it.
- In such a tab, the dialogs for Approvals, adapters, held wakes, billing and policies show their own fixed text. The server stores nothing.
- A check of the client of #94 against the new server passed. A Message, a Retry and a Thread reply keep their text and show the advice. The read position gets one call for each new position, and the live data and the sign-out work.
- #97 and #94 change `tests/gates.test.ts` too. This branch updates from `main` before its last step.

## Gates

- exhaust the design space. n/a. No one-way door. D1 and D2 name the rejected shapes.

## Unresolved questions

None.
