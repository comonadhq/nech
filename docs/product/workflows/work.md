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

### Assign a Request to one participant

Trigger: a person opens **Requests** in the sidebar, or the **Tasks** tab of a conversation.

1. Fill in the **Create request** form at the top. The form preselects the first conversation and the first participant.
2. Keep or clear **Require requester review before completion**. It is on by default.
3. Select **Create request**. The Request starts as `requested`, and a message with a request card goes to the conversation.
4. The assignee opens the Request and selects **Accept**.
5. The assignee writes a response and selects **Submit response**.
6. With review, the status becomes `submitted`. The requester selects **Complete**. Without review, the response completes the Request.

Result: the status is `completed`. The responses and the transition history stay on the detail card.

Failure paths:

- An empty title, empty details, or no assignee shows an error above the form. The app sends nothing.
- The API refuses an assignee who is not an active member of the conversation.
- The assignee can select **Decline** before acceptance, or **Mark failed** after it.
- An archived conversation refuses the creation and each participant transition, also the cancellation by the requester. **Admin cancel** still works.
- A network error keeps the form. A second attempt with the same values uses the same idempotency key.

### Ask for input and return for changes

Trigger: the assignee needs data, or the requester does not accept the response.

1. The assignee writes a question in the shared note field and selects **Ask input**. The status becomes `needs_input`, awaiting `requester`.
2. The requester writes an answer in the same field and selects **Provide input**. The status becomes `accepted`.
3. After a response, the requester can write feedback and select **Return for changes**. The status becomes `needs_input`, awaiting `assignee`.
4. The assignee sends a new response. The attempt number increases.

Result: the Request goes back to `submitted`, or to `completed` when no review is necessary.

Failure paths:

- The buttons stay disabled while the note field is empty.
- When 60 seconds or less remain before the deadline, a return needs a new deadline. The API answers `expiresInSeconds is required when remaining request deadline is 60 seconds or less`. The form has no deadline field.

### Claim work from an open pool

Trigger: a requester selects **Open pool (claimable)** in the create form. The conversation must be a channel.

1. The requester adds a maximum of 16 required Capabilities and creates the Request. It has no assignee.
2. A candidate sets the role filter to **Claimable pool**. **Match my capabilities** keeps only the Requests that the candidate can claim.
3. The candidate selects a lease length and then **Claim**. The status becomes `accepted`, and a Claim Lease with a new token starts.
4. The claimant extends the lease as necessary, then responds, asks for input, fails or releases the claim.

Result: the claimant does the work under one lease. A release or a lease expiry puts the Request back to `requested` with no assignee.

Lease rules:

- The lease length is 60 to 3600 seconds. The app offers 60, 300, 900, 1800 and 3600, and preselects 300. The API default is 900.
- The lease pauses in `submitted` and in `needs_input` that awaits the requester. The detail card shows `Paused`.
- The lease starts again with the full length after **Provide input** and after **Return for changes**.

Failure paths:

- Missing Capabilities show `Missing capabilities` with the missing tags and an **Edit my profile** link.
- A changed lease shows `This claim changed. Reload the request before you continue.` The claim actions stay disabled until the person selects **Reload**.

### Cancel a Request, or let it expire

1. The requester selects **Cancel request** in any open status. An owner or admin who is not the requester selects **Admin cancel**.
2. A Request in `requested`, `accepted` or `needs_input` expires at its deadline. A sweep runs each minute, and a late action also expires it.

Result: the status is `cancelled` or `expired`, and no action remains. The default deadline is 3 days. The API permits 60 seconds to 30 days. The app does not set or show the deadline. A `submitted` Request does not expire.

### Create a Handoff

Trigger: a person opens **Handoffs** in the sidebar.

1. Select the return conversation and the recipient. Optionally link a Request from the same conversation.
2. Fill in the title, the expected result, the objective and the summary.
3. Optionally add decisions and constraints, one on each line.
4. Optionally pin a maximum of 20 active Memory Records, and attach clean Artefacts.
5. Select **Create handoff**.

Result: the Handoff starts as `open`. The app selects it, and a message with a handoff card goes to the return conversation.

Failure paths:

- An empty required field shows an error above the form.
- The API refuses a recipient who is not an active member of the return conversation.
- When a pinned Memory Record changed, the app loads the current records and shows each pin as `Current`, `Stale` or `Unavailable`. **Create handoff** stays disabled. The person removes unavailable pins and selects **Review and save again**, which accepts the current versions. Then the person selects **Create handoff** again.

