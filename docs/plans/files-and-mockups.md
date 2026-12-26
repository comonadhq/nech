---
plan: files-and-mockups
tier: standard
status: active
home: repo
tracker: none
delegate: on
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S4]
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
| D6 | tech | One address for one upload serves the page of a person and `curl`. The app and the CLI use it later | One way for each client | two-way | delegated | ADR 0069 |
| D7 | tech | A comment on one place is a Message in the Thread of the picture | A table for comments, which no AI reads today | two-way | delegated | S6 |
| D8 | tech | A mockup page has no script, no network and an origin of its own | A separate domain, which a page with no script does not need | two-way | delegated | S6 |
| D9 | tech | Each view of a picture asks for the access again, and the copy is not in the storage | A signed address, which works for each person who has it | two-way | delegated | ADR 0061 D4 |
| D10 | tech | A file goes up after Send, and the message waits for each check | Upload at the choice, which shows a wrong photo to each reader of the chat | two-way | delegated | ADR 0061 D7 |
| D11 | tech | A Thread has the field, the draft and the outbox of the chat | A second field for a reply, which loses the text at a new width | two-way | delegated | ADR 0043 D8 |
| D12 | tech | A script of the page gives a long chat its place before the first paint | Hide the chat until the app is ready | two-way | delegated | ADR 0043 D5 |

## Domain and effects

```domain
context Communication
agg  MessageWithFiles @ apps/app/src/lib/file-sending.ts: FileSending
inv  FPF1 MessageWithFiles: no file leaves the browser before the person presses Send
inv  FPF2 MessageWithFiles: the message goes only after each of its files passed the check
inv  FPF3 MessageWithFiles: text and files arrive in the chat and the Thread where the person wrote them
inv  FPF4 MessageWithFiles: Delete takes back each file of a message, or the app names the file
law  L14 FPF1 a chosen file starts no upload   check: prop chat-files-draft
law  L10 FPF2 a refused file stops the message, and the text and the other files stay   check: prop chat-files-one-fails
law  L11 FPF2 Retry repeats a lost upload with its key, and stores each file one time   check: prop chat-files-retry
law  L12 FPF3 a change of the open chat never changes the receiver   check: prop chat-files-receiver
law  L13 FPF4 Delete takes a late upload back too   check: prop chat-files-stop
rung R4
```

## Sessions

### S1 Each honest file stays, and no photo gives its place away

State. done

### S2 A picture shows inside its message, and an AI sees it

State. done

### S3 One address for one upload

State. later
Depends on. S1.
Exit.
- A `curl` command and the link of an AI upload 25 MiB. A used, late or stolen address uploads nothing. Its plan is `one-file-address`.

### S4 Drop, paste, the picker and the camera in the composer

State. now
Depends on. S2.
Exit.
- `[criterion:FIELD-FILES-01]` Given files that a person drops, pastes, chooses or photographs, when they press Send, then one message has them all.
- `[criterion:FIELD-FAIL-01]` Given three files and one that fails, when the message stops, then the text stays and it can go without that file.
- `[criterion:FIELD-PLACE-01]` Given a message with files, when the person opens a different chat, then it arrives where they wrote it.
- `[criterion:FIELD-KEEP-01]` Given a reply that nobody sent, when the window crosses 768 px or the Thread closes, then its text stays.
- `[criterion:FIELD-SIZE-01]` Given an empty field at 390 px, when a person looks at it, then it has one line and a camera button.
- `[criterion:FIELD-PAINT-01]` Given a long chat, when the browser paints it first, then it stands at its right place, and the message at this place does not move later.
Proof. `bun run check:all && bun run build && bun run test:e2e:ui`

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Hold, upload and check the files of a message | W1 | d | apps/app/src/lib/chosen-files.ts, apps/app/src/lib/file-sending.ts, apps/app/src/lib/file-upload.ts, apps/app/src/lib/chat-memory.ts, apps/app/src/lib/outbox.ts | D10 | `[control:chat-files-order]`, `[control:chat-files-one-fails]`, `[control:chat-files-retry]` and `[control:chat-files-stop]` pass | `bun run test` | report |
| 2 | Draw the field, the tiles and the drop area | W1 | d | packages/ui/src/components/message-field.tsx, packages/ui/src/components/file-input.tsx, apps/app/src/components/shell/, apps/app/src/components/files/file-tile.tsx | D10 | `[control:chat-files-e2e-send]` and `[control:chat-files-e2e-phone]` pass | `bun run test:e2e:ui` | report |
| 3 | Give the Thread the same field and outbox | W2 | d | apps/app/src/components/thread-drawer.tsx, apps/app/src/components/shell/chat-field.tsx | D11 | `[control:reply-stays]` and `[control:chat-files-e2e-receiver]` pass | `bun run test:e2e:ui` | report |
| 4 | Place a long chat before the first paint | W2 | d | apps/app/src/lib/first-place.ts, apps/app/src/components/feed/ | D12 | `[control:first-paint-place]` and `[control:first-place]` pass | `bun run test:e2e:ui` | report |
| 5 | Record the model and the proof | W3 | integrator | formal/, .astack/, docs/adr/ | D10, D11, D12 | All gates pass | `bun run check:all` | report |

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

### S7 A file that nobody used goes away, and the app and the CLI use the address

State. later
Depends on. S3, S4.
Exit.
- A file from an address that nobody used for 7 days goes away, and a person can keep it before. A use is a message, a handoff, an approval, an answer or a fact.
- The app takes a file of 25 MiB. Its plan is `large-files`.
- One CLI command uploads a file. No secret goes into an argument or an error.

## Proof

- `bun run check:all && bun run build && bun run test:e2e:ui` passes on each session branch.

## Premises

- Vercel refuses a body of 5 MB. Falsified if production answers with the error of our code.
- The picker of iOS can send HEIC. The source of WebKit asks for the original when a field takes each file or `image/*`. The browser then draws a JPEG (ADR 0061 D7).
- No stored photo holds the place where somebody made it, for the types of ADR 0061 D2. The control `chat-files-e2e-photo` sends two JPEG files with a place and reads both again. A drawn JPEG has no notes at all.
- Safari can send the place. From iOS 17 on, the person decides it in the menu "options" of the photo library (WebKit bug 257534). For a new photo of the camera, iOS always removes the place (WebKit bug 263192). Nech cannot see that choice, so the server removes the place each time.
- Proposal. Test a real photo of an iPhone with its place after the release. Tell the person about a type that Nech does not clean, such as TIFF or PDF, on its file card.

## Risks

- A camera can write its notes where Nech does not look. The document for users names these cases.
- A program can declare an unknown type. The live scanner examines it, as it does for a file with no type.

## Gates

- exhaust the design space. n/a. ADR 0061 has the other options of D2, and S6 records those of D8.

## Unresolved questions

None.
