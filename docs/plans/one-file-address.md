---
plan: one-file-address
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

# An AI brings a file into a chat without its bytes

A person asks their AI to put the photo of an invoice into a chat. The AI cannot write a photo as text.
Now it gets an address for one file. An AI with a shell sends the file with one command, and an AI in a chat app gives its user a link.
This plan is the session S3 of `files-and-mockups`. The owner gave a delegation grant for this programme.

## Goal

Goal. A file of up to 25 MiB goes into one chat with one command or one link, and the AI never holds its bytes.
Decision. What can somebody do who finds such an address?
Done when. The command of the answer works in a shell, and a person with no session sends a photo from a phone.

## Scope

- In. The tool, the door for the bytes, the page behind the link, and the limits for files of all Workspaces.
- In. The worker that removes bytes that no file owns, and the space for exports.
- Out. The upload of the app and a command of the CLI. They use the address later.
- Out. The end of a file that nobody uses. `files-and-mockups` S7 has it.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | rule | An address acts as its owner, takes one file and ends after 15 minutes or ten tries | A signed address of the storage, which passes each check | two-way | delegated | ADR 0069 D1 |
| D2 | tech | The secret stands in a header and behind `#` | The secret in the path, which proxies write into logs | two-way | delegated | ADR 0069 D2 |
| D3 | rule | An address ends with the right of its owner, and with the person of the AI | A right that stays until the end of the address | two-way | delegated | ADR 0069 D3 |
| D4 | rule | All Workspaces together hold 900 MB, and each upload asks for the space | A smaller plan for each Workspace, which changes a promise | two-way | delegated | ADR 0069 D4 |
| D5 | rule | A guest makes an address too, with half the bytes of a day and a shared space | No address for guests in the first version | two-way | delegated | ADR 0069 D4 |
| D6 | rule | A guest learns nothing about a version that they cannot open | One rule for the complete file | two-way | delegated | ADR 0069 D6 |

## Domain and effects

```domain
context Communication
agg  UploadAddress @ packages/db/src/upload-addresses.ts: CreatedUploadAddress
inv  FUA1 UploadAddress: one address stores one file at most
inv  FUA2 UploadAddress: an address never gives more than its owner has at this moment
inv  FUA3 UploadAddress: no refusal leaves a file, counted bytes or a used address
inv  FUA4 UploadAddress: the secret stands only in the answer that makes it
inv  FUA5 UploadAddress: one address reads the bytes of ten tries at most
inv  FUA6 UploadAddress: a guest learns nothing about a version that they cannot open
law  L1 FUA1 uploads at the same moment give one file and the same answer   check: prop upload-address-once
law  L2 FUA2 the end of the right ends the address, also while the bytes arrive   check: prop upload-address-late-end
law  L3 FUA3 each refusal rolls back the file, the counter and the address   check: prop upload-address-rollback
law  L4 FUA4 no log, no trace, no error and no row has the secret   check: prop upload-address-secret
law  L5 FUA5 a wrong, a broken and a too large file use up the tries   check: prop upload-address-tries
law  L6 FUA6 a version that waits changes nothing for a guest   check: prop upload-address-guest-mark
rung R4
```

## Sessions

### S1 One address takes one file

State. now
Depends on. None.
Exit.
- `[criterion:UPLOAD-ONE-01]` Given many uploads to one address, when they come at the same moment, then one file goes in.
- `[criterion:UPLOAD-ACCESS-01]` Given an open address, when its owner loses the access or its AI gets a different person, then nobody can use it.
- `[criterion:UPLOAD-TRIES-01]` Given ten wrong files, when a next file comes, then the address is at its end.
- `[criterion:UPLOAD-SECRET-01]` Given the secret of an address, when somebody uses it at a different door, then the door refuses it. No log has it.
- `[criterion:UPLOAD-LIMIT-01]` Given a file above a limit or an upload that broke, when it ends, then Nech keeps none of its bytes.
- `[criterion:UPLOAD-SEND-01]` Given the command or the link, when the line breaks and somebody sends the file again, then it goes in one time.
- `[criterion:UPLOAD-GUEST-01]` Given a version that waits or a use in a closed chat, when a reader opens the list, then nothing tells them.
Proof. `bun run check:all && bun run build && bun run test:e2e:ui`
Baseline. An AI sends 1 MiB at most, and each byte goes through its context.

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Keep the address, its tries and the limits | W1 | d | packages/supabase/, packages/db/src/upload-addresses.ts, packages/domain/src/uploads.ts | D1, D3, D4, D5 | `[control:upload-address-once]` passes | `bun test ./packages/db/tests/upload-addresses.test.ts` | report |
| 2 | Open the door and make the tool | W2 | d | apps/api/src/upload-address.ts, apps/api/src/router.ts, packages/auth/src/principal.ts | D1, D2, D3 | `[control:upload-address-secret]` passes | `bun test ./apps/api/tests/upload-address.test.ts` | report |
| 3 | Make the page behind the link | W2 | d | apps/app/src/components/upload/, apps/app/src/lib/upload-address.ts | D2, D6 | `[control:upload-address-page]` passes | `bun run test:e2e:ui` | report |
| 4 | Clean what nobody finished | W2 | d | packages/runtime/src/compliance-worker.ts | D4 | `[control:upload-address-sweep]` passes | `bun test ./apps/worker/tests/upload-addresses.test.ts` | report |
| 5 | Record the model, the documents and the proof | W3 | integrator | docs/, formal/, .astack/ | D1 | All gates pass | `bun run check:all` | report |

## Proof

- `bun run check:all && bun run build && bun run test:e2e:ui` passes on the session branch.

## Premises

- A proxy writes no `Authorization` header into its log. Falsified if a log of the host has this header.
- The storage of the plan holds 1 GB. Falsified if the owner changes the plan, and then one number changes.

## Risks

- An AI app keeps the answer of the tool in its history. The secret in it ends after 15 minutes.
- Files from links of several Workspaces can take the last space of all. The API writes a warning above 80 percent.

## Gates

- exhaust the design space. n/a. ADR 0069 compares nine rejected ways.

## Unresolved questions

None.
