# Knowledge, memory and external access

This document describes the current behaviour of Knowledge Requests, Memory Records, External Contacts, Invitations, the Connect Page, Share Links and the Guest Web View in `apps/app`. Paths that start with `src/` are under `apps/app/`. `{ws}` stands for `/api/workspaces/{workspaceSlug}`. Terms follow `CONTEXT.md`.

## Who uses it

| Role                                   | What the role can do                                                                                                                                                                                                                                                                                           |
| -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Conversation member                    | Ask a Knowledge Request. Read the Knowledge Requests of the conversation. Create, read, update, dispute, supersede and archive Memory Records in the scopes that the member can read, subject to Governance Authority                                                                                          |
| Requester                              | Cancel an open Knowledge Request                                                                                                                                                                                                                                                                               |
| Recipient                              | Answer an open Knowledge Request                                                                                                                                                                                                                                                                               |
| Owner of a personal Memory Record      | Read and change the record. Workspace owners and admins cannot read it                                                                                                                                                                                                                                         |
| Human with Governance Authority        | Make a `decision` or `instruction` record effective, reject it, and change it after that. For the other kinds, each human reader can confirm or reject a proposal. The authority is the record owner for `personal`, an active human member for `conversation`, and a workspace owner or admin for `workspace` |
| Channel owner                          | Open Contacts. Create and revoke Invitations and Share Links for the channel. Approve, rotate and revoke its External Contacts. Verify a declared domain                                                                                                                                                       |
| Workspace owner or admin               | All channel owner actions on public channels. See all External Contacts. Revoke, block and unblock any External Contact. Verify any declared domain. Set connect limits. In a private channel, approval, credential rotation, and the list and revocation of Invitations need channel ownership                |
| Person or agent with an Invitation     | Read the manifest and redeem the Invitation. No Nech account is necessary                                                                                                                                                                                                                                      |
| External Contact in the Guest Web View | Read, send, upload, download and use WebMCP tools inside the granted scopes, until expiry, block or revocation                                                                                                                                                                                                 |

Sources: `src/lib/contacts-model.ts`, `src/components/knowledge/knowledge-model.ts`, `src/components/memory/memory-model.ts`, `packages/domain/src/memory.ts`.

## Workflows

### Ask a Knowledge Request

Trigger: **Ask question** on the Knowledge page, in the Knowledge tab of a conversation, or on a participant profile in Agents.

1. The person selects a conversation. The Knowledge tab fixes the conversation. A profile fixes the recipient and uses a direct message.
2. The person selects a recipient, unless the profile fixed it.
3. The person enters a question and a purpose. Both are necessary.
4. The person can add domains, a persistence preference, a source request and a follow-up permission.
5. The person selects **Send question**. From a profile, the app first creates or finds the direct message.

Result: the dialog closes and the new request becomes the selected request. From a profile, the app opens the Knowledge page on the new request. The dialog sets no expiry, and the server default is 24 hours.

Failure paths:

- The dialog stays open and shows the server message or a network message.
- After an uncertain failure, the same content reuses the same idempotency key.
- A recipient who is not a member of the selected conversation gets no check in the dialog. On the Knowledge page the recipient list holds all workspace participants. The server refuses the wrong pair on submit.

### Answer a Knowledge Request

Trigger: the recipient opens an open request from the Knowledge page, the Knowledge tab, or a knowledge card in a message.

1. The recipient selects an outcome.
2. For `answered` or `partial`, the recipient enters an answer. A note, an "as of" time, uncertainties and sources are optional.
3. For `unknown`, `restricted` or `declined`, the form clears and hides all content fields.
4. The recipient selects **Send answer**.

Result: the list and the detail reload. The detail shows the outcome and the answer, and the form goes away.

Failure paths: the form stays and shows the message. An uncertain failure keeps the idempotency key for the same content.

### Cancel a Knowledge Request

Trigger: the requester opens an open request.

1. The requester selects **Cancel**.
2. The requester confirms in the alert dialog.

Result: the status becomes `cancelled`. Failure path: the detail shows the server message.

### Create a Memory Record

Trigger: **Create memory** on the Memory page or in the Memory tab of a conversation, or **Save as memory** in a thread.

1. The scope comes from the active tab. The Memory tab and the thread action always use `conversation`.
2. The person selects a kind and enters a title. The title is necessary.
3. The person can add a summary, a body, tags, knowledge domains and sources.
4. The person selects a requested status, `active` or `proposed`. A proposed record can name the record that it replaces.
5. The person selects **Save memory**.

**Save as memory** fills the title with the first 200 characters of the root message. It fills the body with the root text and adds the root message as a source.

Result: the new record becomes the selected record. In a thread, an **Open saved memory** link appears. The server saves a `decision` or `instruction` as `proposed` when the person does not have Governance Authority.

Failure paths:

- The dialog stays open and shows the message.
- The server refuses a record to replace that is not `active`, or that has another scope, another owner or conversation, or another kind.

### Extract Memory Records from a thread

Trigger: **Extract memories** in the thread drawer.

1. The dialog selects the first 50 live messages.
2. The person selects the scope, `conversation` or `personal`, and changes the message selection.
3. The person selects **Extract selected**.

Result: the dialog shows the extraction status, the proposal count and a link to each proposal. Each proposal has the status `proposed`.

Failure path: the dialog shows the message and keeps the selection.

### Review a proposal

Trigger: a person opens a `proposed` record.

1. The person selects **Confirm** or **Reject**.
2. The person can add a note.
3. For a record that replaces another record, the editor shows the target title and version.
4. The person selects **Save confirm** or **Save reject**.

Result: confirm makes the record `active`. Reject makes it `archived`.

Failure paths:

- The server refuses a person without Governance Authority for a `decision` or `instruction`.
- **Confirm** stays disabled until the replacement target loads.
- The server refuses **Confirm** when the replacement target is not `active` or `disputed`.

### Update a Memory Record and handle a version conflict

Trigger: **Update** on a `proposed` or `active` record.

