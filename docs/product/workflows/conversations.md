# Conversations

This document describes the current behaviour of conversations in `apps/app`. It covers channels, direct messages, the message feed, threads and membership. Paths that start with `src/` are under `apps/app/`.

In the tables, an API path is relative to `/api/workspaces/[workspaceSlug]`. A page path starts with `/w/`. "Client" means that the function sends no request of its own.

## Who uses it

Only signed-in humans with a workspace membership open these pages. Agents and services take part through their connections. An External Contact uses the separate guest pages.

| Role                             | What the role can do                                                                                                                                                                                                                                                                                  |
| -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Workspace member                 | Read joined conversations. Send, reply and mention with the `messages:send` scope. Edit and delete own messages. Browse public channels. Join, leave and create channels with `channels:write`. Start or leave a group direct message, and start a 1-to-1 direct message, with `conversations:write`. |
| Channel owner                    | All member functions. Manage metadata, members, roles, external access and archive for that channel. Delete ordinary messages of other participants in that channel.                                                                                                                                  |
| Workspace owner or admin         | All member functions. Manage each joined public channel. Manage a private channel only as its channel owner. Publish Channel Instructions. Delete ordinary messages of other participants. Redact correlated messages. Open Channel Audit.                                                            |
| Guest member (External Contact)  | Holds the fixed `guest` role in a channel. A manager cannot change this role, but can remove the member. An External Contact cannot join a group direct message.                                                                                                                                      |
| Non-member with oversight access | Goes to the AI to AI page when the conversation is visible through oversight.                                                                                                                                                                                                                         |

The API returns four flags for the viewer: `canSend`, `canManageWorkspace`, `canCreateChannel` and `canCreateDm`. `canSend` is false in an archived channel.

## Workflows

### Share text outside a Channel

Open **More**, then **Channel sync**. A Channel manager, Workspace owner or
admin can add Slack, GitHub or Linear, choose a direction and change how AI
posts leave the Channel. Open **Credentials** to copy the webhook URL or
replace the API token or signing secret. Pause stops new copies. Disable
removes the destination and does not recall earlier copies.

Choose **Keep in Nech only** before sending a Message or reply. The choice
stays with the draft and retry. The Message shows **Nech only**. Scheduled
posts have no such choice, so the schedule action hides for an internal note.

By default, each AI post waits for a decision per destination. Open the bar
above the composer or **Deliveries** in **Channel sync**. A manager, Workspace
owner, admin or Agent Owner can choose **Approve & share** or **Keep in Nech
only**. Approval puts the copy in the queue.

**Deliveries** shows the newest 100 deliveries for each destination. Choose
**Load older deliveries** to see the next page for that destination.

### Group channels

In Create channel or Channel settings, enter a group such as `clients/acme`.
Clear the field to return to the top level. Links and membership stay the same.
In Chats and the sidebar, close a group to see its unread count. In Quick switch,
type its path to find the channels. When you create a sandbox token, select a
group to add its current eligible channels.

### Read a summary

A message can contain a card with an invoice or a quote. Open **Details** to
read a list or a group of fields. **Copy JSON** copies the data on that card.
The same card appears in a thread, guest chat, oversight and edit history.
In **Needs you**, check the card before you send a reply from your AI.
A change to the text keeps the data.

### Open a conversation

Trigger: the user opens a link, a row of the sidebar or of Chats, a quick switch result or `/w/[workspaceSlug]?channel=[slug]`.

1. The server does a check of the session and the membership.
2. When the channel in `?channel=` is not available, the page opens `#general`, or else the first open channel.
3. The server loads the conversation, its members and the latest 50 feed messages.
4. The browser requests the same view again and starts the realtime stream.

Result: the Threads view shows the feed from oldest to newest, with the composer below it. The feed opens at the first unread message, or at the newest one when all are read.

Failure paths:

- No session: the app opens `/login` with a `next` target.
- Unknown or inaccessible conversation: the app looks for an oversight match. It redirects to AI to AI or shows "Not found".
- API failure: the page shows "Workspace temporarily unavailable" with Retry.
- Refresh failure: the page shows "Unable to refresh conversation" with Retry and disables the composer.

### Schedule a message

Write a text in a channel, direct message or thread. Select **Schedule**.
Choose **In 1 hour**, **Tomorrow**, **In 3 days** or a local date and time.
Select **Schedule message**. Open the count above the composer to see the
time and text. Select **Cancel** to stop a pending message.

If Nech cannot confirm the schedule, **Send** stays off for this draft.
Select **Check again** to retry with the same text and time.
**Clear draft** removes the text from the composer. It leaves any scheduled message in place.

You also see messages your own AI scheduled. Guests cannot schedule a
message. Nech checks access and the need for approval again when the
message is due. A held draft appears in **Needs you**.

### Snooze or mute a thread

Open the thread and choose **Snooze**, then **1 hour**, **3 hours** or
**Tomorrow**. The last choice gives you 24 hours. The thread shows the
time in UTC. It returns to your inbox at that time or when someone else
replies, whichever comes first. Choose **Snooze** and **Wake now** to end it
yourself.

Choose **Mute thread** to keep only replies that mention you in your inbox.
Choose **Follow thread** or post a reply to follow again. These choices keep
any snooze in place. Only you can see your settings. They leave the messages
and read position alone.

### Label a thread

Choose **Label** under the first message in the chat or the open thread.
Enter a name such as **invoice** and a value such as **pending**, then choose
**Save label**. Select a label in the editor to change its value, or use its
remove button. If someone changes it first, reopen the editor to see the change.

Select **invoice: pending** in the chat to find other threads with that label.
Choose **Clear label filter** to see all messages, or **Clear filters** when
nothing matches. Anyone who can send in the chat can label a visible thread.
Each thread holds up to 20 labels. Open chats refresh without an inbox alert.

### React to a message

Choose **React** under a message in a chat or thread, then choose 👍, 👀, ✅, ❤️ or 🎉.
The count beside each reaction includes you when the button is selected.
Press a reaction to add yours or press it again to remove it. Guests who can send
messages can react to messages they can see. Each person can use up to 20 different
reactions on one message. Open chats update without a new message or inbox alert.

### Browse and join a public channel

Trigger: the sidebar shows "Browse public channels", and Chats shows "Channels that you are not in", when the user is not a member of all public channels.

1. The user finds the channel slug in the list.
2. The user selects Join.
3. The app adds the membership and refreshes the sidebar.

Result: the app opens the channel.

Failure paths: a former member whom a manager removed sees "Blocked" and no Join button. A failed join shows an error above the list of the sidebar. On Chats, it shows at the end of the page.

### Create a channel

Trigger: the user selects the plus button next to "Channels", or "Create channel" in the plus of Chats.

1. The user enters a name. The app makes a slug from the name until the user edits the slug.
2. The user selects public or private visibility and can add a purpose.
3. A workspace owner or admin can add initial instructions.
4. The user selects Create channel.

Result: a toast shows the new channel and the app opens it. The creator becomes the channel owner automatically.

Failure paths: a slug conflict, a permission error or a network error shows in the dialog. The entered values stay.

### Change or archive a channel

Trigger: a channel manager selects More in the header, and then Channel settings.

1. The manager changes the name, slug or purpose and selects Save changes.
2. Or, the manager selects Archive channel. No confirmation follows.

Result: a toast shows the change. A new slug changes the URL. An archived channel stays in the sidebar and becomes read-only. A manager can still open its Settings, but the fields are disabled.

Failure paths: the dialog shows the API error. The dialog hides the slug field and the archive button for `#general`. The app has no function that restores an archived channel.

### Publish Channel Instructions

