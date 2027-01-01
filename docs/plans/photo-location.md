---
plan: photo-location
tier: standard
status: active
home: repo
tracker: none
delegate: off
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S2]
reviewed: 2026-12-27
terms: [Workspace, Conversation, Artefact]
---

# Check a photo for location data before sharing it

A shopkeeper shares a scan or an original camera file. A reader of the chat can download every byte of the original. [Issue 241](https://github.com/comonadhq/nech/issues/241) covers the formats that Nech cannot clean.

## Goal

Goal. Keep an original intact when the check finds no coordinates. Explain whether Nech found coordinates or could not check the metadata. Suggest a JPEG copy in both cases.
Decision. Can the API and the browser check the same metadata without decoding the picture or rewriting it?
Done when. Every upload path applies the same rule and a person sees the refusal before sending file bytes.

## Scope

- In. TIFF, BigTIFF, camera raw, GIF and JPEG XL, including embedded previews and XMP.
- Out. Existing uploads, map coordinates in GeoTIFF, private maker notes, names and serial numbers, and images embedded in documents or drawings.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | tech | One bounded reader requests ranges from a byte array or a file | Rewriting a raw file can silently damage its image | two-way | delegated | ADR 0061 D2 |
| D2 | rule | The API decides before storage and ships first | A check only in the app leaves other clients out | two-way | delegated | ADR 0078 D6 |
| D3 | tech | Check the selected original before conversion and share the result by file object | The same name and size can belong to a replacement with different coordinates | two-way | delegated | ADR 0061 D2 |

## Domain and effects

```domain
context Communication
agg  Selection @ apps/app/src/lib/photo-check.ts: PhotoCheck
inv  PHOTO3 Selection: only the current file can pass the check and an original keeps its bytes
law  L4 PHOTO3 selection and send share the result for this file   check: prop large-page-first-bytes
rung R4
```

## Sessions

### S1 The API checks new uploads

State. done

### S2 The browser checks before sending

State. now
Depends on. S1.
Exit.
- `[criterion:BEFORE-01]` Given a photo with coordinates or unreadable metadata, when someone selects it, then the page gives the right reason before conversion or transfer.
- `[criterion:BEFORE-02]` Given a checked original, when a member sends it, then the bytes stay unchanged up to 25 MiB. A guest keeps the limit of 4 MB.
- `[criterion:BEFORE-03]` Given a pending or refused file, when someone tries to send, then the draft stays in place. They can remove or replace the file. A late result cannot change the replacement.
Proof. `bun test ./apps/app/tests/large-upload-calls.test.ts` and `bun run with-stack bun run test:e2e:ui --part=app-1 --shard=1/1 photo-location.spec.ts`.
Baseline. On the API release, 5 browser tests failed. None of these forms could explain a location or unreadable metadata before sending.

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Check originals before conversion | W1 | files | apps/app/src/lib/, apps/app/tests/ | D1, D3 | `[control:large-page-first-bytes]` passes | `bun test ./apps/app/tests/large-upload-calls.test.ts` | report |
| 2 | Keep drafts and allow replacement in all five forms | W2 | files | apps/app/src/components/, apps/app/e2e/ | D2, D3 | `[control:photo-before-replace]` passes | `bun run with-stack bun run test:e2e:ui --part=app-1 --shard=1/1 photo-location.spec.ts` | report |
| 3 | Explain limits, refusals and retained data | W3 | files | apps/web/, docs/, formal/ | D2 | The files guide describes both results | `bun run check` | report |

## Proof

The API and file readers agree within their work limits. A refusal stores no version and an accepted original keeps its bytes. The controls are `photo-location-limits`, `photo-location-slices` and `photo-location-upload`.

- `bun run check` checks the reader and the package boundaries.
- `bun run with-stack bun test ./apps/api/tests/photo-location.test.ts` checks the six upload paths.

[S1](https://github.com/comonadhq/nech/pull/276) reached production before S2. S1 checks the bytes the API receives. S2 checks the file on the device before conversion and sends an accepted TIFF, GIF, JPEG XL or common raw file unchanged.

The browser model allows selection, removal, replacement and the two checks to finish in either order. Send waits for the current file. Tests cover the full forms, including a message with two files and the original bytes in storage.

The REST and tRPC procedures, MCP, multipart form, one-time link and direct upload each returned the two reasons. Refused uploads left no object or version. The direct upload also kept a 25 MiB TIFF byte for byte.

The model follows a file reader and a memory reader through two linked directories. Each reader can run first. The API can publish as soon as its memory check finishes. The model covers cycles, the read limit, a later location and both refusal reasons. The byte tests cover the file formats and their actual limits.

### Sample check

The reader checked 506 distinct files of up to 25 MiB. The public set covers Pillow, image-tiff, image-gif, LibTIFF, libjxl, ExifTool, Exiv2 and camera samples. It includes deliberately broken files. The two adapters agreed every time.

| Files | Total | No coordinates found | Found coordinates | Could not check |
|---|---:|---:|---:|---:|
| Public samples and fixtures | 486 | 450 | 6 | 30 |
| Generated files | 20 | 11 | 9 | 0 |
| Camera samples within the first row | 20 | 16 | 4 | 0 |

Of the 30 files the reader could not check, 28 were malformed fixtures. The other two were valid JPEG XL files with compressed metadata. The set included 14 JPEG XL files. These samples cannot predict the refusal rate for users.

Pillow opened 338 files and reported coordinates in 10. Nech found all 10. This comparison cannot establish that the other files are free of location data.

In a separate check, Pillow wrote and reopened nine scans with 1 to 100 pages. Both readers refused the four scans with 64 or more pages because they read 64 KiB ahead for each directory. With 4 KiB of read-ahead, all nine pass within the same limit. A test with coordinates on the last of 100 pages still finds them. The results for the 506 files above stayed the same.

## Risks

Compressed metadata in JPEG XL can make an otherwise valid file unreadable. This check cannot prove that a file has no location information. The sender needs to know which data can stay.

## Unresolved questions

None.