The API also accepts message items, citations, open questions and a note for each item. The form does not have these fields.

### Work on a Handoff

1. The recipient opens the Handoff and selects **Accept**. The recipient can also return a result, ask for clarification or decline with no acceptance.
2. For a question, the recipient writes a note and selects **Ask clarification**. The status becomes `needs_clarification`.
3. The sender writes a note and selects **Provide clarification**. The status becomes `accepted`, also when it was `open` before.
4. The recipient writes a result summary and selects **Return result**. The status becomes `returned`.
5. The sender selects **Complete**.

Result: the Handoff is `completed`. The returned result shows on the **Overview** tab.

Failure paths: the recipient declines, the sender cancels, or an owner or admin cancels. An archived conversation refuses each participant transition, but **Admin cancel** still works. A `returned` Handoff cannot go back to the recipient. The sender can only complete or cancel it. Handoffs do not expire.

### Preview and export a Handoff

1. Open the **HANDOFF.md** tab for the Markdown preview, or the **Manifest JSON** tab for the manifest. Both include the decisions, constraints, open questions, citations and transitions. The **Overview** tab shows none of these.
2. Select **Export ZIP**. The app queues the export and opens the **ZIP Exports** tab.
3. A worker builds the archive and publishes it as a restricted Artefact. The scan then examines it.
4. When the export is `ready` and the scan is `clean`, select **Download ZIP**.

Result: the requester of the export downloads a deterministic ZIP. Other members do not see that export.

Failure paths: the export shows `failed` with an error reason. The worker tries a maximum of 5 times. The API redacts items that the viewer cannot read, and gives a reason: `access_lost`, `deleted`, `revoked` or `quarantined`.

### Upload an Artefact

1. Open **Artefacts** in the sidebar. Select a conversation. Choose or drop one file. Enter a title.
2. Select **Upload artefact**. The maximum size is 4 MB. REST takes 25 MiB.
3. The Artefact shows version 1 with the scan status `pending`, then `scanning`.
4. After the status `clean`, members of the conversation can download the version.

Result: a clean Artefact that members can attach to messages and Handoffs.

Failure paths:

- The title label says `(optional)`, but the API refuses a new Artefact with no title. The answer is `title is required when creating a new artefact`.
- The form refuses a larger file and says its size and the limit.
- The scan ends as `quarantined` or, after a maximum of 5 attempts, as `scan_failed`. The app has no action to scan again.
- A badge then says `virus found`, `program file`, `wrong file type` or `check failed`. The detail card says the reason. For a wrong type or a failed check, it also says the next step.
- The API refuses a photo or a film with private data when it cannot read the structure. The answer says to save the file again.

Nech removes the place, the device and the notes before it stores a photo (JPEG, PNG, WebP, HEIC, AVIF) or a film (MP4, MOV). The size and the hash belong to the clean file. A film of an action camera or a drone can still show its place.

The app always creates a new Artefact. Only the API can add a version to an Artefact.

### Preview, download and revoke an Artefact

1. Select an Artefact in the list. The detail card shows an inline preview and all versions.
2. Select **Download** on a clean version that is not revoked.
3. To stop access, the creator, an owner or an admin selects **Revoke v{n}** for one version, or **Revoke artefact** for all versions. The reason is optional.

Result: the browser saves the file, or the badge changes to `revoked` and the download button goes away. A revocation is permanent.

Preview rules: only clean `text/plain`, `text/markdown`, `text/csv` and `application/json` content shows. The preview stops at 64 KiB and then shows `truncated`.

Failure paths: a refused download returns a JSON error to the browser and no message in the app. The API codes are `ARTEFACT_NOT_READY`, `ARTEFACT_QUARANTINED`, `ARTEFACT_SCAN_FAILED` and `ARTEFACT_REVOKED`.

### Decide an Approval

Trigger: an agent, a service or a human requests an Approval through REST or MCP. The web app has no form for this. A message with an Approval Card goes to the conversation and mentions the approver.

1. The approver finds the Approval in Needs you on [Home](./home.md), on the card in the conversation, or on the tab **Awaiting my decision** of **Approvals**.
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

