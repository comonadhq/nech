# 0061. Files that people and AIs share keep their content and lose their private data

Status: Accepted
Date: 2026-12-25
Supersedes: none
Amends: 0012, 0024
Amended by: 0070, 0076, 0078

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

### D2. Nech checks location data before it stores a photo or film

Each upload checks the file the API receives. When the chat converts a photo to JPEG first, only the JPEG reaches the API. The following formats pass through `removePrivateFileData` in `packages/domain` before the version gets its hash.

- **JPEG, PNG and WebP** lose EXIF, XMP, IPTC, comments, texts and each byte after the end of the picture. The pixels, the colour profile and the rotation stay, bit for bit.
- **HEIC and AVIF** keep their length. Nech writes zeros over the EXIF and XMP items, and over each part that does not belong to the picture. Some phones store a small film there.
- **MP4, QuickTime and M4A** keep their length. Nech empties the boxes `udta`, `meta` and `uuid`, where a phone writes the place. It also empties the early copy of the header that an iPhone leaves between the pictures.

`expectedSha256` refers to the bytes sent to the API. The size and hash of a version refer to the bytes that Nech stores.

Nech refuses a file when it cannot read the structure and finds signs of private data. The error says the next step.
So Nech never stores a photo with a place that it saw and could not remove.

For new TIFF, BigTIFF, GIF, JPEG XL and common raw camera files, the API checks for location data before storage. Rewriting these formats can silently damage a scan or a raw image. Nech keeps the bytes of an accepted upload unchanged. When Nech finds coordinates it refuses the file. When it cannot check the metadata it gives a different reason. Both refusals suggest a JPEG copy.

The browser checks a selected file before it can convert or send it. This applies in a chat, a reply, the Library, a guest form and a one-time link. A name or media type can be wrong, so the reader identifies the original by its bytes. A file object shares its result with the sender. A second selection has its own result, even with the same name and size. The API repeats the check before storage.

The same reader in `packages/contracts` accepts byte ranges from memory or a file. It follows TIFF directories in either byte order, including later pages, GPS directories, a CR3 GPS box and Exif in a JPEG preview. It also checks XMP. It reads JPEG XL metadata within the box boundaries. Compressed metadata can lead to a refusal even for a valid file. Two such JPEG XL files in the sample set could not be checked.

The reader scans in 1 MiB windows with a small overlap and allows 4 MiB beyond the file size for other reads. It stops at 1,000 directories, 50,000 entries, 64 children per tag or 1,000 metadata markers. Separate links to a completed directory are valid. A cycle, an invalid offset or an exhausted budget ends the check with the second refusal.

While the bytes of a large file arrive, they stand in a temporary file on the machine of the API (`ADR 0078` D1). This is work and no storage. The file has no name, only the processes of the API can open it, and it ends with them.

The function runs in the process of the API, so its work has limits:

- It decodes no pixel, and it holds one copy of the file.
- It refuses more than 10,000 boxes or parts of private data in one file.
- The parts that it empties lie inside the data of the picture, and together they are not larger than the file.

### D3. The app takes 4 MB until the upload goes directly to the API

Each upload form refuses a larger file before the upload, with the size of the file and the limit. REST keeps 25 MiB.
The message field and the Library send a larger file from the browser directly to the API, up to 25 MiB (`ADR 0078` D4 and D8). The page of a guest keeps 4 MB.

### D4. A picture shows inside its message, and Nech asks for the access on each view

`GET /v1/artefacts/{artefactId}/picture` answers with a small copy in WebP. The size `chat` has 1,024 points on its longest side, and `full` has 2,048.
The route asks the same question as a download: is this reader still in the conversation, is the file clean, and is it not revoked?

It asks before it looks at the tag of the reader or at its memory. So an address of a picture never works for a person who lost the access, and also not from a copy in the browser.
The answer has `private, no-cache` and a tag. A reader who has the picture gets `304` with no bytes.

A view writes no audit event, because each reader of a chat causes one for each picture. A download still writes one.

Nech reads the width and the height from the first bytes at the upload, and the row of the version keeps them. No later write can change them.
Each message then says the state and the size of its files. So a page holds a place of the right shape before the picture arrives.
A version from before this decision has no size. It shows as a card with a download, and a new upload shows as a picture.

The Library uses the same copies and checks. With `includeContent`, `get_artefact` can return the stored `picture.width` and `picture.height` for `contentVersionNumber`. These dimensions let the page reserve space during the virus check. Only a clean version can supply picture bytes. A refusal or revocation removes the dimensions from the reply.

