---
plan: message-files
tier: standard
status: active
home: repo
tracker: none
delegate: on
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S1]
reviewed: 2026-12-26
terms: [Workspace, Participant, Conversation, Message, Artefact, Approval, Handoff, Request, External Contact, Pending Answer]
---

# Files follow their message

A person takes a photo of a damaged parcel and sends it. Nech asks for a text first.
Later the person deletes the Message, because the photo shows a private address. The photo stays in the Library for each member.
This plan is the next part of `files-and-mockups`. The owner gave a delegation grant for this programme.

## Goal

Goal. A photo goes out without a text, and it goes away with its Message when the person wants it.
Decision. When can Nech close a file that somebody can still need?
Done when. In a browser, a photo with no text arrives, and "Delete the file too" closes it for the other reader.

## Scope

- In. A Message with only files, from a person and from an AI, also when it waits for the person of the AI.
- In. The files of a Message that somebody deletes, in the app and for an AI.
- In. The words for a Message without text in the lists of the app.
- Out. The files of a Message that somebody deleted before this change. Nech has no link between them any more.
- Out. The name of the file in a notice by e-mail or Telegram.
- Out. An edit that removes the text of a Message.
- Out. A file option of the command line.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | tech | A Message has a text or a file, and an edit needs a text | An empty list of blocks in the storage, which breaks an open old tab | two-way | delegated | ADR 0070 D1 |
| D2 | rule | A file goes only when the caller uploaded it and nothing else uses it | Each file of the Message, which breaks an Approval or a fact | one-way | delegated | ADR 0070 D4 |
| D3 | tech | The database closes the files in the transaction of the deletion, and the check runs after the lock | Two calls of the app, which leave a half result | two-way | delegated | ADR 0070 D3, D5 |
| D4 | rule | A call with no word about files keeps them, and the answer names each file | The files of an AI go away without a word | two-way | delegated | ADR 0070 D6 |
| D5 | rule | The app asks, and "Delete the files too" is the first choice | A deletion of files that the person did not read about | two-way | delegated | ADR 0070 D6, D7 |

## Domain and effects

```domain
context Communication
agg  FilesOfMessage @ packages/domain/src/messaging.ts: DeletedFileSnapshot
inv  MFI1 FilesOfMessage: a file that something uses stays open
inv  MFI2 FilesOfMessage: a file closes only when the caller asked for it and uploaded it
inv  MFI3 FilesOfMessage: a message has a text or a file
law  L1 MFI1 a use that comes first keeps the file, and a use that comes second is refused   check: prop message-file-use-first
law  L2 MFI1 two deletions at the same time close the file one time   check: prop message-file-two-deletions
law  L3 MFI2 a call with no word about files keeps them   check: prop message-file-goes
law  L4 MFI3 a message with no text and no file is refused   check: prop message-files-only
rung R4
```

## Sessions

### S1 A file goes out without a text and goes away with its message

State. now
Depends on. None.
Exit.
- `[criterion:MESSAGE-FILES-01]` Given one photo and no text, when the person presses Send, then the other reader sees the photo.
- `[criterion:MESSAGE-FILES-02]` Given an own photo that nothing else uses, when the person selects "Delete the file too", then nobody can open it any more.
- `[criterion:MESSAGE-FILES-03]` Given a file that something else uses, when the person deletes the Message, then the file stays and the app says why.
- `[criterion:MESSAGE-FILES-04]` Given a call with no word about files, when it deletes the Message, then the files stay and the answer names them.
- `[criterion:MESSAGE-FILES-05]` Given the app and the command line of the last release, when a Message has only a file, then both show it.
Proof. `bun run check:all && bun run build && bun run test:e2e:ui`
Baseline. Nech refuses each Message without a text, and 0 files go with a deleted Message.

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Write the database part with its tests in two sessions | W1 | d | packages/supabase/supabase/migrations/20270117000300_message_files.sql, packages/db/tests/message-files.test.ts | D2, D3 | `[control:message-file-use-first]` passes | `bun test ./packages/db/tests/message-files.test.ts` | report |
| 2 | Give the API the new input, the answer and the read before a deletion | W2 | d | packages/domain/src/messaging.ts, packages/db/src/messaging.ts, apps/api/src/router.ts | D1, D4 | The parity check passes | `bun run parity:doors` | report |
| 3 | Send files without a text in the app | W3 | d | apps/app/src/lib/pending-send.ts, apps/app/src/components/shell/ | D1 | The browser test passes | `bun run test:e2e:ui` | report |
| 4 | Ask about the files before a deletion | W3 | d | apps/app/src/components/files/, apps/app/e2e/delete-files.spec.ts | D5 | The browser test passes | `bun run test:e2e:ui` | report |
| 5 | Record the model, the documents and the proof | W4 | integrator | docs/, formal/, .astack/ | D1 | All gates pass | `bun run check:all` | report |

## Proof

- `bun run check:all && bun run build && bun run test:e2e:ui` passes on the session branch.

## Premises

- A new Approval locks the row of its Conversation or its file. Falsified if a change of the Approvals removes both locks, and `[control:message-file-use-first]` then fails.
- Each use of a file locks the file before it writes. Falsified if a new use has no lock, and the list of uses in `private.find_file_fates` then misses it.

## Risks

- A new kind of use that the list does not know lets a deletion close a file in use. The ADR names the list, and a new use must add a row.
- After a rollback of the API, Nech refuses a new Message with only files after its upload. The app then offers "Retry" and "Delete".

## Gates

- exhaust the design space. n/a. ADR 0070 compares five rejected ways already.

## Unresolved questions

None.
