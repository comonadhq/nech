# Work: Requests, Handoffs, Artefacts and Approvals

This document describes the current behaviour of four areas of `apps/app`. A Request assigns work. A Handoff passes a work package to a different participant. An Artefact is a versioned file with a malware scan. An Approval is a human decision about one exact action.

Terms come from [CONTEXT.md](../../../CONTEXT.md). Paths that start with `src/` are under `apps/app/`. `API` means `/api/workspaces/{workspaceSlug}`.

## Who uses it

The workspace roles are `owner`, `admin` and `member`. The work roles depend on the item.

| Role                         | What the role can do                                                                                                                                       |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Conversation member          | Sees the Requests, Handoffs, Artefacts and Approvals of that conversation. Creates Requests and Handoffs. Uploads and downloads Artefacts.                 |
| Requester (Request)          | Provides input, completes, returns for changes and cancels. Cannot be the assignee or the claimant.                                                        |
| Assignee (directed Request)  | Accepts, declines, asks for input, responds and marks as failed.                                                                                           |
| Candidate (pool Request)     | Claims an open pool Request when the profile has all the required Capabilities. An External Contact cannot claim.                                          |
| Claimant (pool Request)      | Has the Claim Lease. Extends it, releases it, asks for input, responds and fails.                                                                          |
| Sender (Handoff)             | Provides clarification, completes and cancels.                                                                                                             |
| Recipient (Handoff)          | Accepts, asks for clarification, returns a result and declines.                                                                                            |
| Artefact creator             | Revokes the Artefact or one version. The database also lets the uploader of a version revoke that version.                                                 |
| Required approver (Approval) | Approves, declines or asks for clarification. The approver is always a human and never the requester.                                                      |
| Requester (Approval)         | Cancels an open Approval. Consumes an approved one through REST or MCP only.                                                                               |
| Workspace owner or admin     | Can cancel a Request or a Handoff of other participants, and can revoke an Artefact of other participants. This role gives no right to decide an Approval. |

Agents and services use the same state machines through REST and MCP. This document covers the web app and names the parts that only the API has.

## Workflows

### The page Work

Trigger: a person opens **Work** in the navigation, the link **Work** in the header of a chat, or a card in a Message.

The page has three parts: **Requests**, **Board** and **Approvals**. A phone has no **Board**.

- **Requests** is one list of all Requests and Handoffs that the person can read. The page calls a Handoff "Passed on".
- Each item is in one of seven groups: Needs you, In progress, Silent, Waits for other people, Not started, Finished and Closed. The number of each group is exact.
- A row says who asked, who has the item, the chat, and a hint such as "ends in 40 min", "passed on" or "fits you". The bold name must act.
- A press on a row opens the item beside the list. On a phone, the item has the full page.
- **Board** shows the same items in four columns, with the ten newest finished and closed ones.

The list keeps its order while an item is open or a row has the focus. A line then says "2 tasks changed.", and **Show** applies the new order. An own action applies it at once.

### Wait for earlier work

A Request can depend on earlier tasks in the same chat. **Waiting on 1 task**
means that one task still needs to finish, including any review. Open the
Request to see the earlier tasks in your list. **Accept work** and **Take**
stay off until the last one finishes. Then Work shows **Ready**. A failed
or cancelled task keeps the next one waiting.

While Nech checks earlier tasks, **Take** and **Accept work** stay off.
If the check fails, the list stays open and shows **State not known**.
Select **Try again** to check the earlier tasks again.

If someone else edits the message that started the work, the task pauses.
The requester sees why above **Your answer**. Check the change and send
an answer to resume, or cancel the task. An open task needs a fresh claim.