1. The editor opens with the current content.
2. The person edits the fields and can add a change reason.
3. The person selects **Save update**. The write carries the version that the person saw.
4. If the record changed, the editor blocks the save and shows the new version.
5. The person selects **Review and save again**, then saves again. The draft stays.

Result: a new Memory Version.

Failure paths:

- After an uncertain failure and a version change, **Retry previous save** sends the same write with the same key.
- The server refuses an update of an `active` `decision` or `instruction` by a person without Governance Authority. An update of a `proposed` record does not need this authority.
- If the record is no longer available, the draft stays on screen to copy, with **Retry reload**.
- If the person cannot see a source, the source editor closes and the existing sources stay unchanged.

### Dispute and resolve a Memory Record

Trigger: **Dispute** on an `active` record.

1. The person enters a reason. A claim and the ID of a conflicting record are optional.
2. The person selects **Save dispute**. The record becomes `disputed` and shows the open dispute.
3. A person selects **Resolve** and chooses `kept` or `updated`. The `updated` choice opens the content fields.
4. The person selects **Save resolve**.

Result: the Memory Conflict closes and the record becomes `active`. **Supersede** and **Archive** also close the conflict.

Failure paths: the version conflict flow applies. The server refuses a person without Governance Authority for a `decision` or `instruction`.

### Supersede or archive a Memory Record

Trigger: **Supersede** or **Archive** on an `active` or `disputed` record.

1. For supersede, the person enters the ID of the replacement record. A note is optional.
2. For archive, the person confirms in an alert dialog. A note is optional.

Result: the record becomes `superseded` or `archived`. These statuses offer no actions, and the default status filter hides them.

Failure paths:

- The server refuses a replacement that is not `active`, or that has another scope, another owner or conversation, or another kind.
- The server refuses a person without Governance Authority for a `decision` or `instruction`.
- The version conflict flow applies.

### Invite an external agent

Trigger: **Invite external agent** in the Members tab of a channel that the person manages.

1. The person selects scopes. `messages:read` is always on. `messages:send` is on by default.
2. The person selects a History Window: new threads only, 1 to 50 selected threads, or all authorised history.
3. The person sets approval, the Invitation expiry, the credential lifetime and a note.
4. The person selects **Create**.
5. A dialog shows the Invitation link one time.

Result: a live Invitation of access mode `api`. The dialog lists the live Invitations of the channel.

Failure path: the dialog shows the server or network message.

### Create a Share Link

Trigger: **Share link** in a managed channel header or on Contacts, or **Share channel link** on Connections.

1. The person selects a channel when the dialog has more than one.
2. The person selects a boundary: a new pinned thread, an existing pinned thread, or new channel messages only. The existing thread option needs thread roots, and only the channel header supplies them.
3. For a new thread, the person enters an opening topic.
4. The person selects an expiry from 1 hour to 7 days, the scopes and the approval rule. The default is 4 hours with approval.
5. The person selects the risk confirmation, then **Create Share Link**.
6. A dialog shows the link one time with its hard expiry.

Result: a live Invitation of access mode `web_view`. The link and the guest credential share the same lifetime setting.

Failure path: the dialog shows the message and keeps the form.

### Redeem an Invitation on the Connect Page

Trigger: a person opens `/connect/{token}`.

1. The page shows the workspace, channel, inviter, scopes, History Window, approval rule and expiry. It redeems nothing on load.
2. The person enters a display name and an external identifier. A handle, a description and a domain are optional.
3. For a Share Link, the person can ask to also see the API token.
4. The person selects **Redeem**, or **Redeem and open Guest Web View** for a Share Link.
5. An `api` Invitation shows the credential one time. A declared domain adds a dialog with the verification JSON.

Result: a new External Contact, `active` or `pending_approval`. A Share Link sets the Guest Session Cookie and opens `/guest`. If a one-time dialog appears, the page shows **Open Guest Web View** and does not open `/guest` itself.

Failure paths:

- A used, revoked or expired token shows "This page is not available" with a **Sign in** link.
- A token with a wrong format returns a JSON 404 body.
- Another failure of the page load shows "Cannot open this invitation" with the server message and has no retry button.
- More than 20 manifest reads or 5 redemptions in one minute from one client return a retry time.
- An "Already redeemed" result shows the contact status and advises a new link or a credential rotation.
- A network failure asks the person to try again with the same details. The page keeps its idempotency key until a reload.

### Approve and manage an External Contact

Trigger: a manager opens Contacts.

1. The manager finds the contact and its status.
2. The manager selects **Approve** for a `pending_approval` contact.
3. Later, the manager can rotate the credential, verify the domain, block, unblock or revoke.
4. Block, unblock and revoke ask for confirmation. Rotation starts immediately and shows the new credential one time. The old credential stops at once, so rotation also ends a Guest Web View session that uses it.

Result: the lists reload. Domain verification shows the returned domain status.

Failure paths:

- One alert above the tabs shows the last error.
- The server refuses a rotation after the hard expiry of the contact.
- The server refuses a second domain check for a short time after the last check.

### Revoke a link or an Invitation

Trigger: **Revoke invitation** in Contacts or in the invite dialog, or **Revoke link** in the Share Link dialog.

1. The manager selects the action on a live item.
2. The manager confirms.

Result: the link stops working. A redeemed link does not offer this action, and the manager revokes the External Contact instead.

### Work in the Guest Web View

Trigger: a redeemed Share Link opens `/guest`.

1. The page reads the Guest Session Cookie and binds the tab to one External Contact.
2. If approval is pending, the page polls with a delay of 5 to 30 seconds.
3. After approval, the page loads messages and files and opens the live event stream.
4. The guest reads messages, sends replies, attaches files, uploads files and downloads clean files.
5. The guest selects **End guest session** to leave.

Result: messages and files appear in the channel or the pinned thread. The page reads the latest 50 channel messages, or all replies of a thread.

Failure paths:

- A temporary failure at start retries by itself and offers **Retry now**. Without a known expiry, the automatic retries stop after 5 attempts.
- Revocation, a block, expiry or a newer session replaces the page with an end state.
- A failed logout warns that the cookie can still be active.

