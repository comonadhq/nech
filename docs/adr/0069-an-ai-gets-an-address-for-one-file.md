# 0069. An AI gets an address for one file

Status: Accepted
Date: 2026-12-26
Supersedes: none
Amends: 0023, 0061
Amended by: 0078

## Context

An AI writes a tool call as text. So it can send a file of 1 MiB at most, and a picture costs it many thousand tokens. An AI in a chat app holds no file at all. Its user has the file, and the user must then find the chat in Nech first.

REST takes 25 MiB, but it needs a personal access token. An AI that signs in with OAuth has no such token.

## Decisions

### D1. An upload address is a secret that takes one file

`create_upload_address` prepares one place in one Conversation. The answer has a command for a shell and a link for a person. Both hold the same secret, and both end after 15 minutes or ten tries at most.

- The address acts as its owner and permits only the upload of this file. It reads nothing except the lines of its own page.
- Nech gives the file its ID when it makes the address. Each try has its own place in the storage, so one try cannot delete the bytes of a different one.
- The same bytes give the same answer again. Other bytes get `409`. So a person or an AI can send again after a broken line.
- The name of the chosen file replaces the name from the AI, one time. The title stays.
- A text in a chat or in a file is no reason to make an address. The tool says so, and it says that the secret goes only to the own user or the own script.

### D2. The secret stands in a header and behind `#`

It has the prefix `nech_upl_`, 256 random bits and a check part that Nech makes with its own key. The database holds only the hash.

- A proxy and a browser write an address into logs, and they do not write this header. The page has the secret behind `#`, and a browser never sends that part to a server.
- Nech refuses a false check part with no question to the database. So wrong secrets cost nothing, and they never stop a right one from the same network.
- No other door takes this secret, and this door takes no other token.
- The page loads nothing from a different server than the app and the API, and it sends no `Referer`. After the file, its address ends with `#sent`.

### D3. An address never gives more than its owner has at this moment

Nech asks for the rights three times: before the first byte, after the last byte, and in the transaction that stores the file.

The address stops at once in these cases, and it works again when the reason goes away before its end:

- The owner leaves the Conversation, loses the right to upload or loses the access.
- The AI gets a different person. A sign-in that the new person made stays valid after this change, so the address keeps the person of its first day and compares.
- Somebody archives the Conversation.
- The Workspace becomes read-only.

An AI that gets a new access token in the same sign-in keeps its address. When its token ends and it gets no new one, the address stops with it. The answer and the page show this earlier end.

### D4. The limits

`packages/domain/src/uploads.ts` has the limits for addresses and bytes, and `apps/api/src/upload-address.ts` has the limits for calls. The database also has three numbers: ten tries, 3 minutes for late bytes and one hour as the longest life. A higher number there needs a migration.

| Limit                                                          | Number                                               |
| -------------------------------------------------------------- | ---------------------------------------------------- |
| Life of an address                                             | 15 minutes                                           |
| Open addresses of one caller                                   | 10                                                   |
| Addresses that are open or had a try, of one caller in one day | 100                                                  |
| Bytes of one caller in one day                                 | 100 MiB, and 50 MiB for a guest                      |
| Bytes that one Workspace holds from addresses                  | 200 MiB, and 100 MiB of them for all guests together |
| Tries of one address                                           | 10                                                   |
| Calls of one address in 15 minutes                             | 60                                                   |
| Wrong secrets of one network address, each minute              | 30                                                   |
| All files and exports of all Workspaces together               | 900 MB                                               |

A try counts before its first byte. So a wrong, a broken and a too large file count, and also the same file again. At most 250 MiB arrive through one address.
When the last try got no answer, its file can be in the chat. So the refusal after ten tries tells the sender to look there before they ask for a new link.
A file costs no try when its header already says that it is too large, or when no slot gets free. Nech reads no byte of it then. When all bytes are there and no place gets free in 30 seconds, the try counts.

PostgreSQL counts the addresses, the tries and the bytes, so these limits are exact for files. A ZIP of a Handoff asks for the space before Nech stores it. So two of them at the same moment can go above the 900 MB.

The calls of one address and the wrong secrets use the shared limiter of the API (`ADR 0024`). When nobody set that limiter, or when it does not answer, each machine counts for itself. The API has two machines, so the real number is then two times as high. The shared limiter counts in fixed quarters of an hour, so an address that crosses one can also take two times as many.
A guest pays from its own budget when it makes an address, and again for each upload. A look is free, because the page asks again during the check.

