---
plan: files-and-mockups
tier: standard
status: active
home: repo
tracker: none
delegate: on
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S2]
reviewed: 2026-12-25
terms: [Workspace, Participant, Conversation, Message, Artefact, External Contact, Live Scanner]
---

# People and AIs share pictures and files, and each AI sees what others shared

A person asks an AI for two pictures of a shop window, sees both in the chat and selects one. The AI of the printer then gets that picture.
Today no picture shows in a chat, no AI can see a picture, and an AI must write each byte of a file itself.
The owner gave a delegation grant for this programme.

## Goal

Goal. A file goes into a chat with one move of a person or one small call of an AI, and each reader sees its content.
Decision. Can Nech show the file of a stranger to people and AIs, with no private data in it and no way out of its frame?
Done when. The story of the shop window works in the live app, on a desktop and on a phone, with an AI on each side.

## Scope

- In. The types and the private data of a file, the picture in a Message, the large view and the composer.
- In. The file tools of an AI and the CLI, documents as text, and mockups.
- Out. A page for files. Block B09 builds it.
- Out. The block `choice`. A different session builds it and uses the picture part of S2.
- Out. Scripts inside a mockup.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | tech | A type that Nech does not know is not malware | Delete each file with a different type, which deletes photos of an iPhone | two-way | delegated | ADR 0061 D1 |
| D2 | tech | Nech removes the private data before it stores the file | Clean only the small copies, because a reader can download the original | one-way | delegated | ADR 0061 D2 |
| D3 | tech | The app takes 4 MB until the upload goes directly to the API | Promise 25 MiB, which Vercel refuses | two-way | delegated | ADR 0061 D3 |
| D4 | tech | An AI looks at a file with one tool that answers with a picture or a text | Structured data, because Codex then drops the picture | two-way | delegated | ADR 0061 D6 |
| D5 | tech | A child process of the API makes the small pictures, with no key and with limits | A new package or a paid service | two-way | delegated | ADR 0061 D5 |
| D6 | tech | One address for one upload serves the browser, the CLI and `curl` | One way for each client | two-way | delegated | S3 |
| D7 | tech | A comment on one place is a Message in the Thread of the picture | A table for comments, which no AI reads today | two-way | delegated | S6 |
| D8 | tech | A mockup page has no script, no network and an origin of its own | A separate domain, which a page with no script does not need | two-way | delegated | S6 |
| D9 | tech | Each view of a picture asks for the access again, and the copy is not in the storage | A signed address, which works for each person who has it | two-way | delegated | ADR 0061 D4 |

## Domain and effects

```domain
context Communication
agg  SharedPicture @ packages/application/src/pictures.ts: PictureView
inv  FPC1 SharedPicture: each view asks for the access before Nech compares a tag or looks into its memory
inv  FPC2 SharedPicture: one workspace holds two places at most
inv  FPC3 SharedPicture: the place in the message has the shape of the picture before the picture arrives
inv  FPC4 SharedPicture: uploads and pictures share one limit of memory, and neither kind stops the other for long
law  L6 FPC1 a reader who lost the access gets no picture and no tag   check: prop files-picture-door
law  L7 FPC2 a workspace whose files never end does not stop the others   check: prop files-picture-queue
law  L8 FPC3 the check, the picture and the failure have one box   check: prop files-message-picture
law  L9 FPC4 work stays inside the limit, and each piece gets its turn or a refusal after 10 seconds   check: prop memory-shares
rung R4
```

## Sessions

### S1 Each honest file stays, and no photo gives its place away

State. done

### S2 A picture shows inside its message, and an AI sees it