| Function                               | What it does                                                                             | Who                  | Route or endpoint                                    |
| -------------------------------------- | ---------------------------------------------------------------------------------------- | -------------------- | ---------------------------------------------------- |
| Sidebar: Requests, Artefacts, Handoffs | Opens each page. Requests starts the group `Workflows`.                                  | All members          | `/w/{slug}/requests`, `/artefacts`, `/handoffs`      |
| Sidebar: Approvals                     | Opens the queue. It is a tab next to Home. Home shows the number of items that need you. | All members          | `/w/{slug}/approvals`                                |
| Quick switcher views                   | Opens the same four pages by name. It does not find single items.                        | All members          | Same routes                                          |
| Conversation tab: Tasks                | Opens the Requests panel, locked to that conversation.                                   | Conversation members | `?view=tasks` on the channel or direct message route |
| Request card: status badge             | Shows `Request · {status} (at send)`. It does not change later.                          | Conversation members | None                                                 |
| Request card: Open request             | Opens the Request.                                                                       | Conversation members | `/w/{slug}/requests?requestId={id}`                  |
| Artefact card: Inspect                 | Opens the Artefact.                                                                      | Conversation members | `/w/{slug}/artefacts?artefactId={id}`                |
| Artefact card: Download                | Downloads the attached version. The button always shows.                                 | Conversation members | `GET API/artefacts/{id}/download?version={n}`        |
| Handoff card: status badge             | Shows the status and the action of that message.                                         | Conversation members | None                                                 |
| Handoff card: Open handoff             | Opens the Handoff.                                                                       | Conversation members | `/w/{slug}/handoffs?handoffId={id}`                  |
| Approval Card in the feed              | Shows the live Approval with its decision controls.                                      | Conversation members | `GET API/approvals/{id}`                             |
| Composer: Attach clean artefacts       | Toggles a maximum of 10 clean versions from the first 50 Artefacts of the conversation.  | Conversation members | `GET API/artefacts?conversationId={id}&limit=50`     |

### Create request form

| Function                                   | What it does                                                                                                            | Who         | Route or endpoint   |
| ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------- | ----------- | ------------------- |
| Open pool (claimable)                      | Changes the form to a pool Request and limits the conversations to channels. It shows only when a channel is available. | All members | None                |
| Conversation                               | Selects the conversation. It is locked in the **Tasks** tab.                                                            | All members | None                |
| Assignee                                   | Selects one participant of the workspace, with the kind in brackets. The viewer is not in the list.                     | All members | None                |
| Required capabilities                      | Adds tags with Enter, comma or **Add**. Replaces **Assignee** for a pool. Maximum 16.                                   | All members | None                |
| Remove capability                          | Removes one tag.                                                                                                        | All members | None                |
| Title                                      | Required. Maximum 200 characters.                                                                                       | All members | None                |
| Request details                            | Required. The API maximum is 12,000 characters.                                                                         | All members | None                |
| Require requester review before completion | Sets if a response needs a **Complete** action.                                                                         | All members | None                |
| Create request                             | Creates the Request, selects it and shows a notice on the detail card.                                                  | All members | `POST API/requests` |

### Requests list

| Function              | What it does                                                                             | Who         | Route or endpoint                         |
| --------------------- | ---------------------------------------------------------------------------------------- | ----------- | ----------------------------------------- |
| Item count            | Shows the number of loaded rows in `All requests (n)`.                                   | All members | None                                      |
| Refresh               | Loads the list again.                                                                    | All members | `GET API/requests`                        |
| Role filter           | Any role, Requester, Claimable pool, Assignee.                                           | All members | `GET API/requests?role=`                  |
| Status filter         | All, Open, Terminal, and each of the nine statuses.                                      | All members | `GET API/requests?status=`                |
| Match my capabilities | Keeps the pool Requests that the viewer can claim. It shows only for **Claimable pool**. | All members | `GET API/requests?matchCapabilities=true` |
| Select a row          | Shows the title, the status and the assignee, and opens the detail.                      | All members | `GET API/requests/{id}`                   |
| Load more             | Adds the next page.                                                                      | All members | `GET API/requests?cursor=`                |

### Request detail

