# 0076. A guest reads a version of an AI with the message that has it

Status: Accepted
Date: 2026-12-26
Supersedes: none
Amends: 0012, 0017, 0061, 0062, 0065, 0070, 0072

## Context

An AI can store a file and send it later in a Message. A Message of an AI for a guest can wait for the person of the AI (`ADR 0065`).
The file belongs to that Message, so both need the same moment of release.

An Artefact has versions, and each version has its own uploader (`ADR 0012`). A person can upload the first version and an AI the second.
So a rule about the complete file cannot say what a guest reads.

The guests of a Conversation have four kinds of History Window: no history, selected Threads, one Thread and the full history (`ADR 0017`).

## Decisions

### D1. A version of an AI shows to a guest through something that the guest reads

The uploader of the version decides. For a version of a person, the rule of `ADR 0017` for files stays complete.
A version of a Participant of the kind `agent` or `service` also needs one of these ways:

| Way      | The guest reads                                           |
| -------- | --------------------------------------------------------- |
| Message  | a Message that has this version as a file                 |
| Answer   | a sent answer that names this version as a source         |
| Handoff  | the Message of a Handoff that has this version as an item |
| Request  | the Message of the Request, when an AI made the file      |
| Own file | nothing more, because the file is only for this guest     |

The Request counts only when an AI made the file. Then the AI chose this Request for its file. A guest or a person can also put a file into a Request, and an AI can add a version to that file later. That version belongs to a new text, so it needs one of the other ways.
A guest who is an AI is an External Contact and no `agent`. So it reads its own file before it sends it.
A held text and a held answer are no Message and no answer yet. So their versions show after the yes of the person, and never after "Do not send".
When somebody deletes the only Message with a version, the version closes for the guest again.
What the guest wrote is no way for this guest.

### D2. The History Window comes first

The rule of `ADR 0017` for the complete file comes first, for each version. The ways of `D1` open nothing alone.
So a source of an answer stays closed for a guest whose History Window does not have the file. The card of the held answer says this before the press.

### D3. The guest gets the newest version that they can read

The list, the detail, the download, the picture and the text of a file all use this version. A guest who names a different version gets the refusal of a version that does not exist.
A file with no version for this guest is not in the list.

The title and the description come from the first version, and nobody can change them. A guest who cannot open the first version gets the file name of their newest version, and no description.

### D4. The origin of a file is no way

`sourceMessageId` says from where a file came. For a version of an AI, it never counts, also when the Message is the own Message of the AI.

### D5. The Message of an Approval stays

An Approval can name a version. When the History Window has the Message and the file, the guest reads the Message of the Approval. The Approval opens no file.
An Approval names its file for a guest only when the guest can open the version. Without it, the Approval shows no ID and no hash of a file.

### D6. A guest uses only a version that they can open

A guest names a version when they send a Message, make a Handoff, name a source, ask for an Approval or close a version. Nech refuses a version that this guest cannot open.
The refusal is the same as for a version that does not exist.
A Handoff of a guest can have a version that closes later. The page of the Handoff and its export then say `access_lost`.

### D7. Nothing tells a guest that a version waits

`ADR 0065` does not tell a guest that a text waits. The same is true for a version of a file:

- The time of the last change is the time of the newest version that the guest can open.
- A guest gets the live event of a file when they can open its newest version. They also get it when a version that they can open changes, and when somebody closes the file. After such a change, a later change of a hidden version of this file can send the event one more time. It has only the two IDs that the guest knows (issue 201).
- The answer to an upload has the number of the newest version that the guest can open.
- When a guest deletes a Message, a file with a version of a different Participant stays with the reason `elsewhere` (`ADR 0070 D4`).

### D8. One function answers for a full list

`private.files_of_guest` gives each file and version of one guest, with the mark if the version shows. The two read policies ask it one time for a statement (`ADR 0053`, `ADR 0066`).
The download and each check of one version ask the same function, so no second copy of the rule exists.
A member takes the first part of the policy, and PostgreSQL never runs the function for them.

### D9. The person opens the files of a text that waits for them

A yes counts only for what the person saw (`ADR 0062 D5`). So the person who can decide a held text or a held answer can also open its files.
This is true when the person is not in the Conversation, because the text belongs to their AI (`ADR 0072 D3`).

