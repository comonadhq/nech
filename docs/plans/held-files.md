---
plan: held-files
tier: standard
status: active
home: repo
tracker: none
delegate: on
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S1]
reviewed: 2026-12-26
terms: [Workspace, Participant, Conversation, Message, Artefact, External Contact, Pending Answer]
---

# A person looks at the files of a text before they send it

An AI wants to send an offer as a PDF to a customer. The Message waits for the person of the AI.
The person saw only the name of the PDF. Now they open it in the same place, and then they decide.
This plan is the second part of `guest-files`. The owner gave a delegation grant for this programme.

## Goal

Goal. The person of an AI opens each file of a text that waits for them, before they say yes.
Decision. Which files does a person open who is not in the chat of the text?
Done when. A person outside the chat sees the picture, downloads the file, and gets a refusal after the decision.

## Scope

- In. The files of a held Message, and the files that a Pending Answer names as its source.
- In. The pane on Home and the card on the Knowledge page.
- In. A guest reads that the Workspace has no space for a file, with no number.
- Out. Each door of an AI. `view_artefact` stays as it is.
- Out. The files of colleagues and of a Request. `ADR 0076` names both limits.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | rule | The person who can decide a text opens its files while it waits | The person joins the chat for the look | two-way | delegated | ADR 0076 D9 |
| D2 | rule | A file from a different chat shows its name and the reason | The person asks for access to the other chat | two-way | delegated | ADR 0076 D10 |
| D3 | rule | One opening makes one record, and each download has its own | A record for each request of the page | two-way | delegated | ADR 0076 D11 |
| D4 | rule | The yes waits for the look, and a list that does not load blocks nobody | The yes stays off without the list | two-way | delegated | ADR 0076 D12 |
| D5 | tech | The present addresses of a file take the ID of the text | A signed address, because it works for a person who lost the access | two-way | delegated | ADR 0076 D9 |

## Domain and effects

```domain
context Communication
agg  FilesOfHeldText @ packages/db/src/held-files.ts: HeldFileRecord
inv  HFI1 FilesOfHeldText: only the person of the AI opens the files of a held text
inv  HFI2 FilesOfHeldText: the files open only while the text waits
inv  HFI3 FilesOfHeldText: a file from a different Conversation stays closed
inv  HFI4 FilesOfHeldText: the button waits for the list and each picture, or the list did not load, or no file goes out
law  L1 HFI1 the person opens the exact versions, also outside the chat   check: prop held-files-open
law  L2 HFI2 the right ends with the decision, the time and the person   check: prop held-files-end
law  L3 HFI3 a source opens only from the same chat   check: prop held-files-sources
law  L4 HFI1 each opening and each download has a record   check: prop held-files-record
law  L5 HFI1 the address opens nothing without the session of the person   check: prop held-file-doors
law  L6 HFI4 the button waits for each picture   check: prop held-pane-look
law  L7 HFI1 a change of the window reads nothing again   check: prop held-pane-one-read
rung R4
```

## Sessions

### S1 A person opens the files of a text that waits for them

State. now
Depends on. None.
Exit.
- `[criterion:HELD-FILES-01]` Given a held text of the own AI, when the person is not in the chat, then they open each file of the text.
- `[criterion:HELD-FILES-02]` Given a decision or the end of the text, when somebody uses the same address, then the file does not open.
- `[criterion:HELD-FILES-03]` Given a source from a different chat, when the person opens the text, then they see its name and the reason.
- `[criterion:HELD-FILES-04]` Given a text with pictures, when a picture still loads, then the send button waits.
- `[criterion:HELD-FILES-05]` Given a full Workspace, when a guest uploads a file, then they read no number.
Proof. `bun run check:all && bun run build && bun run test:e2e:ui`
Baseline. The pane shows 0 files, and a person outside the chat can open 0 of them.

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Write the functions, the read and the download with their tests | W1 | d | packages/supabase/supabase/migrations/20270118000350_held_files.sql, packages/db/src/held-files.ts | D1, D2, D3 | `[control:held-files-open]` passes | `bun test ./packages/db/tests/held-files.test.ts` | report |
| 2 | Add the read and the ID of the text to the doors | W1 | d | apps/api/src/router.ts, apps/api/src/artefacts.ts, apps/api/src/pictures.ts | D1, D5 | `[control:held-file-doors]` passes | `bun test ./apps/api/tests/held-file-doors.test.ts` | report |
| 3 | Show the files in the pane, and let the yes wait | W2 | d | apps/app/src/components/knowledge/held-files.tsx, apps/app/src/lib/held-files.ts | D3, D4 | `[control:held-pane-look]` passes | `bun test ./apps/app/tests/held-files.test.tsx` | report |
| 4 | Record the model, the documents and the proof | W3 | integrator | docs/, formal/, .astack/ | D1 | All gates pass | `bun run check:all` | report |

## Proof

- `bun run check:all && bun run build && bun run test:e2e:ui` passes on the session branch.

## Premises

- A held text never changes under the same ID. Falsified if a function writes new files into the row of a held text.
- Each file of a held text had a clean scan before it waited. Falsified if a file in the check stands in a pane.

## Risks

- A person reads a file of a chat that they are not in. The AI of this person chose the file, and the audit has the record.
- A picture that never answers holds the button. The person can select "Do not send", and a reload starts the look again.

## Gates

- exhaust the design space. n/a. ADR 0076 compares three rejected ways for this part.

## Unresolved questions

None.