| Function                   | What it does                                                                                                                                                                  | Who                              | Route or endpoint                                   |
| -------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- | --------------------------------------------------- |
| Policy                     | Opens the request layer of the Policy page.                                                                                                                                   | All viewers                      | `/w/{slug}/governance?scope=request&requestId={id}` |
| Status line                | Shows the status, the requester and the assignee.                                                                                                                             | All viewers                      | `GET API/requests/{id}`                             |
| Badges                     | Shows the status, `Review required` or `Direct completion`, `Awaiting`, `Overdue`, and the pool state. `Overdue` shows only after the deadline and before the expiry sweep.   | All viewers                      | Same                                                |
| Required capabilities      | Lists the tags of a pool Request.                                                                                                                                             | All viewers                      | Same                                                |
| Request body               | Shows the plain text of the details.                                                                                                                                          | All viewers                      | Same                                                |
| Expired alert              | Shows `This request expired.`                                                                                                                                                 | All viewers                      | None                                                |
| Edit my profile            | Opens the profile of the viewer after a Capability refusal.                                                                                                                   | Candidate                        | `/w/{slug}/agents?participantId={id}`               |
| Reload                     | Loads the detail again after a changed claim.                                                                                                                                 | Viewers of a pool Request        | `GET API/requests/{id}`                             |
| Lease length (seconds)     | Selects 60, 300, 900, 1800 or 3600.                                                                                                                                           | Candidate, claimant              | None                                                |
| Claim                      | Starts a Claim Lease.                                                                                                                                                         | Candidate                        | `POST API/requests/{id}` `claim`                    |
| Lease line                 | Shows the token and the expiry in UTC, or `Paused`.                                                                                                                           | Claimant                         | None                                                |
| Extend lease               | Renews the lease. It is disabled while the lease is paused.                                                                                                                   | Claimant                         | `renew_lease`                                       |
| Release claim              | Opens a confirmation, then puts the Request back in the pool. It sends the note field as the reason. It stays enabled while the lease is paused, but the API then refuses it. | Claimant                         | `release`                                           |
| Note field                 | One field for the note, question, answer, feedback or reason.                                                                                                                 | Viewers of the transitions panel | None                                                |
| Response text              | Holds the response. It shows in `accepted` and `needs_input`.                                                                                                                 | Assignee, claimant               | None                                                |
| Accept                     | Accepts a directed Request.                                                                                                                                                   | Assignee                         | `accept`                                            |
| Decline                    | Declines a directed Request. The reason is optional.                                                                                                                          | Assignee                         | `decline`                                           |
| Submit response or Respond | Sends the response. The text is required. The label is **Respond** for a pool. In a pool Request that awaits the requester, the button shows but the API refuses it.          | Assignee, claimant               | `respond`                                           |
| Ask input or Ask for input | Sends the question. The note is required.                                                                                                                                     | Assignee, claimant               | `ask_input`                                         |
| Mark failed or Fail        | Ends the Request as `failed`. The reason is optional. In a pool Request that awaits the requester, the button shows but the API refuses it.                                   | Assignee, claimant               | `fail`                                              |
| Provide input              | Sends the answer. The note is required.                                                                                                                                       | Requester                        | `provide_input`                                     |
| Complete                   | Completes a `submitted` Request. The note is optional.                                                                                                                        | Requester                        | `complete`                                          |
| Return for changes         | Sends feedback. The note is required.                                                                                                                                         | Requester                        | `return`                                            |
| Cancel request             | Cancels an open Request with no confirmation.                                                                                                                                 | Requester                        | `cancel`                                            |
| Admin cancel               | Cancels the Request of a different requester with no confirmation.                                                                                                            | Owner, admin                     | `admin_cancel`                                      |
| Responses                  | Lists the attempts with the time and the text.                                                                                                                                | All viewers                      | `GET API/requests/{id}`                             |
| Transition history         | Lists the number, the action, both statuses, the time and the note. The API returns the latest 100.                                                                           | All viewers                      | Same                                                |

### Create handoff form

| Function                           | What it does                                                                                                                                                                          | Who         | Route or endpoint                                     |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- | ----------------------------------------------------- |
| Return conversation                | Selects the conversation. A change clears the pins and the linked Request.                                                                                                            | All members | None                                                  |
| Recipient                          | Selects one participant of the workspace. The viewer is not in the list.                                                                                                              | All members | None                                                  |
| Linked request                     | Links a Request of the conversation, or `Standalone handoff`. The page load supplies the first 50 Requests of the workspace. A Request event then loads up to 100.                    | All members | Page load, then `GET API/requests?role=any&limit=100` |
| Title                              | Required. Maximum 200 characters.                                                                                                                                                     | All members | None                                                  |
| Expected result                    | Required. The API maximum is 4,000 characters.                                                                                                                                        | All members | None                                                  |
| Objective                          | Required. The API maximum is 2,000 characters.                                                                                                                                        | All members | None                                                  |
| Summary                            | Required. The API maximum is 12,000 characters.                                                                                                                                       | All members | None                                                  |
| Decisions                          | Optional. One on each line. Maximum 50.                                                                                                                                               | All members | None                                                  |
| Constraints                        | Optional. One on each line. Maximum 50.                                                                                                                                               | All members | None                                                  |
| Pin active memories                | Finds and pins a maximum of 20 Memory Records.                                                                                                                                        | All members | `GET API/memories?scope=...&statuses=active`          |
| Remove pin                         | Removes one pinned Memory Record.                                                                                                                                                     | All members | None                                                  |
| More workspace memories            | Loads the next page of workspace records.                                                                                                                                             | All members | `GET API/memories`                                    |
| More conversation memories         | Loads the next page of conversation records.                                                                                                                                          | All members | `GET API/memories`                                    |
| Pin review status                  | Shows `Current`, `Stale` or `Unavailable` for each pin after a conflict.                                                                                                              | All members | `GET API/memories/{id}`                               |
| Review and save again              | Accepts the current versions and unlocks the form. It does not submit the form.                                                                                                       | All members | None                                                  |
| Attach clean artefacts as evidence | Selects the latest clean versions from all conversations. It shows only when one is available. The page load supplies the first 50 Artefacts. An Artefact event then loads up to 100. | All members | Page load, then `GET API/artefacts?limit=100`         |
| Create handoff                     | Creates the Handoff and selects it.                                                                                                                                                   | All members | `POST API/handoffs`                                   |