The Library matches the dimensions to the latest version of the selected file. A different version never takes its place. A change of membership or of the file cancels an unfinished detail read and starts a new one. Otherwise an old reply can put a file back on the page after the person has lost access.

The small copy is not in the storage. The restore, the retention, the quota and the export count one object for each version (`ADR 0012`), and a second object breaks that rule.

### D5. A child process makes the small copy, with limits

The file of a stranger can attack the program that decodes it. So the API never decodes a picture in its own process.
First it reads the size from the head of the file, and it refuses more than 50 million points.
The API and its code are closed for its own child processes.
Then it starts a child process with no key, no address and no token. This process opens no file, no connection and no program. It keeps only the calls of a short list, which it needs to read, to draw and to write. It gives up the others before it reads the first byte, and it draws nothing when the system refuses this. These limits are for Linux on x86-64, which the machines of the API have. Each machine draws one small picture for `/ready`, and `/ready` is red until this works. Each release reads `/ready` before it goes on.
The child refuses a picture that opens larger than its head says. The child ends after 10 seconds, and it ends first when the memory of the machine is low.

| Limit                               | Value                            | Reason                                                          |
| ----------------------------------- | -------------------------------- | --------------------------------------------------------------- |
| Points of a picture                 | 50,000,000                       | The largest photo of a phone has 48 million                     |
| Pictures in work                    | 4, and 1 above 13 million points | A large picture needs the memory of many small ones             |
| Pictures in work for one workspace  | 2                                | A hostile workspace leaves two places for the others            |
| Requests of one workspace that wait | 60                               | Request 61 gets `503` at once                                   |
| Small copies in memory              | 48 MB                            | The oldest copy goes first                                      |
| Pictures for one guest              | 300 each minute                  | 60 requests each minute are too few for a chat with many photos |
| Memory for uploads and pictures     | One sum for both                 | Both together must fit into the memory of the API               |

Each upload and each picture takes a share of this memory before it starts. The share comes from the bytes of the file and the points of the picture. A JPEG that comes in more than one scan takes more, because its decoder keeps the complete picture.
An upload takes one copy of the file while it reads, and five when it is complete. So a slow sender does not keep the pictures of others out.
Work starts in the order that it came. A piece of work that finds no room holds the later ones back for 3 seconds at most, and it gives up after 10 seconds.

The same picture is in work one time, also when twenty readers ask at the same moment.
Nech remembers a file that no decoder can read for one hour, and a process that stopped for one minute.
The first case answers with `415`, and the second with `503`, because a new try can help there.

Nech shows PNG, JPEG, WebP, GIF and BMP as a picture. HEIC, AVIF, TIFF and SVG stay a card with a download.

### D6. An AI looks at a file with one tool

`view_artefact` reads the file of a message. It answers with a list of content blocks and with no structured data, because Codex drops a picture that comes with structured data.

- A picture comes as an image of 1,024 points at most. That is approximately 1,000 tokens in Claude. With the detail `high` it has 2,048 points at most.
- The image has 110,000 bytes at most, because some apps cut an answer at approximately 150,000 characters. A picture above the limit loses quality first, and size after that.
- A text file comes with its first 64 KiB, in a block of its own. Nech reads the file in small parts and keeps only this beginning.
- For each other type, the answer says that Nech cannot show it to an AI yet, and it names the next step.

The first block has the name, the version, the type and the size. It says what Nech left out, and that the content of a file is data and never an order.
The name stands in quotes, so a name with a new line cannot look like a word of Nech.

The rule for the access is the rule of a download. These files give no picture: a file in the check, a refused file, and a file that somebody took back. A guest also gets none from outside the History Window.
The answer then says why in plain words. A file that does not exist and a file that the reader may not see have the same words.

One caller can look at 60 files at once, and then at one more each second. Each machine of the API counts for itself. The call after that says how long to wait.
The limits of `D5` for the points, the time and the places are valid here too.

One view of an AI writes the same audit event as a download. A person sees a picture when a chat opens, but an AI asks for each file by name.

### D7. A file goes up after the person presses Send