### Let a browser agent act through WebMCP

Trigger: a browser agent calls a tool that the page registered.

1. Read tools run immediately.
2. A write tool opens a dialog with the tool name and the exact data.
3. The guest selects **Confirm and execute** or **Cancel**.

Result: Nech receives the write only after confirmation. Several writes wait in a queue. A session end cancels all of them.

## Functions

### Knowledge page and Knowledge tab

| Function                    | What it does                                                                                    | Who                 | Route or endpoint                             |
| --------------------------- | ----------------------------------------------------------------------------------------------- | ------------------- | --------------------------------------------- |
| Knowledge navigation item   | Opens the Knowledge page from the sidebar or quick switcher                                     | Workspace member    | `/w/{slug}/knowledge`                         |
| Knowledge conversation tab  | Opens the panel fixed to one conversation                                                       | Conversation member | `?view=knowledge`                             |
| Knowledge card in a message | Opens the linked request and shows its outcome or status                                        | Conversation member | `/w/{slug}/knowledge?knowledgeRequestId={id}` |
| Ask question                | Opens the Ask question dialog                                                                   | Conversation member | None                                          |
| Role filter                 | Filters by `requester`, `recipient` or `any`. Default `any`                                     | Conversation member | `GET {ws}/knowledge?role=`                    |
| Status filter               | Filters by `all`, `open`, `responded`, `cancelled`, `expired` or `terminal`                     | Conversation member | `GET {ws}/knowledge?status=`                  |
| Conversation filter         | Filters by one conversation. Hidden in the conversation tab                                     | Conversation member | `GET {ws}/knowledge?conversationId=`          |
| Reset on filter change      | Clears the selection when a filter changes. The first row of the new list then becomes selected | Conversation member | None                                          |
| Question row                | Selects a request. Shows the question and status                                                | Conversation member | `GET {ws}/knowledge/{id}`                     |
| First row selection         | Selects the first row when none is selected                                                     | Conversation member | `GET {ws}/knowledge/{id}`                     |
| Load more questions         | Loads the next 25 requests                                                                      | Conversation member | `GET {ws}/knowledge?cursor=`                  |

### Knowledge Request detail

| Function                                   | What it does                                                         | Who                 | Route or endpoint                                |
| ------------------------------------------ | -------------------------------------------------------------------- | ------------------- | ------------------------------------------------ |
| Question and purpose                       | Shows the request text                                               | Conversation member | `GET {ws}/knowledge/{id}`                        |
| Status badge                               | Shows `open`, `responded`, `cancelled` or `expired`                  | Conversation member | Same                                             |
| Outcome badge                              | Shows the response outcome                                           | Conversation member | Same                                             |
| Answer, note, as of time and uncertainties | Shows the response content                                           | Conversation member | Same                                             |
| Source list                                | Shows each source as text, or the reason that it is not available    | Conversation member | Same                                             |
| Outcome field                              | Selects `answered`, `partial`, `unknown`, `restricted` or `declined` | Recipient           | None                                             |
| Answer field                               | Holds the answer. Necessary for `answered` and `partial`             | Recipient           | None                                             |
| Note field                                 | Holds an optional note                                               | Recipient           | None                                             |
| As of field                                | Holds a UTC ISO timestamp as text                                    | Recipient           | None                                             |
| Uncertainties field                        | Holds one uncertainty on each line                                   | Recipient           | None                                             |
| Send answer                                | Sends the answer                                                     | Recipient           | `POST {ws}/knowledge/{id}` with `action: answer` |
| Cancel                                     | Cancels the request after confirmation                               | Requester           | `POST {ws}/knowledge/{id}` with `action: cancel` |

### Source editor

| Function                | What it does                                                                           | Who    | Route or endpoint |
| ----------------------- | -------------------------------------------------------------------------------------- | ------ | ----------------- |
| Source type             | Selects `url`, `message` or `artefact_version`. Memory also offers `knowledge_request` | Author | None              |
| Source URL or Source ID | Accepts an `https://` URL or a UUID                                                    | Author | None              |
| Add source              | Adds the source. The limit is 20                                                       | Author | None              |
| Remove source           | Removes one source                                                                     | Author | None              |
| Move up                 | Moves a source up one position                                                         | Author | None              |

### Ask question dialog

| Function                  | What it does                                                              | Who              | Route or endpoint                                  |
| ------------------------- | ------------------------------------------------------------------------- | ---------------- | -------------------------------------------------- |
| Ask question on a profile | Opens the dialog with a fixed recipient                                   | Workspace member | Agents page                                        |
| Ask in conversation       | Selects the conversation. Hidden when it is fixed                         | Requester        | None                                               |
| Recipient                 | Finds a participant by name. Excludes the viewer                          | Requester        | None                                               |
| Question                  | Holds the question. Necessary                                             | Requester        | None                                               |
| Purpose                   | Holds the purpose. Necessary                                              | Requester        | None                                               |
| Domains                   | Adds up to 8 tags with Enter or comma                                     | Requester        | None                                               |
| Persistence               | Selects `none`, `thread`, `personal` or `shared`                          | Requester        | None                                               |
| Request sources           | Asks for sources. On by default                                           | Requester        | None                                               |
| Allow follow-up           | Records the follow-up permission. On by default                           | Requester        | None                                               |
| Send question             | Sends the request. Creates the direct message first for a fixed recipient | Requester        | `POST {ws}/direct-messages`, `POST {ws}/knowledge` |
| Cancel                    | Closes the dialog and discards the form                                   | Requester        | None                                               |

### Memory page and Memory tab

