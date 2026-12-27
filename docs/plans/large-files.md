---
plan: large-files
tier: standard
status: active
home: repo
tracker: none
delegate: on
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S5]
reviewed: 2026-12-26
terms: [Workspace, Participant, Conversation, Message, Artefact, External Contact]
---

# The app takes a file of 25 MB and shows the progress

A person sends a film of 18 MB from a phone. Today the app says that the limit is 4 MB.
The file goes directly to the API now, and the tile shows how much of it is there.
This plan is a part of the session S7 of `files-and-mockups`. The owner gave a delegation grant for this programme.

## Goal

Goal. A person sends a file of up to 25 MiB from a chat, sees the progress, and stops nobody else.
Decision. Who holds the bytes of a slow line until the last one is there?
Done when. Ten people on slow lines send 25 MiB each at the same moment, and each file arrives.

## Scope

- In. The receiver of the API, first for the links of an AI and then for the app.
- In. The start and the end of an upload of the app, with their limits.
- In. The chat field, the Thread, the Library and the public texts.
- Out. The page of a guest. It stays at 4 MB, and the doors are ready for it.
- Out. An upload that continues after a broken line.
- Out. REST with a personal token, and the CLI.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | tech | The bytes go into a temporary file with no name, and the work starts after the last byte | A place from the first byte, which a slow phone holds for minutes | two-way | delegated | ADR 0078 D1 |
| D2 | rule | The receiving has 16 slots and 600 seconds, and it ends with the late time of the address | One limit for all, which lets a link stop the people | two-way | delegated | ADR 0078 D2 |
| D3 | tech | The answer to an upload names the time of each part, in the header `Server-Timing` | A line in the log or a metric alone, which needs access to the machine | two-way | delegated | ADR 0078 D3 |
| D4 | tech | The app server asks for the address, and the browser sends the bytes | Parts, or a closed room in the storage, which both keep a raw photo | two-way | delegated | ADR 0078 D4 |
| D5 | rule | One person sends 300 MiB in one day | No limit for the new way | two-way | delegated | ADR 0078 D5 |
| D6 | rule | Files up to 4 MB, photos of a chat and guests stay on the present way | All files on the new way | two-way | delegated | ADR 0078 D6 |
| D7 | rule | The app starts again two times, and an absence of the person does not count | A new start for ever, which takes the data of a phone | two-way | delegated | ADR 0078 D7 |
| D8 | rule | The Library keeps the original of a photo, has no chat in advance, and sends the same again when nobody knows the end | A form that stays open after an unknown end, which needs a rule for each changed chat or text | two-way | delegated | ADR 0078 D8 |
| D9 | rule | A person who is not in the chat hears that, and nothing about a file | A close that says that no file is there, which can be false | two-way | delegated | ADR 0078 D5 |

## Domain and effects

```domain
context Platform
agg  FileSending @ apps/app/src/lib/file-sending.ts: FileSending
inv  LOST1 FileSending: a file that can be in the chat has a word when its person loses it
law  L1 LOST1 a doubt of one try stays until an answer names the file, or until no file of this upload can come   check: prop chat-files-doubt-of-a-try
rung R4
```

## Sessions

### S1 A slow line holds no place

State. done

### S2 The API starts and closes an upload of the app

State. done

### S3 A person sends 25 MB from the message field

State. done

### S4 The Library takes 25 MB too

State. done

### S5 A file with a lost answer stays with a word

State. now
Depends on. S4.
Exit.
- `[criterion:LOST-FILE-NOTE-01]` Given a file whose last bytes left, when the person loses the chat, then one note names the file and the chat. Delete gives the same note.
- `[criterion:LOST-FILE-CLOSE-01]` Given a person who is not in the chat, when they close an upload, then the answer says nothing about a file.
- `[criterion:LOST-FILE-END-01]` Given a small file, when nobody knows its end, then Delete takes it back or gives the note. A file that a busy API refused gets no note.
Proof. `bun run check:all && bun run build && bun run test:e2e:ui`
Baseline. The close gives a person who left the chat the answer of an empty chat, and the app reads it as "no file". A small file with an unknown end looks like a busy API.

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Tell an unknown end from a refusal at the doors, and say who is a member | W1 | l | apps/api/, packages/ | D9 | `[control:app-upload-close-former]` and `[control:lost-upload-ended]` pass | `bun run test:rls` | report |
| 2 | Keep the doubt of each try, and name the file | W1 | l | apps/app/src/lib/, apps/app/tests/ | D9 | `[control:lost-file-then-chat]` and `[control:lost-file-taken-back]` pass | `bun test ./apps/app/tests/lost-file.test.ts` | report |
| 3 | Record the model and the proof | W2 | integrator | docs/, formal/, .astack/ | D9 | All gates pass | `bun run check:all` | report |

## Proof

- `bun run check:all && bun run build && bun run test:e2e:ui` passes on each session branch.

## Premises

- The temporary folder of a machine is a real disk of 8 GB at most, with 16 MiB each second. Falsified if somebody mounts a different one there.
- Bun slows a sender down when the program reads slowly. Falsified by step 1 when the memory grows with a slow disk.
- The storage and the transaction need less than 5 seconds for 25 MiB. The live API gave 1.1 seconds for one file. Falsified when several files at the same moment need more.
- The host does not end a call that is silent for 95 seconds. Its documentation names 300 seconds, and only between two requests. Falsified by the times of S1.

## Risks

- A phone with a dark screen can stop its upload. Ticket 213 has the test with a real iPhone.
- One member can still fill the space of all with small files.
- A browser shows an early refusal only after its last byte. The app asks before the first byte. The page of a link keeps this limit.
- Nobody measured several files at the same moment in the live API. A container took 16 of them with 399 MiB of memory.

## Gates

- exhaust the design space. n/a. ADR 0078 compares five rejected ways.

## Unresolved questions

1. Are 300 MiB for one person in one day right, while all Workspaces together have 900 MB? The owner decides before S2. D5 has the answer that the plan uses until then.