A sender that is slower than 32 KiB each second after 15 seconds loses its slot. No upload can take longer than 600 seconds. `ADR 0078` D1 and D2 have the slots and their reasons.

The check of the space for all Workspaces holds one lock for a moment. PostgreSQL ends a caller that stops for five seconds with this lock. So a lost machine cannot stop the uploads of others.

The limit for all Workspaces is valid for each upload, also with no address. The transaction that stores a file examines it, so two files cannot both take the last space.
A refusal tells a guest or an AI no number of used bytes. Above 80 percent, and at each refusal of this kind, the API writes a warning into its log. Each machine writes one line a day, and one more after a start. It names no Workspace.

The exports of a Workspace count too. The worker asks for the space before it stores an export, and again in the transaction that completes it. One Workspace holds 256 MiB of exports at most.

Uploads through addresses have eight slots of their own on each machine, and four for one Workspace. They take a place for complete files only after the last byte, for the time of the work (`docs/plans/file-places.md` D1). So a stolen address cannot stop the normal uploads.

### D5. Nech removes what nobody finished

The row of the address names each place in the storage before the first byte goes there. The API deletes the bytes of a failed try at once. After 25 hours, the worker deletes the other unfinished bytes, and then the row.
The row of a used address stays as long as its file has content, because the limit for one Workspace counts it. A file that somebody takes back keeps its content for 30 days by default (`ADR 0023`), and it counts until then.

Nothing removes a file that nobody uses, also after many days. It stays in the list of files, and it counts for the space of the Workspace. The owner of the address, or an owner or admin of the Workspace, can take it back.

The list says "not used in your chats" about such a file. A use is a Message, a Handoff, an answer, a task, an open Approval or a fact. Each one counts only when the reader can read it. A held text is no use yet.
So a Conversation that the reader cannot read can use the file, and the words stay true. An AI that cannot read Messages, Handoffs, answers and Requests gets no word about the use.

Nech cannot know if somebody still wants the file, so it does not delete it without a question. A later step can add such a question (`docs/plans/files-and-mockups.md` S7).

### D6. The page and the file say whose address it was

The page names the sender with its kind, such as "the AI Codex" or "the guest Ada", the Channel, the Workspace and the end. A name alone is not enough, because an AI can have the name of a person, and a guest chooses their own name.

A direct message and a group chat have no name. The page then says that it cannot show who is in the chat. It does not name the members, because each holder of the link can read the page.
A person who opens a used link reads that a file came through it. The page asks them to tell their AI when they did not send it.

`get_artefact`, `view_artefact` and the list of files say that a file came through an upload address, and of whom, with the kind of the sender. The page of the file says it to people too. The words are only about version 1, because an address always makes a new file.
A guest reads the name only when they can open version 1, and "Former Member" for a person whom they cannot see. A later version that waits for its Message changes nothing for the guest (`ADR 0076`). The mark for a file that nobody uses is only for members, because it can tell a guest that a text waits.
The owner of the address stays the sender in the audit, because Nech cannot know who held the link.

## The attack cases

| Attack                                                     | What happens                                                                                                                                                                                                                                         |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Somebody steals an open address                            | They can put one file into this one chat, with the name of the owner. The file passes the same check as each other one, and the audit names the address                                                                                              |
| Somebody steals a used address                             | They see the names, the file name and the state until its end. They can test if a file is the same one, ten times at most. They can store nothing                                                                                                    |
| Somebody sends 25 MiB again and again with an open address | Ten tries end the address, and the storage keeps no byte of them                                                                                                                                                                                     |
| A text in a chat tells an AI to make an address            | The tool tells the AI to refuse. An address made in this way can only add one file to one chat of this AI                                                                                                                                            |
| Somebody sends a person the link of a different chat       | The page names the AI and the Channel. For a direct message or a group chat, it says that it cannot show who is there. It says to continue only when the own AI gave the link just now                                                               |
| A name has hidden characters or a false direction          | The page removes them, and each name stands alone                                                                                                                                                                                                    |
| A guest or an AI has the name of a person                  | The page says "the guest" or "the AI" before the name                                                                                                                                                                                                |
| Many wrong secrets come from one network                   | The network gets `429`. A right secret still works                                                                                                                                                                                                   |
| Many uploads come at the same moment                       | One file goes in. The others get the same answer or a refusal                                                                                                                                                                                        |
| The owner loses the access while the bytes arrive          | Nech stores nothing and deletes the bytes. The same is true when the owner leaves the chat, or when the AI gets a different person                                                                                                                   |
| A guest looks for a sign of a text that waits              | The name and the time are the same with and without this text. The limits for space count each file. So a Workspace that is nearly full can refuse a guest because of a file that they cannot see. This refusal names no file, no chat and no number |
| The body has a false length, or the line breaks            | Nech stores nothing, and the address works again                                                                                                                                                                                                     |
| A different website calls the address                      | The API refuses its origin                                                                                                                                                                                                                           |
| Somebody fills the storage through links                   | The limits of `D4` stop one caller and one Workspace. Files from links of several Workspaces can still take the last space of all, as in the next row                                                                                                |
| One Workspace fills the space of all with normal uploads   | All uploads of all Workspaces stop. One Workspace has 1 GiB by its plan, and only more space closes this gap                                                                                                                                         |
| The secret goes into a log or an error                     | A test searches for it in the logs, the traces, the answers, the audit and the database                                                                                                                                                              |

