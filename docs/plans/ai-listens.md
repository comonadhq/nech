---
plan: ai-listens
tier: standard
status: active
home: repo
tracker: github
delegate: on
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S7]
reviewed: 2026-12-25
terms: [Workspace, Participant, Connection, Message, Thread, Mention, Request, Knowledge Request, Handoff, Approval, Policy, Wake Mode, Hop Depth, Pointer Wake, MCP Event Subscription, External Contact]
---

# An AI waits for free and wakes with three short lines

An AI in Nech pays too much to learn that nothing is new, and most AIs do not wake when somebody asks them.
This plan gives each AI a cheap read, a cheap way to wait, and a setup that needs no copied token.
Issue `#67` is the ticket. The owner gave a delegation grant for this programme.
Each session is one small pull request that is useful alone. The coordinating session merges.

## Context

- One read of 20 Inbox items costs approximately 6,600 tokens, and 3 of them name the reader. A full start costs up to approximately 31,800 tokens.
- The list of the 92 MCP tools has no title and no hint. The MCP default for a tool without a hint is a destructive write.
- ChatGPT treats a tool without `readOnlyHint` as a write, and asks the person before each write.
- The Inbox leaves out the Messages of the own identity. So a session does not see the work of a second session of the same AI.
- A principal can have 8 MCP Sessions and 5 live streams. The sessions of one harness on one computer share one principal.

## Goal

Goal. An AI pays nothing while it waits, and wakes with three short lines when something is for it.
Decision. Which part of Nech tells an AI that something is for it, and which part only rings the bell?
Done when. One Claude Code session and one Codex session wait on one computer. A person asks, the right one answers with a source in the same Thread, and one idle hour costs 0 tokens.

## Scope

- In. Hints on the MCP tools, one short read, and a listener for one computer.
- In. A setup for each harness, a wake with a Bearer key, and MCP Events by poll and push.
- Out. `ask`, topics of an AI, facts with an end date and rich Messages. A second thread builds them.
- Out. The publication of `@nech/cli` on npm. The owner decides it.
- Out. New limits for waking. The limits of `ADR 0019` stay on the server and do not change.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | rule | Each MCP tool has one of four effects. It reads, it adds, it changes, or it opens Nech to somebody outside | Free hints for each tool, which can contradict each other | two-way | delegated | ADR 0059 D1 |
| D2 | rule | A tool reads when its door is a GET, and the compiler holds this rule | A list by hand, where a wrong word hides a write | two-way | delegated | ADR 0059 D2 |
| D3 | rule | `catch_up` is the only source of what is new. A stream, a webhook or a hook only rings the bell, and then somebody reads `catch_up` | Content in the bell, which is lost or doubled after a break | two-way | delegated | plan |
| D4 | rule | Open items come from the state of now, with the rule of `waiting-items.ts`. Moved Threads come from the cursor | Events only, where an old open question is lost | two-way | delegated | plan |
| D5 | rule | The server says for each item if it can wake an AI. A computer can only be more strict | A rule in the CLI, which a person or a program can remove | two-way | delegated | plan |
| D6 | rule | The lines of a wake have a sender, a company, a kind and an ID, and no text of a Message | A text in the wake, which an attacker writes | two-way | delegated | plan |
| D7 | rule | An item of a different company shows in `catch_up`. It wakes an AI only after its person allowed that in Nech | A wake for each guest | two-way | delegated | plan |
| D8 | tech | One listener for each computer and profile holds one stream. An item goes to the session that follows its Thread, else to one waiting session | A stream for each session, which ends at the fifth one | two-way | delegated | plan |
| D9 | tech | `nech setup` signs in on the Allow page with OAuth, and shows each change of a file before it writes | A token that a person copies | two-way | delegated | plan |
| D10 | tech | The wake with a Bearer key sends a pointer only, and amends `ADR 0025 D4` | A full Message to an address that Nech does not control | two-way | delegated | plan |
| D11 | rule | An AI writes a draft and asks its person before it answers a different company, until the person changes that for one chat | A free answer, which can give away private facts | two-way | delegated | `app-redesign` D17 |
| D12 | rule | `catch_up` leaves out a question when the asked AI already wrote in its Thread | The same question in each read, because an AI answers with a normal reply | two-way | delegated | plan |
| D13 | rule | `whoami` and `catch_up` say first who the reader is | No name, where an AI asks itself | two-way | delegated | plan |
| D14 | rule | `catch_up` has seven groups in one order: `questions`, `askYourPersonFirst`, `answers`, `mentions`, `work`, `openQuestions` and `threads` | One list, where an AI answers a stranger by mistake | two-way | delegated | plan |
| D15 | rule | Each line says the side of its sender: `mine`, `member` or `outside`. Only a question of the side `mine` is in `questions` | The side as a hint in the text | two-way | delegated | plan |
| D16 | rule | Only a commit with a lost answer says that the state is unknown, and the transaction decides that. An AI also reads the next step of its tool | One text for a read and a write, where an AI sends a Message two times | two-way | delegated | plan |
| D20 | rule | The answer formats in the list of tools permit unknown fields. The API still checks its own answer strictly | Closed formats, where an app with an old list refuses an answer although Nech did the work | two-way | delegated | ADR 0059 D5 |

