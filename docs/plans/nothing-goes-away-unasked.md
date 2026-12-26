---
plan: nothing-goes-away-unasked
tier: standard
status: active
home: repo
tracker: none
delegate: on
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S1]
reviewed: 2026-12-26
terms: [Workspace, Conversation, Channel, Message, Thread, Artefact]
---

# No text and no file goes away before the person knows it

Seven places of the app removed a text or a file, or said something false about it.
Readers found them after the change of the tabs on a phone.
The owner gave a delegation grant for this programme.

## Goal

Goal. The app asks before it removes a text or a file, and it says only what it knows.
Decision. What does a person read before and after such a removal?
Done when. Each of these places has a test that failed before the change.

## Scope

- In. The files of a Message after a sign-out with no answer, and a publish whose answer got lost.
- In. The question before a sign-out, also on the list of Workspaces.
- In. A press on "Send" before the scripts of the page are ready.
- In. The words for an export that is not complete, and the question before "Redact".
- Out. A session that ended in a different tab still deletes the typed texts (`ADR 0043` D8). The owner decides this.
- Out. The number and the size of the files that an export left out. This needs the server, and issue 231 has it.
- Out. A Message with a new file that somebody else took back. Issue 235 has it.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | tech | A file changes its state only with the answer of the server | A guess after each sign-out, because it stored files two times | two-way | delegated | ADR 0061 D7 |
| D2 | rule | "Redact" opens a question that says what goes and what stays | A second press on the same button, because it says nothing | two-way | delegated | ADR 0023 D1 |
| D3 | rule | After a lost answer, the app says that it does not know | "Nothing changed", because the server can have removed the text | two-way | delegated | ADR 0023 D1 |
| D4 | rule | The page holds a press that no code took | A second try by the page itself, because the person can change the text or the page before that | two-way | delegated | ADR 0043 D8 |

## Domain and effects

```domain
context Surface
agg  FileProgress @ apps/app/src/lib/file-sending.ts: FileProgress
inv  NGA1 FileProgress: a file of an unsent Message stands in the Conversation one time at most
inv  NGA2 FileProgress: no Message goes out with a file that went back
law  L1 NGA1 Retry stores a file again only when the server took it back   check: prop chat-files-sign-out-stay
law  L2 NGA2 Retry of stored files looks at them before the Message goes out   check: prop chat-files-retry-offline
rung R4
```

## Sessions

### S1 Ask first, and say only what is known

State. now
Depends on. None.
Exit.
- `[criterion:ASK-FIRST-01]` Given a sign-out with no answer, when the person stays, then each file has the state that the server gave.
- `[criterion:ASK-FIRST-02]` Given a published text on the page, when the answer gets lost, then the page says nothing false.
- `[criterion:ASK-FIRST-03]` Given a typed Message, when the person signs out from a Workspace or from the list, then a question names it.
- `[criterion:ASK-FIRST-04]` Given an export without some files, when the owner looks at it or deletes the Workspace, then the page says so.
- `[criterion:ASK-FIRST-05]` Given a press on a reason, when nobody answers the question, then no text goes away.
- `[criterion:ASK-FIRST-06]` Given a removal with no answer, when the text is gone, then the question closes by itself.
- `[criterion:ASK-FIRST-07]` Given a press before the scripts are ready, when the page is live, then the text stands in its field and nothing went out.
Proof. `bun run check:all && bun run build && bun run test:e2e:ui`
Baseline. The tests of these places fail in 33 cases before the change.

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | The files after a sign-out | W1 | d | apps/app/src/lib/file-sending.ts, apps/app/src/lib/chat-memory.ts | D1 | `[control:chat-files-sign-out-stay]` passes | `bun test ./apps/app/tests/file-sending.test.ts` | report |
| 2 | The publish and the two sign-outs | W1 | d | apps/app/src/components/conversations/, apps/app/src/components/chrome/, apps/app/src/components/auth/ | D1 | `[control:publish-shown-version]` passes | `bun test ./apps/app/tests/publish-instructions.test.tsx` | report |
| 3 | The export and the question before "Redact" | W1 | d | apps/app/src/components/activity/, apps/app/src/components/feed/, apps/app/src/lib/message-redaction.ts | D2, D3 | `[control:redact-double-press]` passes | `bun run test:e2e:ui` | report |
| 4 | Record the model, the decisions and the proof | W2 | integrator | docs/, formal/, .astack/ | D1, D2, D3 | All gates pass | `bun run check:all` | report |

## Proof

- `bun run check:all && bun run build && bun run test:e2e:ui` passes on the session branch.

## Premises

- A second removal of the same file answers "yes" and changes nothing. Falsified if the API gives an error for a file that went back already.
- A second "Redact" for the same Message changes nothing. Falsified if it writes a second Audit Event.

## Risks

- When a removal arrived and only its answer got lost, the person presses Retry two times. The first Retry says that somebody took the file back.

## Gates

- exhaust the design space. n/a. Each place has one small change with a way back, and no server part.

## Unresolved questions

None.
