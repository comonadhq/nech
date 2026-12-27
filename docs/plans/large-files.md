---
plan: large-files
tier: standard
status: active
home: repo
tracker: none
delegate: on
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S3]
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
| D6 | rule | Files up to 4 MB, photos and guests stay on the present way | All files on the new way | two-way | delegated | ADR 0078 D6 |
| D7 | rule | The app starts again two times, and an absence of the person does not count | A new start for ever, which takes the data of a phone | two-way | delegated | ADR 0078 D7 |

## Domain and effects

```domain
context Platform
agg  LargeFileOnPage @ apps/app/src/lib/large-upload.ts: LargeUploads
inv  LFP1 LargeFileOnPage: the words at the end are true, and a file that is there goes out one time
inv  LFP2 LargeFileOnPage: an absence of the person costs no try, and the sends have an end
law  L1 LFP1 after a lost answer the app asks for the file before it sends a byte   check: prop large-page-lost-answer
law  L2 LFP2 a line that broke while the page was hidden starts again and does not count   check: prop large-page-away
rung R4
```

## Sessions

### S1 A slow line holds no place

State. done

### S2 The API starts and closes an upload of the app

State. done

### S3 A person sends 25 MB from the message field

State. now
Depends on. S2.
Exit.
- `[criterion:LARGE-PAGE-PERCENT-01]` Given a file of up to 25 MiB, when a person sends it, then the tile shows the percent and the file arrives.
- `[criterion:LARGE-PAGE-STOP-01]` Given an upload, when the person stops, deletes or signs out, then the bytes stop and no file stays.
- `[criterion:LARGE-PAGE-AGAIN-01]` Given a broken line, when the app starts again, then it first asks for the file. Two new starts are the end.
- `[criterion:LARGE-PAGE-AWAY-01]` Given a person who left the page, when they come back, then the upload starts again and this costs no try.
- `[criterion:LARGE-PAGE-WORDS-01]` Given each refusal of the API, when the tile shows it, then its words name the next step and no link.
- `[criterion:LARGE-PAGE-PLACE-01]` Given a picture above 4 MB, when the API cannot remove its place, then it stays in the field with the reason.
- `[criterion:LARGE-PAGE-SECRET-01]` Given an upload, when it runs, then its secret stands only in the memory of the page, and it ends with its person.
Proof. `bun run check:all && bun run build && bun run test:e2e:ui`
Baseline. A person can send 4 MB from the message field.

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Write the rules of a large file as pure functions | W1 | d | apps/app/src/lib/, apps/app/tests/ | D4, D7 | `[control:large-page-lost-answer]` and `[control:large-page-away]` pass | `bun test ./apps/app/tests/large-upload.test.ts` | report |
| 2 | Show the percent and the words, and add the two routes | W2 | d | apps/app/src/components/, apps/app/src/app/api/, apps/app/e2e/ | D4, D7 | `[control:large-page-e2e-send]` passes | `bun run test:e2e:ui` | report |
| 3 | Record the model and the proof | W3 | integrator | docs/, formal/, .astack/ | D4, D7 | All gates pass | `bun run check:all` | report |

### S4 The Library takes 25 MB too

State. later
Depends on. S3.
Exit.
- Given a file of 25 MiB, when a person adds it in the Library, then the page shows the percent and a stop button.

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