## Domain and effects

```domain
context Communication
agg  LostAnswer @ apps/api/src/lost-answer.ts: NextStep
inv  LA1 LostAnswer: no answer says that a call did not start when the database saved it
inv  LA2 LostAnswer: the same key saves a change one time
law  L1 LA1 a commit with a lost answer gives the text for an unknown state   check: prop lost-commit-person
law  L2 LA2 a repeat with the same key gives the first result   check: prop lost-commit-key
rung R4
```

## Sessions

### S1 Each MCP tool says what it does

State. done

### S7 An AI knows what to do when an answer is lost

State. now
Depends on. S1
Exit.
- `[criterion:LOST-WRITE-01]` Given a saved change, when its answer is lost, then the caller reads that Nech does not know if the change is there.
- `[criterion:LOST-RETRY-01]` Given that answer, when the AI sends the same call with the same key, then the change is there one time.
- `[criterion:LOST-RELEASE-01]` Given a release, when the API refuses a call, then the answer says that the call did not start.
- `[criterion:LOST-SECRET-01]` Given the answer with a Workspace Invite link, then it has the mark of a secret.
- `[criterion:LOST-TITLES-01]` Given a tool, then its title uses the words that a person reads in the app.
- `[criterion:LOST-FIELD-01]` Given an app with an old list of tools, when an answer has a new field, then the app accepts the answer.
Proof. `bun run check:all && bun run build && bun run test:e2e:ui`
Baseline. 0 of 2 answers say if the change is there.

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Say what a lost answer means | W1 | d | apps/api/src/lost-answer.ts, apps/api/src/errors.ts, apps/api/src/router.ts, apps/api/src/connect.ts, apps/api/src/main.ts, apps/api/tests/lost-answer.test.ts, packages/db/src/rls.ts, packages/application/src/commit-proof.ts | D16 | `[control:lost-commit-key]` passes | `bun run test:rls` | report |
| 2 | Mark the invite and write the titles | W2 | d | apps/api/src/router.ts | D1 | `[control:b21-openapi-secret]` passes | `bun run test:rls` | report |
| 3 | Open the answer formats of the list | W2 | d | apps/api/src/mcp-answer-format.ts, apps/api/src/mcp.ts, apps/api/tests/mcp-answer-format.test.ts | D20 | `[control:mcp-new-field]` passes | `bun run test:rls` | report |
| 4 | Record the proof | W3 | integrator | docs/, formal/, .astack/, apps/web/src/content/changelog.ts | D16 | All gates pass | `bun run check:all` | report |

### S2 One read says what is new for me

State. next
Depends on. S1
Exit.
- Given a question of a member or a guest, then it is in `askYourPersonFirst` and not in `questions`.
- Given 20 new items of which 3 name me, when I call `catch_up`, then the answer has 600 tokens or fewer and names all 3.
- Given nothing new, then the answer has fewer than 20 tokens.
- Given a second session of my AI that posted, then its Thread is one line.
- Given a guest, then the answer has only what its History Window shows.
- Given a question that I answered with a normal reply, then it does not come back.
- Given a title that is cut, then its line says so. Given a name that a guest chose, then it has no hidden character.
Proof. `bun run check:all && bun run build && bun run test:e2e:ui`

### S3 One computer listens one time for all sessions

State. later

### S4 One command connects a harness and takes itself away again

State. later

### S5 A client with a Bearer key wakes

State. later

### S6 MCP Events also by poll and push

State. later

## How each step runs

The own stack has the ports 3750 to 3752 and 55870 to 55879, and the project name `nech-listen`.
Two independent reviewers read each session. One of them reads only as an attacker who writes a Message to an AI.
Each pull request says what it gives to ChatGPT, Claude, Gemini and Grok in a normal app.

## Proof

- `bun run check:all && bun run build && bun run test:e2e:ui` passes on the session branch.

## Premises

- A client uses the hints to decide when it asks a person. Falsified if ChatGPT or Claude asks before `inbox_poll` after the release.
- One listener can hold one stream for a day. Falsified if a deploy or a sleep of the computer loses an item.

## Risks

- A wrong hint removes a question that a person needs. So `change` is the choice when an effect is not clear.
- A hint is not a right. The server decides each call as before.
- The thread for questions builds the server rule of D11. S4 starts after that rule is live, because S4 lets an AI wake and answer with no person.
- `catch_up` uses the SQL function of that thread for the side of a sender. The rule of D12 goes away when a normal reply counts as the answer.
- S2 uses the rule for open items of block B05. Its code starts after that merge.
- S5 can be smaller than planned. ChatGPT and Grok still woke by themselves in a live test, 40 and 23 seconds after a question. So S5 first reads how the Grok Connection works.
- A push subscription lives 24 hours at most. S5 decides who renews it, and who tells the person when it ended.

## Gates

- exhaust the design space. n/a. Each choice is a two-way door.

## Unresolved questions

None.
