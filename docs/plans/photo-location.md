---
plan: photo-location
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

## Domain and effects

```domain
context Communication
agg  Photo @ packages/contracts/src/photo-location/index.ts: PhotoLocation
inv  PHOTO1 Photo: both adapters reach the same decision within their work limits
inv  PHOTO2 Photo: a refusal leaves no stored version and an accepted original keeps its bytes
law  L1 PHOTO1 a cycle or a work limit ends both reads   check: prop photo-location-limits
law  L2 PHOTO1 a slice and an array view have the same result   check: prop photo-location-slices
law  L3 PHOTO2 all upload paths apply the same decision before storage   check: prop photo-location-upload
rung R4
```

## Sessions

### S1 The API checks new uploads

State. now
Depends on. None.
Exit.
- `[criterion:LOCATION-01]` Given camera coordinates, when any client sends the file, then Nech refuses it and suggests a JPEG. Unreadable metadata gets its own refusal.
- `[criterion:LOCATION-02]` Given an accepted original, when the check ends, then the stored bytes are identical. A refusal stores no version.
- `[criterion:LOCATION-03]` Given the same bytes, when a directory points back or work exceeds the limit, then both readers stop.
Proof. `bun test ./packages/contracts/tests/photo-location.test.ts` and `bun run with-stack bun test ./apps/api/tests/photo-location.test.ts`.
Baseline. The first 5 upload tests failed. The API accepted a TIFF with GPS coordinates.

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Check metadata with both adapters | W1 | files | packages/contracts/ | D1 | `[control:photo-location-limits]` passes | `bun test ./packages/contracts/tests/photo-location.test.ts` | report |
| 2 | Check before storage | W2 | files | packages/domain/, apps/api/tests/ | D2 | `[control:photo-location-upload]` passes | `bun run with-stack bun test ./apps/api/tests/photo-location.test.ts` | report |
| 3 | Explain each outcome | W3 | files | docs/, apps/web/ | D2 | The files page names both refusals | `bun run check` | report |

### S2 The browser checks before sending

State. later
Depends on. S1 live.
Exit. Check the original before any conversion in a chat, a reply, the Library, the link page and the guest form. Keep the original of each newly checked format. Lift the member limit for these types to 25 MiB and keep the guest limit.

## Proof

- `bun run check` checks the reader and the package boundaries.
- `bun run with-stack bun test ./apps/api/tests/photo-location.test.ts` checks the six upload paths.

S1 checks the file the API receives. A chat can still send a JPEG copy first. S2 checks the original before conversion.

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