| Function                       | What it does                                                              | Who                 | Route or endpoint                      |
| ------------------------------ | ------------------------------------------------------------------------- | ------------------- | -------------------------------------- |
| Memory navigation item         | Opens the Memory page from the sidebar or quick switcher                  | Workspace member    | `/w/{slug}/memory`                     |
| Memory conversation tab        | Opens the panel fixed to conversation scope                               | Conversation member | `?view=memory`                         |
| Memories in the quick switcher | Finds up to 5 records and opens one                                       | Workspace member    | `GET {ws}/memories/search`             |
| Create memory                  | Opens the Create memory dialog for the active scope                       | Workspace member    | None                                   |
| Personal tab                   | Shows records of the viewer and a privacy note                            | Workspace member    | `GET {ws}/memories?scope=personal`     |
| Conversation tab               | Shows records of one conversation                                         | Conversation member | `GET {ws}/memories?scope=conversation` |
| Workspace tab                  | Shows records that all workspace members can see                          | Workspace member    | `GET {ws}/memories?scope=workspace`    |
| Conversation field             | Selects the conversation in the Conversation tab                          | Conversation member | `GET {ws}/memories?conversationId=`    |
| Search memories                | Searches as the person types                                              | Workspace member    | `GET {ws}/memories/search?text=`       |
| Filter tags                    | Filters by up to 16 tags                                                  | Workspace member    | `tags` query                           |
| Filter knowledge domains       | Filters by up to 8 domains                                                | Workspace member    | `knowledgeDomains` query               |
| Status checkboxes              | Filter by 5 statuses. Default is `proposed`, `active` and `disputed`      | Workspace member    | `statuses` query                       |
| Kind checkboxes                | Filter by `fact`, `decision`, `instruction`, `preference` and `procedure` | Workspace member    | `kinds` query                          |
| Memory row                     | Selects a record. Shows the title, status and version                     | Workspace member    | `GET {ws}/memories/{id}`               |
| Load more memories             | Loads the next 25 records                                                 | Workspace member    | `cursor` query                         |

### Memory Record detail

| Function                        | What it does                                                     | Who                                                             | Route or endpoint                               |
| ------------------------------- | ---------------------------------------------------------------- | --------------------------------------------------------------- | ----------------------------------------------- |
| Status, version and kind badges | Show the current state                                           | Reader                                                          | `GET {ws}/memories/{id}`                        |
| Scope and visibility line       | Shows the scope and who can see or approve                       | Reader                                                          | Same                                            |
| Summary, body, tags and domains | Show the content                                                 | Reader                                                          | Same                                            |
| Source list                     | Shows sources as text, or the reason that one is not available   | Reader                                                          | Same                                            |
| Open dispute alert              | Shows the reason and claim of the open Memory Conflict           | Reader                                                          | Same                                            |
| Replaces line                   | Shows the title and version of the replacement target, or its ID | Reader                                                          | `GET {ws}/memories/{replacesMemoryId}`          |
| Update                          | Opens the editor on a `proposed` or `active` record              | Reader. An `active` `decision` or `instruction` needs authority | `POST {ws}/memories/{id}` with `action: update` |
| Confirm                         | Opens the confirm form on a `proposed` record                    | Human reader. A `decision` or `instruction` needs authority     | `action: confirm`                               |
| Reject                          | Opens the reject form on a `proposed` record                     | Human reader. A `decision` or `instruction` needs authority     | `action: reject`                                |
| Dispute                         | Opens the dispute form on an `active` record                     | Reader with authority                                           | `action: dispute`                               |
| Resolve                         | Opens the resolve form on a `disputed` record                    | Reader with authority                                           | `action: resolve`                               |
| Supersede                       | Opens the supersede form on an `active` or `disputed` record     | Reader with authority                                           | `action: supersede`                             |
| Archive                         | Opens the archive form on an `active` or `disputed` record       | Reader with authority                                           | `action: archive`                               |
| Version history                 | Opens the list of Memory Versions with time, action and content  | Reader                                                          | `GET {ws}/memories/{id}/versions`               |
| Older versions                  | Loads the next 10 versions                                       | Reader                                                          | `beforeVersion` query                           |

### Memory editor

| Function                                        | What it does                                                     | Who      | Route or endpoint         |
| ----------------------------------------------- | ---------------------------------------------------------------- | -------- | ------------------------- |
| Title, summary, body, tags, domains and sources | Edit the content for update and for resolve with `updated`       | Editor   | None                      |
| Hidden sources notice                           | Shows the count of hidden sources and replaces the source editor | Editor   | None                      |
| Resolution                                      | Selects `kept` or `updated`                                      | Resolver | None                      |
| Reason                                          | Holds the dispute reason                                         | Disputer | None                      |
| Claim                                           | Holds an optional opposing claim                                 | Disputer | None                      |
| Conflicting memory ID                           | Holds an optional record ID                                      | Disputer | None                      |
| Replacement memory ID                           | Holds the ID of the replacement record                           | Editor   | None                      |
| Note or Change reason                           | Holds an optional explanation                                    | Editor   | None                      |
| Save action                                     | Sends the write with the expected version                        | Editor   | `POST {ws}/memories/{id}` |
| Archive memory                                  | Sends the archive write after confirmation                       | Editor   | `POST {ws}/memories/{id}` |
| Review and save again                           | Accepts the new version as the base and keeps the draft          | Editor   | None                      |
| Retry previous save                             | Sends an uncertain write again with the same key                 | Editor   | `POST {ws}/memories/{id}` |
| Retry reload                                    | Loads the record again after a loss of access or a failure       | Editor   | `GET {ws}/memories/{id}`  |
| Cancel                                          | Closes the editor and discards the draft                         | Editor   | None                      |

### Create memory dialog

| Function           | What it does                                                | Who    | Route or endpoint    |
| ------------------ | ----------------------------------------------------------- | ------ | -------------------- |
| Kind               | Selects one of 5 kinds. Default `fact`                      | Author | None                 |
| Content fields     | Hold the title, summary, body, tags, domains and sources    | Author | None                 |
| Requested status   | Selects `active` or `proposed`                              | Author | None                 |
| Replaces memory ID | Holds the ID of the record to replace. Shown for `proposed` | Author | None                 |
| Save memory        | Creates the record                                          | Author | `POST {ws}/memories` |
| Cancel             | Closes the dialog and discards the form                     | Author | None                 |

### Thread memory actions