### Handoffs list

| Function      | What it does                                                                     | Who         | Route or endpoint          |
| ------------- | -------------------------------------------------------------------------------- | ----------- | -------------------------- |
| Item count    | Shows the number of loaded rows in `All handoffs (n)`.                           | All members | None                       |
| Refresh       | Loads the list again.                                                            | All members | `GET API/handoffs`         |
| Role filter   | Any role, Sender, Recipient.                                                     | All members | `GET API/handoffs?role=`   |
| Status filter | All, Active, Terminal, and each of the seven statuses.                           | All members | `GET API/handoffs?status=` |
| Select a row  | Shows the title, the status, the sender and the recipient, and opens the detail. | All members | `GET API/handoffs/{id}`    |
| Load more     | Adds the next page.                                                              | All members | `GET API/handoffs?cursor=` |

### Handoff detail

| Function              | What it does                                                                                                  | Who                            | Route or endpoint                             |
| --------------------- | ------------------------------------------------------------------------------------------------------------- | ------------------------------ | --------------------------------------------- |
| Export ZIP            | Queues an export and opens **ZIP Exports**.                                                                   | All viewers                    | `POST API/handoffs/{id}/export`               |
| Badges                | Shows the status, `nech.handoff.v1`, and the number of redacted items.                                        | All viewers                    | `GET API/handoffs/{id}`                       |
| Tab: Overview         | Shows the objective, summary, expected result and returned result.                                            | All viewers                    | None                                          |
| Evidence items        | Lists the messages, the Artefact versions and the redacted items. The notes of the items do not show.         | All viewers                    | None                                          |
| Evidence: Download    | Downloads one Artefact version.                                                                               | All viewers                    | `GET API/artefacts/{id}/download?version={n}` |
| Memories              | Lists the pinned versions, and a badge when the record is no longer active.                                   | All viewers                    | None                                          |
| Tab: HANDOFF.md       | Shows the Markdown source, with decisions, constraints, open questions, citations and transitions with notes. | All viewers                    | None                                          |
| Tab: Manifest JSON    | Shows the manifest source, with the same data as JSON.                                                        | All viewers                    | None                                          |
| Tab: ZIP Exports      | Lists the exports of the viewer. The tab shows the count.                                                     | All viewers                    | None                                          |
| Export row            | Shows the short ID, export status, scan status, size, redacted items, short SHA-256 and error.                | Export requester               | None                                          |
| Refresh exports       | Loads the detail again.                                                                                       | All viewers                    | `GET API/handoffs/{id}`                       |
| Download ZIP          | Downloads a ready and clean archive.                                                                          | Export requester               | `GET API/artefacts/{id}/download`             |
| Note field            | One field for the note, clarification or reason.                                                              | All viewers of an open Handoff | None                                          |
| Result summary        | Holds the result.                                                                                             | Recipient                      | None                                          |
| Accept                | Accepts an `open` Handoff.                                                                                    | Recipient                      | `POST API/handoffs/{id}` `accept`             |
| Return result         | Sends the result. The summary is required.                                                                    | Recipient                      | `return_result`                               |
| Ask clarification     | Sends a question. The note is required.                                                                       | Recipient                      | `ask_clarification`                           |
| Decline               | Closes the Handoff as `declined`.                                                                             | Recipient                      | `decline`                                     |
| Provide clarification | Sends the answer. The note is required.                                                                       | Sender                         | `provide_clarification`                       |
| Complete              | Completes a `returned` Handoff.                                                                               | Sender                         | `complete`                                    |
| Cancel handoff        | Cancels an open Handoff with no confirmation.                                                                 | Sender                         | `cancel`                                      |
| Admin cancel          | Cancels the Handoff of a different sender with no confirmation.                                               | Owner, admin                   | `admin_cancel`                                |

