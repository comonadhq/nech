# 0070. Files follow their message

Status: Accepted
Date: 2026-12-26
Supersedes: none
Amends: 0013, 0015, 0061, 0065
Amended by: 0076

## Context

A person who sends a photo often has nothing to write. Nech refused such a Message, so people wrote a full stop.

A person who deletes a Message also expects that its photo goes away. The photo stayed, and each member found it in the Library.
The browser cannot close the gap with two calls. A lost second call leaves a file that no Message shows, and the other order leaves a Message with a closed file.
Something else can also use the same file, such as an Approval or a fact. A closed file breaks that use without a word.

## Decisions

### D1. A Message has a text or a file

The list of text blocks can be empty when the Message has at least one Artefact Version. Nech refuses a Message with no text and no file.

The stored Message then has only `artefact_ref` blocks and never an empty list. An open old tab, the page of a guest and the command line read this form already.
An edit still needs a text. A Message with only files gets its first text through an edit.
Where Nech shows the start of a Message, it shows the name of the one file or the number of files.

### D2. A held Message can have only files

The text of an AI for an outsider waits for its person (`ADR 0065`). A Message with only files waits in the same way.
The key of what the person saw contains the files too. So a refused file does not go out again, and a different file can.

### D3. The database closes the files in the transaction of the deletion

One function deletes the Message and closes its files. It returns each file with the result, so a person and an AI read what happened.
The old function keeps its name and its result, and its files stay. The API of the last release calls it.
A second call for the same Message says only that the Message is deleted. Nech does not know the files of that Message any more.

### D4. A file goes only when it belongs to the caller and nothing else uses it

The caller must be the Participant who uploaded each version of the file. The first reason in this list decides, and the file then stays:

| Reason          | The file                                                                    |
| --------------- | --------------------------------------------------------------------------- |
| `closed`        | is closed already                                                           |
| `other_person`  | has a version of a different Participant                                    |
| `task`          | belongs to a Request                                                        |
| `message`       | stands in a different Message                                               |
| `approval`      | belongs to an Approval that is open, or that nobody used yet                |
| `elsewhere`     | belongs to an answer, a live Memory Record, a Handoff, or a text that waits |
| `newer_version` | has a newer version that this Message does not have                         |
| `kept`          | could go, but the caller did not ask for it                                 |
| `no_right`      | could go, but the credential of the caller has no right to close files      |

`elsewhere` names no place, because the caller possibly cannot read that place. A guest gets `elsewhere` also for a task, a different Message and an Approval. `ADR 0076 D7` adds a version of a different Participant.
The complete Artefact closes, because the link between a Message and a file names no version.
So a newer version keeps the file. Somebody goes on with this work, and the Message shows only the old part of it.
A Workspace owner, an admin or a Channel owner can delete the Message of a different Participant. Its files stay, and the dialog says who can close them in the Library.

### D5. The check runs after the lock

The deletion locks the files of the Message before it locks the Message. It reads the uses of the files in a later statement, so it sees each use that was first.
A use that comes second waits for the lock. It then finds a closed file and gets the present refusal.
A text that must wait for its person locks its files a second time before Nech stores it. The refusal that makes it wait frees the first locks.
The files keep their place in the lock order of `ADR 0015 D1`. They come after the Conversation, its members and the Memory Records, and before the Messages.

The two sides of an Approval wait for each other at the row of the Conversation. The new Approval locks this row first, and the deletion locks it too.
The new Approval then also locks its file. A change of the Approvals must keep one of these two locks, or an Approval can name a file that is gone.

### D6. A call with no word about files keeps them

`messages.delete` takes `deleteFiles`. Without it, the files stay, and the answer names each file with `kept` or a stronger reason.
With `artefactIds`, only the named files can go, and each other file stays with `kept`.

An old tab and an AI with an old list of tools do not know the field. A silent change of their call closes files that nobody spoke about.

The app asks the person. The first choice is "Delete the files too", because a person who deletes a photo wants it to go.
The app sends the fields only for this choice. So an older API refuses only these calls, and each other deletion works.
An older web server drops the fields. The Message then goes, its files stay, and the page says so.

### D7. The app asks before the deletion

`GET /v1/messages/deletion` tells a person what happens to each file. It changes nothing, and it is no tool for an AI.
The answer can be old at the moment of the press. So the app names the files that the dialog called gone, and no other file can close.
When a file got a new use in the meantime, it stays. The app then shows the difference from the answer of the deletion.

## Domain and effects

Terms. Workspace, Participant, Conversation, Message, Artefact, Approval, Memory Record, Handoff, Request, External Contact, Pending Answer

None. `docs/plans/message-files.md` holds the executable domain block.

## Consequences

- A notice by e-mail or Telegram for a Message with only files says "New message" and names no file.
- A Message that somebody deleted before this change keeps its files. Nech has no link between them any more. A member with the right can close them in the Library.
- A deletion waits for a second transaction that uses one of its files. It gives up after 2 seconds, and nothing changes.
- The deletion reads the sources of answers and Memory Records. With 20,000 answers in one Workspace, this read took 0.2 to 0.8 seconds for ten files.
- After a rollback of the API, a Message with only files still shows. Nech refuses a new one after its upload, and the app offers "Retry" and "Delete".
- A later release can remove the old function when no live API calls it.

## Alternatives considered

- Two calls of the app, one for the Message and one for each file. Rejected because a lost call leaves a half result.
- The files of an AI go away without a word. Rejected because an old list of tools does not name the field.
- The files of the sender go away when an admin deletes the Message. Rejected because the admin decides about the Message and not about the work of the sender. The Library has this action.
- Only the version of the Message closes. Rejected because the Library lists a file with one closed version as a live file.
- A closed file with a mark that brings it back. Rejected because the scan and the storage then need a new state.