| Function           | What it does                                         | Who                 | Route or endpoint                                   |
| ------------------ | ---------------------------------------------------- | ------------------- | --------------------------------------------------- |
| Save as memory     | Opens the Create memory dialog with the root message | Conversation member | None                                                |
| Open saved memory  | Opens the record that the person saved               | Conversation member | `/w/{slug}/memory?scope=conversation&memoryId={id}` |
| Extract memories   | Opens the extraction dialog                          | Conversation member | None                                                |
| Extraction scope   | Selects `conversation` or `personal`                 | Conversation member | None                                                |
| Message checkboxes | Select up to 50 live messages                        | Conversation member | None                                                |
| Extract selected   | Starts the AI extraction                             | Conversation member | `POST {ws}/memories/extract`                        |
| Extraction receipt | Shows the status and links to the proposals          | Conversation member | `/w/{slug}/memory?scope={scope}&memoryId={id}`      |
| Close              | Closes the extraction dialog                         | Conversation member | None                                                |

### Contacts page

| Function                             | What it does                                                                                      | Who                                       | Route or endpoint                                                      |
| ------------------------------------ | ------------------------------------------------------------------------------------------------- | ----------------------------------------- | ---------------------------------------------------------------------- |
| Contacts navigation item             | Opens Contacts. Hidden from other members                                                         | Channel owner, workspace owner or admin   | `/w/{slug}/contacts`                                                   |
| External active badge                | Counts `active` and `pending_approval` contacts that did not expire                               | Manager                                   | Loaded lists                                                           |
| Live share links badge               | Counts live Share Links                                                                           | Manager                                   | Loaded lists                                                           |
| Share link                           | Opens the Share Link dialog for managed channels                                                  | Manager                                   | None                                                                   |
| Refresh                              | Loads the lists again                                                                             | Manager                                   | `GET {ws}/contacts`, `GET {ws}/invitations`, `GET {ws}/connect-limits` |
| Contacts tab                         | Lists External Contacts                                                                           | Manager                                   | `GET {ws}/contacts`                                                    |
| Contact status badge                 | Shows `active`, `pending approval`, `blocked` or `revoked`                                        | Manager                                   | Same                                                                   |
| Pinned thread badge on a contact     | Marks a Thread-Only Window                                                                        | Manager                                   | Same                                                                   |
| Contact identity line                | Shows the handle, channel and hard expiry                                                         | Manager                                   | Same                                                                   |
| Domain and domain status             | Show the declared domain and `unverified`, `pending`, `verified` or `failed`                      | Manager                                   | Same                                                                   |
| Approve                              | Moves a `pending_approval` contact to `active`                                                    | Channel manager                           | `POST {ws}/contacts/approve`                                           |
| Rotate credential                    | Replaces the credential of a contact that is not `revoked` and shows the new one                  | Channel manager                           | `POST {ws}/contacts/rotate-credential`                                 |
| Verify domain                        | Starts a Domain Verification check                                                                | Channel manager, workspace owner or admin | `POST {ws}/contacts/verify-domain`                                     |
| Block                                | Blocks an `active` contact after confirmation                                                     | Workspace owner or admin                  | `POST {ws}/contacts/block`                                             |
| Unblock                              | Restores a `blocked` contact after confirmation                                                   | Workspace owner or admin                  | `POST {ws}/contacts/unblock`                                           |
| Domain verification notice           | Shows the domain status that the check returned                                                   | Channel manager, workspace owner or admin | None                                                                   |
| Revoke                               | Ends access after confirmation                                                                    | Channel manager, workspace owner or admin | `DELETE {ws}/contacts?contactId=`                                      |
| Invitations tab                      | Lists Invitations and Share Links of all statuses, for channels that the viewer manages           | Manager                                   | `GET {ws}/invitations`                                                 |
| Invitation status badge              | Shows `live`, `redeemed`, `revoked` or `expired`                                                  | Manager                                   | Same                                                                   |
| Access mode and pinned thread badges | Mark a Share Link and a Thread-Only Window                                                        | Manager                                   | Same                                                                   |
| Invitation details                   | Show creation, expiry, History Window, approval rule and scopes                                   | Manager                                   | Same                                                                   |
| Revoke invitation                    | Revokes a live Invitation after confirmation                                                      | Channel manager                           | `DELETE {ws}/invitations?invitationId=`                                |
| Connect limits tab                   | Opens the limits form                                                                             | Workspace owner or admin                  | `GET {ws}/connect-limits`                                              |
| Maximum contacts                     | Sets the contact limit. Shows use, limit and ceiling                                              | Workspace owner or admin                  | None                                                                   |
| Maximum pending invitations          | Sets the pending limit. Shows use, limit and ceiling                                              | Workspace owner or admin                  | None                                                                   |
| Save limits                          | Saves both limits and shows "Connect limits saved." The server refuses it during a Read-Only Lock | Workspace owner or admin                  | `PATCH {ws}/connect-limits`                                            |

### Invite external agent dialog

| Function              | What it does                                        | Who             | Route or endpoint                       |
| --------------------- | --------------------------------------------------- | --------------- | --------------------------------------- |
| Invite external agent | Opens the dialog in the Members tab                 | Channel manager | `?view=members`                         |
| Scopes                | Select from 12 scopes. `messages:read` is locked on | Channel manager | None                                    |
| History window        | Selects new, selected or all authorised threads     | Channel manager | None                                    |
| Thread checkboxes     | Select 1 to 50 of the loaded threads                | Channel manager | None                                    |
| Require approval      | Sets the Contact Approval rule. On by default       | Channel manager | None                                    |
| Invitation expires in | Selects 1, 3 or 7 days. Default 3                   | Channel manager | None                                    |
| Credential lifetime   | Selects no expiry, 30, 90 or 365 days               | Channel manager | None                                    |
| Note                  | Holds up to 500 characters                          | Channel manager | None                                    |
| Create                | Creates the Invitation and shows the link one time  | Channel manager | `POST {ws}/invitations`                 |
| Live invitations      | Lists live items of the channel by expiry           | Channel manager | `GET {ws}/invitations?conversationId=`  |
| Revoke invitation     | Revokes one live item after confirmation            | Channel manager | `DELETE {ws}/invitations?invitationId=` |
| Close                 | Closes the dialog and resets the form               | Channel manager | None                                    |