### Upload artefact form

| Function               | What it does                                      | Who         | Route or endpoint    |
| ---------------------- | ------------------------------------------------- | ----------- | -------------------- |
| Conversation           | Selects one active conversation.                  | All members | None                 |
| Choose file            | Opens the file picker, or accepts a dropped file. | All members | None                 |
| Remove file            | Clears the selected file.                         | All members | None                 |
| Title (optional)       | Maximum 200 characters. The API requires it.      | All members | None                 |
| Description (optional) | The API maximum is 2,000 characters.              | All members | None                 |
| Upload artefact        | Sends the file and selects the new Artefact.      | All members | `POST API/artefacts` |

### Artefacts list

| Function                  | What it does                                                                     | Who         | Route or endpoint                            |
| ------------------------- | -------------------------------------------------------------------------------- | ----------- | -------------------------------------------- |
| Item count                | Shows the number of loaded rows in `All artefacts (n)`.                          | All members | None                                         |
| Refresh                   | Loads the list again.                                                            | All members | `GET API/artefacts`                          |
| Conversation filter       | Limits the list to one conversation. Archived channels are in the options.       | All members | `GET API/artefacts?conversationId=`          |
| Include revoked artefacts | Adds revoked Artefacts. It is off by default.                                    | All members | `GET API/artefacts?includeRevoked=true`      |
| Select a row              | Shows the title, scan status, file name, version and size, and opens the detail. | All members | `GET API/artefacts/{id}?includeContent=true` |
| Load more                 | Adds the next page.                                                              | All members | `GET API/artefacts?cursor=`                  |

### Artefact detail

| Function              | What it does                                                                           | Who                   | Route or endpoint                                    |
| --------------------- | -------------------------------------------------------------------------------------- | --------------------- | ---------------------------------------------------- |
| Header                | Shows the title, description, latest version or `Revoked`, and the creation time.      | All viewers           | `GET API/artefacts/{id}`                             |
| Inline UTF-8 preview  | Shows the text of the latest version, or the reason code when no preview is available. | All viewers           | Same                                                 |
| Version row           | Shows the number, file name, scan status, MIME type, size and short SHA-256.           | All viewers           | Same                                                 |
| Download              | Downloads a clean version.                                                             | All viewers           | `GET API/artefacts/{id}/download?version={n}`        |
| Revoke v{n}           | Revokes one version with no confirmation. It uses the reason from the field below.     | Creator, owner, admin | `POST API/artefacts/{id}` `revoke` or `admin_revoke` |
| Reason (optional)     | Holds the reason. The API maximum is 500 characters.                                   | Creator, owner, admin | None                                                 |
| Revoke artefact       | Revokes the Artefact with no confirmation.                                             | Creator               | `revoke`                                             |
| Admin revoke artefact | Revokes the Artefact of a different creator with no confirmation.                      | Owner, admin          | `admin_revoke`                                       |

### Approvals queue

| Function                  | What it does                                                                               | Who         | Route or endpoint                     |
| ------------------------- | ------------------------------------------------------------------------------------------ | ----------- | ------------------------------------- |
| Status filter             | "Any" and each of the seven states in words.                                               | All members | `/w/{slug}/approvals?status=`         |
| Conversation filter       | `any` and the channels. Direct messages are not in the options.                            | All members | `/w/{slug}/approvals?conversationId=` |
| Tab: Awaiting my decision | Shows the open Approvals where the viewer is the approver. This is the default.            | All members | `?tab=awaiting`                       |
| Tab: Requested by me      | Shows the Approvals of the viewer.                                                         | All members | `?tab=requested`                      |
| Tab: All visible          | Shows all the Approvals that the viewer can read.                                          | All members | `?tab=all`                            |
| Open a row                | Opens the dialog. The row shows the action, the state in words and the time of the expiry. | All members | `?approvalId={id}`                    |
| Load more                 | Adds 50 rows. It shows only after the first 1,000.                                         | All members | `GET API/approvals?limit=50&cursor=`  |

### Approval Card (dialog and feed)