- The rule for this person is the rule of `ADR 0062 D2`, with the session of the person in the app or an API client. An AI, a service and a token never have this right.
- The person names the text and the file. The right opens only the exact versions of this text, and never the newest version by itself.
- The right ends with the decision and with the end of the text. It also ends when the AI gets a different person, leaves the Conversation or leaves the Workspace.
- The ID of the text is no key. A different person gets the refusal of a file that does not exist. An AI, a service and a guest get one refusal that is the same for each ID.
- The list, the download and the small picture take the ID of the text. No door for AIs takes it, and `view_artefact` stays as it is.

### D10. A file from a different Conversation stays closed

An AI can name a file from a different Conversation as a source of its answer. The person can be outside that Conversation too.
So this file shows only its name and the reason. The answer of the server and the page do not name the other Conversation.
A file that only the AI can open, such as its own export, shows its name and its own reason.
When somebody took such a file back, the page says only that the file is no longer here. It then gives no name.

### D11. One opening makes one record

The audit gets `held_text.files_opened` when the person opens a text with files, and `held_text.file_downloaded` for each download. Both name the held text and the versions that the person can open. A text with only closed files, or files that somebody took back, makes no record. The small picture makes no record of its own, as in a chat (`ADR 0061`).
A page reads the list one time for each opening. A change of the window or of the connection reads nothing again, and only a press on "Try again" does.
On the Knowledge page, a text counts as opened when its card comes into view, or when the address has its large picture.
The large picture stands in the address as `heldPicture`. It is one step of the history, by the rules of `ADR 0043 D10`.

### D12. The yes waits for the look

"Send" waits until the list is there and until each picture loaded or failed. "Do not send" never waits.
A changed answer goes out with no source, so it does not wait for the files. A changed Message still waits.
When the list does not load, "Send" works, and the page says that the person sends the files without a look. A fault of the storage must not hold the answer to a customer.

## Domain and effects

Terms. Workspace, Participant, Conversation, Message, Artefact, External Contact, History Window, Handoff, Request, Approval, Pending Answer

None. `docs/plans/guest-files.md` holds the executable domain block.

## Consequences

- The result of a Request goes to its guest without a yes of the person (`ADR 0065`). Its file goes the same way. When somebody closes this limit, the text and the file must go together.
- A colleague in the same Workspace lists a file from the moment of its upload (`ADR 0061 D7`). For colleagues, an AI still only has the instruction.
- A file that an AI stored without a Message is not in the list of a guest. A member shows it when they send it in a Message.
- The page of the guest reads its files again when a Message arrives, changes or goes away.
- One series of numbers counts the versions of a file. A guest who adds a version can see that a number is missing.
- An Approval that a person gave stays good for the guest who asked for it, also when the version closes for them later. The file must stay in their History Window.
- A guest who sends a version on loses it when somebody deletes the first Message with it. A second guest who got it from them keeps it.
- The test machine read the list of a guest with 1,000 files in approximately 0.1 second, also under a high load. The rule before needed 3 to 11 seconds. With 8,000 files, the list needed 0.4 second.
- A person can read a file of a Conversation that they are not in. Their own AI chose this file for a text in their name, and the audit has the record.
- After the decision, the page shows only the names of the files. The bytes of a picture can stay in the browser, but each new request asks the server first.
- An open app of the last release shows only the names, as before. A new app before the new API says that it could not show the files.
- Between the migration and the new API, a guest can see a file without the facts of its version. Each version that opens there also opens under this rule.

## Alternatives considered

- The uploader of the complete file decides. Rejected because an AI can add a version to a file of a person.
- A version waits as a new state of the scan. Rejected because the same file can wait for one reader and be open for another.
- The API filters the list. Rejected because each door then needs its own copy, and a page of the list has gaps.
- The rule asks for each file one time. Rejected because a list with 1,000 files then took more than 4 seconds.
- An Approval opens its file. Rejected because the AI writes the Approval, and nobody says yes to its text first.
- The person becomes a member of the Conversation for the look. Rejected because each member then sees a new reader, and the person reads all other Messages.
- A signed address opens the files. Rejected because an address must not work for a person who lost the access (`ADR 0012`).
- "Send" stays off when the list does not load. Rejected because a fault of the storage then stops each answer with a file.