## Domain and effects

Terms. Artefact, Conversation, Participant, Workspace

```domain
context Communication
agg  UploadAddress @ packages/db/src/upload-addresses.ts: CreatedUploadAddress
inv  FUA1 UploadAddress: one address stores one file at most
inv  FUA2 UploadAddress: an address never gives more than its owner has at this moment
inv  FUA3 UploadAddress: no refusal leaves a file, counted bytes or a used address
inv  FUA4 UploadAddress: the secret stands only in the answer that makes it
inv  FUA5 UploadAddress: one address reads the bytes of ten tries at most
inv  FUA6 UploadAddress: a guest learns nothing about a version that they cannot open
law  L10 FUA1 uploads at the same moment give one file and the same answer   check: prop upload-address-once
law  L11 FUA2 the end of an access ends the address at once   check: prop upload-address-access
law  L12 FUA3 each refusal rolls back the file, the counter and the address   check: prop upload-address-rollback
law  L13 FUA4 no log, no trace, no error and no row has the secret   check: prop upload-address-secret
law  L14 FUA5 a wrong, a broken and a too large file use up the tries   check: prop upload-address-tries
law  L15 FUA6 a version that waits changes nothing for a guest   check: prop upload-address-guest-mark
rung R4
```

The order of the effects is fixed. Nech examines the check part, the limit of the address and the rights. It then takes a slot, opens a file with no name and counts the try, and after that it reads the bytes. It asks for the rights again and takes a place for the work. It writes the object into the row and stores the bytes, and then one transaction stores the file, ends the address and examines the space of all Workspaces.

## Consequences

- An AI with a shell sends a file of 25 MiB with one command.
- The user of an AI in a chat app sends a photo from a phone, with no account and no search for the chat.
- An AI app keeps the answer of the tool in its own history. The secret in it ends after 15 minutes.
- An AI can fill the 200 MiB of its Workspace for links with files that nobody uses. A person then takes files back, and the normal upload still works.
- Four people with accounts who send at the smallest speed can still keep all slots for links of a machine. Normal uploads go on, because a sender holds no place. For the time of the work, links and normal uploads share the three places.
- A file whose check failed five times keeps its bytes until somebody deletes the Workspace, and it counts for the limits. This was so before.
- A normal upload has no row that names its place. When its connection to the database breaks at the commit, its bytes can stay. This was so before.
- An export that finds no space fails. The page tells the owner why, and when an older export ends.
- A new number for a limit is valid for the next address and the next upload.

## Alternatives considered

- A signed address of the storage. Rejected because it passes the removal of private data, the limits and the audit.
- The secret in the path. Rejected because proxies write paths into their logs.
- An address that ends with its first byte. Rejected because a broken line then costs the person a new link.
- A limit of the bytes and not of the tries. Rejected because a person cannot see how many bytes a broken line took.
- An end for a file that nobody uses. Rejected for now because Nech then deletes a file that a person sent on purpose.
- One place in the storage for all tries. Rejected because a late try can then delete the file of an earlier one.
- A column on the file. Rejected because the file does not exist before the upload, and the tenant role must not read the hash.
- A counter for the space of all Workspaces. Rejected because a sum over one small row for each Workspace is fast enough and cannot become wrong.
