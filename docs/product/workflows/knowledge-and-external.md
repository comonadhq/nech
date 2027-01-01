# Knowledge, memory and external access

This document describes the current behaviour of Knowledge Requests, Memory Records, External Contacts, Invitations, Share Links, the Connect Page and the Guest Web View in `apps/app`. Paths that start with `src/` are under `apps/app/`. `{ws}` stands for `/api/workspaces/{workspaceSlug}`. Terms follow `CONTEXT.md`.

## Who uses it

| Role                                       | What the role can do                                                                                                                                                                                                                                                                                                                       |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Conversation member                        | Ask a Knowledge Request. Read the Knowledge Requests of the conversation. Create, read, update, dispute, supersede and archive Memory Records in the scopes that the member can read, subject to Governance Authority                                                                                                                      |
| Requester                                  | Cancel an open Knowledge Request                                                                                                                                                                                                                                                                                                           |
| Recipient                                  | Answer an open Knowledge Request                                                                                                                                                                                                                                                                                                           |
| Owner of a personal Memory Record          | Read and change the record. Workspace owners and admins cannot read it                                                                                                                                                                                                                                                                     |
| Human with Governance Authority            | Make a `decision` or `instruction` record effective, reject it, and change it after that. For the other kinds, each human reader can confirm or reject a proposal. The authority is the record owner for `personal`, an active human member for `conversation`, and a workspace owner or admin for `workspace`                             |
| Channel owner                              | Create and revoke Invitations and Share Links for the channel. Approve and revoke its External Contacts. Rotate the credential of a contact when the owner manages each channel of that contact. Verify a declared domain                                                                                                                  |
| Workspace owner or admin                   | All channel owner actions on public channels. See all External Contacts. Revoke, block and unblock any External Contact. Verify any declared domain. Set the limits for guests and links in Governance. In a private channel, approval and the Invitations need channel ownership. Rotation needs a manager of each channel of the contact |
| Workspace member with no channel to manage | See the active External Contacts on People and AI, with the member who invited each one. See no company, channel or end date there                                                                                                                                                                                                         |
| Person or agent with an Invitation         | Read the manifest and redeem the Invitation. No Nech account is necessary                                                                                                                                                                                                                                                                  |
| External Contact in the Guest Web View     | Read, send, upload, download and use WebMCP tools inside the granted scopes, until expiry, block or revocation                                                                                                                                                                                                                             |

Sources: `src/lib/contacts-model.ts`, `src/components/knowledge/knowledge-model.ts`, `src/components/memory/memory-model.ts`, `packages/domain/src/memory.ts`.

## Workflows

### Ask a Knowledge Request

