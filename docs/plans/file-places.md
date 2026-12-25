---
plan: file-places
tier: standard
status: active
home: repo
tracker: none
delegate: on
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S1]
reviewed: 2026-12-25
terms: [Workspace, Participant, Artefact]
---

# The API works on a fixed number of files at the same time

A file goes through the API when somebody uploads it, downloads it or reads its text.
A download and a read send the file in small parts. An upload needs the complete file, so it gets a place and its turn.

## Goal

Goal. Each Workspace can move its files, also when a different one moves many.
Decision. Which calls need the complete file, and how many of them can the API hold at the same time?
Done when. Sixty downloads at the same moment get their file, and sixty uploads get an answer or a clear word to try again.

## Scope

- In. Both downloads and the read of a file as text go out in parts.
- In. The upload and each JSON request with a large body take a place.
- Out. The worker. It runs in a process of its own and takes its files one after the other.
- Out. The export of a Workspace. It goes through the API as a stream.
- Out. The export of a Handoff. The worker makes it.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | rule | The API has 3 places for complete files. One Workspace has 2 and one caller has 1 | A limit for each minute, which does not see calls of the same moment | two-way | delegated | plan |
| D2 | rule | A call waits for 30 seconds at most and holds its place for 120 seconds at most | No end, so a slow sender keeps the place. A shorter time, which cuts the upload of a person with a slow line | two-way | delegated | plan |
| D3 | tech | The call takes the place before it reads the body. A JSON text below 256 KiB needs no place | A place for each request, which slows down each small message | two-way | delegated | plan |
| D4 | tech | The API reads a file above 1 MiB two times in parts. The first read checks the hash, and the second one goes to the reader | One read with the check at its end, which lets a changed file start. A place for each download, which a slow phone loses | two-way | delegated | plan |
| D5 | tech | The API gives memory back after a large file, above a limit and at most five times each second. The memory of a file that is done comes back late, and three files then take the space of many | Fewer places alone, which help little. A cleaning after each file, which slows down each small call | two-way | delegated | plan |

## Domain and effects

```domain
context Platform
agg  FilePlaces @ apps/api/src/file-places.ts: FilePlaces
inv  FPL1 FilePlaces: the API holds 3 complete files at most, 2 of one Workspace and 1 of one caller
inv  FPL2 FilePlaces: each call gives its place back, however it ends
law  L1 FPL1 sixty calls at the same moment stay inside the limits   check: prop file-places
law  L2 FPL2 an answer, a refusal, a broken line and a slow sender free the place   check: prop file-places-body
rung R4
```

## Sessions

### S1 The places and the doors

State. now
Depends on. None.
Exit.
- `[criterion:FILE-PLACES-01]` Given more calls than places, when they come at the same moment, then the API holds 3 complete files at most.
- `[criterion:FILE-PLACES-02]` Given a call with a place, when it ends in any way, then the next call gets the place.
- `[criterion:FILE-PARTS-01]` Given a file above 1 MiB, when somebody downloads or reads it, then the API holds one small part of it.
- `[criterion:FILE-PLACES-03]` Given a call that finds no place, when its wait is over, then the answer says when to try again.
Proof. `bun run check && bun run test:rls`

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Give out the places | W1 | d | apps/api/src/file-places.ts, apps/api/tests/file-places.test.ts | D1, D2 | `[control:file-places]` and `[control:file-places-body]` pass | `bun test ./apps/api/tests/file-places.test.ts` | report |
| 2 | Send each file in parts | W1 | d | packages/application/src/stored-file.ts, packages/application/tests/stored-file.test.ts | D4 | `[control:file-parts]`, `[control:file-parts-text]` and `[control:file-parts-end]` pass | `bun test ./packages/application/tests/stored-file.test.ts` | report |
| 3 | Use both in each door for files | W2 | d | apps/api/src/artefacts.ts, apps/api/src/mcp.ts, apps/api/src/main.ts | D3 | `[control:file-places-doors]` and `[control:file-places-words]` pass | `bun test ./apps/api/tests` | report |
| 4 | Record the model and the proof | W3 | integrator | formal/, .astack/ | D1, D2 | All gates pass | `bun run check:all` | report |

## Proof

- `bun run check && bun run test:rls` passes on the branch.
- Sixty calls for each door run against the real API before the merge.

## Premises

- One place is enough for one person or AI. Falsified if a person waits for a second upload in normal work.
- The store sends a file two times without a new cost. Falsified if the bill for its traffic goes up with the downloads.

## Risks

- A download above 1 MiB comes without its length in the standard header. The header `X-Nech-Size` has it, and the app reads it there.
- The store sends each file above 1 MiB two times, so its traffic doubles. Look at this again when the owner names the Supabase plan.
- The cleaning can slow down a small call. One upload in a quiet API is too small to start it, and a small call then waits 136 ms at the longest.
- Three places can be too few when many people upload at the same moment. By an estimate, which nobody measured, a machine with two times the memory permits approximately 8 places.

## Gates

- exhaust the design space. n/a. The numbers are in one place of the code and can change with one release.

## Unresolved questions

None.