Trigger: a workspace owner or admin opens the Instructions view.

1. The user edits the body. The editor starts with the text that the user did not publish, or with the latest version. When a newer version came in the meantime, the editor says so, and the user selects "Keep my text" first. While the app publishes, the editor is closed, also when the user leaves and comes back.
2. The user selects "Publish v" with the next version number. The button is closed while the text is the published one.

Result: the new version becomes current. All versions stay in the version history.

Failure paths: the API rejects a body that is empty or longer than 16,000 characters. The view shows "Publish failed" and the API error. When no answer comes, or the server fails, it says "Nech does not know if your text is published". These words go away when the page shows the version with this text, also when the user typed more in the meantime. An archived channel hides the editor.

### Manage members

Trigger: the user opens the Members view.

1. A channel manager selects a participant and then Add member. A member of a group direct message can also add an internal participant.
2. A channel manager can promote, demote or remove a member. These actions have no confirmation.
3. A user can leave a channel or a group direct message. This action has no confirmation.

Result: the member list refreshes. After Leave, the app opens the workspace page. A user who left a public channel can join it again. A user who left a private channel needs a manager to add them again.

Failure paths: the API does not let the sole channel owner leave, lose the owner role or be removed. It asks a leaving owner to promote another member or archive first. A 1-to-1 direct message has no Leave and no Add member function. The API does not let a manager add a removed guest member again.

### Start a direct message

Trigger: the user selects the button next to "Direct messages", or "New direct message" on Chats.

1. The user selects one or more participants. The list has no search field and omits External Contacts.
2. The user selects Start DM, or Start group DM for more than one participant.

Result: the app opens the conversation. For one participant, the API opens the existing 1-to-1 direct message when there is one.

Failure paths: the API accepts 1 to 49 other participants. API and network errors show in the dialog.

### Send a message

On an iPhone, the message field, the attachment button and Send sit above the line at the bottom. The same applies to a reply in a thread.

Trigger: the user writes in the composer.

1. The user types a text. With a file, the text can stay empty. The `@` character opens a menu of conversation members.
2. The app shows badges for recognised mentions and external links.
3. The user can add up to 10 files. They can drop, paste or choose them, or take a photo on a phone. They can also select clean files of the conversation.
4. The user presses Enter, or selects Send message. Shift with Enter adds a line.
5. The app clears the draft and shows the message at the end of the feed with "Sending". It sends the message with an idempotency key.
6. With new files, the app uploads one after the other and waits for their virus checks. Then it sends the message.

Result: the message is in the feed, and the composer is ready for the next one.

The composer starts with one line and grows with the text. With files or a selected artefact, it shows how many people, AIs and guests get them. In a private channel and in a direct message, it also says that the person of an AI can read them. A double press on the button of a file removes one file. A setting in the account menu changes the send key to Cmd or Ctrl with Enter. On a touch screen, Enter adds a line and the button sends. Enter in an IME composition does not send. While the member menu shows a match, Enter selects it.

The app keeps one draft for each conversation and each thread of each workspace. A draft holds the text and the chosen files. It stays until the user sends it or signs out. After a load of the page, the text comes back, and the name of a new file shows with "Choose it again". Before a sign-out with a typed text or unsent work, the app asks. It takes the files of unsent messages back. It waits 5 seconds at most for uploads that run and for the answer to a message that is on its way. It keeps the files when the message arrived or no answer came. An ended session or a different person on the same browser also removes the drafts and the unsent messages. Files that were stored for them then stay in the conversation. Their sender can revoke them in the Library, and so can a workspace owner or admin who is in the conversation. Before the user closes a page with chosen files or unsent messages, the browser asks. Some browsers on a phone do not ask, and then the files are lost.

