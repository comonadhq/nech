---
plan: guest-files
tier: standard
status: active
home: repo
tracker: none
delegate: on
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S1]
reviewed: 2026-12-26
terms: [Workspace, Participant, Conversation, Message, Artefact, Approval, Handoff, Request, External Contact, History Window, Pending Answer]
---

# A guest reads a version of an AI with its message

An AI makes an offer as a PDF and wants to send it to a customer. The Message waits for the person of the AI.
The customer is a guest in the chat. The PDF belongs to the Message, so the customer reads it when the person says yes.
This plan is the next part of `files-and-mockups`. The owner gave a delegation grant for this programme.

## Goal

Goal. A guest reads each version of an AI together with the Message, the answer, the Handoff or the Request that has it.
Decision. What does a guest read when a file has versions of a person and of an AI?
Done when. A guest with each kind of History Window opens the version after the yes and gets a refusal before it.

## Scope

- In. The list, the detail, the download, the picture and the text of a file, for a guest.
- In. The page of the guest, which reads its files again with each Message.
- Out. The files of a held text for the person who decides. The plan `held-files` has them.
- Out. The file of a Request, and the files that a colleague lists. `ADR 0076` names both limits.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | rule | The uploader of each version decides, and a version of an AI needs something that the guest reads | The uploader of the complete file, because an AI can add a version to a file of a person | one-way | delegated | ADR 0076 D1 |
| D2 | rule | The History Window comes first | A source of an answer opens a file outside the History Window | two-way | delegated | ADR 0076 D2 |
| D3 | rule | The guest gets the newest version that they can read | A refusal while a newer version waits | two-way | delegated | ADR 0076 D3 |
| D4 | rule | The Message of an Approval stays, and it opens no file | The Approval goes away with its file | two-way | delegated | ADR 0076 D5 |
| D6 | rule | A guest sends, passes on, cites and names only a version that they can open | A check of the complete file at these doors | two-way | delegated | ADR 0076 D6 |
| D7 | rule | Nothing tells a guest that a version waits | The time and the number of the hidden version in the answers | two-way | delegated | ADR 0076 D7 |
| D5 | tech | One function gives the versions of a guest for a full statement | A check for each row, which took more than 4 seconds for 1,000 files | two-way | delegated | ADR 0076 D8 |

## Domain and effects

```domain
context Communication
agg  FilesOfGuest @ packages/db/src/artefacts.ts: ArtefactListItemRecord
inv  GFI1 FilesOfGuest: a guest reads a version of an AI only with a text that the guest reads
inv  GFI2 FilesOfGuest: a guest reads no file outside the History Window
inv  GFI3 FilesOfGuest: a version of a person stays as it is
law  L1 GFI1 a version shows with its message, for each kind of history   check: prop guest-file-versions
law  L2 GFI1 a refused or deleted message shows no version   check: prop guest-file-refused
law  L3 GFI2 no message, handoff, answer or task outside the history shows a version   check: prop guest-file-outside
law  L6 GFI1 a guest cannot send, pass on, cite or name a hidden version   check: prop guest-file-hidden
law  L4 GFI1 the own words of a guest open no version   check: prop guest-file-own-words
law  L7 GFI1 the title comes with the first version   check: prop guest-file-title
law  L8 GFI1 nothing tells a guest that a version waits   check: prop guest-file-quiet
law  L5 GFI3 the uploader of each version counts   check: prop guest-file-maker
rung R4
```

## Sessions

### S1 A guest reads the versions that their messages have

State. now
Depends on. None.
Exit.
- `[criterion:GUEST-FILES-01]` Given a held Message with a file of an AI, when the person says yes, then the guest can open the file.
- `[criterion:GUEST-FILES-02]` Given a newer version that waits, when the guest opens the file, then they get the newest version that they can read.
- `[criterion:GUEST-FILES-03]` Given a Handoff or an answer with a file in the history of the guest, when the guest reads it, then its version opens.
- `[criterion:GUEST-FILES-04]` Given the open page of a guest, when a Message with a file arrives, then the list of files has this file.
Proof. `bun run check:all && bun run build && bun run test:e2e:ui`
Baseline. The list of a guest with 1,000 files takes 3 to 11 seconds, and the page reads it 0 times when a Message arrives.

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Write the function, the two policies and the download with their tests | W1 | d | packages/supabase/supabase/migrations/20270118000300_guest_file_versions.sql, packages/db/tests/guest-file-versions.test.ts | D1, D2, D4, D5 | `[control:guest-file-versions]` passes | `bun test ./packages/db/tests/guest-file-versions.test.ts` | report |
| 2 | Show the newest version that the reader can read | W1 | d | packages/db/src/artefacts.ts | D3 | `[control:guest-file-maker]` passes | `bun test ./packages/db/tests/guest-file-versions.test.ts` | report |
| 3 | Read the files again on the page of the guest | W2 | d | apps/app/src/components/guest/use-guest-session.ts, apps/app/src/lib/guest-session-model.ts | D1 | `[control:guest-page-files]` passes | `bun test ./apps/app/tests/guest-files-refresh.test.ts` | report |
| 4 | Record the model, the documents and the proof | W3 | integrator | docs/, formal/, .astack/ | D1 | All gates pass | `bun run check:all` | report |

## Proof

- `bun run check:all && bun run build && bun run test:e2e:ui` passes on the session branch.

## Premises

- Each way that shows a version to a guest is in `private.files_of_guest`. Falsified if a new kind of Message carries a version, and the guest then does not see it.
- A member never runs the function. Falsified if the plan of a member list has a call of `private.files_of_guest`.

## Risks

- A file of an AI with no Message is not in the list of a guest. A member shows it when they send it in a Message.
- A new way that shows a version needs a row in the function and in `ADR 0076 D1`. Without it, the file stays closed.

## Gates

- exhaust the design space. n/a. ADR 0076 compares five rejected ways already.

## Unresolved questions

None.