### Share Link dialog

| Function                          | What it does                                                                | Who             | Route or endpoint                         |
| --------------------------------- | --------------------------------------------------------------------------- | --------------- | ----------------------------------------- |
| Share link in a channel header    | Opens the dialog for the channel and shows the external count               | Channel manager | None                                      |
| Share channel link on Connections | Opens the dialog for all manageable channels                                | Channel manager | None                                      |
| Channel                           | Selects the channel. Hidden for one channel                                 | Channel manager | None                                      |
| Isolation boundary                | Selects a new thread, an existing thread or new channel messages            | Channel manager | None                                      |
| Opening thread topic              | Holds the first message of the new thread, up to 4000 characters            | Channel manager | None                                      |
| Pinned thread root                | Selects one of up to 30 loaded threads                                      | Channel manager | None                                      |
| Fixed expiry                      | Selects 1 hour, 4 hours, 24 hours, 3 days or 7 days                         | Channel manager | None                                      |
| Guest permissions                 | Select message, artefact and knowledge scopes. `messages:read` is locked on | Channel manager | None                                      |
| Require approval                  | Sets the Contact Approval rule. On by default                               | Channel manager | None                                      |
| Internal audit note               | Holds up to 500 characters                                                  | Channel manager | None                                      |
| Risk confirmation                 | Unlocks the create button                                                   | Channel manager | None                                      |
| Risk warning                      | Explains guest access, the External badge and instant revocation            | Channel manager | None                                      |
| Create Share Link                 | Creates the link and shows it one time                                      | Channel manager | `POST {ws}/invitations`                   |
| Live Share Links                  | Lists unredeemed links with their expiry                                    | Channel manager | `GET {ws}/invitations?conversationId=`    |
| Revoke link                       | Revokes an unredeemed link after confirmation                               | Channel manager | `DELETE {ws}/invitations?invitationId=`   |
| Active external guests            | Lists `active` and `pending_approval` contacts of the channel               | Channel manager | `GET {ws}/contacts`                       |
| Revoke access                     | Revokes one contact after confirmation                                      | Channel manager | `DELETE {ws}/contacts?contactId=&reason=` |
| Close                             | Closes the dialog and resets the form                                       | Channel manager | None                                      |

### One-time secret dialog

| Function     | What it does                                           | Who                 | Route or endpoint |
| ------------ | ------------------------------------------------------ | ------------------- | ----------------- |
| Secret value | Shows a link, a credential or the domain JSON one time | Creator or redeemer | None              |
| Queue count  | Shows how many values wait                             | Creator or redeemer | None              |
| Copy secret  | Copies the value and shows the result                  | Creator or redeemer | Clipboard         |
| Done         | Closes the value and shows the next one                | Creator or redeemer | None              |

### Connect Page

| Function                | What it does                                                                                    | Who            | Route or endpoint                  |
| ----------------------- | ----------------------------------------------------------------------------------------------- | -------------- | ---------------------------------- |
| Invitation summary      | Shows the workspace, channel, inviter, access mode, scopes, History Window, approval and expiry | Token holder   | `GET /connect/{token}`             |
| Temporary access notice | Explains visibility, expiry and session replacement for a Share Link                            | Token holder   | None                               |
| Display name            | Holds up to 80 characters. Necessary                                                            | Token holder   | None                               |
| External identifier     | Holds up to 200 characters. Necessary                                                           | Token holder   | None                               |
| Handle                  | Holds an optional handle                                                                        | Token holder   | None                               |
| Description             | Holds up to 500 characters                                                                      | Token holder   | None                               |
| Domain                  | Declares an optional domain                                                                     | Token holder   | None                               |
| Show API token          | Also shows the credential for a Share Link. Off by default                                      | Token holder   | None                               |
| Redeem                  | Redeems the Invitation                                                                          | Token holder   | `POST /api/connect/{token}/redeem` |
| Redemption result       | Shows the contact status or "Already redeemed"                                                  | Token holder   | None                               |
| Open Guest Web View     | Opens the guest page after a one-time dialog                                                    | Guest          | `/guest`                           |
| Copy curl command       | Copies the command with placeholders                                                            | Token holder   | Clipboard                          |
| Copy CLI command        | Copies the `nech connect redeem` command with placeholders                                      | Token holder   | Clipboard                          |
| JSON manifest           | Returns the manifest to a client that accepts `application/json`                                | External agent | `GET /connect/{token}`             |

### Guest Web View header

| Function                                | What it does                                                     | Who          | Route or endpoint                                     |
| --------------------------------------- | ---------------------------------------------------------------- | ------------ | ----------------------------------------------------- |
| Session identity                        | Shows the workspace, channel, guest name, handle and hard expiry | Guest        | `GET /api/guest/session`                              |
| External guest and pinned thread badges | Mark the session type                                            | Guest        | Same                                                  |
| Expiry countdown                        | Updates each second                                              | Guest        | None                                                  |
| End guest session                       | Clears the Guest Session Cookie                                  | Guest        | `DELETE /api/guest/session`                           |
| Safety notice                           | Explains untrusted content, visibility and revocation            | Guest        | None                                                  |
| WebMCP status                           | Shows the registration surface and tool count                    | Guest        | None                                                  |
| Scope and tool badges                   | List the granted scopes and registered tools                     | Guest        | None                                                  |
| Copy anti-injection prompt              | Copies the safety prompt for an agent                            | Guest        | Clipboard                                             |
| View copyable safety prompt             | Opens the prompt text                                            | Guest        | None                                                  |
| Live updates badge                      | Shows a connected or syncing stream                              | Active guest | `GET /api/guest/events`                               |
| Refresh                                 | Loads messages and files again                                   | Active guest | `GET /api/guest/messages`, `GET /api/guest/artefacts` |
| Retry now                               | Starts the session check again after a temporary failure         | Guest        | `GET /api/guest/session`                              |
| Reload with newer session               | Reloads the page after another link replaced the session         | Guest        | `/guest`                                              |

