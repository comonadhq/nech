---
plan: large-files
tier: standard
status: active
home: repo
tracker: none
delegate: on
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S2]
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

## Domain and effects

```domain
context Platform
agg  AppUpload @ packages/db/src/app-uploads.ts: StartedAppUpload
inv  APU1 AppUpload: one key of a choice has one file and one open address at most
inv  APU2 AppUpload: a closed upload stores nothing
law  L1 APU1 a new start with the same key names the stored file or ends the old address   check: prop app-upload-again
law  L2 APU2 the bytes of a closed upload leave no file   check: prop app-upload-close
rung R4
```

## Sessions

### S1 A slow line holds no place

State. done

### S2 The API starts and closes an upload of the app

State. now
Depends on. S1.
Exit.
- `[criterion:LARGE-START-01]` Given no space, no right or a wrong size, when a person starts an upload, then the refusal comes before the first byte.
- `[criterion:LARGE-AI-01]` Given an AI, when it asks for an address of the app, then the API refuses it.
- `[criterion:LARGE-AGAIN-01]` Given a lost answer, when the app starts again with this key, then no byte goes out again and one file is there.
- `[criterion:LARGE-CLOSE-01]` Given an upload, when the person closes it, then its bytes store nothing.
- `[criterion:LARGE-APART-01]` Given links at their limit of slots, bytes or files, when a person sends a file from the app, then it goes on.
- `[criterion:LARGE-OLD-01]` Given an API of the last release, when it gets the secret of the app, then it finds no address.
Proof. `bun run check:all && bun run build && bun run test:e2e:ui`
Baseline. A person can send 4 MB from the app.

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Keep the kind, the key and the size of an address | W1 | d | packages/supabase/supabase/, packages/db/src/app-uploads.ts, packages/db/tests/ | D4, D5 | `[control:app-upload-again]` and `[control:app-upload-close]` pass | `bun test ./packages/db/tests/app-uploads.test.ts` | report |
| 2 | Open the two doors and take the bytes with their exact size | W2 | d | apps/api/src/, packages/domain/src/, packages/application/src/, packages/runtime/src/ | D4, D5 | `[control:app-upload-door]` and `[control:app-upload-size]` pass | `bun test ./apps/api/tests/app-uploads.test.ts` | report |
| 3 | Record the model and the proof | W3 | integrator | docs/, formal/, .astack/ | D4, D5 | All gates pass | `bun run check:all` | report |

### S3 A person sends 25 MB from the app

State. later
Depends on. S2.
Exit.
- Given a file of 25 MiB, when a person sends it, then the tile shows the percent and the file arrives.
- Given an upload, when the person stops, deletes or signs out, then the bytes stop and no file stays.
- Given a broken line, when the app starts again, then it first asks if the file is there. After the last byte it waits some seconds before.
- Given an answer `404` with no file, or an answer `409`, then the tile says `This upload ended before the file was there. Send the file again.` or `Nech has a different file from this upload. Choose the file again.`
- Given an answer `503` with no free slot, place or disk, then the tile says `Nech takes no more files at this moment. Send the file again in one minute.`
- Given each answer to the bytes, when the tile shows it, then the words do not name a link. A test reads each refusal of the door for this.
- Given an old tab or an older API, when a person sends a small file, then it arrives as before.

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
- A browser shows an early refusal only after its last byte. S3 asks before the first byte. The page of a link keeps this limit.
- S1 starts after the address for one file is on `main`. S3 starts after the times of S1 from the live API.

## Gates

- exhaust the design space. n/a. ADR 0078 compares five rejected ways.

## Unresolved questions

1. Are 300 MiB for one person in one day right, while all Workspaces together have 900 MB? The owner decides before S2. D5 has the answer that the plan uses until then.