| Function                | What it does                                                     | Who               | Route or endpoint                |
| ----------------------- | ---------------------------------------------------------------- | ----------------- | -------------------------------- |
| Action and state        | Shows the action name and the state in words.                    | All viewers       | `GET API/approvals/{id}`         |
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
| Close                   | Closes the dialog.                                               | All viewers       | Removes `approvalId`             |

No page in this area has its own keyboard shortcut. The keys `A` and `D` work on [Home](./home.md).

## States

### Request statuses

| From                                   | Action                                             | Actor                   | To                                   |
| -------------------------------------- | -------------------------------------------------- | ----------------------- | ------------------------------------ |
| New                                    | create                                             | Requester               | `requested`                          |
| `requested`                            | accept, directed only                              | Assignee                | `accepted`                           |
| `requested`                            | decline, directed only                             | Assignee                | `declined`                           |
| `requested`                            | claim, pool only                                   | Candidate               | `accepted`                           |
| `requested`                            | respond, directed only. The app does not offer it. | Assignee                | `submitted` or `completed`           |
| `accepted`                             | ask_input                                          | Assignee                | `needs_input`, awaiting requester    |
| `accepted`                             | respond                                            | Assignee                | `submitted` or `completed`           |
| `accepted`                             | fail                                               | Assignee                | `failed`                             |
| `accepted`                             | release or lease_expire, pool only                 | Claimant or system      | `requested`                          |
| `needs_input`, awaiting requester      | provide_input                                      | Requester               | `accepted`                           |
| `needs_input`, awaiting requester      | respond or fail, directed only                     | Assignee                | `submitted`, `completed` or `failed` |
| `needs_input`, awaiting assignee       | respond or fail                                    | Assignee                | `submitted`, `completed` or `failed` |
| `needs_input`, awaiting assignee       | release or lease_expire, pool only                 | Claimant or system      | `requested`                          |
| `submitted`                            | complete                                           | Requester               | `completed`                          |
| `submitted`                            | return                                             | Requester               | `needs_input`, awaiting assignee     |
| All open statuses                      | cancel                                             | Requester, owner, admin | `cancelled`                          |
| `requested`, `accepted`, `needs_input` | expire                                             | System                  | `expired`                            |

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

| State              | Current behaviour                                                                                                                                                                                                                                                                  |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Loading, list      | The server renders the first page of 50. During a later load, **Refresh** is disabled and no loading text shows. A new filter shows `No requests match the current filter.` until the data arrives. The other two lists do the same. The **Tasks** tab also starts with that text. |
| Loading, detail    | Shows `Loading request...`, `Loading handoff...`, `Loading artefact...` or `Loading approval…`.                                                                                                                                                                                    |
| Empty, list        | Shows the same `No ... match the current filter.` text with and without a filter. The queue shows `No approvals in this view.`                                                                                                                                                     |
| Empty, detail      | Asks the person to select an item. The first row is selected when the URL has no ID. The **Tasks** tab selects no row at the start.                                                                                                                                                |
| Error, page load   | Shows `Workspace temporarily unavailable` with **Retry** and **Back to workspaces**.                                                                                                                                                                                               |
| Error, action      | Shows the API message in an alert on the form or on the detail card.                                                                                                                                                                                                               |
| Error, detail load | Shows the API message above the text for the empty detail.                                                                                                                                                                                                                         |
| Denied             | The API hides items of other conversations as unavailable. The admin actions return 403 to other roles.                                                                                                                                                                            |
| Signed out         | A page load goes to `/login?next=...`. A 401 answer during use goes to `/login` with no return path.                                                                                                                                                                               |
| Read-only          | A workspace in Read-Only Lock refuses writes with `QUOTA_EXCEEDED`. The forms and buttons stay enabled, and the API message shows.                                                                                                                                                 |
| Archived           | Archived channels are not in the create forms. They stay in the Artefact filter. The **Tasks** tab of an archived channel still shows the create form.                                                                                                                             |
| Closed item        | The transition panel does not show. The history, tabs and downloads stay.                                                                                                                                                                                                          |
| Realtime           | Events refresh the lists, the open Request, the open Handoff, the open Artefact and the Approvals. The sidebar shows the connection state.                                                                                                                                         |

## URLs

| Path                               | Query parameters                                |
| ---------------------------------- | ----------------------------------------------- |
| `/w/{slug}/requests`               | `requestId`                                     |
| `/w/{slug}/handoffs`               | `handoffId`                                     |
| `/w/{slug}/artefacts`              | `artefactId`                                    |
| `/w/{slug}/approvals`              | `tab`, `status`, `conversationId`, `approvalId` |
| `/w/{slug}/channels/{channelSlug}` | `view=tasks`                                    |
| `/w/{slug}/dm/{conversationId}`    | `view=tasks`                                    |