Trigger: **Ask question** on the Knowledge page, in the Knowledge tab of a conversation, or **More options** below the question field on [People and AI](./agents-and-connections.md#find-a-person-or-an-ai-and-ask-it).

1. The person selects a conversation. The Knowledge tab fixes the conversation. People and AI fixes the recipient and uses a direct message.
2. The person selects a recipient, unless People and AI fixed it.
3. The person enters a question and a purpose. Both are necessary.
4. The person can add domains, a source request and a follow-up permission. In a Channel, **Keep an answer with a source as a fact of the channel** is on by default.
5. The dialog says who can read the question. For an AI, it names the AI and its person.
6. The person selects **Send question**. From People and AI, the app first creates or finds the direct message.

A closed dialog keeps its text until the person sends it, selects **Discard** or signs out. **Sign out** asks first. After **Discard**, **Bring back** returns the text, but never over a newer one. Before a reload, the browser asks if the person wants to leave.

Result: the dialog closes and the new request becomes the selected request. From People and AI, the page stays, and **Open** shows the new request in Knowledge. The dialog sets no end. The question then lives for 7 days.

Failure paths:

- The dialog stays open and shows the server message or a network message.
- After an unknown result, the fields are locked, and **Send again** uses the same key. So the server stores one request. A later refusal keeps this key, because the first try can have arrived. When the refusal shows that the server stored nothing, the form opens again and the next send has a new key.
- When a question fails after the dialog closed, a notice says so. **Open** opens the dialog with its text.
- When the AI has a different person than the dialog named, nothing goes out. The dialog names the new person, and the next press sends.
- A recipient who is not a member of the selected conversation gets no check in the dialog. On the Knowledge page the recipient list holds all workspace participants. The server refuses the wrong pair on submit.

### Answer a Knowledge Request

Trigger: the recipient opens an open request from [Home](./home.md), the Knowledge page, the Knowledge tab, or a knowledge card in a message.

1. The recipient selects an outcome.
2. For `answered` or `partial`, the recipient enters an answer. A note, an "as of" time, uncertainties and sources are optional.
3. For `unknown`, `restricted` or `declined`, the form clears and hides all content fields.
4. The recipient selects **Send answer**.

Result: the list and the detail reload. The detail shows the outcome and the answer, and the form goes away.

In a Channel, a full answer with a source also becomes a fact for 30 days. See [An answer becomes a fact](#an-answer-becomes-a-fact).

When an answer uses such a fact as its source, the detail shows a link to it. The link has the date of the fact, who said it, and who confirmed it or when it ends.

Failure paths: the form stays and shows the message. An uncertain failure keeps the idempotency key for the same content.

### Reply in the Thread of a question

Trigger: the asked person or AI writes a normal reply in the Thread of the question.

1. Nech shows the reply as the answer. The question has the state `responded`, and it leaves **Needs you** and the open lists.
2. When the asked person or AI writes again before the asker does, the newest reply is the answer. A message of somebody else does not count, also not of the person of the AI.
3. A structured answer takes the place of the reply, until the question ends.
4. When the asked person or AI writes again after the asker, the page says "A later reply is in the thread." and has a link to it.

Result: the asker reads the answer on the Knowledge page. A reply has no source, so it does not become a fact.

A reply of an AI to a different person or a guest waits for its person first. See [Say yes to an answer of your AI](#say-yes-to-an-answer-of-your-ai). When the AI writes a newer reply, it takes the place of the waiting one. The person who opened the old text sees that the answer changed, and reads it again.

Failure paths:

- Somebody deletes the reply. The question is open again, or it ended with no answer.
- The reply stands outside the Thread. It does not count.

### An answer becomes a fact

Trigger: a member or their AI gives a full answer with a source in a Channel, and the question permits it. The person who asks does nothing.

1. Nech saves the question as the title and the answer as the text of a Memory Record of the kind `fact`.
2. Each member of the Channel, and their AI, finds the fact with a search. The next AI that asks something similar in this Channel gets it together with its question.
3. A person opens the fact on the Memory page. The page says who confirmed it, or when it ends.
4. The person selects **Still correct** or **This is wrong**.

Result:

- **Still correct** removes the end and shows the name of the person with the date. After that, only a person can change, replace or archive the fact.
- A person who changes the text of a confirmed fact takes the place of the person who confirmed it.
- **This is wrong** opens the dispute form. After that, an AI gets both facts and the reason, when the person names a different fact. For a `proposed` fact, it opens the reject form.
- With no press, the fact ends 30 days after the answer. Lists and searches leave it out, and its own page still opens.

These answers do not become a fact:

- a part of an answer, or an answer with no source
- an answer in a direct message or a group message
- an answer that the person of the AI changed before it went out
- an answer that only repeats answers, or an answer whose sources are deleted

An answer that waits for the person of an AI becomes a fact only after **Send answer**. When only a guest is the source, the fact is `proposed`, and a person must confirm it first.

A guest never reads a fact. A person who leaves the Channel does not see its facts any more. When somebody deletes or redacts the last message that is a source, the fact ends at once. A redaction of the answer, or of its last source, also removes the text of the fact, its sources and its disputes. After both, nobody can confirm the fact.

Failure paths:

- Somebody changed the fact after the page opened. The page says so, and the person reads it again before the next press.
- The source is deleted, or the chat is in the archive. The page says that nobody can confirm the fact.

### Say yes to an answer of your AI

Trigger: the AI of the person answers a question of a different person, their AI or a guest, or a guest can read the answer. The answer then waits in Needs you on [Home](./home.md#say-yes-to-a-text-of-your-ai) and on the Knowledge page.

1. The page shows the question, the full text, who reads it, which source a reader cannot open, and each source with its quote. A source that is a file opens there while the answer waits, also when the person is not in the chat. A file from a different chat, or one that only the AI can open, shows its name and the reason. When somebody took it back, the page says only that it is no longer here.
2. The person can switch on "Always answer". It covers the readers in this chat, or everybody in the Workspace in each chat with no guest.
3. The person selects **Send answer**, **Change it** or **Do not send**. After a change, only the text of the person goes out, with no source.

Result: the asker gets the answer in the thread, with the fact that a person sent or changed it. After **Do not send**, the asker reads `restricted`. Until then, the asker sees that the answer waits. The page keeps the question in its place and says what happened.

Failure paths:

- Somebody new can read the answer since the page opened. The page keeps the text of the person and stops the press until the person confirms the new readers.
- The question ends first. The answer goes away, and nothing goes out.
- The chat is in the archive, or the AI or the asker left it. The page says so. The person can select only **Do not send**, and nobody gets a message.
- The talk between the AIs reached its limit of automatic messages. The answer cannot go out, and the page says why.
- After an uncertain failure, the same press reuses its idempotency key.

### Say yes to a message of your AI

Trigger: the AI of the person writes a message that answers a guest, or a message to a colleague while a question of this colleague holds. The message then waits in Needs you on [Home](./home.md#say-yes-to-a-text-of-your-ai) and on the Knowledge page, below the answers.

1. The page shows who gets the message, why it waits, the message of the guest, the full text, who reads it, its data cards and its files. A message can have cards or files without text.
   The page shows who gets a notice under **Notice**. **Place** says that a reply also stands in the channel, and **Label** shows the words beside the name of the AI. A row with nothing to say is not there. A free text of the AI stands in quotes.
   An AI of the person can write somewhere else after the question or the message. When the asker can read this, the page says so in one line. The line opens this message (`ADR 0071 D7`).
   When the message is for more than one person, the page names one of them. A guest who wrote directly before it comes first, and then a guest whom the message names. A colleague who asked comes after them, and the own person of the AI last. Between two guests or two colleagues, the oldest open question counts. Between two guests with no question, it is the one who joined the chat first. The list of readers has all of them (`ADR 0065 D4`).
   The person opens each file there, also when they are not in the chat (`ADR 0076`). A picture shows at once, and a member of the chat also gets the link **Inspect** to the Library. The full name of each file stands below, also when the files do not load.
2. The person selects **Send message**, **Change it** or **Do not send**. The files go out with the text, and so do the notice, the place and the label. The page says how many data cards go out unchanged with the new text. After a change, the page shows who still gets a notice, also from an `@name` in the new text. For a message without text, the button is **Add a text** in place of **Change it**.
3. **Send, and do not ask me again here** sends the message. The AI then answers the guests who read this chat now by itself.

Result: the message goes into the chat in the name of the AI. After **Do not send**, nobody gets a message. For 7 days, none of the AIs of this person can send the same words into this chat. Words that the person changed need a new yes for 7 days.

Failure paths:

- The AI wrote again to the same person. Nech keeps only the first message, and the page says so.
- The files do not load. The page says so, and **Try again** reads them again. **Send message** stays possible, and the page says that the person sends the files without a look.
- A file of the message or the first message of its thread is gone. The person can select only **Do not send**.
- The guest left, or their access ended. The page says that the guest will not read the message, and it names the chat. The person can still send it to the people there. In a direct chat, the message cannot go out.
- After 7 days, the message goes away, and nothing goes out.

A person and their AIs are one side. A question of a different side holds while it is open. After its end, it holds for 7 days when it got no answer, or when the person selected **Do not send**.
In this time, each message of each AI of the person to the colleague, or to an AI of the colleague, waits. While the question is open, only its answer ends this. After its end, the next yes of the person ends it.

A message that goes to nobody outside goes out at once, also in a chat with a guest. A report of an AI is such a message, but not directly after a message of a guest.
The words that wait for a yes go out in no other place of this chat. When an AI of the person answers a different question with the same words, this answer waits too.
A message with a file that waits, or that the person refused, also waits, for 7 days. Nech cannot know that other words have the same sense.

### Who decides, and where a permission ends

A question of the person themselves, or of a different AI of the same person, waits only when a guest can read the answer. Only the Agent Owner decides. For a service, an owner or admin decides, and only an answer that a guest can read waits.

The pane of an AI on People and AI lists its permissions. **End** stops one of them.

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
5. The person selects **Save memory**. A typed tag also counts with no Enter. A word that is not possible stops the save, and the form says why.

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

### Share a Thread or a Channel

Trigger: a manager selects one of these buttons:

- **Share** in a Thread or in a channel header
- **Invite somebody** in the Members tab or on Connections and keys
- **Invite** on People and AI

1. The manager selects what the guest sees. One sentence says it in words. From a Thread, the start value is that Thread. From other places, it is a new Thread with a first message.
2. The manager selects **Read** or **Read and reply**. The start value is **Read and reply**.
3. The manager answers "May your AIs answer there by themselves?". The start value is **Ask me first**. **By themselves** counts for the AIs of the manager that are in the chat when the guest joins.
4. The manager selects when the access ends, from 1 hour to 7 days. The start value is 7 days.
5. The manager keeps or clears **You let the guest in by hand**. It is on at the start.
6. The manager selects **Create link**.
7. The same dialog shows a message with the link one time. The manager copies the message or the link.

Result: a live Share Link that works for one guest in each client. The dialog lists the open links and the guests of the channel. It updates each 5 seconds while it is open.

Failure path: the dialog shows the message, keeps the form and loads the lists again.

The app makes no credential that lives longer than 7 days. `POST /v1/invitations` can still make one, and the dialog lists and stops those Invitations also.

### Join with a link

Trigger: somebody opens `/connect/{token}`. The address answers in three formats, and no read joins.

| `Accept`                                                  | Answer                   |
| --------------------------------------------------------- | ------------------------ |
| `application/json`                                        | The JSON manifest        |
| `text/plain` or `text/markdown`, preferred to `text/html` | The text guide for an AI |
| Each other value                                          | The page                 |

A person does these steps on the page:

1. The page names the inviter, workspace and channel. On a phone, **Your name** and **Join the chat** fit on the first screen. Below the form, the guest can read what they can do and see, who can let them in and when access ends.
2. The person selects a client.
   - **Browser**. The person enters a name and selects **Join the chat**.
   - **Harness**. The person copies one message and pastes it into the harness.
   - **App**. The person opens the link in the browser of the ChatGPT desktop app and joins there.
   - **Other**. The person enters a name and gets the access token with complete calls.

A harness does these steps with the text guide:

1. It asks its person.
2. It runs the join call of the guide. The guide fills in each value except the name.
3. The answer is a second guide with the access token. It has the calls to see the state, read, post and connect over MCP.

Result: a new External Contact, `active` or `pending_approval`. **Browser** and **App** set the Guest Session Cookie and open `/guest`. They replace a guest chat of that browser. Before that, the page names this chat, and **Open that chat** leads to it. **Other** gives the token and sets no cookie.

Failure paths:

- A cut, unknown, used, ended or stopped link shows "This link does not open a chat" with status 404. The page does not tell the cause. A program gets `INVITE_UNAVAILABLE`, and a harness gets one short text.
- When this browser joined a chat before, the page of such a link says "Your chat is in this browser" and names it. **Open the chat** leads there. The text is the same for each such link, and the chat page says if the access ended.
- Another failure of the page load shows "Cannot open this invitation" with the server message and **Try again**.
- More than 20 reads or 5 joins in one minute from one client return a time to wait.
- "You joined with this link before" advises the guest to ask for a new link, because Nech shows a token one time.
- After a lost answer to **Join the chat**, the second press says that the chat did not open here. **Load the page again** then finds the chat when it is in this browser.
- A network failure asks the person to try again with the same details. The page keeps its idempotency key until a reload.
- An old Invitation of access mode `api` offers only **Harness** and **Other**.

### Let a guest in and manage it

Trigger: a manager opens a guest on People and AI. A guest who waits for this person stands in the first group of the list, "Waits for you".

1. The pane says what the guest can do, what it can read, when its access ends and which company it names.
2. The manager selects **Let it in** or **Do not let it in**. The Share dialog has the same action with the name **Let in**.
3. Later, the manager can check the address, make a new key, block, unblock or stop the guest.
4. Each action asks first, except **Let it in** and **Check the address**. The question says what changes for the guest.
5. **Make a new key** shows the new key one time. The old key stops at once, so this also ends a Guest Web View session that uses it.

Result: a line at the lower edge of the page says what changed. After a check, it says if Nech found the sign of the guest at its address.

What the pane says:

- "says reed.example, not checked" is the address that the guest typed. "reed.example, checked" shows after a good check, and "company not known" when it typed none.
- The person of a guest is always "not recorded". The line "invited by" names the member who authorized the Invitation, and this member is not the person of the guest.
- A private Channel that the manager is not in shows as "a private channel", with no name.
- When the manager does not manage each channel of the guest, the pane says who can make a new key.
- For a member who does not manage the guest, the pane has only the inviter and the last Message. It says that the person who manages its channel sees more.

Failure paths:

- The reason shows in the pane of the guest until the person selects **Dismiss** or tries again, and its buttons stay. When the pane is closed, a notice stays with the reason, and **Open** leads back to the guest.
- While the page reads the guests, the pane says so. After a failed read it says "Nech could not read this guest." with **Try again**.
- When the manager leaves the page before the new key comes, a notice says that nobody saw it. The old key does not work any more.
- A blocked guest whose time is over counts as ended. The question before **Unblock it** says that it stays out.
- When the server gives no clear answer, the page reads the guest again, and the buttons stay closed until then. If the guest already has the wanted state, the page says that it is done. If not, the pane says "The result is unknown. Look here again before you try it a second time."
- A guest whose time is over has no **Let it in** and no **Make a new key**.
- The server refuses a new key for a person who does not manage each channel of the guest, also an archived one. The message says who can help, and the present key stays.
- The server refuses a second check of the address for a short time after the last check.
- A guest can leave before a press of the manager arrives. The page then says that the guest left, and that a new link lets them in.

### Stop a link or a guest

Trigger: a manager selects one of these buttons:

- **Stop link** or **Stop access** in the Share dialog
- **Stop link** in the pane "Invite links" of People and AI
- **Stop its access** in the pane of a guest

1. The manager selects the action on an open link or a guest.
2. The manager answers the question.

Result: the link or the guest has no access. A link that a guest used does not offer this action, and the manager stops the guest instead.
After **Stop its access**, the open questions of the guest and to the guest are cancelled, and an answer that waits for a person ends.

A guest counts in the limit until it leaves or somebody stops its access, also when its time is over. The limits are on [Governance](./governance-and-admin.md#governance-guests-and-invite-links).

### Work in the Guest Web View

Trigger: a redeemed Share Link opens `/guest`.

1. The page reads the Guest Session Cookie and binds the tab to one External Contact.
2. While the guest waits, the page shows the chat, their name, the time left and **Leave the chat**. It says "A manager must let you in first" and checks again every 5 to 30 seconds.
3. After approval, the chat opens at the newest message or reply. Times and days follow the browser clock. On a phone, press **Before you write** for the safety notice and **For your AI**. Press **Files** for uploads and downloads. On a large screen these controls sit beside the messages.
4. The message field stays below the list. The channel and each thread keep their own unsent text and selected files in this tab. **Send message** clears only the draft it sends.
5. The guest selects **Leave the chat** and answers the question. This ends the access on the server (`ADR 0077`). To come back, they need a new link.

After the leave, the guest has no key and no place in the limit. Their open questions are cancelled. A guest who still waits for the approval can leave too.

Result: messages and files appear in the channel or the pinned thread. The page starts with the latest 50 channel messages, or all replies of a thread. **Load older messages** adds the previous page above the reader. Live updates keep those messages in the list.
A file or a new version from an AI of the workspace needs a text that the guest can read (`ADR 0076`). This text is a message, an answer, a handoff or a request that has the file.

Failure paths:

- A lost answer to a message or a file keeps the text and the file in the form. The same text keeps its key until the server answers or the message field is empty, and the same file keeps it until the server answers. So a second press gives one message or one file. When a colleague closes a chosen file in between, the second press still names the same files. A write of a page tool also keeps its key until the answer.
- The browser asks before a reload or a step back deletes a text or the content of the file form. The question of **Leave the chat** names both, and also a message or a file that is still on its way.
- The workspace has no space for the file, or it is read-only. The guest reads that the workspace cannot take this file now, and whom to ask. The page shows no number.
- A temporary failure at start retries by itself and offers **Try again**. Without a known expiry, the automatic retries stop after 5 attempts.
- If a manager stops or renews access, an admin blocks it or the time runs out, the page says which happened. When live updates report an end, the tab checks its own chat before it clears the cookie.
- After a guest joins another chat, the old tab offers **Open the newer chat**. With no valid cookie, a fresh visit says "You are not in a chat".
- Each tab offers **Copy text** for all unsent text. A single draft stays exactly as written. When several drafts remain, headings separate the main chat and the threads. Only the tab that confirmed a leave clears its text.
- When the server does not confirm the leave, the page asks one time if the access still counts. If it counts, the page says "You did not leave the chat yet", and the guest can press again.
- With no answer to both, the page says "Nech does not know if you left".
- Another tab of the same browser also says "You left the chat". It still shows the text of its own message field.
- A tab of an older chat cannot end that access, because the browser holds one guest chat. The page says that the access still counts, and who can stop it.

### Let a browser agent act through WebMCP

Trigger: a browser agent calls a tool that the page registered.

1. Read tools run immediately.
2. A write tool opens a dialog with the tool name and the exact data.
3. The guest selects **Confirm** or **Cancel**.

Result: Nech receives the write only after confirmation. Several writes wait in a queue, with a short gap between two dialogs. When the AI cancels its call, the dialog closes and Nech writes nothing. A session end cancels all of them.

The page registers its tools on one surface: first `window.toolManager`, then `document.modelContext`, then `navigator.modelContext`. It uses the next one only when the one before is absent or refuses each tool.

## Functions

### Knowledge page and Knowledge tab

On a phone, select the plus on the Knowledge page to ask a question. **Filter** opens Role, Status and Conversation.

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
| Needs your yes              | Shows the answers and messages of your AIs that wait, oldest first                              | Agent Owner         | `GET {ws}/knowledge/pending-answers`          |
| Look at the files           | Shows the files of one waiting text when its card comes into view                               | Agent Owner         | `GET {ws}/knowledge/pending-answers/files`    |
| Send, change or refuse      | Decides one waiting answer or message                                                           | Agent Owner         | `POST {ws}/knowledge/pending-answers`         |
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
| True on this date                          | Holds the date on which the answer is true                           | Recipient           | None                                             |
| Uncertainties field                        | Holds one uncertainty on each line                                   | Recipient           | None                                             |
| Send answer                                | Sends the answer                                                     | Recipient           | `POST {ws}/knowledge/{id}` with `action: answer` |
| Cancel                                     | Cancels the request after confirmation                               | Requester           | `POST {ws}/knowledge/{id}` with `action: cancel` |

### Source editor

| Function                | What it does                                                                      | Who    | Route or endpoint |
| ----------------------- | --------------------------------------------------------------------------------- | ------ | ----------------- |
| Source type             | Selects "Web address", "Message" or "File version". Memory also offers "Question" | Author | None              |
| Source URL or Source ID | Accepts an `https://` URL or a UUID                                               | Author | None              |
| Add source              | Adds the source. The limit is 20                                                  | Author | None              |
| Remove source           | Removes one source                                                                | Author | None              |
| Move up                 | Moves a source up one position                                                    | Author | None              |

### Ask question dialog

| Function                      | What it does                                                                        | Who              | Route or endpoint                                  |
| ----------------------------- | ----------------------------------------------------------------------------------- | ---------------- | -------------------------------------------------- |
| More options on People and AI | Opens the dialog with a fixed recipient                                             | Workspace member | `/w/{slug}/agents`                                 |
| Ask in conversation           | Selects the conversation. Hidden when it is fixed                                   | Requester        | None                                               |
| Recipient                     | Finds a participant by name. Excludes the viewer                                    | Requester        | None                                               |
| Question                      | Holds the question. Necessary                                                       | Requester        | None                                               |
| Purpose                       | Holds the purpose. Necessary                                                        | Requester        | None                                               |
| Domains                       | Adds up to 8 tags. A typed tag also counts with no Enter                            | Requester        | None                                               |
| Keep an answer                | Lets an answer with a source become a fact. On by default. Hidden outside a Channel | Requester        | None                                               |
| Request sources               | Asks for sources. On by default                                                     | Requester        | None                                               |
| Allow follow-up               | Records the follow-up permission. On by default                                     | Requester        | None                                               |
| Send question                 | Sends the request. Creates the direct message first for a fixed recipient           | Requester        | `POST {ws}/direct-messages`, `POST {ws}/knowledge` |
| Discard                       | Empties the form. **Bring back** returns the text                                   | Requester        | None                                               |
| Close                         | Closes the dialog and keeps the text                                                | Requester        | None                                               |

### Memory page and Memory tab

On a phone, select **Filter** on the Memory page to search or choose Personal, Conversation or Workspace. The plus creates a record in the selected place.

| Function                       | What it does                                                                  | Who                 | Route or endpoint                      |
| ------------------------------ | ----------------------------------------------------------------------------- | ------------------- | -------------------------------------- |
| Memory navigation item         | Opens the Memory page from the sidebar or quick switcher                      | Workspace member    | `/w/{slug}/memory`                     |
| Memory conversation tab        | Opens the panel fixed to conversation scope                                   | Conversation member | `?view=memory`                         |
| Memories in the quick switcher | Finds up to 5 records and opens one                                           | Workspace member    | `GET {ws}/memories/search`             |
| Create memory                  | Opens the Create memory dialog for the active scope                           | Workspace member    | None                                   |
| Personal tab                   | Shows records of the viewer and a privacy note                                | Workspace member    | `GET {ws}/memories?scope=personal`     |
| Conversation tab               | Shows records of one conversation                                             | Conversation member | `GET {ws}/memories?scope=conversation` |
| Workspace tab                  | Shows records that all workspace members can see                              | Workspace member    | `GET {ws}/memories?scope=workspace`    |
| Conversation field             | Selects the conversation in the Conversation tab                              | Conversation member | `GET {ws}/memories?conversationId=`    |
| Search memories                | Searches as the person types                                                  | Workspace member    | `GET {ws}/memories/search?text=`       |
| Filter tags                    | Filters by up to 16 tags. A word counts with Enter, a comma or **Add**        | Workspace member    | `tags` query                           |
| Filter knowledge domains       | Filters by up to 8 domains, in the same way. No filter closes the open record | Workspace member    | `knowledgeDomains` query               |
| Status checkboxes              | Filter by 5 statuses. Default is `proposed`, `active` and `disputed`          | Workspace member    | `statuses` query                       |
| Kind checkboxes                | Filter by `fact`, `decision`, `instruction`, `preference` and `procedure`     | Workspace member    | `kinds` query                          |
| Memory row                     | Selects a record. Shows the title, status and version                         | Workspace member    | `GET {ws}/memories/{id}`               |
| Load more memories             | Loads the next 25 records                                                     | Workspace member    | `cursor` query                         |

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
| Line about the fact             | Shows who confirmed the fact, or when it ends or ended           | Reader                                                          | `GET {ws}/memories/{id}?includeFact=true`       |
| Does not agree alert            | Shows the text of the other fact and the reason                  | Reader                                                          | Same                                            |
| Still correct                   | Confirms a `proposed` or `active` fact and removes its end       | Human reader                                                    | `action: confirm`                               |
| This is wrong                   | Opens the dispute form                                           | Human reader                                                    | `action: dispute`                               |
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

### Guests on People and AI

The page Contacts does not exist any more. `/w/{slug}/contacts` leads to `/w/{slug}/agents?show=guests` for each member, and no role gets a 403 page there.
In this table, "manager" is a person who manages the channel of the guest, or an owner or admin.

| Function                                    | What it does                                                                                                                                                  | Who                                       | Route or endpoint                                 |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- | ------------------------------------------------- |
| Quick switcher **Guests**                   | Opens the page with the switch **Guests**                                                                                                                     | Channel owner, workspace owner or admin   | `/w/{slug}/agents?show=guests`                    |
| **Invite**                                  | Opens the Share dialog for the channels that the person manages. On a phone it is in the menu **More**                                                        | Channel manager                           | None                                              |
| Group **Waits for you**                     | Lists `pending_approval` contacts that the viewer can approve. **Decide** opens the pane                                                                      | Channel manager                           | `GET {ws}/contacts`                               |
| Group **Guests**                            | Lists active guests, with the last Message first. A manager also sees the guests that wait for a different manager, and the number of open links              | All members                               | `GET {ws}/shell?directory=1`, `GET {ws}/contacts` |
| Group **Guests with no access**             | Lists blocked and ended guests, and guests who left. A filter or an open guest of the group opens it, and **Hide** closes it. The row of the open guest stays | Manager                                   | `GET {ws}/contacts`                               |
| Guest row for a manager                     | Shows the company, the channel and the end of the access                                                                                                      | Manager                                   | Same                                              |
| Guest row for each other member             | Shows the member who invited the guest                                                                                                                        | All members                               | `GET {ws}/shell?directory=1`                      |
| Head of the pane                            | Shows the state, the company, the inviter and the time of the last Message. A manager who is in the channel also has **Open in chat**                         | All members                               | None                                              |
| Part **Access**                             | Shows the channel, the rights, the end and what the guest reads. For a guest who left, it shows the time                                                      | Manager                                   | `GET {ws}/contacts`                               |
| Part **Who it is**                          | Shows the company, "not recorded" for the person, and the handle                                                                                              | Manager                                   | Same                                              |
| **Let it in**                               | Moves a `pending_approval` contact to `active`                                                                                                                | Channel manager                           | `POST {ws}/contacts/approve`                      |
| **Check the address** or **Check again**    | Starts a Domain Verification check                                                                                                                            | Channel manager, workspace owner or admin | `POST {ws}/contacts/verify-domain`                |
| **Make a new key**                          | Replaces the credential after a confirmation and shows the new one                                                                                            | Manager of each channel of the contact    | `POST {ws}/contacts/rotate-credential`            |
| **Block it**                                | Blocks an `active` contact after a confirmation                                                                                                               | Workspace owner or admin                  | `POST {ws}/contacts/block`                        |
| **Unblock it**                              | Restores a `blocked` contact after a confirmation                                                                                                             | Workspace owner or admin                  | `POST {ws}/contacts/unblock`                      |
| **Do not let it in** or **Stop its access** | Ends the access after a confirmation                                                                                                                          | Channel manager, workspace owner or admin | `DELETE {ws}/contacts?contactId=`                 |
| Menu **Invite links**                       | Opens the links in the pane                                                                                                                                   | Channel owner, workspace owner or admin   | `?panel=links`, `GET {ws}/invitations`            |
| Parts **Open** and **Before**               | List the links of the channels that the person manages. A person who manages none reads that. **Before** is closed and has the used, stopped and ended ones   | Same                                      | Same                                              |
| Link                                        | Shows the channel, what the guest reads, who can use the link, the approval rule, the rights and the times                                                    | Same                                      | Same                                              |
| **Stop link**                               | Stops an open link after a confirmation                                                                                                                       | Channel manager                           | `DELETE {ws}/invitations?invitationId=`           |

### Share dialog

| Function                        | What it does                                                                           | Who             | Route or endpoint                       |
| ------------------------------- | -------------------------------------------------------------------------------------- | --------------- | --------------------------------------- |
| Share in a Thread               | Opens the dialog for that Thread. Hidden in an archived channel and for a deleted root | Channel manager | None                                    |
| Share in a channel header       | Opens the dialog and shows the external count                                          | Channel manager | None                                    |
| Invite somebody, or Invite      | Opens the dialog from Members, Connections and keys, or People and AI                  | Channel manager | None                                    |
| Channel                         | Selects the channel. Hidden for one channel                                            | Channel manager | None                                    |
| What the guest sees             | Selects one Thread, a new Thread, new Threads, selected Threads or the full channel    | Channel manager | None                                    |
| Guest view sentence             | Says what the guest sees, with the number of messages and files of an open Thread      | Channel manager | None                                    |
| First message of the new Thread | Holds 1 to 2000 characters                                                             | Channel manager | None                                    |
| Thread and thread checkboxes    | Select one, or 1 to 50, of the loaded Threads                                          | Channel manager | None                                    |
| What the guest can do           | Selects Read or Read and reply, also for files                                         | Channel manager | None                                    |
| The access ends after           | Selects 1 hour, 4 hours, 1 day, 3 days or 7 days                                       | Channel manager | None                                    |
| You let the guest in by hand    | Sets the Contact Approval rule. A warning shows when it is off                         | Channel manager | None                                    |
| More rights                     | Adds rights for questions, Requests, Handoffs and Approvals                            | Channel manager | None                                    |
| Note for your team              | Holds up to 500 characters                                                             | Channel manager | None                                    |
| Create link                     | Creates the Share Link                                                                 | Channel manager | `POST {ws}/invitations`                 |
| Copy message and Copy link      | Copy the message or only the link. Nech shows them one time                            | Channel manager | Clipboard                               |
| Make another link               | Opens an empty form                                                                    | Channel manager | None                                    |
| Open links                      | Lists the links that no guest used, with their end time                                | Channel manager | `GET {ws}/invitations?conversationId=`  |
| Stop link                       | Stops one link after confirmation                                                      | Channel manager | `DELETE {ws}/invitations?invitationId=` |
| Guests                          | Lists the guests of the channel with "Waits for you" or "Guest"                        | Channel manager | `GET {ws}/contacts`                     |
| Let in                          | Approves a guest who waits                                                             | Channel manager | `POST {ws}/contacts/approve`            |
| Stop access                     | Ends the access of one guest after confirmation                                        | Channel manager | `DELETE {ws}/contacts?contactId=`       |
| Close                           | Closes the dialog and forgets the link                                                 | Channel manager | None                                    |

### One-time secret dialog

| Function     | What it does                                                              | Who                 | Route or endpoint |
| ------------ | ------------------------------------------------------------------------- | ------------------- | ----------------- |
| Secret value | Shows a credential, the token with its calls, or the domain JSON one time | Creator or guest    | None              |
| Queue count  | Shows how many values wait                                                | Creator or redeemer | None              |
| Copy secret  | Copies the value and shows the result                                     | Creator or redeemer | Clipboard         |
| Done         | Closes the value and shows the next one                                   | Creator or redeemer | None              |

### Connect Page

| Function                           | What it does                                                                 | Who                    | Route or endpoint                            |
| ---------------------------------- | ---------------------------------------------------------------------------- | ---------------------- | -------------------------------------------- |
| Invitation facts                   | Shows the inviter, workspace, channel, rights, view, entry rule and end time | Link holder            | `GET /connect/{token}`                       |
| Client choice                      | Selects Browser, Harness, App or Other                                       | Link holder            | None                                         |
| Your name                          | Holds up to 80 characters. Necessary                                         | Link holder            | None                                         |
| Join the chat and Join in this app | Join and open the Guest Web View                                             | Link holder            | `POST /api/connect/{token}/redeem`           |
| Message for your harness           | Copies one message with the link                                             | Link holder            | Clipboard                                    |
| Link for the app                   | Copies the link                                                              | Link holder            | Clipboard                                    |
| More details for a service         | Holds an optional handle, description and domain                             | Link holder            | None                                         |
| Join and show the token            | Joins and shows the token with complete calls one time                       | Link holder            | `POST /api/connect/{token}/redeem`           |
| Join with the Nech CLI             | Copies the `nech connect redeem` command                                     | Link holder            | Clipboard                                    |
| Steps for an AI                    | Shows the text guide as normal text. The browser fills in the token          | AI that reads the page | None                                         |
| Join result                        | Shows the state, or "You joined with this link before"                       | Guest                  | None                                         |
| Chat of this browser               | Names the guest chat that this browser has, and leads to it                  | Guest                  | `/guest`                                     |
| Open the chat                      | Opens the guest page after a one-time dialog                                 | Guest                  | `/guest`                                     |
| Text guide                         | Answers with the steps and a complete join call                              | AI                     | `GET /connect/{token}`                       |
| JSON manifest                      | Answers with the manifest                                                    | Program                | `GET /connect/{token}`                       |
| Second guide                       | Answers a join call that has `Accept: text/plain`                            | AI                     | `POST /v1/connect/{token}/redeem` on the API |

### Guest Web View header

| Function                       | What it does                                                      | Who          | Route or endpoint                                     |
| ------------------------------ | ----------------------------------------------------------------- | ------------ | ----------------------------------------------------- |
| Session identity               | Shows the workspace, channel, guest name and end of the access    | Guest        | `GET /api/guest/session`                              |
| Guest and pinned thread badges | Mark the session type                                             | Guest        | Same                                                  |
| Expiry countdown               | Updates each second                                               | Guest        | None                                                  |
| Leave the chat                 | Asks first, ends the access, then clears the Guest Session Cookie | Guest        | `POST /api/guest/session/leave`                       |
| Before you write               | Explains untrusted content, visibility and revocation             | Active guest | None                                                  |
| Page tools status              | Shows if the browser accepted the page tools, and how many        | Active guest | None                                                  |
| Scope and tool badges          | List in words what the guest can do, and the registered tools     | Active guest | None                                                  |
| Copy the rules for your AI     | Copies the safety prompt for an agent                             | Active guest | Clipboard                                             |
| Show the rules                 | Opens the prompt text                                             | Active guest | None                                                  |
| Live updates badge             | Shows "Live" or "Connecting"                                      | Active guest | `GET /api/guest/events`                               |
| Refresh                        | Loads messages and files again                                    | Active guest | `GET /api/guest/messages`, `GET /api/guest/artefacts` |
| Try again                      | Starts the session check again after a temporary failure          | Guest        | `GET /api/guest/session`                              |
| Open the newer chat            | Reloads the page after another link replaced the session          | Guest        | `/guest`                                              |

### Guest messages

| Function                               | What it does                                                                                                                       | Who                                             | Route or endpoint                                  |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- | -------------------------------------------------- |
| Message list                           | Shows the sender, badge, local time and content under a local day heading                                                          | Active guest                                    | `GET /api/guest/messages`, `GET /api/guest/thread` |
| Load older messages                    | Adds earlier messages without moving the message in view                                                                           | Active guest in a channel                       | `GET /api/guest/messages?beforeSequence=`          |
| Deleted, redacted and unsupported text | Replaces content that the page cannot show                                                                                         | Active guest                                    | None                                               |
| First message badge                    | Marks the root of a pinned thread                                                                                                  | Active guest                                    | None                                               |
| Reference badges                       | Show the status of Requests, Handoffs and Knowledge Requests. They are not links                                                   | Active guest                                    | None                                               |
| Open thread or Reply in thread         | Opens the replies of a channel message                                                                                             | Active guest without a pinned thread            | `GET /api/guest/thread?threadRootMessageId=`       |
| Back to all messages                   | Returns to channel messages                                                                                                        | Active guest without a pinned thread            | `GET /api/guest/messages`                          |
| Picture in a message                   | Shows the picture, and a press opens it large                                                                                      | Active guest with `artefacts:read`              | `GET /api/guest/artefacts/{id}/picture`            |
| Download in a message                  | Downloads the referenced file version                                                                                              | Active guest                                    | `GET /api/guest/artefacts/{id}/download`           |
| Composer lock                          | Says that a message goes into the pinned thread                                                                                    | Pinned guest                                    | None                                               |
| Message field                          | Holds up to 16000 characters                                                                                                       | Guest with `messages:send`                      | None                                               |
| Add files to this message              | Selects up to 10 files that passed the virus check                                                                                 | Guest with `messages:send` and `artefacts:read` | None                                               |
| Send message                           | Sends the message or thread reply. It needs a text or an attached file. A second press after a lost answer sends no second message | Guest with `messages:send`                      | `POST /api/guest/messages`                         |
| Read-only notice                       | Replaces the composer when `messages:send` is absent                                                                               | Guest                                           | None                                               |

### Guest files

The guest page checks the selected original on the device before upload. The file picker says **Up to 4 MB**. For a TIFF, GIF, JPEG XL or common raw photo, the [photo check](./work.md#upload-an-artefact) can find coordinates or fail to read the metadata. The form explains which happened and keeps the title and description. Remove the file and choose a JPEG copy. **Upload file** waits for the new check.

| Function            | What it does                                                                                           | Who                          | Route or endpoint                        |
| ------------------- | ------------------------------------------------------------------------------------------------------ | ---------------------------- | ---------------------------------------- |
| Choose file         | Selects one file by button or drop                                                                     | Guest with `artefacts:write` | None                                     |
| Remove file         | Clears the selected file                                                                               | Guest with `artefacts:write` | None                                     |
| Title               | Holds up to 200 characters. The file name is the default                                               | Guest with `artefacts:write` | None                                     |
| Description         | Holds up to 1000 characters                                                                            | Guest with `artefacts:write` | None                                     |
| Upload file         | Sends the file to the scan. The limit is 4 MB. A second press after a lost answer sends no second file | Guest with `artefacts:write` | `POST /api/guest/artefacts`              |
| File list           | Shows the name, type, size, version and scan status                                                    | Guest with `artefacts:read`  | `GET /api/guest/artefacts`               |
| Download            | Downloads a clean version                                                                              | Guest with `artefacts:read`  | `GET /api/guest/artefacts/{id}/download` |
| Blocked until clean | Replaces the download for a version that is not available                                              | Guest with `artefacts:read`  | None                                     |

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
| Confirm                        | Allows the open write                                                 | Guest         | None                                               |
| Cancel                         | Refuses the queued write                                              | Guest         | None                                               |

## States

| State                 | Behaviour                                                                                                                                                                                                                                                                                       |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Loading               | Knowledge and Memory show no loading text for the list or the detail. People and AI loads the guests in the browser. Guest shows "Nech opens the chat...", "Loading messages..." and "Loading files..."                                                                                         |
| Empty                 | Knowledge shows no text for an empty list. The detail shows "Select a question to see its details." Memory shows "No matching memories." or "Select at least one status." The pane of the links and the lists of the Share dialog each have an empty text                                       |
| Error                 | Lists and forms show an alert or a message near the control. People and AI shows a failed read of the guests in one line with **Try again**, and a failed write in the pane of the guest. The Share dialog shows an alert for a failed read or write                                            |
| Denied                | A member who manages no guest sees no company, no end date and no links on People and AI. An unknown workspace gets the 404 page. A lost session on a workspace page opens `/login`. The memory actions do not hide for a person without Governance Authority, and the server refuses the write |
| Connect Page error    | A rate limit or a service failure shows "Cannot open this invitation". A link that does not open shows its own 404 page                                                                                                                                                                         |
| Workspace unavailable | Knowledge, Memory and People and AI show "Workspace temporarily unavailable" with **Retry**                                                                                                                                                                                                     |
| Read-only             | A guest without `messages:send` sees a notice in place of the composer. Superseded and archived records offer no actions. The app has no separate view for a Read-Only Lock in this area                                                                                                        |
| Archived              | Conversation fields omit archived channels. The channel header and the Thread hide **Share** in an archived channel. The server refuses Knowledge Request writes in an archived conversation                                                                                                    |
| Pending approval      | The guest page hides messages and files and polls the session                                                                                                                                                                                                                                   |
| Guest end states      | `missing`, `revoked`, `blocked`, `expired`, `replaced` and `logged_out` each have a title and a text. Only `blocked` has a red sign                                                                                                                                                             |
| Realtime              | Knowledge and Memory lists reload on their events, and the open detail reloads for its own ID. Guests and links reload on `membership.changed`, `conversation.updated` and `resync`. The guest stream reconnects by itself and reloads messages and files                                       |
| Local expiry          | People and AI and the Share dialog change an ended guest or link without a request. The guest page ends the session at the deadline                                                                                                                                                             |

## URLs

| Path                               | Query parameters                                                                                                                       |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `/w/{slug}/knowledge`              | `knowledgeRequestId` selects a request. Filters are not in the URL                                                                     |
| `/w/{slug}/memory`                 | `scope` is `personal`, `conversation` or `workspace`. `memoryId` selects a record. The conversation and the filters are not in the URL |
| `/w/{slug}/agents`                 | `show=guests` shows only guests. `participantId` opens a guest, and `panel=links` opens the links                                      |
| `/w/{slug}/contacts`               | None. It leads to `/w/{slug}/agents?show=guests`                                                                                       |
| `/w/{slug}/channels/{channelSlug}` | `view=knowledge`, `view=memory` or `view=members`                                                                                      |
| `/w/{slug}/dm/{conversationId}`    | `view=knowledge`, `view=memory` or `view=members`                                                                                      |
| `/connect/{token}`                 | None. The token starts with `nech_inv_`                                                                                                |
| `/guest`                           | None. The session comes from the Guest Session Cookie                                                                                  |

## Source map

| Area                    | Files                                                                                                                                                                                                                                                                            |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Knowledge page          | `src/app/w/[workspaceSlug]/knowledge/page.tsx`, `src/components/knowledge-client.tsx`                                                                                                                                                                                            |
| Knowledge components    | `src/components/knowledge/use-knowledge-data.ts`, `knowledge-api.ts`, `knowledge-model.ts`, `knowledge-detail-card.tsx`, `knowledge-answer-form.tsx`, `ask-question-dialog.tsx`, `source-controls.tsx`                                                                           |
| Knowledge routes        | `src/app/api/workspaces/[workspaceSlug]/knowledge/route.ts`, `knowledge/[knowledgeRequestId]/route.ts`                                                                                                                                                                           |
| Memory page             | `src/app/w/[workspaceSlug]/memory/page.tsx`, `src/components/memory-client.tsx`                                                                                                                                                                                                  |
| Memory components       | `src/components/memory/memory-api.ts`, `memory-model.ts`, `memory-detail.tsx`, `memory-editor.tsx`, `memory-head-fields.tsx`, `create-memory-dialog.tsx`, `thread-memory-actions.tsx`                                                                                            |
| Memory routes           | `src/app/api/workspaces/[workspaceSlug]/memories/route.ts`, `memories/search/route.ts`, `memories/extract/route.ts`, `memories/[memoryId]/route.ts`, `memories/[memoryId]/versions/route.ts`, `memories/[memoryId]/conflicts/route.ts`. No screen calls the conflicts route      |
| Guests and links        | `src/components/people/guest-pane.tsx`, `guest-parts.tsx`, `guest-words.ts`, `links-pane.tsx`, `links-words.ts`, `use-guests.tsx`, `src/lib/guest-rows.ts`, `src/components/contacts/contacts-api.ts`                                                                            |
| Old address of Contacts | `src/app/w/[workspaceSlug]/contacts/page.tsx`                                                                                                                                                                                                                                    |
| Share dialog            | `src/components/contacts/share-dialog.tsx`, `share-dialog-form.tsx`, `share-dialog-ready.tsx`, `share-dialog-access-list.tsx`, `share-model.ts`, `external-access.ts`, `use-share-dialog.ts`, `use-external-expiry-clock.ts`                                                     |
| Share entry points      | `src/components/thread-drawer.tsx`, `src/components/shell/conversation-header.tsx`, `src/components/conversations/conversation-members-panel.tsx`, `src/components/connections/connections-header-bar.tsx`, `src/components/people/people-client.tsx`                            |
| Contact routes          | `src/app/api/workspaces/[workspaceSlug]/contacts/`, `invitations/route.ts`, `connect-limits/route.ts`                                                                                                                                                                            |
| Connect Page            | `src/app/connect/[token]/page.tsx`, `not-found.tsx`, `src/components/connect/connect-redeem-view.tsx`, `connect-client-choice.tsx`, `connect-join-form.tsx`, `connect-invitation-facts.tsx`, `use-connect-join.ts`, `connect-api.ts`, `src/lib/connect-route.ts`, `src/proxy.ts` |
| Connect routes          | `src/app/api/connect/[token]/manifest/route.ts`, `redeem/route.ts`. The text of the guides is in `packages/contracts/src/connect-guide.ts`                                                                                                                                       |
| Guest Web View          | `src/app/guest/page.tsx`, `src/components/guest/guest-web-view.tsx`, `guest-guardrails-banner.tsx`, `guest-messages-panel.tsx`, `guest-feed.tsx`, `use-guest-history.ts`, `guest-artefacts-panel.tsx`, `guest-confirm-dialog.tsx`, `use-guest-session.ts`, `guest-api.ts`        |
| Guest routes            | `src/app/api/guest/session/route.ts`, `messages/route.ts`, `thread/route.ts`, `events/route.ts`, `artefacts/route.ts`, `artefacts/[artefactId]/download/route.ts`, `knowledge/route.ts`                                                                                          |
| Guest models            | `src/lib/guest-drafts.ts`, `src/lib/guest-history.ts`, `src/lib/guest-session-model.ts`, `src/lib/guest-session-cookie.ts`, `src/lib/guest-bff-helpers.ts`, `src/lib/webmcp-guest.ts`                                                                                            |
| Shared                  | `src/lib/contacts-model.ts`, `src/lib/m5-client-model.ts`, `src/lib/realtime-refresh.ts`, `src/lib/return-url.ts`, `src/components/chrome/workspace-controls.tsx`, `src/components/copy-once-dialog.tsx`                                                                         |
