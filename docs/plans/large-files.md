---
plan: large-files
tier: standard
status: active
home: repo
tracker: none
delegate: on
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S1]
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
agg  FileReceiver @ apps/api/src/file-receiver.ts: FileReceiver
inv  FLR1 FileReceiver: a line that sends holds a slot and no place
inv  FLR2 FileReceiver: each call gives its slot and its file back, however it ends
inv  FLR3 FileReceiver: no byte arrives after the moment when the database refuses it
law  L1 FLR1 ten slow senders and one small file work at the same time   check: prop file-receiver-slow
law  L2 FLR2 an answer, a refusal, a broken line and a stop free the slot and the disk   check: prop file-receiver-end
law  L3 FLR3 the receiving stops when the late time of the address is over   check: prop file-receiver-late
rung R4
```

## Sessions

### S1 A slow line holds no place

State. now
Depends on. None.
Exit.
- `[criterion:LARGE-SLOW-01]` Given ten slow senders with links, when somebody uploads a small file, then it gets its place at once.
- `[criterion:LARGE-FLOW-01]` Given a slow disk, when the API reads or writes a file there, then other calls get their answer meanwhile.
- `[criterion:LARGE-END-01]` Given a sender, when the line ends, then the slot is free, the disk has no byte and no child process had the file.
- `[criterion:LARGE-LATE-01]` Given an address near its end, when its late time is over, then the receiving stops and the answer says why.
- `[criterion:LARGE-SAME-01]` Given a file through a link, when it arrives, then its type, bytes, rights and tries are as before.
- `[criterion:LARGE-TIMES-01]` Given a file of a member or their AI, when Nech stores it, then the answer names the time of each part.
Proof. `bun run check:all && bun run build && bun run test:e2e:ui`
Baseline. 25 MiB at 2 Mbit each second hold a place for 109 seconds, and one Workspace has one such place on each machine.

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Receive the bytes into a file with no name | W1 | d | apps/api/src/file-receiver.ts, apps/api/tests/file-receiver.test.ts | D1, D2 | `[control:file-receiver-end]` passes | `bun test ./apps/api/tests/file-receiver.test.ts` | report |
| 2 | Use the receiver in the door of the address, and take its class out of the places | W2 | d | apps/api/src/upload-address.ts, apps/api/src/file-places.ts | D1, D2 | `[control:file-receiver-slow]` and `[control:file-receiver-late]` pass | `bun test ./apps/api/tests` | report |
| 3 | Measure each part of the work, and name the times in the answer | W3 | d | packages/domain/src/artefacts.ts, packages/application/src/artefacts.ts, apps/api/src/upload-address.ts | D3 | `[control:file-receiver-times]` passes | `bun test ./apps/api/tests/file-receiver.test.ts` | report |
| 4 | Say the new times on the page and in the documents | W3 | d | apps/app/src/lib/upload-address.ts, apps/web/src/content/artefacts.ts, docs/ | D2 | `[control:upload-address-page]` passes | `bun test ./apps/app/tests/upload-address.test.tsx` | report |
| 5 | Record the model and the proof | W4 | integrator | formal/, .astack/ | D1, D2 | All gates pass | `bun run check:all` | report |

### S2 A person sends 25 MB from the app

State. later
Depends on. S1.
Exit.
- `[criterion:LARGE-SEND-01]` Given a file of 25 MiB, when a person sends it, then the tile shows the percent and the file arrives.
- `[criterion:LARGE-REFUSE-01]` Given no space or no right, when the person presses Send, then the refusal comes before the first byte.
- `[criterion:LARGE-AGAIN-01]` Given a lost answer, when the app tries again, then no byte goes out two times and one file is there.
- `[criterion:LARGE-STOP-01]` Given an upload, when the person stops, deletes or signs out, then the bytes stop and no file stays.
- `[criterion:LARGE-KIND-01]` Given an AI, when it asks for an address of the app, then the API refuses it.
- `[criterion:LARGE-OLD-01]` Given an old tab or an older API, when a person sends a small file, then it arrives as before.

## Proof

- `bun run check:all && bun run build && bun run test:e2e:ui` passes on each session branch.

## Premises

- The temporary folder of a machine is a real disk of 8 GB at most, with 16 MiB each second. Falsified if somebody mounts a different one there.
- Bun slows a sender down when the program reads slowly. Falsified by step 1 when the memory grows with a slow disk.
- The storage and the transaction need less than 5 seconds for 25 MiB. Falsified by the times of S1. A container gave 1.6 seconds for the rest.
- The host does not end a call that is silent for 95 seconds. Its documentation names 300 seconds, and only between two requests. Falsified by the times of S1.

## Risks

- A phone with a dark screen can stop its upload. Ticket 213 has the test with a real iPhone.
- One member can still fill the space of all with small files.
- S1 starts after the address for one file is on `main`. S2 starts after the times of S1 from the live API.

## Gates

- exhaust the design space. n/a. ADR 0078 compares five rejected ways.

## Unresolved questions

1. Are 300 MiB for one person in one day right, while all Workspaces together have 900 MB? The owner decides before S2. D5 has the answer that the plan uses until then.
