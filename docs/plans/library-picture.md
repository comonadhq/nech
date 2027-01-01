---
plan: library-picture
tier: standard
status: active
home: repo
tracker: none
delegate: off
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S1]
reviewed: 2026-12-27
terms: [Workspace, Conversation, Artefact]
---

# See a photo in the Library

[Issue 258](https://github.com/comonadhq/nech/issues/258) follows the changes to large uploads and photo location data. A person needs to recognise a file without downloading a large original on a phone.

## Goal

Goal. Show the picture of the selected file and keep Download for the full version.
Decision. Can the Library use the same copy, display size and access check as a chat?
Done when. At 390 and 1440 pixels the picture opens at either size, the surrounding text stays in place and a loss of access removes both copies.

## Scope

- In. The file details, an optional pair of dimensions on a content read, and the existing picture viewer.
- Out. Pictures in the list, a new layout, new image formats, a migration and changes to uploads or permissions.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | tech | Return the stored dimensions with the number of the requested version | Reading the original for its size would defeat a small preview | two-way | delegated | ADR 0061 D4 |
| D2 | rule | Only the latest clean version with dimensions can open | Falling back to an earlier picture misidentifies a replacement | two-way | delegated | ADR 0061 D4 |
| D3 | tech | Cancel an unfinished detail read on a change of file or access | Reusing that read can restore a file after the person loses access | two-way | delegated | ADR 0061 D4 |

## Domain and effects

```domain
context Communication
agg  Preview @ apps/app/src/lib/library-picture.ts: LibraryPicture
inv  PIC1 Preview: only the current clean version with a stored size can supply a picture
law  L1 PIC1 refusal and a missing size remove the picture   check: prop library-picture-state
rung R4
```

## Sessions

### S1 Open a picture from the file details

State. now
Depends on. None.
Exit.
- `[criterion:PICTURE-01]` Given a selected file, when the details arrive, then a picture reserves space during the scan. It loads only after a clean result. Text keeps its preview. Files without a picture have no empty frame.
- `[criterion:PICTURE-02]` Given a small picture, when a reader opens it, then the large copy appears. Back or Escape returns focus. Download saves the full version.
- `[criterion:PICTURE-03]` Given a replacement, revocation or loss of chat access, when the details change, then the previous picture disappears. A late reply cannot restore it.
Proof. `bun test ./apps/app/tests/b04-workflow-feed-web.test.ts` and `bun run with-stack bun run test:e2e:ui --part=app-1 --shard=1/1 library-picture.spec.ts library-files.spec.ts`.
Baseline. On main, 1 API test failed for missing dimensions and 1 browser test failed for the missing preview. With the first preview in place, a delayed read could restore the old details after the chat disappeared.

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Return the selected dimensions | W1 | files | packages/, apps/api/ | D1 | `[control:library-picture-size]` passes | `bun run with-stack bun test ./apps/api/tests/pictures.test.ts` | report |
| 2 | Show both sizes using the chat viewer | W2 | files | apps/app/ | D2 | `[control:library-picture-open]` passes | `bun run with-stack bun run test:e2e:ui --part=app-1 --shard=1/1 library-picture.spec.ts` | report |
| 3 | Refresh after a change of access and document the workflow | W3 | files | apps/app/, apps/web/, docs/, formal/ | D3 | `[control:library-picture-late]` passes | `bun run check` | report |

## Proof

The model allows the first and second reads to finish in either order. The API tests check the stored width and height. Browser tests hold the image response, compare the position and size before and after it arrives, then check the downloaded bytes. They also remove chat access during a read and while the viewer is open.

## Risks

The browser learns of a change from the live connection or a refresh. The server checks access on every request. An older API can omit the dimensions and the Library still offers the usual download.

## Unresolved questions

None.