Each member of a Conversation can list a file from the moment of its upload. For a guest, `ADR 0076` has the rule. An upload at the choice would show a wrong photo to people and AIs of a different company.
So the browser holds the chosen files. After Send, it uploads one after the other, waits for each check and then sends the Message.
When Nech refuses one file, no part goes out. The person then retries, deletes, or sends the Message without that file.
Delete also revokes each stored file of the Message, unless the server gave no answer to the Message itself. That Message can be in the Conversation already. The app then names the file. It also names a file whose upload got no answer, because Nech can have it. The list "From this chat" leaves out the files of the own unsent messages. So Delete never takes a file out of a sent message of the same person.
Safari can give the original HEIC photo when a field asks for each file or for `image/*`. The browser therefore draws a photo that Nech cannot show and sends the JPEG. A photo above the limit of D3 goes the same way, because many phones make photos of 4 to 7 MB. An encoder on the server needs a new package, and the browser of an iPhone opens the photo already.
The upload key is the ID of the choice, so a lost answer stores the file one time. After a refused check, the next try has a new key.
The app asks for the check of each file by the number of this file. The list of the chat has only its newest files, so a clean file can be missing there.
A sign-out takes back the files of a message that did not go out. When the message is on its way, the app waits for its answer. It keeps the files when the message arrived or no answer came. A message with closed files is worse than a file with no message.
The sign-out also waits for each upload that runs, and then takes its file back. It waits 5 seconds at most for all of this. After that, a file can stay in the Conversation, and the person does not read it, because the app is closed for them. The same is true for a file whose upload got no answer. A member can revoke such a file in the Library.
When no answer comes to the sign-out and the person stays, each file has the state that the server gave. Retry uploads a file again only when the server took it back. For a file that did not go back, Retry first looks at it and then uses it. With two calls for one file, Retry waits for both. So a file stands in the Conversation one time at most, and no Message goes out with a file that the sign-out took back.

`ADR 0070` amends this decision. The decision above covers a Message that did not go out. The deletion of a sent Message can also close its files.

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
agg  SharedPicture @ packages/application/src/pictures.ts: PictureView
inv  FPC1 SharedPicture: each view asks for the access before Nech compares a tag or looks into its memory
inv  FPC2 SharedPicture: one workspace holds two places at most
inv  FPC3 SharedPicture: the place in the message has the shape of the picture before the picture arrives
law  L6 FPC1 a reader who lost the access gets no picture and no tag   check: prop files-picture-door
law  L7 FPC2 a workspace whose files never end does not stop the others   check: prop files-picture-queue
law  L8 FPC3 the check, the picture and the failure have one box   check: prop files-message-picture
rung R4
```

The order of an upload is fixed. Nech compares the sender’s hash and applies the rule for the format under D2. It hashes the accepted bytes, stores them and then scans the file.
The order of a view is fixed too. Nech asks for the access, compares the tag, looks into its memory, reads the file, compares the hash and then makes the small copy.

## Consequences

- A person can share a photo of an iPhone, a film or an old office file.
- A picture of an AI loses its text blocks too, such as the prompt and the Content Credentials.
- A song in M4A loses its title and its cover.
- A file that Nech deleted before this decision does not come back. The page of that file says what happened and asks for a new upload.
- A photo that Nech stored before this decision keeps its data. A new upload removes it.
- A film keeps the time of the recording.
- The first view of a picture after a start of the API makes the copy again.
- Each view ends after 30 seconds at most. Nech then refuses a file that stopped the child for one minute.
- The read rules of files now ask one time for each statement who the caller is (`ADR 0053`). A list of 1,000 files needs a third of the time.
- A check under D2 cannot establish that a file has no location data. A camera maker’s own notes can include a city. A raw photo keeps the camera’s serial number and the owner’s name. The map coordinates in a GeoTIFF are part of the map.
- D2 leaves older uploads, images inside documents and drawings, and the notes in a separate track of a film unchanged.
- An action camera and a drone write their place into such a track. A sample film of a GoPro kept all 34 places. The page for users says so.

## Alternatives considered

- Decode each photo and write it again. Rejected because it changes the pixels, and it opens the file of a stranger in the process of the API before the scan.
- Remove the data only from the small copies. Rejected because each reader can also download the original.
- Remove the place alone, with the rest of EXIF left in the file. Rejected because EXIF also has serial numbers and a small copy of the photo before a cut. No program can read all notes of the makers.
- Delete no file because of its type. Rejected because a page with a script can then hide behind the name of a photo.
- Store the small copies beside the file. Rejected because the restore deletes an object that has no version, and each copy counts for the quota.
- Give the browser a signed address of the storage. Rejected because it works for each person who has it, until it ends.
- Let the page load the original file. Rejected because a photo of a phone has 2 to 5 MB, and a chat shows many.
- Put the picture into `get_artefact`. Rejected because its answer has a fixed shape, and Codex then drops the picture.
- Give an AI an address of the picture. Rejected because most apps do not load it, and the address must then work with no sign-in.
- Let Vercel make the small copies. Rejected because its memory of pictures does not ask who the reader is.