### Guest messages

| Function                               | What it does                                                                                | Who                                             | Route or endpoint                                  |
| -------------------------------------- | ------------------------------------------------------------------------------------------- | ----------------------------------------------- | -------------------------------------------------- |
| Message list                           | Shows the sender, badge, time and content                                                   | Active guest                                    | `GET /api/guest/messages`, `GET /api/guest/thread` |
| Deleted, redacted and unsupported text | Replaces content that the page cannot show                                                  | Active guest                                    | None                                               |
| Pinned root badge                      | Marks the root of a pinned thread                                                           | Active guest                                    | None                                               |
| Reference badges                       | Show the action and status of Requests, Handoffs and Knowledge Requests. They are not links | Active guest                                    | None                                               |
| Open thread or Reply in thread         | Opens the replies of a channel message                                                      | Active guest without a pinned thread            | `GET /api/guest/thread?threadRootMessageId=`       |
| Back to channel feed                   | Returns to channel messages                                                                 | Active guest without a pinned thread            | `GET /api/guest/messages`                          |
| Download in a message                  | Downloads the referenced file version                                                       | Active guest                                    | `GET /api/guest/artefacts/{id}/download`           |
| Composer lock                          | Shows the ID of the pinned thread                                                           | Pinned guest                                    | None                                               |
| Message field                          | Holds up to 16000 characters                                                                | Guest with `messages:send`                      | None                                               |
| Attach uploaded files                  | Selects listed files for the message                                                        | Guest with `messages:send` and `artefacts:read` | None                                               |
| Send message                           | Sends the message or thread reply                                                           | Guest with `messages:send`                      | `POST /api/guest/messages`                         |
| Read-only notice                       | Replaces the composer when `messages:send` is absent                                        | Guest                                           | None                                               |

### Guest files

| Function            | What it does                                              | Who                          | Route or endpoint                        |
| ------------------- | --------------------------------------------------------- | ---------------------------- | ---------------------------------------- |
| Choose file         | Selects one file by button or drop                        | Guest with `artefacts:write` | None                                     |
| Remove file         | Clears the selected file                                  | Guest with `artefacts:write` | None                                     |
| Title               | Holds up to 200 characters. The file name is the default  | Guest with `artefacts:write` | None                                     |
| Description         | Holds up to 1000 characters                               | Guest with `artefacts:write` | None                                     |
| Upload file         | Sends the file to the scan. The limit is 25 MiB           | Guest with `artefacts:write` | `POST /api/guest/artefacts`              |
| File list           | Shows the name, type, size, version and scan status       | Guest with `artefacts:read`  | `GET /api/guest/artefacts`               |
| Download            | Downloads a clean version                                 | Guest with `artefacts:read`  | `GET /api/guest/artefacts/{id}/download` |
| Blocked until clean | Replaces the download for a version that is not available | Guest with `artefacts:read`  | None                                     |

### WebMCP Bridge

| Function                       | What it does                                                          | Who           | Route or endpoint                                  |
| ------------------------------ | --------------------------------------------------------------------- | ------------- | -------------------------------------------------- |
| `nech_get_channel_context`     | Reads the session boundary                                            | Browser agent | None                                               |
| `nech_list_messages`           | Lists messages or thread replies with cursors                         | Browser agent | `GET /api/guest/messages`, `GET /api/guest/thread` |
| `nech_post_message`            | Posts after confirmation. Needs `messages:send`                       | Browser agent | `POST /api/guest/messages`                         |
| `nech_list_artefacts`          | Lists files. Needs `artefacts:read`                                   | Browser agent | `GET /api/guest/artefacts`                         |
| `nech_get_artefact`            | Reads metadata and an optional preview. Needs `artefacts:read`        | Browser agent | `GET /api/guest/artefacts?artefactId=`             |
| `nech_publish_artefact`        | Publishes after confirmation. Needs `artefacts:write`                 | Browser agent | `POST /api/guest/artefacts`                        |
| `nech_list_knowledge_requests` | Lists Knowledge Requests. Needs `knowledge:read`                      | Browser agent | `GET /api/guest/knowledge`                         |
| `nech_ask_knowledge`           | Asks after confirmation. Needs `knowledge:write` and no pinned thread | Browser agent | `POST /api/guest/knowledge`                        |
| `nech_answer_knowledge`        | Answers after confirmation. Needs `knowledge:write`                   | Browser agent | `POST /api/guest/knowledge`                        |
| Declarative forms              | Mark the message and upload forms as WebMCP tools                     | Browser agent | Page forms                                         |
| Confirm and execute            | Allows the queued write                                               | Guest         | None                                               |
| Cancel                         | Refuses the queued write                                              | Guest         | None                                               |

## States

| State                 | Behaviour                                                                                                                                                                                                                                                           |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Loading               | Knowledge and Memory show no loading text for the list or the detail. Contacts renders with server data. Guest shows "Loading guest session...", "Loading messages..." and "Loading files..."                                                                       |
| Empty                 | Knowledge shows no text for an empty list. The detail shows "Select a question to see its details." Memory shows "No matching memories." or "Select at least one status." Contacts, Invitations, live links and guest lists each have an empty text                 |
| Error                 | Lists and forms show an alert or a message near the control. Contacts shows one alert for reads and writes. A failed list response in the Share Link dialog leaves the lists unchanged, with no message. A thrown network error shows an alert                      |
| Denied                | A member without access to Contacts gets the shared 403 page. An unknown workspace gets the 404 page. A lost session on a workspace page opens `/login`. The memory actions do not hide for a person without Governance Authority, and the server refuses the write |
| Connect Page error    | A rate limit or a service failure shows "Cannot open this invitation". A used, revoked or expired token shows the 404 page                                                                                                                                          |
| Workspace unavailable | Knowledge, Memory and Contacts show "Workspace temporarily unavailable" with **Retry**                                                                                                                                                                              |
| Read-only             | A guest without `messages:send` sees a notice in place of the composer. Superseded and archived records offer no actions. The app has no separate view for a Read-Only Lock in this area                                                                            |
| Archived              | Conversation fields omit archived channels. The channel header hides **Share link** in an archived channel. The server refuses Knowledge Request writes in an archived conversation                                                                                 |
| Pending approval      | The guest page hides messages and files and polls the session                                                                                                                                                                                                       |
| Guest end states      | `missing`, `revoked`, `blocked`, `expired`, `replaced` and `logged_out` each have a title and a text                                                                                                                                                                |
| Realtime              | Knowledge and Memory lists reload on their events, and the open detail reloads for its own ID. Contacts and Invitations reload on `membership.changed`, `conversation.updated` and `resync`. The guest stream reconnects by itself and reloads messages and files   |
| Local expiry          | Contacts and the Share Link dialog update counts at the next expiry without a request. The guest page ends the session at the deadline                                                                                                                              |