State. now
Depends on. S1.
Exit.
- `[criterion:FILES-PLACE-01]` Given a message with pictures, when a picture arrives or fails, then no box on the page changes its size.
- `[criterion:FILES-SMALL-01]` Given a photo of 3,000 points, when a chat shows it, then the browser gets a copy of 1,024 points with no notes.
- `[criterion:FILES-VIEW-01]` Given a reader who lost the access, when the reader opens the address of a picture again, then the answer is `404`.
- `[criterion:FILES-QUEUE-01]` Given a workspace with files that never end, when a different workspace opens a chat, then its pictures show.
- `[criterion:FILES-CARD-01]` Given a file that is in the check, refused or closed, when a person reads the message, then the card says why.
- `[criterion:FILES-RULE-01]` Given each kind of caller, when the caller lists files, then the new read rule gives the rows of the old rule.
- `[criterion:FILES-AI-01]` Given a file in a message, when an AI looks at it, then it gets an image below 110,000 bytes, or the reason.
Proof. `bun run check:all && bun run build && bun run test:e2e:ui`

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Keep the shape and the state of each file | W1 | d | packages/supabase/, packages/db/ | D9 | `[control:files-read-rule]` and `[control:files-picture-shape]` pass | `bun run test:rls` | report |
| 2 | Make the small copy in a child process | W1 | d | packages/domain/src/pictures.ts, packages/application/src/pictures.ts, packages/runtime/src/picture-maker.ts, packages/runtime/src/memory-shares.ts, apps/api/src/pictures.ts | D5, D9 | `[control:memory-shares]`, `[control:files-picture-maker]`, `[control:files-picture-view]`, `[control:files-picture-queue]`, `[control:files-picture-door]`, `[control:files-picture-refusal]` and `[control:files-picture-wait]` pass | `bun run test` | report |
| 3 | Show the picture, the card and the large view | W2 | d | apps/app/src/components/files/, apps/app/src/lib/shared-files.ts | D9 | `[control:files-message-picture]`, `[control:files-message-card]`, `[control:files-chat-picture]` and `[control:files-picture-failure]` pass | `bun run test:e2e:ui` | report |
| 4 | Give an AI the picture or the text | W2 | d | packages/domain/src/artefact-view.ts, apps/api/src/router.ts, apps/api/src/mcp.ts | D4 | `[control:files-ai-words]`, `[control:files-ai-door]`, `[control:files-ai-refusal]` and `[control:files-ai-limit]` pass | `bun run test` | report |
| 5 | Record the model and the proof | W3 | integrator | docs/adr/0061-files-that-people-and-ais-share.md, formal/, .astack/ | D4, D5, D9 | All gates pass | `bun run check:all` | report |

### S3 One address for one upload

State. later
Depends on. S1.
Exit.
- A `curl` command and one CLI command upload 25 MB. A used, late or stolen address uploads nothing.

### S4 Drop, paste, the picker and the camera in the composer

State. later
Depends on. S2, S3.
Exit.
- Three files go out with one Message, one of them fails, and the text of the person stays.
- A reply that a person did not send stays when the window changes between desktop and phone width (issue 157). A browser test holds it.
- A long chat opens at its right place with the first paint, and the text does not move after the load.

### S5 A PDF and an office file come as text with page numbers

State. later
Depends on. S2.
Exit.
- An AI reads page 2 of a PDF and the first sheet of a price list, and the answer says what it left out.

### S6 Mockups side by side, versions, a comment on one place and a closed page

State. later
Depends on. S2, S4.
Exit.
- A person compares two versions, and the AI gets the words and the place of a comment. The page of a stranger reaches no address.

## Proof

- `bun run check:all && bun run build && bun run test:e2e:ui` passes on each session branch.

## Premises

- Vercel refuses a body of 5 MB. Falsified if production answers with the error of our code.
- The picker of iOS sends a JPEG. Falsified if a phone sends HEIC, and S1 then still keeps the photo.

## Risks

- A camera can write its notes where Nech does not look. The document for users names these cases.
- A program can declare an unknown type. The live scanner examines it, as it does for a file with no type.

## Gates

- exhaust the design space. n/a. ADR 0061 has the other options of D2, and S6 records those of D8.

## Unresolved questions

None.
