# 0061. Files that people and AIs share keep their content and lose their private data

Status: Accepted
Date: 2026-12-25
Supersedes: none
Amends: 0012, 0024

## Context

A file is an Artefact in one Conversation (`ADR 0012`). The local scanner compares the type that the sender declares with the type that Nech reads from the bytes.
Nech knew few types. For each other type it read `application/octet-stream`, and the scanner took the difference for a lie. It then deleted the file.
Examples are a photo of an iPhone, a film, a voice memo, an old Word file and a price list in Windows-1252.

A camera writes the place, the device and other notes into a photo. Nech stored the photo as it came, so each reader of the Conversation got the place.

The browser sends an upload through a function of Vercel. That function refuses a body of 5 MB before the code of Nech runs. A test in production showed this on 2026-12-25, and a body of 4 MB reached the code.

## Decisions

### D1. A type that Nech does not know is not malware

The content decides, and the declared type is only a hint. A difference deletes a file only in these cases:

- The content is a program for Windows, macOS or Linux.
- The content is HTML, XHTML or SVG, and the declared type is not one of them. Such a file can hide a script.
- The declared type is PNG, JPEG, GIF or WebP, and the content is no picture.
- The declared type is PDF, ZIP or gzip, and the content is something else.
- The declared type is a text, and the content is a picture, a film, a song, a PDF or an archive.

Each other pair stays. So a type that Nech does not know is never a reason, and a photo with the ending of a different picture stays too.
Nech finds a hidden page only when it is in UTF-8. The download gives each file as an attachment with `nosniff` and a sandbox, so no page runs in the app.

Nech also reads the names of HEIC, AVIF, TIFF, BMP, MP4, QuickTime, M4A, MP3 and WAV from the bytes, and it finds a PDF that starts late.
The live scanner still examines each file that passes the local scanner (`ADR 0024 D3`).
The page of a file names the reason of a refusal, and it uses the word "virus" only for a virus.

### D2. Nech removes the private data of a photo or a film before it stores the file

`removePrivateFileData` in `packages/domain` runs in each upload before the hash, so no door can pass it.

- **JPEG, PNG and WebP** lose EXIF, XMP, IPTC, comments, texts and each byte after the end of the picture. The pixels, the colour profile and the rotation stay, bit for bit.
- **HEIC and AVIF** keep their length. Nech writes zeros over the EXIF and XMP items, and over each part that does not belong to the picture. Some phones store a small film there.
- **MP4, QuickTime and M4A** keep their length. Nech empties the boxes `udta`, `meta` and `uuid`, where a phone writes the place. It also empties the early copy of the header that an iPhone leaves between the pictures.

`expectedSha256` is still about the bytes that the sender has. The stored version has the size and the hash of the clean file.

Nech refuses a file when it cannot read the structure and finds signs of private data. The error says the next step.
So Nech never stores a photo with a place that it saw and could not remove.

The function runs in the process of the API, so its work has limits:

- It decodes no pixel, and it holds one copy of the file.
- It refuses more than 10,000 boxes or parts of private data in one file.
- The parts that it empties lie inside the data of the picture, and together they are not larger than the file.

### D3. The app takes 4 MB until the upload goes directly to the API

Both upload forms refuse a larger file before the upload, with the size of the file and the limit. REST keeps 25 MiB.
A later decision of this record sends the file from the browser directly to the API.

## Domain and effects

Terms. Artefact, Conversation, Live Scanner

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

The order of the effects is fixed. Nech compares the hash of the sender, removes the private data, makes the hash of the clean file, stores the file and then scans it.

## Consequences

- A person can share a photo of an iPhone, a film or an old office file.
- A picture of an AI loses its text blocks too, such as the prompt and the Content Credentials.
- A song in M4A loses its title and its cover.
- A file that Nech deleted before this decision does not come back. The page of that file says what happened and asks for a new upload.
- A photo that Nech stored before this decision keeps its data. A new upload removes it.
- A film keeps the time of the recording.
- D2 does not clean a GIF, a TIFF, a raw photo, a PDF or an office file. It also leaves the notes in a separate track of a film. An iPhone writes its system version there.
- An action camera and a drone write their place into such a track. A sample film of a GoPro kept all 34 places. The page for users says so.

## Alternatives considered

- Decode each photo and write it again. Rejected because it changes the pixels, and it opens the file of a stranger in the process of the API before the scan.
- Remove the data only from the small copies. Rejected because each reader can also download the original.
- Remove the place alone, with the rest of EXIF left in the file. Rejected because EXIF also has serial numbers and a small copy of the photo before a cut. No program can read all notes of the makers.
- Delete no file because of its type. Rejected because a page with a script can then hide behind the name of a photo.
