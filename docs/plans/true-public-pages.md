---
plan: true-public-pages
tier: standard
status: active
home: repo
tracker: none
delegate: on
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S1]
reviewed: 2026-12-26
terms: [Workspace, Participant, Agent Owner, External Contact, Pending Answer, Public Page]
---

# The public pages promise only what Nech does

Pull request #210 added six pages and new words on the home page. Two readers compared each sentence with the code after the merge, and a third one checked their points.
Nineteen points were real. The most important one said that a person approves what their AI sends.

## Goal

Goal. A reader of `nech.ai` knows which text of an AI waits for a yes, and which one goes out at once.
Decision. Which sentences do the public pages use for the yes of a person?
Done when. No public page promises a yes for each text of an AI, and a test finds each old promise.

## Scope

- In. The words about a yes, about who can read, about Work, about facts and about the end of an access.
- In. A test that reads all public pages and `llms.txt`.
- Out. The design of the home page and its new section. The owner decides about them.
- Out. The claims about other companies. #210 changed none of them.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | rule | A page names what waits: an answer to a question, and a message to a guest | "You approve what your AI sends", because a normal message goes out at once | two-way | evidence | ADR 0065 |
| D2 | rule | A page says that Work and Needs you show what the reader can see | "Every request" and "each item that waits", because other chats and waiting guests are not there | two-way | evidence | ADR 0072 |
| D3 | tech | One test reads each public page and refuses the five old promises | A review by hand after each change of a page | two-way | delegated | plan |

## Domain and effects

```domain
context Platform
agg  PublicPage @ apps/web/src/content/public-document.ts: PublicDocument
inv  TPP1 PublicPage: a page on main promises a yes only for a text that waits
law  L1 TPP1 no public page and no index file has one of the five old promises   check: prop public-yes-claims
rung R4
```

## Sessions

### S1 True sentences and one test

State. now
Ticket. none
Depends on. None.
Exit.
- `[criterion:TRUE-PAGES-01]` Given a public page, when a reader looks for the yes of a person, then the page names only texts that wait.
- `[criterion:TRUE-PAGES-02]` Given the home page, when it loads, then its first words and its description promise no yes for each text.
Proof. `bun run check`

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Write the test that finds the old promises | W1 | d | apps/web/tests/yes-claims.test.ts | D3 | `[control:public-yes-claims]` is red on the old pages | `bun test ./apps/web/tests/yes-claims.test.ts` | report |
| 2 | Correct the sentences | W2 | d | apps/web/src/, apps/web/tests/ | D1, D2 | All website tests pass | `bun test ./apps/web/tests` | report |
| 3 | Record the model and the proof | W3 | integrator | docs/plans/true-public-pages.md, formal/, .astack/ | D3 | All gates pass | `bun run check` | report |

## How each step runs

- Two readers read the code for each sentence, and one checker tries to refute each point.
- The test runs one time against the old pages, and it must be red there.

## Proof

- `bun run check` passes on the session branch.
- The test finds 19 old promises on the pages of #210, and none on the branch.

## Premises

- The rules of `ADR 0062`, `ADR 0065` and `ADR 0071` are live. Falsified if a different kind of message starts to wait for a yes.

## Risks

- The test finds words and not sense. A new sentence with other words can still promise too much, so a new page needs a reader who knows the code.

## Gates

- exhaust the design space. n/a. Each choice is a two-way door.

## Unresolved questions

None.
