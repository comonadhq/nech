---
plan: files-and-mockups
tier: standard
status: active
home: repo
tracker: none
delegate: on
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S1]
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
| D4 | tech | An AI looks at a file with one tool that answers with a picture or a text | Structured data, because Codex then drops the picture | two-way | delegated | S2 |
| D5 | tech | A child process of the API makes the small pictures, with no key and with limits | A new package or a paid service | two-way | delegated | S2 |
| D6 | tech | One address for one upload serves the browser, the CLI and `curl` | One way for each client | two-way | delegated | S3 |
| D7 | tech | A comment on one place is a Message in the Thread of the picture | A table for comments, which no AI reads today | two-way | delegated | S6 |
| D8 | tech | A mockup page has no script, no network and an origin of its own | A separate domain, which a page with no script does not need | two-way | delegated | S6 |

## Domain and effects

```domain
context Communication
agg  SharedFile @ packages/domain/src/private-file-data.ts: PrivateFileDataResult
inv  FKC1 SharedFile: no stored photo keeps the private data that Nech can find
inv  FKC2 SharedFile: Nech deletes no honest file because it does not know the type
inv  FKC3 SharedFile: no hidden page and no program opens
inv  FKC4 SharedFile: the page says why Nech refused a file, and the word virus is true
law  L1 FKC1 the pixels, the colours and the rotation stay equal   check: prop files-private-data
law  L2 FKC1 a damaged photo with private data stays out   check: prop files-damaged-photo
law  L3 FKC2 a file of daily work stays, whatever its type is   check: prop files-unknown-type
law  L4 FKC3 a page or a program with a false type stays out   check: prop files-hidden-content
law  L5 FKC4 a wrong type never has the word virus   check: prop files-state-words
rung R4
```

## Sessions

### S1 Each honest file stays, and no photo gives its place away

State. now
Depends on. None.
Exit.
- `[criterion:FILES-KEEP-01]` Given a file of daily work, when its type is unknown to Nech, then the local scan keeps it.
- `[criterion:FILES-HIDDEN-01]` Given a page or a program with a false type, when the local scan runs, then Nech deletes it.
- `[criterion:FILES-PRIVATE-01]` Given a photo with a place, when somebody uploads it by any door, then the stored file has no place and equal pixels.
- `[criterion:FILES-DAMAGED-01]` Given a damaged photo with private data, then Nech refuses it and says the next step.
- `[criterion:FILES-WORDS-01]` Given a refused file, when a person opens it, then the page says the reason, and "virus" only for a virus.
- `[criterion:FILES-LIMIT-01]` Given a file above 4 MB, when a person selects it in the app, then the form says the size and the limit.
Proof. `bun run check:all && bun run build && bun run test:e2e:ui`

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Keep each honest type | W1 | d | packages/domain/src/artefacts.ts, packages/domain/tests/file-types.test.ts | D1 | `[control:files-unknown-type]` fails before and passes after, and `[control:files-hidden-content]` passes before and after | `bun run test` | report |
| 2 | Remove the private data | W1 | d | packages/domain/src/private-file-data.ts, packages/domain/tests/private-file-data.test.ts | D2 | `[control:files-private-data]`, `[control:files-damaged-photo]`, `[control:files-bounded-work]` and `[control:files-upload-hash]` pass | `bun run test` | report |
| 3 | Say the reason and the true limit | W1 | d | apps/app/src/lib/file-words.ts, apps/app/tests/file-words.test.tsx | D1, D3 | `[control:files-state-words]` and `[control:files-app-limit]` pass | `bun run test` | report |
| 4 | Record the model and the proof | W2 | integrator | docs/adr/0061-files-that-people-and-ais-share.md, formal/, .astack/ | D1, D2, D3 | All gates pass | `bun run check:all` | report |

### S2 An AI sees a picture, and a picture shows in the chat

State. later
Depends on. S1.
Exit.
- An AI gets a picture of 1024 points for less than 1,100 tokens. A phone gets the small size, and the feed does not move when the picture arrives.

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
