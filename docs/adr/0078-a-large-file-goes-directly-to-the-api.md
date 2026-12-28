# 0078. A large file goes directly to the API, and a slow line holds no place

Status: Accepted
Date: 2026-12-26
Supersedes: none
Amends: 0061, 0069

## Context

A person sends a film of 18 MB from a phone. The app refuses it, because the host of the app server takes no body above 4.5 MB. REST and an upload address take 25 MiB directly at the API (`ADR 0069`).

Each machine of the API has three places for complete files, because the check of a file needs all of its bytes in memory (`docs/plans/file-places.md`). Today a call takes its place before the first byte.
The app server takes the slow line of a phone and passes the file on fast. So a place is free again after a short time.

An upload that goes directly to the API brings the slow line with it. At 2 Mbit each second, 25 MiB hold a place for 109 seconds. When ten people send at the same moment, six of them get no place.

## Decisions

### D1. The API receives the bytes first and works after the last byte

The API writes the bytes of an upload address into a temporary file. This needs a receiving slot and no place. After the last byte, the API asks for the rights again and takes a place. Then the order of `ADR 0069` runs with no change.

- The API opens the temporary file, removes its name at once and keeps only the open file. So only the processes of the API can read it, and it ends with them.
- A child process, such as the one for small pictures, does not get the open file. It cannot open the file through the API either, because the API is closed for its own child processes (`ADR 0061` D5).
- The temporary folder of a machine at Fly stands on its root disk and not in memory. This disk has the same limits as a volume, so our machine writes 16 MiB each second ([Fly Volumes](https://fly.io/docs/volumes/overview/)).
- The temporary file lasts only for the upload. Nech applies the location rule for the format it receives before storage (`ADR 0061` D2).
- A line that breaks costs one try of the address and no place.
- The limit of one place for the addresses of a Workspace goes away. An address now holds a place for the time of the work only, like each other upload.

### D2. The receiving has its own limits

| Limit                        | Number                                |
| ---------------------------- | ------------------------------------- |
| Slots of one machine         | 16                                    |
| Slots of one Workspace       | 10                                    |
| Slots of one member          | 2                                     |
| Slots of one guest           | 1                                     |
| Slots for the links of an AI | 8, and 4 of one Workspace             |
| Wait for a slot              | 30 seconds, for 2 files of one sender |
| Longest time for the bytes   | 600 seconds                           |
| Slowest line                 | 32 KiB each second after 15 seconds   |

- So 25 MiB need a line of 0.35 Mbit each second, and not 1.8.
- The links have 8 of the 16 slots at most. So a stolen link never stops the files of the people. The links have no reserve, so a link waits when files of the app hold all slots.
- A person has two slots for files of the app in all Workspaces together. A link that this person made does not count there.
- The database takes bytes for three minutes after the end of an address (`ADR 0069` D4). An address can also end earlier with the sign-in of its AI. At each of these moments, the API asks the database again, and then each 5 seconds. So the receiving stops soon after the database refuses the bytes, and it goes on when the AI renewed its sign-in. When the database does not answer, the receiving goes on too, and the question after the last byte decides. The answer says that the link ended.
- A browser shows an early refusal only after it sent its last byte. So a person with a slow line can wait for minutes until the page says why. In the app, D4 asks before the first byte. The page of a link has this limit still.
- When no slot gets free in 30 seconds, the API answers `503` with `Retry-After` and reads no byte. The command of an AI tries again for two minutes. A sender who leaves while a large file is on its way keeps its position in the queue until then.
- When all bytes are there and no place gets free, the answer is the same `503`. The try counts then, and after the last try the answer asks for a new link.

### D3. The API measures each part of the work

The metrics have these times:

- the wait for a slot
- the receiving of the bytes
- the wait for a place
- the read of the temporary file, the rights, the private data, the hash, the storage and the transaction

They also count broken lines, slow lines, and calls with no slot, no place or no disk. They name no Workspace and no file. When the disk takes no file, the log has the reason of the system.

The answer to a stored file has the times of its own upload in the header `Server-Timing`: read, rights, check, storage and transaction. It has fixed names and numbers. So the sender reads them with one command, and nobody needs access to the machine.
A member and the AI of a member get this header. A guest, a refusal and a repeated answer get none. The wait for a place is not in it. A sender can still calculate this wait, and it says only that the machine was busy.

A container with 1 GB of memory and 16 MiB each second for the disk gave these times for 25 MiB:

| Part                                      | 2 processors   | A quarter of one |
| ----------------------------------------- | -------------- | ---------------- |
| Read the file, when the disk must give it | 1.5 seconds    | 1.5 seconds      |
| Read the file, when it is still in memory | 0.02 seconds   | 0.03 seconds     |
| Type, private data and hash               | 0.02 to 0.13 s | 0.02 to 0.5 s    |

Eight files of 25 MiB arrived at the same moment over fast lines, in the same container with 2 processors:

| Disk                                     | Last byte sent after | Last answer after | Highest memory of the API |
| ---------------------------------------- | -------------------- | ----------------- | ------------------------- |
| 16 MiB each second                       | 1.2 seconds          | 13.6 seconds      | 352 MiB                   |
| 16 MiB each second, and each write waits | 8.6 seconds          | 14.4 seconds      | 347 MiB                   |

The API had 168 to 170 MiB before. While all eight files arrived, it took 94 MiB more at most, for 200 MiB of files. The other part is the work after the last byte, with three files at the same time.

One machine has 16 slots. So 16 files of 25 MiB arrived at the same moment in the same container, from two Workspaces. The storage of each file took one second:

| Disk               | Last byte sent after | Last answer after | Highest memory of the API |
| ------------------ | -------------------- | ----------------- | ------------------------- |
| Fast               | 1.3 seconds          | 7.6 seconds       | 399 MiB                   |
| 16 MiB each second | 17 seconds           | 31 seconds        | 394 MiB                   |

Each of the 16 files got its answer. They need 47 MiB more than eight files, because only a file with a place stands in the memory.

Two files of 25 MiB went to the live API on 2026-12-26, one after the other. The line had 47 Mbit each second:

| Part                                    | File 1 | File 2  |
| --------------------------------------- | ------ | ------- |
| Rights                                  | 86 ms  | 80 ms   |
| Read the file, which is still in memory | 20 ms  | 47 ms   |
| Type, private data and hash             | 20 ms  | 20 ms   |
| Storage                                 | 977 ms | 1013 ms |
| Transaction                             | 68 ms  | 52 ms   |
| The whole call, with the line           | 5.85 s | 5.82 s  |

So the work holds a place for 1.2 seconds. Above 5 seconds, the last of ten people on one machine gets no place in its 30 seconds. Nobody measured several files at the same moment in the live API.

The API reads and writes the file without a stop of its other work. One read of 1.5 seconds in one piece stops each message and each picture of this machine for that time.

### D4. The app server asks for the address, and the browser sends the bytes

This part is the second step. It uses the door and the secret of `ADR 0069`.

1. The browser asks the app server to start, with the chat, the name, the type, the exact size and the key of the choice.
2. The app server asks the API with the right of the person. The API examines the right, the chat, the space and the limits. A refusal comes here, before one byte moves.
3. The answer has the IDs, when a file with this key is there. Or it has a secret for one file.
4. The browser sends the bytes with the secret in the header. The secret stands only in the memory of the page.
5. Delete, Stop and the sign-out close the address. The answer names a file that is there already, so the app can take it back.

No token of a person reaches the browser.

- The two doors are `POST /v1/artefacts/uploads` and `POST /v1/artefacts/uploads/close`. They are for people only.
- The bytes must have the exact size of the start. The name and the type come from the start too, and the page of a link shows nothing for this secret.
- The API of the last release does not find an address of the app. So no old machine takes a file without its size and its key, and the app starts again.
- A sign-out closes the uploads of its own page. This limit stays: a different open tab learns the sign-out with its next call. An upload that ends there before leaves a file without a message, as a small file does today. The person finds it in the Library.
- The task `sweep-retention` of the worker deletes each address 25 hours after its end, with its title, its file name and its description. An address with a stored file stays as long as the file.

### D5. An address of the app is no link

- The database keeps the kind of an address. An AI cannot make the kind of the app.
- A file of the app has no words about an upload link, and it does not count for the limits of links.
- The database takes only a file with the key of the start into this address.
- The stored file has the key of the choice. So a lost answer never stores a file two times, also when the address is gone.
- A new start with the same key ends the old address and makes a new one. When the last transaction of the old file runs, the start waits for it and then names this file. It waits 8 seconds at most. A caller that disappears in a transaction keeps its locks for 5 seconds. Before this moment the old file ends, and all bytes go out again. So the app waits some seconds when it sent the last byte and got no answer.
- Only a member of the chat learns that a file with this key is there, also at the close.
- The close says if the caller is a member. A person who is not in the chat gets the same answer with a file and with no file. So the app does not read it as "no file is there".
- The API asks the database each 5 seconds while the bytes of the app arrive. So a closed upload loses its line and its slot, also on a different machine.
- One person sends 300 MiB in one day at most, in all present Workspaces together. An open upload keeps its part of it, and a closed or ended one gives it back. A person has 10 open uploads in one Workspace.
- This limit stays: the bytes in a Workspace that the person left do not count for the day. The space of all Workspaces still has its limit.
- A person starts 1,000 times in one day in one Workspace at most, and a new start of the same file counts too. So each file above 4 MB of a full day can start 10 times, for example in a train.
- The bytes of a guest count together with the links of this guest.

### D6. Small files and photos stay on their way

The API checks the bytes it receives for camera coordinates in TIFF, GIF, JPEG XL and common raw photos (`ADR 0061` D2). It refuses a location and unreadable metadata separately. This API change shipped before the browser accepted larger originals. Roll back the browser change first if both must go back.

- A file of up to 4 MB goes through the app server, as before. Old tabs and a return to an older API need this way in any case.
- For a small file, the API answers 503 with `Retry-After` when nothing was saved. It answers 504 when the database did not say if the file is there.
- The app reads only a 503 with `Retry-After` as "nothing was saved". Each other failure of a server leaves a doubt, also a 504 of a proxy with a page of its own. So an older API or an older app server never makes a false promise.
- After 503 and 504 the message field sends the same key again by itself. A doubt of one try stays when the next try finds a busy API.
- The chat can convert a photo to a smaller JPEG before sending it. In that case the API checks only the JPEG. The space of all Workspaces together is 900 MB, and a chat shows no more points than the JPEG has.
- When the browser cannot open such a photo, it goes out as it is only when the API removes its place. This holds for JPEG, PNG, WebP, HEIC, HEIF and AVIF.
- The app checks the selected original before any conversion or upload. A TIFF, GIF, JPEG XL or common raw photo that passes goes out unchanged up to 25 MiB. A wrong name or media type cannot turn a checked original into a JPEG.
- Send waits for all selected files. A refusal leaves the draft and files in place. Removing a file or choosing a replacement works during the check. A late result belongs only to the original file object.
- An SVG above 4 MB stays in the field with the reason. A BMP above 4 MB does too when the browser cannot convert it.
- A design file, such as one of Photoshop, goes out as each document does. Its data stays in it.
- The Library sends a photo in its original format, up to 25 MiB.
- The Library keeps the 4 MB limit for SVG and BMP.
- A chat shows the small picture of such an original, and **Download** gives the original. The process for small pictures needs 1.3 seconds for a JPEG of 25 MB with 49 megapixels on two processors. Its limit is 10 seconds.
- The page of a guest stays at 4 MB until there is more space. The database knows guests already, so this needs no new migration. The doors refuse them until then.

### D7. A broken line starts again at zero

The app starts again two times by itself, and then the person decides. It first asks if the file is there, so no byte goes out two times after a lost answer.
A release of the API also breaks an upload that needs more than ten seconds.

- After the last byte, the app waits 5 seconds before it asks. The work after the bytes needs approximately 1.2 seconds.
- A browser does not always report a dead line. So the app ends a call with no byte for 60 seconds, and after the last byte for 190 seconds. Both are longer than each wait of the API, and one test compares the numbers.
- When the browser says that the person saves data, the app sends the bytes one time only.
- A start with no answer costs no try. The app asks again each 5 seconds. Two minutes with no answer are the end, and they begin again when the person comes back.
- When the person loses the chat after the last bytes left, a note names the file and the chat. In the Library, only a member of the chat can revoke the file: its sender, or an owner or admin of the Workspace.
- The page of a chat is the only place of a message that did not go out. When this chat is no longer in the list of the person, the message moves into a note. Its text also stays in the field of the chat, so a load of the page does not lose it. A message that perhaps arrived stays.
- The app remembers if the last bytes left. When they did not, no file can be there, and the tile says that the connection broke. When they did, the tile says that Nech does not know it.
- Delete and "Send without" of such a file close the upload with its key. The answer names the file that they take back. A warning comes only when nobody knows the answer.
- The API can still work on a small file when it finds no file with the key. So a small file with a lost answer keeps its warning.
- One large file of a tab goes out at a time. So a person does not take both of their slots and then wait.

A phone can stop a page that the person does not see, and it can remove the page with no event. No way around this works in all main browsers. So an upload needs the open page:

- The app asks for a screen that stays on while it sends or asks. While it waits for a connection or for the person, the screen can go dark.
- When the person comes back, the app starts again. A line that broke while the page was hidden does not count as a try. The same holds for a line that broke because the device had no connection, and when the API gave the line up in this time. Six sends of one file are the end.
- On a device with touch, one line says that the app must stay open until the message is out. A screen reader hears it, and it hears each new state one time. It never hears each percent.
- A page that the phone removed loses its chosen files. The address ends by itself after 15 minutes.
- When a different person signs in to the same browser, the page loads again and the bytes stop.

### D8. An upload of the Library has no message

The Library uses the way of the chat, with the same tile, the same words and the same row of large files. No message holds the file, so the form has rules of its own:

- The work of the form ends when Nech has the file. The list shows the virus check. The app never opens the new file by itself, because a person can work in the list during an upload. The form has the button **Open**.
- The upload, the file and the texts belong to the tab and not to the page. They stay when the person opens a different page of the app, and a different person never sees them.
- No chat is chosen in advance, because the first chat of a list can change. Only the address of the page can name one, with `conversationId`.
- Only a file above 4 MB has **Stop**. A smaller one needs a second or two.
- The app never takes back a file of the Library. When Stop came too late, the form says in which chat the file is.
- One press has one key. When nobody knows if the file arrived, the form stays closed, and **Try again** sends the same file, chat and texts with the same key. So a lost answer never makes a second file. **Remove** opens the form again.
- Such a doubt ends only with a clear answer about this key: the file is there, no file is there, or the API refuses it. A start that gives an address also says that no file is there. Stop, a busy API, no answer and a file that changed on the device keep the doubt. A file that never left the device makes no doubt.
- The API tells a person who lost the chat nothing about it. So the form opens then, and its words keep the doubt.
- When an upload fails while the person is on a different page, a note there names the reason and leads to the form.
- Sign-out and the browser's warning before a reload or tab close use the same list of unfinished Library drafts. Counting running uploads misses a chosen file, a title or description, a stopped upload and a failed one. A chat choice alone and a confirmed arrival leave no draft.
- Sign-out names each file and looks up the workspace by ID in the current list. It omits the person's text. A lost answer can mean the file is already in the chat, even when a later retry loses access. The warning keeps this distinction. The list updates while the question is open. Confirming sign-out tries to stop running uploads.

## The attack cases

| Attack                                    | What happens                                                                                                                                                                       |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Many slow senders hold all slots          | Only large files and links wait. Small files, messages and pictures go on                                                                                                          |
| Somebody fills the disk of a machine      | 16 slots hold 400 MiB at most. The API stops above the declared size                                                                                                               |
| Somebody reads a raw photo on the disk    | The file has no name, and no child process gets it. It is gone when the work or the process ends                                                                                   |
| Somebody steals the secret of the app     | They store one file of the exact size in one chat, for 15 minutes. The answer names the file, and they can test if a file is the same one, ten times at most. They read no content |
| Somebody holds the slots of a person      | Stop or a new start ends the old lines in 5 seconds                                                                                                                                |
| An AI wants the limits of a person        | The start refuses each AI, and the kind of an address comes from the server                                                                                                        |
| A person fills the space with small files | This gap stays. The present way and REST have no limit for one day                                                                                                                 |

## Domain and effects

Terms. Artefact, Conversation, Participant, Workspace

```domain
context Platform
agg  FileReceiver @ apps/api/src/file-receiver.ts: FileReceiver
inv  FLR1 FileReceiver: a line that sends holds a slot and no place
inv  FLR2 FileReceiver: each call gives its slot and its file back, however it ends
inv  FLR3 FileReceiver: no byte arrives after the moment when the database refuses it
law  L1 FLR1 ten slow senders and one small file work at the same time   check: prop file-receiver-slow
law  L2 FLR2 an answer, a refusal, a broken line and a stop free the slot and the disk   check: prop file-receiver-end
law  L3 FLR3 the receiving stops when the late time of the address is over   check: prop file-receiver-late
rung R4
```

## Consequences

- A link of an AI works on a slow phone, and it no longer waits behind one other link of its Workspace.
- The raw bytes of an upload touch the disk of the machine for the time of the upload.
- The disk of a machine writes 16 MiB each second for all slots together. When the lines are faster than the disk, the system first keeps up to 164 MiB of the bytes in its own memory. After that the senders wait. The API collects no complete file while it receives.
- A wrong file costs the complete time of its line, because the API examines its content after the last byte.
- REST with a personal token still holds a place while its bytes arrive.

## Alternatives considered

- Parts through the app server. Rejected because the parts put a raw photo into the storage before Nech removes its place. Each file also crosses the network six times.
- A closed room in the storage with a signed address. Rejected for the same reason, and because nobody can end one signed address.
- The bytes in memory in place of the disk. Rejected because four uploads then take the memory that pictures need.
- A place for each sender. Rejected because more places need more memory for the work.
- A longer wait of a release for uploads. Rejected for now, because each live stream counts as a call that runs.