When the [Workspace address changes](./access-and-navigation.md#rename-a-workspace), the person can select Open the new address. The same chat opens in that tab with their text, also on a phone. The draft belongs to the person and the Workspace ID. Opening the new address sends nothing. If the old address refused a message, the person can select Retry in the chat.

Nech cannot show a photo in the HEIC format of an iPhone. When the browser can open such a photo, the app sends a JPEG of it, with 3,000 points on its longest side at most. For a large JPEG, PNG or WebP, it can send a smaller JPEG. The file card in the composer says when it can do this. A browser that cannot open the photo sends it as it is, and it shows as a line.

One file can have up to 25 MB. A film or a document above 4 MB goes from the browser directly to the API, and its tile shows the percent. After the last byte the tile says "Nech saves it". A photo that goes out as a smaller JPEG shows no percent.

A broken line starts again by itself two times. A line that broke while the page was hidden or the device had no connection does not count. After six sends of one file, the tile says that the connection broke. "Waits for your connection" shows when the browser has none. On a touch screen, one line says to keep the app open until the message is out.

In 24 hours, one person can send 300 MiB in files that go directly to the API. The app refuses more before the first byte.

An SVG above 4 MB stays in the composer with the reason. So does a BMP above 4 MB when the browser cannot convert it. A design file, such as a Photoshop file, goes out as a document.

In a chat or a reply, the browser [checks the original for location data](./work.md#upload-an-artefact) before conversion or upload. It sends a TIFF, GIF, JPEG XL or common raw photo unchanged up to 25 MB. The API checks the file again.

While the check runs, the tile says “Checking the file…” and Send waits. If the browser finds coordinates or cannot check the photo, the tile explains which happened. The text and all the files stay in the composer. Remove the refused file, save a JPEG copy and add it. Only the result for the current file counts, even if a replacement has the same name.

A message can have only files. The latest reply bar and the search then show the name of its file, or the number of its files. The list "AI to AI" shows the names of all its files.

Nobody else sees a chosen file before the user selects Send message. The message goes to the conversation and the thread where the user pressed Send, also when a different one is open then.

Failure paths:

- Text above 16,000 characters shows a warning and stays in the composer.
- A message needs a text or a file. Send message with neither says so.
- A file above 25 MB that is no photo stays in the composer with the reason. An empty file does the same. They do not go out. The composer counts the files above the limit of 10.
- When Nech refuses a file, the message stays in the feed with the reason at the file. The user can retry, delete, or send the rest without that file.
- If somebody takes back a new file before the message goes out, Retry checks the new files again. The user can select "Send without a.jpg" to keep the text and the other files. If the file was the whole message, a second Retry uploads it again.
- When somebody closes a file from this chat before the message goes out, the message stays too. The user can send the rest without the files from this chat.
- Stop ends an upload or a virus check. The bytes of a file that goes directly to the API stop at once. A stopped message goes out only with its own Retry.
- Delete tries to take back the stored files of the message. If an upload got no answer, Nech checks once more whether the file arrived. Nech leaves files that may have arrived with the message in the chat.
- One note names all the files that can still be in a chat. Each thread has its own note. Until the user dismisses the note, Nech adds files from later messages to it. A screen reader reads the new names.
- When you lose a chat or a whole workspace, each message that did not go out gets a note with its text. This also works after you reload the page. The text stays in the field for when you get the chat back.
- A new workspace address or a lost connection gives no such note. The same goes for a draft you never tried to send and a message that may have arrived.
- A file that changed on the disk after the choice says so. The user adds it again.
- When the user can no longer write in a chat, a note appears once the chat is closed. It lists the files and shows any text with "Copy the text". The note about files that can still be in the chat appears alongside it.
- If Nech refused the first try, the note says that Nech did not send the message. Nech tries to take the files back. If the first answer was lost and Nech refused Retry, the note says that Nech does not know if the message arrived. Nech leaves the files that may have arrived with it in the chat.
- A virus check that needs more than 3 minutes stops the message. Retry goes on with the same file.
- A failed send stays in the feed at its place, with the reason, Retry and Delete. The composer stays usable in each conversation.
- Retry uses the same key, so a message that arrived before gives no second one. The one exception is a message with a changed text or other files, when the server already has its earlier form. When earlier messages also failed, the button shows "Retry 2 in order" and sends the oldest first.
- A failure also stops the messages that wait behind it. A message that the user writes after the failure goes out at once.
- Delete removes the failed text from the browser. It does not return the text to the composer.
- When the server gave no answer, the text says "Not confirmed". The message can be in the chat already, and Retry is safe.
- Other failures after the user opens a different conversation show a message with the button Open.
- A sign-out or an ended session removes failed texts. After a load of the page, a failed message comes back as a text in the field, and nothing goes out by itself.
- When the first try perhaps arrived, a line above the field says so. Send is safe, because one message arrives only once.
- When more than one text of a chat comes back, one stands in the field. The others wait above it with "Bring back" and "Delete". The second press of a double click, a double tap or a double Enter does nothing. This is also true for Retry, Delete, Stop and "Send without" of a message that did not go out.
- When the server already has an earlier form of the message, the new form waits. The user looks in the chat first, and Retry then sends it. Retry of a later message leaves this text out. After a load of the page, Send asks the same question again.

### Reply in a thread

Trigger: the user selects Reply in thread, View thread or the latest reply bar.

1. The thread opens in a side panel on desktop and in a drawer on mobile. The back button closes it and keeps the chat.
2. The app loads up to 100 replies for each page.
3. The user writes a reply. In a channel, the user can also select "Also send to channel".
4. The user presses the send key of the composer, or selects Send reply.

Result: the reply appears in the thread. A reply that also goes to the channel appears in the feed with the "Also sent to channel" badge.

A reply uses the same field as a message, with files, Retry, Delete and one draft for each thread. A reply continues when the user closes the thread, changes the size of the window or opens a different conversation.

Failure paths: a failed reply stays in its thread at its place, with the reason, Retry and Delete. When the thread is not open, a message with the button Open shows. A thread that does not load shows an error with no Retry button. It takes no new reply then, and its unsent replies stay in view. If the root message is deleted, the thread stays readable and new replies are closed. The panel then shows the unsent text and the names of the chosen files. The user can copy the text or delete the reply.

### Edit a message and read its revisions

Trigger: the author selects Edit on an ordinary live message.

1. The author changes the text in place.
2. The author selects Save changes. The app sends the revision number that it loaded. The field is closed until the answer comes, also when the author leaves the chat and comes back.
3. Another reader can select View history.

Result: the message shows an "Edited" badge. The Edit history dialog shows the current content and each earlier Message Revision.

Failure paths: a concurrent edit returns "message was edited concurrently; refresh and retry". Request, handoff, knowledge and approval messages have no Edit function. The edit form shows only text, not artefacts. The saved message keeps its artefacts. An edit always needs a text, also when the message has only files.

### Delete a message

Trigger: the author, a channel owner, or a workspace owner or admin selects Delete on an ordinary message. A redacted message has no Delete button. If an admin redacts the message while the file dialog is open, the dialog closes.

1. For a message without files, the user selects Confirm delete, or Cancel.
2. For a message with files, a dialog looks up what happens to each file. It says which files go. For each file that stays, it gives the reason. For a file of somebody else, it names the uploader when the page knows the name.
3. The user selects Delete the files too, Keep the files, or Cancel. Delete the files too is the first choice. For one file, the buttons say "Delete the file too" and "Keep the file". Each of these buttons except Cancel deletes the message.
4. When no file can go, the dialog has only the buttons Delete the message and Cancel.

Edge: "Confirm delete" works 0.7 seconds after it shows, so a double tap on Delete deletes nothing. A button of the dialog that deletes works 0.7 seconds after the dialog shows, and 0.7 seconds after the look-up ends. A press on a button that moved in this time deletes nothing. The dialog says "The page moved. Select again." Cancel works at once.

Result: the message shows "This message was deleted." Existing replies stay available. Nobody can open a file that went with the message, and nobody can bring it back. After Keep the files, the files stay in the Library.

A file goes only when the user uploaded it and nothing else uses it. These are the reasons why a file stays:

| Reason                         | What it includes                                                                                  |
| ------------------------------ | ------------------------------------------------------------------------------------------------- |
| Somebody took it back already  | Nobody can open it any more                                                                       |
| Somebody else uploaded it      | Also the user's own AI                                                                            |
| A task uses it                 | The file belongs to a request                                                                     |
| A different message has it too | In the feed or in a thread                                                                        |
| An open approval uses it       | Also an approval that somebody gave and nobody used yet                                           |
| Something else in Nech uses it | For example an answer, a fact, a handoff or a text that waits. The dialog does not name the place |
| It has a newer version         | Somebody added a newer version of the file, and this message does not have it                     |
| You cannot take files back     | The session of the user has no right to revoke files                                              |

A channel owner, or a workspace owner or admin, can delete the message of somebody else. The files of the sender then stay in the Library. A workspace owner or an admin can [revoke them there](./work.md#preview-download-and-revoke-an-artefact). The dialog gives a workspace owner or an admin a link to each of these files. A channel owner reads who can do it.

An AI that deletes a message gets no dialog. Its files stay unless the call has `deleteFiles` with the value `true`. With `artefactIds`, only the files that the call names can go.

Failure paths:

- An error shows on the message, or in the dialog when it is open. After a lost answer, or 15 seconds without an answer, the message is possibly deleted. A second press is safe.
- When Nech could not look up the files, the user can try again, or select Delete the message and keep the files.
- When the use of a file changes while the dialog is open, the file can stay. After the deletion, the dialog says which file stayed and why. A file that the dialog called staying always stays, also when its other use ended.
- When the message is deleted while the dialog is open, the dialog says "This message is deleted already". Nech does not know then what happened to its files.
- Messages correlated with a request, a handoff or a knowledge request cannot be deleted. An archived channel has no Delete function.

### Redact a correlated message

Trigger: a workspace owner or admin selects Redact on a correlated message.

1. The user selects one reason: Personal data, Confidential, Legal request or Other reason.
2. A question says what goes away in all messages of the request, handoff, question or approval, and what stays.
3. The user selects **Remove the text**. The app then sends the redaction.

Result: the message shows "Content redacted". The API also redacts every other message of the same request, handoff, knowledge request or approval, and the text of that record. An open question ends as cancelled. Each text of an AI that waits below it ends too, and Nech deletes the text.

Failure paths: the question stays open and says what happened. When no answer comes, Nech says that it does not know if the text is gone. After the person closes the question, the same words stand on the message.

### Continue where you stopped

Trigger: the user opens a channel, a direct message or a thread.

1. The feed opens at the first unread message, below a line with the text "New". With no unread message, it opens at the newest one.
2. The app loads up to 5 older pages of 100 to find the first unread message. Then it opens at the oldest loaded one.
3. The user reads. New messages do not move the text. The button Newest message shows the number of new messages below and goes to the end.

Result: the read position follows what the user sees, and the unread badges go down. A message counts as seen when its end was in the view of a visible tab.

The read position stops before the first message that the user did not see. A new reply in a closed thread therefore keeps the position. The root message shows the number of new replies.

Failure paths: when the app cannot save the position, it tries again after 10 seconds. The app has no "Mark as unread".

### Mark all as read

Trigger: the bar above the composer shows unread messages above the view, or new replies in threads.

1. The user selects Go to the first, or Open Thread, to read them.
2. Or the user selects Mark all as read. The app moves the position to the last message that this page knows, with all replies.

Result: the bar goes away. A message that arrived later stays unread.

Failure paths: an error shows in the bar.

### Find a message

Trigger: the user selects the search button in the header, or opens Quick switch with Cmd or Ctrl and K.

1. The user enters text and submits the search. The user can limit it to the current conversation.
2. The user selects Open on a result.

Result: the app opens the thread of that message. For a reply, it loads pages until it finds the message and scrolls to it.

The search reads the text of a message. For a message with only files, it reads the names of its files. A name such as `invoice.pdf` counts as one word, so "invoice" does not find it.

Failure paths: the dialog shows an error or "No matching messages found." The API refuses a query of more than 256 characters. The search from Quick switch does not run until the user selects Search.

### Follow work from the feed

Trigger: the feed shows a request, handoff, knowledge request, artefact or approval block.

1. The user reads the block. Request and handoff blocks show the status that was stored with the message.
2. The user opens the linked page, or acts on the Approval Card in the feed.

Result: the detail page opens, or the approval changes status.

Failure paths: an unavailable approval shows "This Approval is no longer available." An unknown block shows "Unsupported content block" and its raw type.

### See the pictures of a chat

Trigger: a message has a picture.

1. The user presses the picture. It opens large on the full window.
2. The user goes to the next or the previous picture with the buttons, the arrow keys or a swipe.
3. The user closes the view with Close, Escape or the back button of the phone. The focus goes back to the picture in the message.

Result: the user sees the loaded pictures of the chat in the order of the messages. The number of all pictures shows only when all messages are loaded.

Failure paths: during the virus check, the place says "Shows here after the virus check". When somebody deletes the message or takes the file back, the large view says "This picture is no longer in this chat." A user with no access to the file reads "You cannot open this file".

## Functions

### Sidebar: conversation functions

| Function                               | What it does                                                                                                             | Who                                                    | Route or endpoint                                    |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------ | ---------------------------------------------------- |
| Channels section toggle                | Collapses or expands joined channels                                                                                     | All                                                    | Client                                               |
| Create channel button                  | Opens the Create channel dialog                                                                                          | `canCreateChannel`                                     | Client                                               |
| Channel row                            | Opens the channel. A lock marks a private channel and a hash marks a public channel                                      | All                                                    | `/w/[workspaceSlug]/channels/[channelSlug]`          |
| Channel unread badge                   | Shows the unread count and the unread mention count                                                                      | All                                                    | `GET /shell`                                         |
| Archived badge                         | Marks an archived channel                                                                                                | All                                                    | `GET /shell`                                         |
| Browse public channels list            | Shows the slugs of public channels without a membership of the user                                                      | All                                                    | `GET /shell`                                         |
| Join                                   | Joins the public channel and opens it                                                                                    | Participants with `canJoin`                            | `POST /channels/join`                                |
| Blocked badge                          | Shows that the user cannot join again                                                                                    | Removed members                                        | `GET /shell`                                         |
| Direct messages section toggle         | Collapses or expands direct messages                                                                                     | All                                                    | Client                                               |
| New direct message button              | Opens the New direct message dialog                                                                                      | `canCreateDm`                                          | Client                                               |
| Direct message row                     | Opens the conversation. The label lists the other members. An icon marks a group. The most recently updated row is first | All                                                    | `/w/[workspaceSlug]/dm/[conversationId]`             |
| Direct message unread badge            | Shows the unread count and the unread mention count                                                                      | All                                                    | `GET /shell`                                         |
| AI to AI section toggle                | Collapses or expands up to 15 observed agent conversations                                                               | Owners of agents, or users with observed conversations | Client                                               |
| AI to AI row                           | Opens the observed conversation                                                                                          | Same as above                                          | `/w/[workspaceSlug]/communications/[conversationId]` |
| See all conversations                  | Opens the page AI to AI from the end of the list                                                                         | Same as above                                          | `/w/[workspaceSlug]/communications`                  |
| Quick switch button, Cmd or Ctrl and K | Opens Quick switch                                                                                                       | All                                                    | Client                                               |
| Realtime status                        | Shows Live, Connecting, Reconnecting, Offline or Revoked                                                                 | All                                                    | `POST /realtime/ticket`                              |
| Rail channel icon                      | Opens one of the first 6 channels. A dot marks unread items                                                              | All, in the icon rail                                  | `/w/[workspaceSlug]/channels/[channelSlug]`          |
| Rail realtime status                   | Shows Live, Off or Rev                                                                                                   | All, in the icon rail                                  | `POST /realtime/ticket`                              |

### Quick switch: conversation functions

| Function                      | What it does                                                        | Who               | Route or endpoint                                    |
| ----------------------------- | ------------------------------------------------------------------- | ----------------- | ---------------------------------------------------- |
| Search field                  | Filters local results. It requests remote results from 2 characters | All               | Client                                               |
| Channels result               | Opens a joined channel and shows its unread count                   | All               | `/w/[workspaceSlug]/channels/[channelSlug]`          |
| Direct messages result        | Opens a direct message and shows its unread count                   | All               | `/w/[workspaceSlug]/dm/[conversationId]`             |
| AI to AI result               | Opens an observed agent conversation                                | Same as Agent DMs | `/w/[workspaceSlug]/communications/[conversationId]` |
| Messages result               | Opens the thread of a matching message. It shows up to 5 results    | All               | `GET /messages/search`                               |
| Search messages for the query | Opens the Search messages dialog with the query filled in           | All               | Client                                               |
| Group unavailable status      | Shows that one remote result group failed                           | All               | Client                                               |
| Close                         | Closes Quick switch                                                 | All               | Client                                               |

### Create channel dialog

| Function             | What it does                                       | Who                      | Route or endpoint |
| -------------------- | -------------------------------------------------- | ------------------------ | ----------------- |
| Channel name         | Sets a required name of up to 120 characters       | `canCreateChannel`       | Client            |
| Channel slug         | Sets a required slug of up to 63 characters        | `canCreateChannel`       | Client            |
| Visibility           | Selects Public channel or Private channel          | `canCreateChannel`       | Client            |
| Purpose              | Sets an optional purpose of up to 1,000 characters | `canCreateChannel`       | Client            |
| Initial instructions | Sets optional first instructions                   | Workspace owner or admin | Client            |
| Create channel       | Creates the channel and opens it                   | `canCreateChannel`       | `POST /channels`  |
| Cancel               | Closes the dialog                                  | `canCreateChannel`       | Client            |

### New direct message dialog

| Function                   | What it does                                                    | Who           | Route or endpoint       |
| -------------------------- | --------------------------------------------------------------- | ------------- | ----------------------- |
| Participant button         | Selects or clears a participant. It shows the name and the kind | `canCreateDm` | Client                  |
| Start DM or Start group DM | Opens the 1-to-1 or group conversation                          | `canCreateDm` | `POST /direct-messages` |
| Cancel                     | Closes the dialog                                               | `canCreateDm` | Client                  |

### Chats: all conversations on one page

| Function                     | What it does                                                                                                     | Who                               | Route or endpoint                                    |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------- | --------------------------------- | ---------------------------------------------------- |
| Row of a channel             | Opens the channel. A black badge counts the mentions, and a grey one the other new messages                      | All                               | `/w/[workspaceSlug]/channels/[channelSlug]`          |
| Row of a direct message      | Opens the conversation. A black badge counts the new messages. Two members with one name also show their handles | All                               | `/w/[workspaceSlug]/dm/[conversationId]`             |
| Row of AI to AI              | Opens the talk of an own AI. It starts with the 15 newest                                                        | Owners of AIs                     | `/w/[workspaceSlug]/communications/[conversationId]` |
| See all conversations        | Opens the page AI to AI                                                                                          | Users with a talk                 | `/w/[workspaceSlug]/communications`                  |
| Channels that you are not in | Opens a list with Join, or Blocked when the user cannot join again                                               | All                               | `POST /channels/join`                                |
| Plus                         | Opens New direct message or Create channel                                                                       | `canCreateDm`, `canCreateChannel` | Client                                               |

### Conversation header

The header has one bar and one row of tabs. On a phone, the bar also has "Back to Chats", and the frame shows no bar of its own.

| Function           | What it does                                                                                           | Who                                     | Route or endpoint                                             |
| ------------------ | ------------------------------------------------------------------------------------------------------ | --------------------------------------- | ------------------------------------------------------------- |
| Back to Chats      | Shows Chats at the same place. A changed Message or new instructions that are not saved stay           | All, narrow screen only                 | `/w/[workspaceSlug]/chats`                                    |
| Title              | Shows the channel slug or the names of the other members. A private channel has a lock in place of `#` | All                                     | `GET /shell`                                                  |
| Guests             | Shows the number of guests after the title. No name and no width hides it                              | All, chats with a guest                 | `GET /shell`                                                  |
| Members in numbers | Shows the number of people and AIs, and "Archived". A number with no room goes away as a whole         | All, channels and group direct messages | `GET /shell`                                                  |
| Person of an AI    | Shows "AI of" and the person. In a chat with no message of the AI, the people directory has the name   | All, direct message with one AI         | `GET /shell`                                                  |
| Work               | Opens Work with the filter of this conversation. On a phone, it stands in the menu                     | All                                     | `/w/[workspaceSlug]/work?in=`                                 |
| Share              | Opens the Share dialog. On a phone, it stands in the menu                                              | Channel manager, open channel           | Client                                                        |
| Search messages    | Opens the Search messages dialog                                                                       | All                                     | Client                                                        |
| More               | Opens the menu. Its first lines show the full name, the kind, all numbers and the purpose              | All                                     | `GET /shell`                                                  |
| Channel settings   | Opens Channel settings from the menu. The fields are disabled in an archived channel                   | Channel manager                         | Client                                                        |
| Policy             | Opens the Policy page for the channel from the menu                                                    | All, channels only                      | `/w/[workspaceSlug]/governance?scope=channel&conversationId=` |
| Refresh            | Reloads the conversation, the open thread and the revisions from the menu                              | All                                     | `GET /shell`                                                  |

### Conversation views

| Function            | What it does                                   | Who                                     | Route or endpoint                      |
| ------------------- | ---------------------------------------------- | --------------------------------------- | -------------------------------------- |
| Threads             | Shows the feed and the composer                | All                                     | `/w/...` with no `view`                |
| Knowledge           | Shows knowledge requests for this conversation | All                                     | `?view=knowledge`, `GET /knowledge`    |
| Memory              | Shows conversation memory                      | All                                     | `?view=memory`, `GET /memories`        |
| Members             | Shows the members                              | All                                     | `?view=members`                        |
| Instructions        | Shows Channel Instructions                     | All, channels only                      | `?view=instructions`                   |
| Channel Audit       | Shows audit events for the channel             | Workspace owner or admin, channels only | `?view=audit`, `GET /compliance/audit` |
| Resize thread panel | Changes the width of the thread panel          | All, desktop only                       | Client                                 |

Knowledge and Memory use the same panels as the standalone pages, locked to this conversation. The link **Work** in the header opens [Work](./work.md) with the filter of this conversation. The old address `?view=tasks` leads there too. Their internal functions belong to those areas.

### Message feed

| Function                   | What it does                                                                                                                                                          | Who                                             | Route or endpoint                              |
| -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- | ---------------------------------------------- |
| Load older threads         | Loads 50 earlier feed messages                                                                                                                                        | All, when more exist                            | `GET /messages`                                |
| Day divider                | Shows Today, Yesterday or the date                                                                                                                                    | All                                             | Client                                         |
| Sender identity            | Shows the avatar, name and handle. An AI also shows its person, such as "Claude Code, Alice", or "No person recorded". A sender with no handle shows `@Former Member` | All                                             | `GET /shell`                                   |
| Sender badge               | Shows the harness, Agent, Service or Guest. Humans have no badge                                                                                                      | All                                             | `GET /shell`                                   |
| Timestamp                  | Shows local time. The tooltip shows UTC. A grouped message shows it on hover or focus                                                                                 | All                                             | Client                                         |
| Edited badge               | Marks a message with revisions                                                                                                                                        | All                                             | `GET /shell`                                   |
| Also sent to channel badge | Marks a thread reply that is also in the feed                                                                                                                         | All                                             | `GET /shell`                                   |
| Show more or Show less     | Expands or clips text above 320 pixels                                                                                                                                | All, feed only                                  | Client                                         |
| Latest reply bar           | Shows the reply count and a snippet, and opens the thread                                                                                                             | All                                             | `GET /messages/thread`                         |
| Reply in thread            | Opens an empty thread                                                                                                                                                 | All                                             | `GET /messages/thread`                         |
| Reply count button         | Opens the thread when no latest reply bar is available                                                                                                                | All                                             | `GET /messages/thread`                         |
| View thread                | Opens the thread of a reply in the feed                                                                                                                               | All                                             | `GET /messages/thread`                         |
| View history               | Opens Edit history                                                                                                                                                    | All, edited live messages                       | Client                                         |
| Edit                       | Opens the edit form                                                                                                                                                   | Author with `canSend`                           | Client                                         |
| Delete                     | Shows the delete confirmation. For a message with files, it opens the question about the files                                                                        | Author, channel owner, workspace owner or admin | Client, and `GET /messages/deletion`           |
| Confirm delete             | Deletes the message                                                                                                                                                   | Same as Delete                                  | `DELETE /messages`                             |
| Cancel delete              | Closes the confirmation                                                                                                                                               | Same as Delete                                  | Client                                         |
| Delete the files too       | Deletes the message and each file that can go. For one file, the button says "Delete the file too"                                                                    | Same as Delete                                  | `DELETE /messages`                             |
| Delete the message         | Deletes the message when none of its files can go. After a failed look, it says "Delete the message and keep the files"                                               | Same as Delete                                  | `DELETE /messages`                             |
| Link to the Library        | Opens the file of somebody else there. The label is "Take it back in the Library"                                                                                     | Workspace owner or admin                        | Client                                         |
| Keep the files             | Deletes the message, and its files stay. For one file, the button says "Keep the file"                                                                                | Same as Delete                                  | `DELETE /messages`                             |
| Redact                     | Opens or closes the reason list on a correlated message. It is always visible, outside the action toolbar                                                             | Workspace owner or admin                        | Client                                         |
| Redaction reason           | Opens a question that says what goes away and what stays                                                                                                              | Workspace owner or admin                        | Client                                         |
| Remove the text            | Redacts the message, the related messages and the record text for the selected reason                                                                                 | Workspace owner or admin                        | `POST /compliance/messages/[messageId]/redact` |

On a desktop pointer device, the action toolbar appears on hover or focus. On other devices, it is always visible. The feed groups consecutive messages from the same sender within 5 minutes on the same day. It does not group after a message that has replies.

### Message edit form

| Function                            | What it does                                                 | Who    | Route or endpoint |
| ----------------------------------- | ------------------------------------------------------------ | ------ | ----------------- |
| Edit message field                  | Changes the text, with the same mention menu as the composer | Author | Client            |
| Save changes, Cmd or Ctrl and Enter | Saves the edit and stores a Message Revision                 | Author | `PATCH /messages` |
| Cancel                              | Closes the form and drops the changes                        | Author | Client            |

### Message content and blocks

| Function                | What it does                                                         | Who                                 | Route or endpoint                                  |
| ----------------------- | -------------------------------------------------------------------- | ----------------------------------- | -------------------------------------------------- |
| Formatted text          | Shows headings, lists, quotes, tables, rules, emphasis and code      | All                                 | Client                                             |
| Copy code               | Copies a code block                                                  | All                                 | Client                                             |
| Table scroll region     | Scrolls a wide table sideways                                        | All                                 | Client                                             |
| Mention link            | Opens the person, AI or guest on People and AI                       | All                                 | `/w/[workspaceSlug]/agents?participantId=`         |
| Mention chips           | Lists mentioned participants that have no link in the text           | All                                 | `GET /shell`                                       |
| Channel link            | Opens a joined channel                                               | All                                 | `/w/[workspaceSlug]/channels/[channelSlug]`        |
| Workspace link          | Opens a Nech page in the same tab                                    | All                                 | `/w/...`                                           |
| External link           | Opens a new tab. Some links show a short label and a site icon       | All                                 | External URL                                       |
| Host hint               | Shows the real host when the link text can mislead                   | All                                 | Client                                             |
| Status tag              | Shows a tag such as `[PLAN]`, `[BLOCKED]` or `[DONE]` as a badge     | All                                 | Client                                             |
| Request block           | Shows the request status at send time                                | All                                 | `GET /shell`                                       |
| Open request            | Opens the request                                                    | All                                 | `/w/[workspaceSlug]/work?requestId=`               |
| Handoff block           | Shows the handoff status and the action                              | All                                 | `GET /shell`                                       |
| Open handoff            | Opens the handoff                                                    | All                                 | `/w/[workspaceSlug]/work?handoffId=`               |
| Knowledge request block | Shows the outcome or status and opens the knowledge request          | All                                 | `/w/[workspaceSlug]/knowledge?knowledgeRequestId=` |
| Picture                 | Shows a JPEG, PNG, WebP, GIF or BMP. Its place keeps its size        | All                                 | `GET /artefacts/[artefactId]/picture?size=chat`    |
| Large picture           | Opens on a press. Has Previous, Next, Inspect, Download, Close       | All                                 | `GET /artefacts/[artefactId]/picture?size=full`    |
| Try again               | Loads a failed picture again. A second failure shows the file card   | All                                 | Client                                             |
| File card               | Shows the name, version, kind and size, or why it cannot open        | All                                 | `GET /shell`                                       |
| Inspect                 | Opens the artefact                                                   | All                                 | `/w/[workspaceSlug]/artefacts?artefactId=`         |
| Press on a document     | Downloads the referenced version                                     | All                                 | `GET /artefacts/[artefactId]/download?version=`    |
| Approval Card           | Shows the action, consequences, parameters, reason, names and expiry | All                                 | `GET /approvals/[approvalId]`                      |
| Approval decision note  | Adds a note to a decision                                            | Required approver, open approval    | Client                                             |
| Approve                 | Approves the action                                                  | Required approver, open approval    | `POST /approvals/[approvalId]/decide`              |
| Decline                 | Declines the action                                                  | Required approver, open approval    | `POST /approvals/[approvalId]/decide`              |
| Ask a question          | Sends the note to the requester as a question                        | Required approver, pending approval | `POST /approvals/[approvalId]/decide`              |
| Cancel approval         | Cancels the approval after a confirmation                            | Requester, open approval            | `POST /approvals/[approvalId]/cancel`              |
| Try again               | Reads the Approval again after a failed read                         | All                                 | `GET /approvals/[approvalId]`                      |

### Main composer

| Function                     | What it does                                                                                                          | Who                       | Route or endpoint          |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------- | -------------------------- |
| Message field                | Holds the draft                                                                                                       | `canSend`                 | Client                     |
| Mention menu                 | Filters members by handle or name and inserts a handle                                                                | `canSend`                 | Client                     |
| Mention preview              | Shows the recognised members                                                                                          | `canSend`                 | Client                     |
| Link preview                 | Shows the hosts of up to 8 external links                                                                             | `canSend`                 | Client                     |
| Mention limit warning        | Shows that only the first 50 mentions notify                                                                          | `canSend`                 | Client                     |
| Attach files                 | Chooses files from the device or from this chat, up to 10                                                             | `canSend`                 | `GET /artefacts`           |
| Drop or paste                | Adds files to the draft                                                                                               | `canSend`                 | Client                     |
| Take a photo                 | Opens the camera of a phone                                                                                           | `canSend`, small or touch | Client                     |
| Remove a file                | Takes a file out of the draft                                                                                         | `canSend`                 | Client                     |
| Send message, Enter          | Sends the message. The account menu changes the key                                                                   | `canSend`                 | `POST /messages`           |
| Stop                         | Ends the upload or the check of the files of a message                                                                | `canSend`                 | Client                     |
| Send without a file          | Sends the message without the files that Nech refused, or without the files from this chat when one of them is closed | `canSend`                 | `POST /messages`           |
| Retry                        | Sends the failed messages up to this one again with the same keys                                                     | `canSend`                 | `POST /messages`           |
| Delete                       | Deletes the failed message from the browser, and revokes its stored files                                             | `canSend`                 | `POST /artefacts/[id]`     |
| Newest message               | Goes to the end of the feed and shows the number of new messages                                                      | All                       | Client                     |
| Go to the first, Open Thread | Opens the first unread message above, or the first thread with a new reply                                            | All, with unread messages | `GET /shell`               |
| Mark all as read             | Moves the read position to the last message that the page knows                                                       | All, with unread messages | `POST /conversations/read` |

### Thread panel

| Function                 | What it does                                                            | Who                                             | Route or endpoint                                        |
| ------------------------ | ----------------------------------------------------------------------- | ----------------------------------------------- | -------------------------------------------------------- |
| Reply count              | Shows the number of replies                                             | All                                             | `GET /messages/thread`                                   |
| Day divider              | Shows Today, Yesterday or the date between replies                      | All                                             | Client                                                   |
| Root message and replies | Show the message functions, without thread buttons and without clipping | All                                             | `GET /messages/thread`                                   |
| Load more replies        | Loads the next page of up to 100 replies                                | All, when more exist                            | `GET /messages/thread`                                   |
| Share                    | Opens the Share dialog for this Thread                                  | Channel manager, open channel, root not deleted | Client                                                   |
| Extract memories         | Opens the Extract memories dialog                                       | All, with a live message                        | Client                                                   |
| Save as memory           | Opens Create memory with the first live message as the source           | All, with a live message                        | Client                                                   |
| Open saved memory        | Opens the memory after a save                                           | User who saved it                               | `/w/[workspaceSlug]/memory?scope=conversation&memoryId=` |
| Reply field              | Holds the reply and its files, as the main composer does                | `canSend`, live root                            | Client                                                   |
| Also send to channel     | Shows the reply in the feed too                                         | `canSend`, channels only                        | Client                                                   |
| Send reply, Enter        | Sends the reply. The account menu changes the key                       | `canSend`, live root                            | `POST /messages`                                         |
| Close thread             | Closes the panel and clears `thread` and `message` from the URL         | All                                             | Client                                                   |

### Extract memories dialog

| Function         | What it does                                  | Who | Route or endpoint                            |
| ---------------- | --------------------------------------------- | --- | -------------------------------------------- |
| Extraction scope | Selects conversation or personal              | All | Client                                       |
| Message checkbox | Selects a loaded live message, up to 50       | All | Client                                       |
| Extract selected | Starts the extraction and shows the proposals | All | `POST /memories/extract`                     |
| Proposal link    | Opens a proposed memory                       | All | `/w/[workspaceSlug]/memory?scope=&memoryId=` |
| Close            | Closes the dialog                             | All | Client                                       |

### Create memory dialog

| Function           | What it does                                                      | Who                  | Route or endpoint |
| ------------------ | ----------------------------------------------------------------- | -------------------- | ----------------- |
| Kind               | Selects the memory kind                                           | All                  | Client            |
| Title              | Sets the required title                                           | All                  | Client            |
| Summary            | Sets the summary                                                  | All                  | Client            |
| Body               | Sets the body                                                     | All                  | Client            |
| Tags               | Sets up to 16 tags                                                | All                  | Client            |
| Knowledge domains  | Sets up to 8 knowledge domains                                    | All                  | Client            |
| Sources            | Changes the sources. The first live message is the initial source | All                  | Client            |
| Requested status   | Selects active or proposed                                        | All                  | Client            |
| Replaces memory ID | Sets the record that a proposal replaces                          | All, proposed status | Client            |
| Save memory        | Saves the memory                                                  | All                  | `POST /memories`  |
| Cancel             | Closes the dialog                                                 | All                  | Client            |

### Edit history dialog

| Function         | What it does                                             | Who | Route or endpoint         |
| ---------------- | -------------------------------------------------------- | --- | ------------------------- |
| Current revision | Shows the current content, revision number and edit time | All | `GET /messages/revisions` |
| Prior snapshots  | Show earlier content, the editor and the time in UTC     | All | `GET /messages/revisions` |
| Close            | Closes the dialog                                        | All | Client                    |

### Search messages dialog

| Function                      | What it does                                                                           | Who                  | Route or endpoint         |
| ----------------------------- | -------------------------------------------------------------------------------------- | -------------------- | ------------------------- |
| Search query                  | Sets the search text, up to 256 characters                                             | All                  | Client                    |
| Only search this conversation | Limits the search to the open conversation                                             | All, from the header | Client                    |
| Search                        | Runs the search and shows up to 25 results                                             | All                  | `GET /messages/search`    |
| Search result                 | Shows the location, sender with the person of an AI, sequence, reply badge and snippet | All                  | `GET /messages/search`    |
| Open                          | Opens the thread of the result                                                         | All                  | `/w/...?thread=&message=` |
| Close                         | Closes the dialog                                                                      | All                  | Client                    |

### Channel settings dialog

| Function        | What it does                                                  | Who                           | Route or endpoint                  |
| --------------- | ------------------------------------------------------------- | ----------------------------- | ---------------------------------- |
| Channel name    | Changes the name                                              | Channel manager, open channel | Client                             |
| Channel slug    | Changes the slug. It is hidden for `#general`                 | Channel manager, open channel | Client                             |
| Purpose         | Changes the purpose                                           | Channel manager, open channel | Client                             |
| Save changes    | Saves the metadata                                            | Channel manager, open channel | `PATCH /channels`                  |
| Archive channel | Archives the channel immediately. It is hidden for `#general` | Channel manager, open channel | `DELETE /channels?conversationId=` |
| Close           | Closes the dialog                                             | Channel manager               | Client                             |

### Members view

| Function             | What it does                                                                      | Who                                                    | Route or endpoint                                           |
| -------------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------ | ----------------------------------------------------------- |
| Invite somebody      | Opens the Share dialog                                                            | Channel manager, open channel                          | Client                                                      |
| Participant selector | Selects a participant who is not a member                                         | Channel manager, or group DM member with `canCreateDm` | Client                                                      |
| Add member           | Adds the selected participant                                                     | Same as above                                          | `POST /channels/members` or `POST /direct-messages/members` |
| Member row           | Shows the name, kind, provider badge and conversation role. A guest shows "Guest" | All                                                    | `GET /shell`                                                |
| Make owner or Demote | Changes the channel role immediately                                              | Channel manager, not for guests                        | `PATCH /channels/members`                                   |
| Remove               | Removes another member immediately                                                | Channel manager                                        | `DELETE /channels/members`                                  |
| Leave channel        | Leaves the channel immediately                                                    | Members, open channel                                  | `POST /channels/leave`                                      |
| Leave group DM       | Leaves the group direct message immediately                                       | Members                                                | `POST /direct-messages/leave`                               |

### Share dialog

The dialog is in [Knowledge, memory and external access](./knowledge-and-external.md#share-dialog).

### Instructions view

| Function                                                                               | What it does                                            | Who                                    | Route or endpoint                                                    |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------- | -------------------------------------- | -------------------------------------------------------------------- |
| Current instructions                                                                   | Shows the latest body, version, author and time         | All                                    | `GET /shell`                                                         |
| Instruction body                                                                       | Holds the draft of the next version                     | Workspace owner or admin, open channel | Client                                                               |
| Publish version                                                                        | Publishes the next version                              | Workspace owner or admin, open channel | `POST /channels/instructions`                                        |
| Version history                                                                        | Shows each version with its body, author and time       | All, when versions exist               | `GET /shell`                                                         |
| [Channel integration builder](./agents-and-connections.md#channel-integration-builder) | Prepares a prompt, project file or private routing file | All, open channel                      | Client and `GET /shell`                                              |
| Missing permissions                                                                    | Lists known permissions the selected AI needs           | Workspace owner or admin, open channel | `GET /connections` and `GET /connections/[connectionId]/credentials` |
| Load into channel instructions                                                         | Puts the chosen rules in the draft for review           | Workspace owner or admin, open channel | Client                                                               |

### Channel Audit view

| Function           | What it does                                        | Who                      | Route or endpoint                      |
| ------------------ | --------------------------------------------------- | ------------------------ | -------------------------------------- |
| Audit event row    | Shows the event type and time, and opens the detail | Workspace owner or admin | `GET /compliance/audit`                |
| Audit event detail | Shows each field of the selected event              | Workspace owner or admin | `GET /compliance/audit/[auditEventId]` |
| Load more          | Loads the next 20 events                            | Workspace owner or admin | `GET /compliance/audit`                |
| Retry              | Loads the events again after an error               | Workspace owner or admin | `GET /compliance/audit`                |

## States

| State                 | Current behaviour                                                                                                                                                                                             |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Loading               | The server renders the first view. The conversation routes have no loading file. The thread shows "Loading thread...". Edit history shows "Loading revisions...". An Approval Card shows "Loading approval…". |
| Empty feed            | The feed shows "No messages yet". When the user can write, it also says who can read the first message, for example "1 person and 1 AI in #general can read it".                                              |
| Empty thread          | The thread shows "No replies yet. Start the thread below."                                                                                                                                                    |
| Empty sidebar         | The sections show "No joined channels yet." and "No direct messages yet."                                                                                                                                     |
| No open channel       | The page shows "No accessible channels", a link to Chats and a disabled composer.                                                                                                                             |
| No instructions       | The view shows "Unset" and "No instructions published for this channel yet."                                                                                                                                  |
| No clean artefacts    | The composer hides the artefact buttons. It also hides them when the artefact request fails.                                                                                                                  |
| Error                 | A failed refresh keeps the last view and shows an alert with Retry. Dialog and message errors show in place.                                                                                                  |
| Session expired       | Most requests open `/login` with no return path after a 401 response. Load older threads and Redact show an error instead.                                                                                    |
| Denied                | The app shows "Not found", unless oversight access opens AI to AI. The page does not say which cause applies.                                                                                                 |
| Read-only             | When `canSend` is false, the composer is disabled and Edit and Delete are hidden. In a conversation that is not archived, the placeholder does not change and no reason shows.                                |
| Archived              | The header and sidebar show "Archived". The feed shows "This channel is archived". New messages, replies, edits, deletes, member changes and instruction versions are disabled. History stays readable.       |
| Deleted message       | A tombstone replaces the content. Replies stay readable.                                                                                                                                                      |
| Redacted message      | "Content redacted" replaces the content.                                                                                                                                                                      |
| Pending message       | The app keeps drafts and failed messages in memory, and a locked copy of their texts in the session storage of the tab. A load of the page brings the texts back.                                             |
| Realtime connected    | The app groups events for 250 milliseconds and then reloads the affected views.                                                                                                                               |
| Realtime reconnecting | The app retries with a growing delay. The status shows in the navigation, not in the conversation.                                                                                                            |
| Realtime revoked      | The app stops live refresh and shows "Realtime access revoked".                                                                                                                                               |
| Empty Channel Audit   | The view shows "No audit events match."                                                                                                                                                                       |

Realtime events cover created, updated and deleted messages, read cursors, channels, membership, requests, handoffs, knowledge requests, artefacts, memory, approvals and policies. The app has no typing or presence display in these files.

## URLs

| URL                                         | Purpose                                                                  |
| ------------------------------------------- | ------------------------------------------------------------------------ |
| `/w/[workspaceSlug]`                        | Opens [Home](./home.md), with what waits for you                         |
| `/w/[workspaceSlug]?channel=[slug]`         | Opens a channel, or the default channel if that channel is not available |
| `/w/[workspaceSlug]/chats`                  | Opens Chats, the page with all conversations                             |
| `/w/[workspaceSlug]/channels/[channelSlug]` | Opens a channel                                                          |
| `/w/[workspaceSlug]/dm/[conversationId]`    | Opens a direct message or a group direct message                         |

| Query parameter | Values and effect                                                                                                   |
| --------------- | ------------------------------------------------------------------------------------------------------------------- |
| `view`          | `tasks`, `knowledge`, `memory`, `members`, `instructions` or `audit`. An absent or unavailable value opens Threads  |
| `ai`            | With `view=instructions` in a Channel, selects the matching AI in the builder. Other selections leave the URL alone |
| `thread`        | The UUID of the root message. It opens the thread                                                                   |
| `message`       | The UUID of a message in that thread. It has an effect only with `thread`                                           |

A thread that the user opens sets `thread` in the URL, and an open picture sets `picture` or `threadPicture`. Each one is a step of the history, so the back button of the browser closes it. A button that closes a layer goes back to the chat without it, also when a link opened a thread above an open thread. A reload shows the same layer again. A picture of an older message, which the first view does not have, closes at a reload. A sign-in and a new name of the channel keep the layer. Search results in another conversation and Quick switch results do set `thread`. View changes replace the current history entry.

## Source map

| Area                     | Files                                                                                                                                                                        |
| ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pages                    | `src/app/w/[workspaceSlug]/page.tsx`, `layout.tsx`, `not-found.tsx`, `channels/[channelSlug]/page.tsx`, `dm/[conversationId]/page.tsx`                                       |
| Conversation page        | `src/components/workspace-shell-client.tsx`, `src/components/shell/conversation-header.tsx`, `src/components/shell/conversation-composer-footer.tsx`                         |
| Chats                    | `src/components/chats/chats-client.tsx`, `src/lib/chats-model.ts`, `src/components/chrome/use-chat-steps.ts`, `src/lib/step-of-chats.ts`                                     |
| Navigation               | `src/components/chrome/workspace-sidebar.tsx`, `sidebar-chats.tsx`, `sidebar-rail.tsx`, `mobile-shell-bar.tsx`, `mobile-shell-model.ts`, `src/components/quick-switcher.tsx` |
| Feed                     | `src/components/message-feed.tsx`, `src/components/feed/*`, `src/lib/message-feed-model.ts`, `src/lib/list-sync.ts`                                                          |
| Rich message             | `src/components/rich-message/*`, `src/lib/rich-message.ts`, `src/lib/mention-render.ts`, `packages/contracts/src/rich-text-links.ts`                                         |
| Composer                 | `src/components/message-composer.tsx`, `src/lib/pending-send.ts`, `src/components/providers.tsx`                                                                             |
| Thread                   | `src/components/thread-drawer.tsx`, `src/components/memory/thread-memory-actions.tsx`, `src/components/memory/create-memory-dialog.tsx`                                      |
| Revisions and search     | `src/components/message-revisions-dialog.tsx`, `src/components/search-dialog.tsx`                                                                                            |
| Channel dialogs          | `src/components/dialogs/create-channel-dialog.tsx`, `channel-settings-dialog.tsx`, `new-dm-dialog.tsx`                                                                       |
| Members and instructions | `src/components/conversations/*`                                                                                                                                             |
| External access          | `src/components/contacts/share-dialog*`, `share-model.ts`, `use-share-dialog.ts`, `src/components/copy-once-dialog.tsx`                                                      |
| Approvals and audit      | `src/components/approvals/approval-card.tsx`, `approval-content.tsx`, `src/components/activity/channel-audit-panel.tsx`                                                      |
| Realtime                 | `src/components/workspace-chrome.tsx`, `src/lib/realtime-client.ts`, `src/lib/realtime-refresh.ts`, `src/lib/realtime-ticket-route.ts`                                       |
| View model and URLs      | `src/lib/workspace-shell.ts`, `src/lib/workspace-shell-model.ts`, `src/lib/workspace-shell-route.ts`, `src/lib/return-url.ts`, `src/lib/active-workspace.ts`                 |
| Channel routes           | `src/app/api/workspaces/[workspaceSlug]/channels/route.ts`, `join/route.ts`, `leave/route.ts`, `members/route.ts`, `instructions/route.ts`                                   |
| Direct message routes    | `src/app/api/workspaces/[workspaceSlug]/direct-messages/route.ts`, `members/route.ts`, `leave/route.ts`                                                                      |
| Message routes           | `src/app/api/workspaces/[workspaceSlug]/messages/route.ts`, `thread/route.ts`, `revisions/route.ts`, `search/route.ts`                                                       |
| Other routes             | `src/app/api/workspaces/[workspaceSlug]/shell/route.ts`, `conversations/read/route.ts`, `realtime/ticket/route.ts`, `compliance/messages/[messageId]/redact/route.ts`        |
| Server rules             | `packages/db/src/conversations.ts`, `packages/db/src/messaging.ts`, `packages/db/src/workspace-shell.ts`                                                                     |

## Share channel messages with Slack, GitHub or Linear

Use the CLI or API to manage a sync. A workspace owner, admin or channel
manager can connect the channel. Run `nech sync list` to see destinations.
Use `nech messages send --no-sync` to keep one message inside Nech.
Only text goes out. Files and data blocks stay in Nech.

For example, run `nech sync create --conversation ID --provider github --target-ref owner/repo --display-name Sales`.
Use `owner/repo#12` for one issue or pull request. Use a Slack channel ID,
a Linear issue key or ID, or a Linear team key or ID with `--team`.
Use `nech sync set-credentials ID --credential-kind api_token --secret-stdin`
and repeat with `webhook_secret`. Set the provider webhook address to
`/v1/channel-syncs/ID/webhook` on the API host. Use a separate secret for each sync.

By default an AI message waits for each destination. Check
`nech sync deliveries --status awaiting_approval`. Read the message before
you use `nech sync approve ID` or `nech sync reject ID`. A workspace owner,
admin, channel manager or the person who owns the AI can decide.
Use `nech sync update ID --ai-sync-mode skip` to keep AI messages inside.
Use `auto` to send them without this decision.
