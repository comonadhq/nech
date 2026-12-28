---
plan: library-sign-out
tier: standard
status: active
home: repo
tracker: none
delegate: off
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S1]
reviewed: 2026-12-28
terms: [Workspace, Conversation, Artefact]
---

# Keep Library drafts until the person decides

[Issue 259](https://github.com/comonadhq/nech/issues/259) covers a file, title or description left in the Library form. The draft stays in the tab when the person visits another page.

## Goal

Goal. Ask before signing out or leaving the tab would discard a draft.
Decision. What work will the person lose, and could a file already be in a chat?
Done when. The question names each affected workspace, updates as uploads finish and leaves the drafts intact when the person stays.

## Scope

- In. The Library form in each workspace of this tab, both ways to sign out and the browser warning.
- Out. Storage on the device, other tabs, changes to chat messages and changes to file transfer.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | rule | Read the draft and upload together for each workspace | A count of transfers loses selected files, failed uploads and text | two-way | delegated | ADR 0078 D8 |
| D2 | rule | Distinguish a missing answer from a known refusal, including during a retry | Saying the file did not arrive can cause someone to send it twice | two-way | delegated | ADR 0078 D8 |
| D3 | tech | Use the same list for the browser and for sign-out, with current membership names in the dialog | Reading the mounted form misses other pages and workspaces | two-way | delegated | ADR 0078 D8 |

## Domain and effects

```domain
context Surface
agg  Uploads @ apps/app/src/lib/library-upload.ts: LibraryUploads
inv  DRAFT1 Uploads: the tab warns about each unfinished form until it is cleared or arrives
law  L1 DRAFT1 a missing answer keeps its warning while a confirmed arrival removes it   check: prop library-leave-outcomes
rung R4
```

## Sessions

### S1 Warn before a Library draft disappears

State. now
Depends on. None.
Exit.
- `[criterion:LEAVE-01]` Given a file or text in any workspace, when a person signs out on another page, then the question identifies the workspace and file without quoting the text. Staying keeps the draft.
- `[criterion:LEAVE-02]` Given a failed or uncertain upload, when a person signs out or retries, then a possible arrival remains visible until a clear answer. An arrival removes the warning even in an open dialog.
- `[criterion:LEAVE-03]` Given a reload or tab close, when any draft remains, then the app asks the browser to warn. A chat alone, a completed upload and a confirmed sign-out need no warning.
Proof. `bun test ./apps/app/tests/library-upload.test.ts` and `bun run with-stack bun run test:e2e:ui --part=app-1 --shard=1/1 library-sign-out.spec.ts library-files.spec.ts`.
Baseline. The browser went straight to sign-in for a selected file, a refused upload, a lost reply, a title alone and drafts in two workspaces. A later test caught the possible arrival disappearing during a retry.

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Read all unfinished forms | W1 | files | apps/app/src/lib/, apps/app/tests/ | D1, D2 | `[control:library-leave-outcomes]` passes | `bun test ./apps/app/tests/library-upload.test.ts` | report |
| 2 | Show what sign-out will discard | W2 | files | apps/app/src/components/, apps/app/e2e/ | D2, D3 | `[control:library-leave-workspaces]` passes | `bun run with-stack bun run test:e2e:ui --part=app-1 --shard=1/1 library-sign-out.spec.ts` | report |
| 3 | Document the warnings and verify the change | W3 | files | apps/web/, docs/, formal/ | D1, D3 | `[control:library-leave-clear]` passes | `bun run check` | report |

## Proof

Two workspaces can hold drafts at the same time. The model checks the list, the warning during a retry, changes while the question is open and the decision to leave. Browser tests check names, cancellation, failed sign-out and reload.

## Risks

A browser can suppress its own warning. The app does not save a copy of a Library draft on the device. A missing workspace name falls back to a generic label.

## Unresolved questions

None.