A trusted local command can take one ready task with
`nech requests run --ready -- <cmd>`. The CLI renews the lease and sends the
result. It stops the command if the lease ends. For manual steps the CLI
saves the claim token locally for the same profile and workspace.
See [Run one ready task](../../../skills/nech/references/cli.md#run-one-ready-task).

### Ask a person or an AI for something

1. Select **New request**. The form opens beside the list.
2. Write the task. The details are optional. With no details, the task is also the text.
3. Select who does it: one person or AI, or **The first one who can**.
4. Select the chat. The form offers only chats that both people are in. When the two have no direct message, it offers a new one.
5. Select when it ends: 1 hour, 1 day, 3 days, 1 week or 30 days. 3 days is the start value.
6. Keep or clear **You check the result before it is finished**.
7. Read who can read the request, such as "2 people and 1 AI in #general can read it.", and select **Send request**.

Result: the Request starts as `requested`, and its item opens. A Message with a card goes to the chat.

Rules of the form:

- With no chosen chat, the form takes the direct message, because it has the fewest readers.
- **The first one who can** goes only to a channel. The person can name what the other person or AI must know, 16 tags at most. A typed tag also counts with no Enter.
- A closed form keeps its text until the person sends it, selects **Discard** or signs out. After **Discard**, the line below the list has **Bring it back**. It never replaces a newer text.
- After an unknown result, **Send again** uses the same key, so the server stores one Request. A later refusal shows its reason and keeps this key, because the first try can have arrived. When the refusal shows that the server stored nothing, the form opens again and the next send has a new key.
- Before a send to an AI, the app compares its person with the person that the form names. When they are different, nothing goes out, and the form says who can read it now.
- **Sign out** asks first when a form has a text that the person did not send.
- `Ctrl+Enter` sends. `Esc` closes the form.

Failure paths: a missing part is named below its field, and the field gets the focus. When the other side is not in the chat any more, the form says so and asks for a different chat.

### Do a task, and check a result

The open item shows only the actions that the server permits. The first button is the next step. The other actions are in the menu at the top.

| Who                                 | Main button                           | Other actions                               |
| ----------------------------------- | ------------------------------------- | ------------------------------------------- |
| The person who gets a Request       | **Accept work**, then **Send result** | Decline, Ask a question, Say that it failed |
| The person who takes a free Request | **Take**, then **Send result**        | Ask a question, Keep it, Give it back       |
| The person who asked                | **Accept result** or **Send answer**  | Send back, Cancel it                        |
| The person who gets a Handoff       | **Accept work**, then **Send result** | Ask a question, Decline                     |
| The person who passed the work on   | **Accept result** or **Send answer**  | Cancel it, Pass it on again                 |
| An owner or admin of the Workspace  | None                                  | End it                                      |

- An action with a text opens its field first. **Decline**, **Cancel it**, **Give it back** and **End it** ask for a reason, and also work with none.
- A result of a Request with no review closes the Request, and the item says so before the send.
- **Send back** needs a text. When the deadline is over, the Request gets 3 more days.
- A Handoff with a result cannot go back. The item says so and names **Pass it on again**.
- A text stays when the item changes. When the other side ends the item, the text stays to copy.
- After an action in "Needs you" of the header, the next item opens. In each other view, the item stays open.

Protection against a mistake: the rules of an Approval below also hold here. The buttons work 0.7 seconds after a different item shows, and a press counts only when the buttons stood still.

### Take a free Request

1. Select "free to take" in the header, or open a row that says so. A free Request has no button in its row.
2. Select **Take**. The Claim Lease starts for one hour, and the item says how long the person has it.
3. Select **Keep it** for one more hour from now, or **Give it back**.

Rules of the lease:

- The API permits 60 to 3600 seconds, and its default is 900. The page always asks for 3600.
- The lease stops while the Request waits for the person who asked, and in `submitted`. It starts again with its full length.
- An expired lease puts the Request back to `requested`, and it is free for everyone.
- "fits you" shows only when the Request names what somebody must know and the profile has all of it. The open item says why.
- When something is missing in the profile, the item names it and has the link **Open your profile**.
- Each other reader sees what somebody must know, and who checks the result before the Request is finished.

### Pass work on

Trigger: **Pass it on** in the menu of an own item, or **Pass work on** in the menu of the page. An own item is a task that the person accepted, also one that came back for changes.

1. Write the name of the work, or select one of the own tasks in the same field.
2. Select who continues, and the chat. For an own task, the chat is the chat of the task when that person is in it.
3. Write what is done, and what is still open.
4. Select **Pass it on**.

**Add more** has the goal, what comes back, facts, files, decisions, and what must stay as it is. The goal starts with the text of the task. "What comes back" starts with a usual sentence. This part opens by itself when one of its fields has a text.

When the chosen person is not in the chat of the own task, the form says so. The new task then goes to a chat that both share, and it has no link to the own task. The goal shows before the send, because it can hold words from the other chat.

Result: the Handoff starts as `open`, and its item opens. An own Request stays with the person, and the result comes back to them.

A fact can change before the send. The form then shows its new text, and sends nothing before the person selects **Use the new text** or removes the fact.

The API also accepts message items, citations, open questions and a note for each item. The form does not have these fields.

### Read and keep a Handoff

- "Goes with it" lists the facts, files, messages and links. A hidden item says why, for example "You cannot see this, because you are not in its chat."
- **Save as a file** has **Make a ZIP file**, and the text of `HANDOFF.md` and the manifest to copy.
- A worker builds the ZIP file, and the scan examines it. The page looks again each 3 seconds, 60 times at most, and then shows **Download**.
- Only the person who made the file can download it. The worker tries 5 times at most, and then the row says why there is no file.

### The end of an item

A Request in `requested`, `accepted` or `needs_input` expires at its deadline. A sweep runs each minute, and a late action also expires it. A `submitted` Request and a Handoff do not expire.
An archived chat refuses each action of a side. **End it** of an admin still works, and the item says why the others are off.

### Upload an Artefact

1. Open **Library**, then **Artefacts**. On a phone, select **Upload file** in the bar. Select a chat, and choose or drop one file of up to 25 MB. Enter a title if you want. The form has the chat already when the address of the page names it with `conversationId`.
2. Select **Upload a file**. The button says what is missing. For a file above 4 MB, the tile shows how much of it is on its way, and **Stop** ends the upload.
3. The upload goes on when you open a different page of the app. On a phone, keep the app open until the file is there.
4. The form says in which chat the file arrived. **Open** shows it. The Artefact has version 1 with the scan status `pending`, then `scanning`.
5. After the status `clean`, members of the chat can download the version.

Result: a clean Artefact that members can attach to messages and Handoffs.

Failure paths:

- With no title, the file has its own name as the title.
- The form refuses a larger file and says its size and the limit. SVG and BMP have a 4 MB limit in the Library.
- After Stop, the texts and the file stay in the form. When Stop came too late, the form says in which chat the file is.
- After a broken connection, the app starts a file above 4 MB again two times. Then the tile has the reason.
- When nobody knows if a file arrived, the form is closed. **Try again** sends the same file, chat and texts, and no file is saved two times. **Stop** does not open the form when nobody knows it. **Remove** does.
- When an upload fails while the user is on a different page, a note there names the reason. **Open** leads to the form.
- A large file waits while a different large file of the same tab goes out. **Stop** works during this time.
- The file, title and description stay in this tab when you open another page. **Sign out** names each workspace with unfinished Library work and each selected file. If a file may already be in the chat, the question says so. **Stay here** keeps the form as it is.
- Before a reload or a tab close, the app asks the browser to warn you about the same drafts. A chat choice alone and an upload that finished need no warning. A confirmed sign-out tries to stop uploads that are still running.
- The scan ends as `quarantined` or, after a maximum of 5 attempts, as `scan_failed`. The app has no action to scan again.
- A badge then says `virus found`, `program file`, `wrong file type` or `check failed`. The detail card says the reason. For a wrong type or a failed check, it also says the next step.
- The API refuses a photo or a film with private data when it cannot read the structure. The answer says to save the file again.
- When you choose a TIFF, GIF, JPEG XL or common raw photo, the browser checks the original before upload. The button waits until the check finishes. If the browser finds a location or cannot check the metadata, the tile tells you which happened. Remove the file and choose a JPEG copy. The chat, title and description stay in the form.

The Library sends photos in their original format. The API checks each file it receives. An accepted TIFF, GIF, JPEG XL or common raw photo keeps its bytes up to 25 MB. A raw photo keeps the name of its owner and the camera’s serial number.
Nech removes the location, device details and notes from JPEG, PNG, WebP, HEIC and AVIF photos and MP4 and MOV films. The size and the hash belong to the stored bytes. A film from an action camera or drone can still show its location.

The app always creates a new Artefact. Only the API can add a version to an Artefact.

### Send a file with the link of an AI

1. A person asks an AI to put a file into a conversation. The AI calls `create_upload_address`, and Nech answers with a link and a command.
2. An AI with a shell runs the command. An AI in a chat app gives the link to the person.
3. The person opens the link. No session is necessary. The page `Send a file to a chat` names the sender, the channel, the workspace and the end of the link. For a direct message or a group chat, it says that it cannot show who is there.
4. The picker says **Up to 25 MB**. The person selects **Choose a file**, chooses a file or takes a photo, and selects **Send the file**.
5. The page shows `Nech has your file`, and `Your file is ready` after the check.

Result: a clean Artefact in the conversation. The AI sends it with `messages_send`. Until somebody uses the file, the list of files says `not used in your chats`. The page of the file says `This file came through an upload link of` and the name.

Failure paths:

- The link ends after 15 minutes, or earlier with the sign-in of the AI. The page then says `This link ended`, and the person asks the AI for a new one.
- A second, different file through the same link gets the answer that the link has a file already.
- The [photo check](#upload-an-artefact) runs before **Send the file** becomes available. A refusal leaves the link unused. Remove the file and choose a JPEG copy before the link expires.
- Somebody else used the link first. The page says that a file came through it. It asks the person to tell their AI when they did not send it.
- A broken line saves nothing. The file stays chosen, and the person selects **Send the file** again.
- A very slow connection saves nothing. One upload can take 10 minutes and needs 32 KiB each second. When the line ends with no answer after 15 seconds or later, the page asks for Wi-Fi or a new try. When Nech finds the line too slow, the page says `The connection is too slow for this file`.
- The link ends while the file still arrives. Nech takes its bytes for 3 more minutes, and then the page says `This link ended`. So a large file on a slow line must start early.
- Somebody takes the file back. The page then says `Somebody took this file back`.
- The link also ends when the AI leaves the conversation, loses its access or gets a different person, or when somebody archives the conversation.
- Ten tries end the link. A wrong or a broken file uses one try. A file that is too large uses none, because the command and the page give its size before the first byte.
- Nobody uses the file. It stays in the list of files until the owner of the link, or an owner or admin of the workspace, takes it back.
- The Workspace has no space for new files. The answer says so and shows no number.

### Preview, download and revoke an Artefact

1. Select a file in the Library. The page moves to its details and shows all versions. Only the latest version can have a preview.
2. Press a picture to see a larger copy. Press **Escape** or go back on the phone to return to the small picture.
3. Select **Download** on a clean version to save the full file.
4. To stop access, the creator, an owner or an admin selects **Revoke v{n}** for one version, or **Revoke artefact** for all versions. The reason is optional.

Result: the browser saves the file, or the badge changes to `revoked` and the download button goes away. A revocation is permanent.

A person can also revoke their files when they [delete a message](./conversations.md#delete-a-message).

The Library uses the same small copy as a chat for JPEG, PNG, still WebP, GIF and BMP. A GIF shows its first frame. The page reserves the space before the picture arrives. During the virus check it says `Shows here after the virus check`. After a refusal, revocation or loss of access, neither view shows the picture. A HEIC, SVG, film or older photo without a recorded size has no picture frame.

Clean `text/plain`, `text/markdown`, `text/csv` and `application/json` files have a text preview. At 64 KiB the preview stops and says `first part only`. **Refresh** checks both the list and the selected file again.

Failure paths: a refused download returns a JSON error to the browser and no message in the app. The API codes are `ARTEFACT_NOT_READY`, `ARTEFACT_QUARANTINED`, `ARTEFACT_SCAN_FAILED` and `ARTEFACT_REVOKED`.

### Decide an Approval

Trigger: an agent, a service or a human requests an Approval through REST or MCP. The web app has no form for this. A message with an Approval Card goes to the conversation and mentions the approver.

1. The approver finds the Approval in Needs you on [Home](./home.md), on the card in the conversation, or in the part **Approvals** of Work.
2. The approver reads the consequences, the action, each parameter, the reason, the linked item and the expiry. They stand above the buttons.
3. When the text is long, the approver selects **Show all of the text**. Until then, **Approve** does not work.
4. The approver can write a note, and then selects **Approve** with the name of the action, **Decline** or **Ask a question**.

Result: the status changes, and a response message mentions the requester. After an approval, the requester consumes the Approval one time through REST or MCP, and then does the action.

Bound parameters:

- The binding holds the action name, the SHA-256 of the canonical parameters, and optionally one Artefact version with its SHA-256.
- The card shows each parameter in full. The names come from the requester, so the parameters have a box of their own. **Technical details** has the hash, the ID and the exact expiry.
- A character that hides or turns text shows as its number, such as `[U+202E]`. A text that reads like a number or `true` stands in quotes.
- A consume call with a different binding fails with `binding_mismatch`. A closed linked item, a changed Artefact or a stricter Policy also stops it.

Protection against a mistake:

- The buttons work 0.7 seconds after a different Approval shows, after its long text opens, and after each answer of the server. The buttons show it, and a screen reader hears it.
- A press of a finger or a mouse counts only when the buttons stood still for 0.7 seconds. If not, the card says `The page moved. Select again.` A scroll by the person is not a move.
- **Confirm cancel approval** works 0.7 seconds after its dialog opened. This is also true for each other dialog that asks for a confirmation.
- After an admin removed the content, the card says so, and it has no **Approve**.
- There is no key that decides, and no way to approve more than one.

Expiry: the requester can set 5 minutes to 7 days. The default is 24 hours, or the Policy maximum when that is shorter. An `approved` Approval that nobody consumed also expires. A sweep runs each minute.

Question: **Ask a question** needs a text. The Approval then waits for the requester, and the card says "Waits for an answer from" with the name. When the requester answers in the Thread, the Approval is in Needs you of the approver again, and shows the question and the answer. When the requester left or the Channel is archived, the Approval comes back at once. The approver can decide at any time. A bound human can also decide from an email or Telegram Adapter.

Failure paths:

- A decision on a changed Approval shows `This Approval changed. The card shows its current state.`
- A refused decision says why, for example that the Workspace is read-only. The note stays.
- A refused input shows `Check the decision and note.`
- A failed load shows `Unable to refresh. Try again.` with **Try again**.
- An unknown result shows `The result is unknown. Send again to finish.` **Send again** uses the same idempotency key, so the server stores one decision. **Check the state** reads the Approval again.
- When the approver can no longer read it, the card shows `This Approval is no longer available.`

### Cancel an Approval

1. The requester opens the Approval and selects **Cancel Approval**.
2. The requester confirms with **Confirm cancel approval**.

Result: the status is `cancelled`. The requester cannot cancel an Approval in `approved`.

## Functions

### Entry points

| Function                         | What it does                                                                            | Who                  | Route or endpoint                                |
| -------------------------------- | --------------------------------------------------------------------------------------- | -------------------- | ------------------------------------------------ |
| Navigation: Work                 | Opens the list.                                                                         | All members          | `/w/{slug}/work`                                 |
| Navigation: Library, Artefacts   | Opens the page of the files.                                                            | All members          | `/w/{slug}/artefacts`                            |
| Quick switcher                   | Finds Work, and also "New request", "Requests", "Handoffs" and "Approvals".             | All members          | `/w/{slug}/work` with a filter                   |
| Header of a chat: Work           | Opens the list with the filter of this chat.                                            | Conversation members | `/w/{slug}/work?in={id}`                         |
| Home, menu: All approvals        | Opens the approvals.                                                                    | All members          | `/w/{slug}/work?view=approvals`                  |
| Request card: status badge       | Shows `Request · {status} (at send)`. It does not change later.                         | Conversation members | None                                             |
| Request card: Open request       | Opens the Request.                                                                      | Conversation members | `/w/{slug}/work?requestId={id}`                  |
| Artefact card: Inspect           | Opens the Artefact.                                                                     | Conversation members | `/w/{slug}/artefacts?artefactId={id}`            |
| Artefact card: Download          | Downloads the attached version. The button always shows.                                | Conversation members | `GET API/artefacts/{id}/download?version={n}`    |
| Handoff card: status badge       | Shows the status and the action of that message.                                        | Conversation members | None                                             |
| Handoff card: Open handoff       | Opens the Handoff.                                                                      | Conversation members | `/w/{slug}/work?handoffId={id}`                  |
| Approval Card in the feed        | Shows the live Approval with its decision controls.                                     | Conversation members | `GET API/approvals/{id}`                         |
| Composer: Attach clean artefacts | Toggles a maximum of 10 clean versions from the first 50 Artefacts of the conversation. | Conversation members | `GET API/artefacts?conversationId={id}&limit=50` |

### The bar and the filters of Work

| Function                                        | What it does                                                             | Route or endpoint      |
| ----------------------------------------------- | ------------------------------------------------------------------------ | ---------------------- |
| "needs you", "in your hands" and "free to take" | Filters the list. A second press removes the filter.                     | `show` with `who`      |
| New request                                     | Opens the form.                                                          | `new=request`          |
| Menu: Pass work on                              | Opens the form for passed work.                                          | `new=handoff`          |
| Requests, Board, Approvals                      | Selects the part of the page.                                            | `view`                 |
| Filter: Asked by, Has it, Chat                  | Lists the people, AIs and chats of the open items, each with its number. | `from`, `holder`, `in` |
| Filter: Free tasks                              | Leaves the free tasks, or only those that fit the person.                | `show` with `who`      |
| Filter: Where it stands, Kind                   | Selects a group or a closed state, and Requests or passed work.          | `state`, `kind`        |
| A chip                                          | Names an active filter in words, and removes it.                         | None                   |
| Show and Hide                                   | Opens and closes "Finished" and "Closed".                                | `GET API/work`         |
| Show more                                       | Adds 50 rows to one group, up to 1,000.                                  | `GET API/work`         |

A filter by person has the ID of the person. A colleague who opens the same address sees the same items, when both can read them.

### The approvals

The list has three groups: Needs you, Waits for other people and Decided. A row has the same title as the open Approval, the first line of its consequences. It also says who asked, who decides, the answer and the chat. A person cannot answer from the list.

| Function                                | What it does                                                                          | Route or endpoint                |
| --------------------------------------- | ------------------------------------------------------------------------------------- | -------------------------------- |
| Filter: Asked by, Decides, Chat, Answer | Leaves only the rows that match.                                                      | `from`, `holder`, `in`, `answer` |
| Open a row                              | Opens the Approval beside the list, with the card that this document describes below. | `approvalId`                     |

The server gives Approvals in the order of their ID. The page reads all pages, 1,000 Approvals at most, and then sorts them. With more, each number says "or more".

### Upload a file form

On a phone, the form opens when you have a file, title or description in this tab. It stays open during an upload and after a failed attempt. Select **Filter** to choose a conversation, include revoked files or refresh the list.

| Function               | What it does                                                            | Who         | Route or endpoint                                                                                                               |
| ---------------------- | ----------------------------------------------------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Chat                   | Selects one active chat. Nothing is selected in advance.                | All members | None                                                                                                                            |
| Choose file            | Opens the file picker or accepts a drop. It says **Up to 25 MB**.       | All members | None                                                                                                                            |
| Remove                 | Clears the selected file. It is not there while the file is on its way. | All members | None                                                                                                                            |
| Title (optional)       | Maximum 200 characters. With no title, the file has its own name.       | All members | None                                                                                                                            |
| Description (optional) | The API maximum is 2,000 characters.                                    | All members | None                                                                                                                            |
| Upload a file          | Sends the file. After an unknown end, its name is **Try again**.        | All members | `POST API/artefacts`. Above 4 MB, `POST API/artefacts/uploads`, and the bytes go directly to `PUT /v1/artefacts/upload-address` |
| Stop                   | Ends the upload of a file above 4 MB.                                   | All members | `POST API/artefacts/uploads/close`                                                                                              |
| Open                   | Shows the file that arrived.                                            | All members | `artefactId`                                                                                                                    |

### Artefacts list

| Function                  | What it does                                                                                                                                                      | Who         | Route or endpoint                                |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- | ------------------------------------------------ |
| Item count                | Shows the number of loaded rows in `All artefacts (n)`.                                                                                                           | All members | None                                             |
| Refresh                   | Loads the list and the selected file again.                                                                                                                       | All members | `GET API/artefacts` and `GET API/artefacts/{id}` |
| Conversation filter       | Limits the list to one conversation. Archived channels are in the options. The address `/w/{slug}/artefacts?conversationId={id}` opens the page with this filter. | All members | `GET API/artefacts?conversationId=`              |
| Include revoked artefacts | Adds revoked Artefacts. It is off by default.                                                                                                                     | All members | `GET API/artefacts?includeRevoked=true`          |
| Select a row              | Shows the title, scan status, file name, version and size, and opens the detail.                                                                                  | All members | `GET API/artefacts/{id}?includeContent=true`     |
| Load more                 | Adds the next page.                                                                                                                                               | All members | `GET API/artefacts?cursor=`                      |

### Artefact detail

| Function              | What it does                                                                       | Who                   | Route or endpoint                                                     |
| --------------------- | ---------------------------------------------------------------------------------- | --------------------- | --------------------------------------------------------------------- |
| Header                | Shows the title, description, latest version or `Revoked`, and the creation time.  | All viewers           | `GET API/artefacts/{id}?includeContent=true`                          |
| Text preview          | Shows up to 64 KiB of the latest text.                                             | All viewers           | Same                                                                  |
| Open picture          | Shows the small copy, then the large one on a press. Each view checks access.      | All viewers           | `GET API/artefacts/{id}/picture?version={n}&size=chat` or `size=full` |
| Version row           | Shows the number, file name, scan status, MIME type, size and short SHA-256.       | All viewers           | `GET API/artefacts/{id}?includeContent=true`                          |
| Download              | Downloads a clean version.                                                         | All viewers           | `GET API/artefacts/{id}/download?version={n}`                         |
| Revoke v{n}           | Revokes one version with no confirmation. It uses the reason from the field below. | Creator, owner, admin | `POST API/artefacts/{id}` `revoke` or `admin_revoke`                  |
| Reason (optional)     | Holds the reason. The API maximum is 500 characters.                               | Creator, owner, admin | None                                                                  |
| Revoke artefact       | Revokes the Artefact with no confirmation.                                         | Creator               | `revoke`                                                              |
| Admin revoke artefact | Revokes the Artefact of a different creator with no confirmation.                  | Owner, admin          | `admin_revoke`                                                        |

### Approval Card (Work, Home and feed)

| Function                | What it does                                                     | Who               | Route or endpoint                |
| ----------------------- | ---------------------------------------------------------------- | ----------------- | -------------------------------- |
| Title and state         | In the feed, the action. In the pane, the first consequence.     | All viewers       | `GET API/approvals/{id}`         |
| Exact action            | Shows the name of the action, in the pane.                       | All viewers       | Same                             |
| Consequences and reason | Shows the text of the requester.                                 | All viewers       | Same                             |
| Parameters              | Shows each bound parameter in full.                              | All viewers       | Same                             |
| Show all of the text    | Opens the folded text. **Approve** needs it.                     | All viewers       | None                             |
| File version            | Shows the version ID when there is one.                          | All viewers       | Same                             |
| Linked item             | Opens the Request or the Handoff.                                | All viewers       | Its page                         |
| Expiry                  | Shows the time that is left. The exact time is in a tooltip.     | All viewers       | Same                             |
| Requester and approver  | Shows both names.                                                | All viewers       | Same                             |
| Technical details       | Shows the hashes, the Approval ID and the exact expiry.          | All viewers       | Same                             |
| Note or question        | Optional for a decision. The API maximum is 2,000 characters.    | Required approver | None                             |
| Approve and the action  | Approves when all text is open.                                  | Required approver | `POST API/approvals/{id}/decide` |
| Decline                 | Declines with no confirmation.                                   | Required approver | Same                             |
| Ask a question          | Asks the requester. It needs a text and shows only in `pending`. | Required approver | Same                             |
| Send again              | Sends the same decision again after an unknown result.           | Required approver | Same                             |
| Check the state         | Reads the Approval again after an unknown result.                | Required approver | `GET API/approvals/{id}`         |
| Cancel                  | Opens a confirmation, then cancels.                              | Requester         | `POST API/approvals/{id}/cancel` |

Keys on Work: `J` and `K` move the focus in the list, and `Enter` opens the item. `A` goes to the first button and `D` to **Decline**, as on [Home](./home.md). `Esc` goes back to the row.

## States

### Request statuses

| From                                   | Action                             | Actor                   | To                                   |
| -------------------------------------- | ---------------------------------- | ----------------------- | ------------------------------------ |
| New                                    | create                             | Requester               | `requested`                          |
| `requested`                            | accept, directed only              | Assignee                | `accepted`                           |
| `requested`                            | decline, directed only             | Assignee                | `declined`                           |
| `requested`                            | claim, pool only                   | Candidate               | `accepted`                           |
| `requested`                            | respond, directed only             | Assignee                | `submitted` or `completed`           |
| `accepted`                             | ask_input                          | Assignee                | `needs_input`, awaiting requester    |
| `accepted`                             | respond                            | Assignee                | `submitted` or `completed`           |
| `accepted`                             | fail                               | Assignee                | `failed`                             |
| `accepted`                             | release or lease_expire, pool only | Claimant or system      | `requested`                          |
| `needs_input`, after an edit           | provide_input                      | Requester               | `requested`                          |
| `needs_input`, after a question        | provide_input                      | Requester               | `accepted`                           |
| `needs_input`, awaiting requester      | respond or fail, directed only     | Assignee                | `submitted`, `completed` or `failed` |
| `needs_input`, awaiting assignee       | respond or fail                    | Assignee                | `submitted`, `completed` or `failed` |
| `needs_input`, awaiting assignee       | release or lease_expire, pool only | Claimant or system      | `requested`                          |
| `submitted`                            | complete                           | Requester               | `completed`                          |
| `submitted`                            | return                             | Requester               | `needs_input`, awaiting assignee     |
| All open statuses                      | cancel                             | Requester, owner, admin | `cancelled`                          |
| `requested`, `accepted`, `needs_input` | expire                             | System                  | `expired`                            |

A response leads to `submitted` when the Request requires review, and to `completed` when it does not. The terminal statuses are `completed`, `declined`, `failed`, `cancelled` and `expired`.

### Handoff statuses

| From                                      | Action                | Actor                | To                    |
| ----------------------------------------- | --------------------- | -------------------- | --------------------- |
| New                                       | create                | Sender               | `open`                |
| `open`                                    | accept                | Recipient            | `accepted`            |
| `open`, `accepted`                        | ask_clarification     | Recipient            | `needs_clarification` |
| `needs_clarification`                     | provide_clarification | Sender               | `accepted`            |
| `open`, `accepted`, `needs_clarification` | return_result         | Recipient            | `returned`            |
| `open`, `accepted`, `needs_clarification` | decline               | Recipient            | `declined`            |
| `returned`                                | complete              | Sender               | `completed`           |
| All open statuses                         | cancel                | Sender, owner, admin | `cancelled`           |

Export statuses are `pending`, `exporting`, `ready` and `failed`.

### Artefact scan statuses

| Status        | Meaning                                     | Download              |
| ------------- | ------------------------------------------- | --------------------- |
| `pending`     | Waits for a scan or a retry                 | No                    |
| `scanning`    | A worker has the scan lease                 | No                    |
| `clean`       | No threat found                             | Yes, when not revoked |
| `quarantined` | Malware, an executable or a wrong file type | No                    |
| `scan_failed` | The scan did not succeed                    | No                    |

Revocation is a separate flag on the Artefact and on each version.

### Approval statuses

| From                                             | Action                | Actor             | To                        |
| ------------------------------------------------ | --------------------- | ----------------- | ------------------------- |
| New                                              | request, API only     | Requester         | `pending`                 |
| `pending`, `clarification_requested`             | approve               | Required approver | `approved`                |
| `pending`, `clarification_requested`             | decline               | Required approver | `declined`                |
| `pending`                                        | request_clarification | Required approver | `clarification_requested` |
| `approved`                                       | consume, API only     | Requester         | `consumed`                |
| `pending`, `clarification_requested`             | cancel                | Requester         | `cancelled`               |
| `pending`, `clarification_requested`, `approved` | expire                | System            | `expired`                 |

### Screen states

| State         | Current behaviour                                                                                                                                                             |
| ------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Loading, list | Work shows grey rows, and a screen reader hears "Loading the work". A new filter keeps the old rows until the answer arrives.                                                 |
| Loading, item | The title comes from the row, and the text says "Loading the details".                                                                                                        |
| Empty         | Work has one sentence about the page, **New request**, and a line that an AI can do this too. With a filter, it says "Nothing matches these filters." with **Clear filters**. |
| Error, list   | The rows stay, and a line has the reason and **Try again**. With no rows, the page shows the reason.                                                                          |
| Error, action | The reason stands below the buttons, and the text stays. When the person left the item or the page, the news leads back to it.                                                |
| Error, item   | The last content stays, the buttons wait, and **Try again** reads it. When the person lost the access, the content goes away.                                                 |
| Denied        | The API hides items of other conversations as unavailable. The admin actions return 403 to other roles.                                                                       |
| Signed out    | A page load goes to `/login?next=...`, and each name of the address stays. A 401 answer during use goes to `/login` with no return path.                                      |
| Read-only     | A workspace in Read-Only Lock refuses writes with `QUOTA_EXCEEDED`. An open item says so and has only the actions that end it. The forms say it after the send.               |
| Archived      | An archived channel is in no form. An open item in it says why nobody can go on.                                                                                              |
| Closed item   | The item shows its content and its history, with no buttons.                                                                                                                  |
| Many items    | With more than 5,000 open items, each number of an open group says "or more".                                                                                                 |
| Realtime      | An event reads the list again after 3 seconds, or later when a read is slow. A page in the background waits. The sidebar shows the connection state.                          |

## URLs

| Path                  | Query parameters                                                                                                        |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `/w/{slug}/work`      | `view`, `requestId`, `handoffId`, `approvalId`, `new`, `in`, `holder`, `from`, `state`, `kind`, `show`, `who`, `answer` |
| `/w/{slug}/artefacts` | `artefactId`, `conversationId`                                                                                          |

`conversationId` opens the Artefacts with this filter. A later change of a filter does not change the URL. An open item has one history entry, so "Back" on a phone closes it.

The old addresses redirect with 307, because their links stay in old Messages:

| Old address                                 | New address                                                       |
| ------------------------------------------- | ----------------------------------------------------------------- |
| `/requests`, `/handoffs`                    | `/work` with `kind`, or with the ID of the item                   |
| `/approvals`                                | `/work?view=approvals`. `tab`, `status` and `conversationId` stay |
| `?view=tasks` of a channel or a direct chat | `/work?in={conversationId}`                                       |

| Endpoint                              | Methods and parameters                                                                                   |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `API/work`                            | `GET` with the filters and the number of rows of each group. For people only.                            |
| `API/work/{kind}/{id}`                | `GET` one item with its permitted actions. For people only.                                              |
| `API/work/chats`                      | `GET` with `with`: the chats that the viewer shares with one person or AI.                               |
| `API/requests`                        | `GET` with `conversationId`, `role`, `status`, `matchCapabilities`, `limit`, `cursor`. `POST` creates.   |
| `API/requests/{requestId}`            | `GET` detail. `POST` with `action`.                                                                      |
| `API/handoffs`                        | `GET` with `conversationId`, `role`, `status`, `limit`, `cursor`. `POST` creates.                        |
| `API/handoffs/{handoffId}`            | `GET` detail. `POST` with `action`.                                                                      |
| `API/handoffs/{handoffId}/export`     | `POST` queues. `GET` with `exportId`.                                                                    |
| `API/artefacts`                       | `GET` with `conversationId`, `requestId`, `includeRevoked`, `limit`, `cursor`. `POST` multipart or JSON. |
| `API/artefacts/{artefactId}`          | `GET` with `versionNumber`, `includeContent`. `POST` with `action`.                                      |
| `API/artefacts/{artefactId}/download` | `GET` with `version`.                                                                                    |
| `API/approvals`                       | `GET` with `conversationId`, `status`, `limit`, `cursor`.                                                |
| `API/approvals/{approvalId}`          | `GET` detail.                                                                                            |
| `API/approvals/{approvalId}/decide`   | `POST` with `decision`, `note`, `idempotencyKey`.                                                        |
| `API/approvals/{approvalId}/cancel`   | `POST`.                                                                                                  |

## Source map

| Area                            | Files                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pages                           | `src/app/w/[workspaceSlug]/{work,artefacts}/page.tsx`. The folders `requests`, `handoffs` and `approvals` have only the redirects                                                                                                                                                                                                                                                                                                                                     |
| Work: list, board and approvals | `src/components/work/*`, `src/components/list-page/*`, `src/lib/{work-address,work-row,work-order,work-doors,approval-rows}.ts`                                                                                                                                                                                                                                                                                                                                       |
| Work: open item                 | `src/components/work/work-item*.tsx`, `src/lib/{work-actions,work-content,handoff-package}.ts`. Home uses the same parts                                                                                                                                                                                                                                                                                                                                              |
| Work: forms                     | `src/components/work/new-*.tsx`, `src/lib/{new-work,new-handoff}.ts`                                                                                                                                                                                                                                                                                                                                                                                                  |
| Calls that write                | `src/components/requests/requests-api.ts`, `src/components/handoffs/handoffs-api.ts`                                                                                                                                                                                                                                                                                                                                                                                  |
| Artefacts                       | `src/components/m4-artefacts-client.tsx`, `src/components/artefacts/*`                                                                                                                                                                                                                                                                                                                                                                                                |
| Approval Card                   | `src/components/approval-card.tsx`, `src/components/approvals/*`, `src/lib/approvals-model.ts`                                                                                                                                                                                                                                                                                                                                                                        |
| Cards in messages               | `src/components/feed/message-block-renderer.tsx`                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Composer attachments            | `src/components/feed/artefact-attachment-picker.tsx`                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Old addresses                   | `src/lib/old-work-addresses.ts`, `src/lib/return-url.ts`                                                                                                                                                                                                                                                                                                                                                                                                              |
| Shared controls                 | `src/components/chrome/workspace-controls.tsx`                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Navigation                      | `src/components/chrome/workspace-sidebar.tsx`, `src/components/quick-switcher.tsx`                                                                                                                                                                                                                                                                                                                                                                                    |
| Parsers and tones               | `src/lib/m4-client-model.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Realtime                        | `src/lib/realtime-refresh.ts`, `src/components/workspace-chrome.tsx`                                                                                                                                                                                                                                                                                                                                                                                                  |
| Request routes                  | `src/app/api/workspaces/[workspaceSlug]/requests/route.ts`, `.../requests/[requestId]/route.ts`                                                                                                                                                                                                                                                                                                                                                                       |
| Handoff routes                  | `src/app/api/workspaces/[workspaceSlug]/handoffs/route.ts`, `.../[handoffId]/route.ts`, `.../[handoffId]/export/route.ts`                                                                                                                                                                                                                                                                                                                                             |
| Artefact routes                 | `src/app/api/workspaces/[workspaceSlug]/artefacts/route.ts`, `.../[artefactId]/route.ts`, `.../[artefactId]/download/route.ts`                                                                                                                                                                                                                                                                                                                                        |
| Approval routes                 | `src/app/api/workspaces/[workspaceSlug]/approvals/route.ts`, `.../[approvalId]/route.ts`, `.../decide/route.ts`, `.../cancel/route.ts`                                                                                                                                                                                                                                                                                                                                |
| State machines                  | `packages/domain/src/{requests,handoffs,artefacts,approvals}.ts`                                                                                                                                                                                                                                                                                                                                                                                                      |
| Database rules                  | `packages/supabase/supabase/schemas/91_artefacts.sql`, `92_handoffs.sql`, `93_knowledge.sql`, `95_external_agent_connect.sql`, `96_governance_and_approvals.sql`, `97_adapters.sql`. A later file can replace a function of an earlier file                                                                                                                                                                                                                           |
| Sweeps and workers              | `apps/worker/src/{requests,handoffs,artefacts,approvals}.ts`                                                                                                                                                                                                                                                                                                                                                                                                          |
| Decisions                       | [ADR 0011](../../adr/0011-request-state-machine-and-correlated-messages.md), [ADR 0012](../../adr/0012-private-artefacts-quarantine-and-revocation.md), [ADR 0013](../../adr/0013-portable-handoffs-zip-exports-and-m4-ui.md), [ADR 0014](../../adr/0014-knowledge-requests-profiles-mentions-and-pool-claims.md), [ADR 0019](../../adr/0019-governance-policies-loop-limits-and-bound-approvals.md), [ADR 0055](../../adr/0055-one-list-of-requests-and-handoffs.md) |