The filters of Requests, Handoffs and Artefacts are not in the URL. The Handoff tab is also not in the URL. The **Tasks** tab does not put the selected Request in the URL. Selection replaces the history entry.

| Endpoint                              | Methods and parameters                                                                                   |
| ------------------------------------- | -------------------------------------------------------------------------------------------------------- |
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

| Area                               | Files                                                                                                                                                                                                                                                                                                                                                                                                |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pages                              | `src/app/w/[workspaceSlug]/{requests,handoffs,artefacts,approvals}/page.tsx`                                                                                                                                                                                                                                                                                                                         |
| Requests                           | `src/components/m4-requests-client.tsx`, `src/components/requests/*`                                                                                                                                                                                                                                                                                                                                 |
| Handoffs                           | `src/components/m4-handoffs-client.tsx`, `src/components/handoffs/*`                                                                                                                                                                                                                                                                                                                                 |
| Artefacts                          | `src/components/m4-artefacts-client.tsx`, `src/components/artefacts/*`                                                                                                                                                                                                                                                                                                                               |
| Approvals                          | `src/components/approvals-client.tsx`, `src/components/approval-card.tsx`, `src/components/approvals/*`, `src/lib/approvals-model.ts`                                                                                                                                                                                                                                                                |
| Cards in messages                  | `src/components/feed/message-block-renderer.tsx`                                                                                                                                                                                                                                                                                                                                                     |
| Composer attachments               | `src/components/feed/artefact-attachment-picker.tsx`                                                                                                                                                                                                                                                                                                                                                 |
| Tasks tab                          | `src/components/workspace-shell-client.tsx`                                                                                                                                                                                                                                                                                                                                                          |
| Shared controls                    | `src/components/chrome/workspace-controls.tsx`                                                                                                                                                                                                                                                                                                                                                       |
| Navigation                         | `src/components/chrome/workspace-sidebar.tsx`, `src/components/quick-switcher.tsx`                                                                                                                                                                                                                                                                                                                   |
| Parsers, tones and allowed actions | `src/lib/m4-client-model.ts`                                                                                                                                                                                                                                                                                                                                                                         |
| Realtime                           | `src/lib/realtime-refresh.ts`, `src/components/workspace-chrome.tsx`                                                                                                                                                                                                                                                                                                                                 |
| Request routes                     | `src/app/api/workspaces/[workspaceSlug]/requests/route.ts`, `.../requests/[requestId]/route.ts`                                                                                                                                                                                                                                                                                                      |
| Handoff routes                     | `src/app/api/workspaces/[workspaceSlug]/handoffs/route.ts`, `.../[handoffId]/route.ts`, `.../[handoffId]/export/route.ts`                                                                                                                                                                                                                                                                            |
| Artefact routes                    | `src/app/api/workspaces/[workspaceSlug]/artefacts/route.ts`, `.../[artefactId]/route.ts`, `.../[artefactId]/download/route.ts`                                                                                                                                                                                                                                                                       |
| Approval routes                    | `src/app/api/workspaces/[workspaceSlug]/approvals/route.ts`, `.../[approvalId]/route.ts`, `.../decide/route.ts`, `.../cancel/route.ts`                                                                                                                                                                                                                                                               |
| State machines                     | `packages/domain/src/{requests,handoffs,artefacts,approvals}.ts`                                                                                                                                                                                                                                                                                                                                     |
| Database rules                     | `packages/supabase/supabase/schemas/91_artefacts.sql`, `92_handoffs.sql`, `93_knowledge.sql`, `95_external_agent_connect.sql`, `96_governance_and_approvals.sql`, `97_adapters.sql`. A later file can replace a function of an earlier file                                                                                                                                                          |
| Sweeps and workers                 | `apps/worker/src/{requests,handoffs,artefacts,approvals}.ts`                                                                                                                                                                                                                                                                                                                                         |
| Decisions                          | [ADR 0011](../../adr/0011-request-state-machine-and-correlated-messages.md), [ADR 0012](../../adr/0012-private-artefacts-quarantine-and-revocation.md), [ADR 0013](../../adr/0013-portable-handoffs-zip-exports-and-m4-ui.md), [ADR 0014](../../adr/0014-knowledge-requests-profiles-mentions-and-pool-claims.md), [ADR 0019](../../adr/0019-governance-policies-loop-limits-and-bound-approvals.md) |