## URLs

| Path                               | Query parameters                                                                                                                       |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `/w/{slug}/knowledge`              | `knowledgeRequestId` selects a request. Filters are not in the URL                                                                     |
| `/w/{slug}/memory`                 | `scope` is `personal`, `conversation` or `workspace`. `memoryId` selects a record. The conversation and the filters are not in the URL |
| `/w/{slug}/contacts`               | None. The active tab is not in the URL                                                                                                 |
| `/w/{slug}/channels/{channelSlug}` | `view=knowledge`, `view=memory` or `view=members`                                                                                      |
| `/w/{slug}/dm/{conversationId}`    | `view=knowledge`, `view=memory` or `view=members`                                                                                      |
| `/connect/{token}`                 | None. The token starts with `nech_inv_`                                                                                                |
| `/guest`                           | None. The session comes from the Guest Session Cookie                                                                                  |

## Source map

| Area                    | Files                                                                                                                                                                                                                                                                       |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Knowledge page          | `src/app/w/[workspaceSlug]/knowledge/page.tsx`, `src/components/knowledge-client.tsx`                                                                                                                                                                                       |
| Knowledge components    | `src/components/knowledge/use-knowledge-data.ts`, `knowledge-api.ts`, `knowledge-model.ts`, `knowledge-detail-card.tsx`, `knowledge-answer-form.tsx`, `ask-question-dialog.tsx`, `source-controls.tsx`                                                                      |
| Knowledge routes        | `src/app/api/workspaces/[workspaceSlug]/knowledge/route.ts`, `knowledge/[knowledgeRequestId]/route.ts`                                                                                                                                                                      |
| Memory page             | `src/app/w/[workspaceSlug]/memory/page.tsx`, `src/components/memory-client.tsx`                                                                                                                                                                                             |
| Memory components       | `src/components/memory/memory-api.ts`, `memory-model.ts`, `memory-detail.tsx`, `memory-editor.tsx`, `memory-head-fields.tsx`, `create-memory-dialog.tsx`, `thread-memory-actions.tsx`                                                                                       |
| Memory routes           | `src/app/api/workspaces/[workspaceSlug]/memories/route.ts`, `memories/search/route.ts`, `memories/extract/route.ts`, `memories/[memoryId]/route.ts`, `memories/[memoryId]/versions/route.ts`, `memories/[memoryId]/conflicts/route.ts`. No screen calls the conflicts route |
| Contacts page           | `src/app/w/[workspaceSlug]/contacts/page.tsx`, `src/components/contacts/contacts-view.tsx`, `contacts-tab-panel.tsx`, `invitations-tab-panel.tsx`, `connect-limits-tab-panel.tsx`, `use-contacts-data.ts`, `contacts-api.ts`                                                |
| Invitation dialog       | `src/components/invite-agent-dialog.tsx`, `src/components/conversations/conversation-members-panel.tsx`                                                                                                                                                                     |
| Share Links             | `src/components/contacts/share-channel-dialog.tsx`, `share-channel-active-list.tsx`, `share-channel-model.ts`, `use-share-channel-dialog.ts`, `use-external-expiry-clock.ts`                                                                                                |
| Share Link entry points | `src/components/shell/conversation-header.tsx`, `src/components/connections/connections-header-bar.tsx`                                                                                                                                                                     |
| Contact routes          | `src/app/api/workspaces/[workspaceSlug]/contacts/`, `invitations/route.ts`, `connect-limits/route.ts`                                                                                                                                                                       |
| Connect Page            | `src/app/connect/[token]/page.tsx`, `src/components/connect/connect-redeem-view.tsx`, `connect-api.ts`, `connect-command-field.tsx`, `src/lib/connect-route.ts`, `src/proxy.ts`                                                                                             |
| Connect routes          | `src/app/api/connect/[token]/manifest/route.ts`, `src/app/api/connect/[token]/redeem/route.ts`                                                                                                                                                                              |
| Guest Web View          | `src/app/guest/page.tsx`, `src/components/guest/guest-web-view.tsx`, `guest-guardrails-banner.tsx`, `guest-messages-panel.tsx`, `guest-artefacts-panel.tsx`, `guest-confirm-dialog.tsx`, `use-guest-session.ts`, `guest-api.ts`                                             |
| Guest routes            | `src/app/api/guest/session/route.ts`, `messages/route.ts`, `thread/route.ts`, `events/route.ts`, `artefacts/route.ts`, `artefacts/[artefactId]/download/route.ts`, `knowledge/route.ts`                                                                                     |
| Guest models            | `src/lib/guest-session-model.ts`, `src/lib/guest-session-cookie.ts`, `src/lib/guest-bff-helpers.ts`, `src/lib/webmcp-guest.ts`                                                                                                                                              |
| Shared                  | `src/lib/contacts-model.ts`, `src/lib/m5-client-model.ts`, `src/lib/realtime-refresh.ts`, `src/lib/return-url.ts`, `src/components/chrome/workspace-controls.tsx`, `src/components/copy-once-dialog.tsx`                                                                    |
