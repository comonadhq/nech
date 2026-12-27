# 0043. A chat opens where the person stopped, and a failed send blocks nothing

Status: Accepted
Date: 2026-12-24
Supersedes: none
Amends: none

## Context

A chat opened at the oldest loaded Message, and a button moved the read position to the end of the loaded page.
That button also marked replies in closed Threads as read, so a Mention was easy to lose.
One failed send belonged to the Workspace and disabled each composer until the person retried it or removed it.
The database stores one read position for each member and Conversation. It covers the feed and all Threads, and it can only increase.

## Decisions

### D1. The shell read lists the unread Messages on request

`includeUnread` on `GET /v1/workspace-shell` adds the oldest 200 unread Messages of the open Conversation. It also adds the first unread Message of the feed.
Without the flag, the response does not change. The list has ids, sequences and three facts, and no text.
The read collects the unread ids first and then reads those Messages. The unread counts of the sidebar use the same form.

### D2. The position stops before the first Message that the person did not see

The new position is one less than the first unseen Message. When the person saw all, it is the snapshot that listed them.
A reply in a closed Thread, with or without a Mention, therefore holds the position until the person opens the Thread.

### D3. A Message is seen when its end was in the view

The app looks at the view each 250 ms, only in a visible tab and with no layer above the feed.
A Message counts when one look had its end in the view, and the next look finds it there or above the view.
A normal scroll counts each Message. A jump does not count the Messages between.
A long Message that the feed shortens to 320 px counts when its card with "Show more" was in the view.

### D4. A bar shows what holds the position

The bar above the composer shows the number of unread Messages above, or of new replies in Threads. It opens the first one.
Its button "Mark all as read" moves the position to the snapshot on the screen. A later Message stays unread.

### D5. The feed loads older pages until the first unread Message

It loads 5 pages of 100 at most. Then it opens at the oldest loaded Message, and the bar says that more are above.
A small script in the HTML of the page gives the feed its place before the first paint. It stands behind the composer, because the composer decides the height of the feed.
The same script shortens a long text to the height that the app gives it later (`ADR 0032 D3`), and it keeps the place of "Show more". A person can scroll inside that text until the app is ready, so no text is out of reach. With no scripts, the full text shows.
The server does not know the time zone of the person, so it draws the line between two days for UTC. When this line is in the view, the Messages above the place move one time by its height. The Message at the place stays.
When the person scrolls before the app is ready, the feed keeps that place. A chat whose first unread Message is not in the newest page shows that it loads.

### D6. New Messages do not move the text

The feed holds the first visible Message at its place after each change. It follows the end only while the person is at the end.
When only the height changes, the feed stays at the end, unless that moves the focused element above the view. An opened long Message therefore keeps its focused button in the view.
A Message that came while the feed was not in the view gets the "New" line, also when its read ends after the return.
Messages that leave the newest page stay in memory until the person is at the end again. Older pages load again only after a gap, a refresh or an event that changes them in this Conversation.

### D7. Enter sends, and a setting changes it

`Enter` sends and `Shift+Enter` adds a line. The account menu changes this to `Cmd` or `Ctrl` with `Enter`.
On a touch screen `Enter` adds a line, because the screen keyboard has no `Shift+Enter`. `Enter` in an IME composition never sends. While the Mention menu shows a match, `Enter` selects it, and a held key does not send.

### D8. Drafts and unsent Messages belong to one Conversation or one Thread

They live in the memory of the page. The key is the Workspace, the Participant, the Conversation and the Thread. A reply therefore stays when the panel of the Thread closes or changes its form. A sign-out, an ended session or a different person on the same browser clears them.
A load of the page brings their texts back from a locked copy (D12).
A text field shows only what this person typed, in this load of the page or before it from the locked copy. Each field of the UI kit tells the browser to keep no copy, with `autocomplete="off"`. On Back, some browsers bring a text back all the same, and they send no event for it. So each page notes the input events before all other scripts, and a field gives up a text with no such event. It does this from the moment when the HTML of the field arrives, so a typed letter never joins an older text.
Only a name, an email and a password ask the browser for help, and a test knows each of these fields.
A person can press "Send" before the scripts of the page are ready. No code takes this press, so the page holds it, and nothing goes out. A form keeps the text only when its field has the rule for an early text. The page does not repeat the press later, because the person can change the text or the page before that.
When a script gets lost, or when the page does not start in 10 seconds after a held press, one line says so. It has a button for a new load. The page does not load by itself, because this removes a typed text.

### D9. One send runs at a time, in the order written

Each Conversation and each Thread has its own order. A Message with files waits for their upload and their check, and the next texts of the same place wait behind it. The person can stop it.
A failure stops the texts that wait behind it. Retry sends the failed texts up to the selected one, the oldest first, with their first keys. It leaves out a text that the person stopped, because only its own Retry sends it. This is also true for a Message whose key the server already has with a different text or other files (D12). Its Retry has a new key.
A text that the person writes after a failure goes out at once. A failure in a Conversation that is not open shows a message with a link to it.
When the server gave no answer, the text says "Not confirmed", because the Message can be in the chat already. The feed then shows the failed text at its place, with Retry and Delete.

### D10. The address has the open Thread and the open picture

On a phone, a large picture and a Thread cover the chat. A person presses the back button to close them, and before this decision they left the chat.
An open Thread stands in the address as `thread`, and an open picture as `picture` or `threadPicture`. Each of them is one step of the history, as the open row of Home is.

- One press on back closes one layer. A picture above a Thread closes first.
- A button that closes a layer goes back to the chat without this layer, also over more than one step. A link can open a Thread above an open Thread, and then both steps go away. When no such step stands below, the button changes the address of the present step.
- The button never goes back to a step from before a new load of the page. The browser then loads the page again. A text of a chat then comes back (D12), and a text of each other form is lost. Such a step stands below when a person puts the link of a Thread into the address bar. Back then shows the same chat one time more.
- "Back to Chats" on a phone is no layer. It goes to the newest step of Chats below, over steps of chats only, and never to a step from before a new load. When no such step stands below, Chats takes the place of the chat in the present step. So the gesture leads to the page before, and nobody goes round in a circle between a chat and Chats.
- A browser with no list of its steps knows only the step of a chat that the person opened from Chats. The app writes a mark into this step. In each other case, Chats takes the place of the chat.
- After a button closed a layer, the address has no such layer. The next press on a Thread or a picture opens it.
- A reload, a return from the page of the file and a sign-in show the same layer again. A picture of a Message that the first view does not have closes at a reload, because it must not open by itself later.
- A new name of the Channel keeps the open layer in the address.
- A Thread from a link has no step of its own, so back goes to the page with the link.
- A tab is no layer and has no step. When a person opens a Thread and then a different tab, back closes the Thread and shows the first tab.
- All steps of one chat are one page for the router. Next.js keeps a copy of its page tree in each step. After a reload or a refresh, this copy does not fit the address of the step. The router then waits for data that never comes, and no Thread opened any more. So a step back inside one chat drops the copy, and the router keeps its present tree.
- "Inside one chat" means that the router has the page of this chat already. The app knows this only after the router wrote its address, or after a step of the history.
- A press on a link makes the page unknown until the router writes the address of the next page. The address alone is no measure, because it changes last. The press alone is none either, because the router can change its tree before or after the answer of the server.
- When something else writes the address in the meantime, the page stays unknown until the next write. This is true for a Thread that opens while a different chat loads, and for a redirect. A step to an unknown page keeps its copy.
- The same is true for Home and for Knowledge, because the large picture of a held text stands above them (`ADR 0076 D11`).
- This code starts with the app and before the router. A step back from the time before its start keeps its copy, and the router then asks for the page one more time.

**A private name of Next.js.** The last rule needs `__PRIVATE_NEXTJS_INTERNALS_TREE`, because Next.js 16.5 has no public way. The fault is known as [issue 103461](https://github.com/vercel/next.js/issues/103461), and [pull request 102014](https://github.com/vercel/next.js/pull/102014) has a repair that is not released. Only `apps/app/src/lib/one-page-for-its-steps.ts` knows the name. When the name is missing, the code does nothing.

Before each upgrade of Next.js, read both pages. When the version has the repair, remove the file and keep the tests `files-picture-reload`, `chat-link-back` and `chat-own-step-back`. The test `router-tree-name` fails when a new version has a different name.

The first version kept a mark in the state of the history. Next.js writes this state again at each refresh, and a sent reply starts one. The mark was then lost, and the back button closed too much or nothing.

### D11. The page loads its data one time after the other

A change of the members, a new name of a chat and a saved rule ask the router for new page data. Next.js 16.5 loads the complete page when a second such load starts before the first one ends. A typed text of a chat then comes back (D12). A text of each other form is lost.

- One part of the app asks the router: `apps/app/src/components/chrome/page-refresh.tsx`. Each other part asks this one. The test `page-refresh-callers` fails when somebody asks the router directly.
- A wish during a load becomes one more load after it. So the page always shows the last change.
- A load that fails still loads the complete page. [Issue 229](https://github.com/comonadhq/nech/issues/229) has this course.

### D12. A typed text comes back after a load of the page

A phone ends the page of a tab in the background, and a person loads a page again. Before this rule, the text of a chat was then lost, and so was a Message that did not go out.

**The copy.** The page locks the texts with AES-GCM and puts them into the session storage of the tab. It does this 0.3 seconds after a change, and when the tab goes into the background. The storage of the tab ends with the tab.

**The key belongs to one session of one person.** The server derives it from its own secret, the ID of the person and the number of the session. It stands in the first HTML, and no cache keeps this page.

- A sign-out ends each copy by itself, because the next session has a different key. This is also true when the answer to the sign-out gets lost, and for a second open tab. A copy that does not open is deleted at the next load.
- When a sign-out never reaches the server, the session goes on, and so do its texts.
- The ID of the person is also in the locked data. A page takes a key only after the check of its person (ADR 0045), and it takes only one.
- The key uses `NECH_OAUTH_COOKIE_SECRET` with a label of its own. With no secret the app keeps no copy, and `/api/ready` says so.

**What comes back.**

- A draft stands in its field again. When the person typed before the page was ready, this text keeps the field. The other one waits above it with "Bring back" and "Delete". The second press of a double click, a double tap or a double Enter does nothing. This is also true for the buttons of a Message that did not go out.
- An unsent Message comes back as a text in the field, with its first key. It has no Retry, and nothing goes out by itself. When it perhaps arrived, one line says so. When a different page is open, a note leads to the chat, and it comes with each load until the chat opens.
- When the server refused a Message, because the person lost the chat, a note shows its text with "Copy the text". A second load does not show this note again.
- The content of a new file does not come back. Its name shows as a red tile with "Choose it again, because the page was closed". A file that the server has stays in the Library.
- An entry knows two facts. One says that an earlier try with its key perhaps arrived, for the words. The other says that the entry itself perhaps went out with its files. Only the second one stops the way back of a file at Delete and at a sign-out. A used key ends both, because the server then never got this form.

**One text arrives one time.** A draft gets the key of its Message with the first letter. A Message leaves only after a copy that has it, when the browser can keep one. So an old copy sends the first key again, and the server makes no second Message. When the server knows the key with a different text or other files, the Message waits, and only Retry sends it with a new key. Until then it keeps its first key, so after a load the person gets the same question again.

**The fields.** A type gives each field of a draft a decision: as it is, only its name, or not kept. A new field with no decision stops the type check. A test has the list of all files that use the storage of the browser.

**What stays lost.** An ended session loses the texts. A text that a person types in an old open tab, after they signed in again in a different tab, does not survive a load. Firefox saves only 2,048 characters of the storage for "Reopen closed tab" and for a restart, so a long text is then gone. A release with a new form of the copy loses the kept texts. The page of a guest, a changed Message and each other form do not have this rule.

The file `formal/KeptText.tla` has the model.

Rejected: a copy with no lock, because each person at the computer can read the storage. A copy on the server, because the app then stores texts that nobody sent. A key in a cookie of its own, because it needs a rule for each sign-out whose answer comes late or never. An unsent Message that comes back with its files, its state and Retry, because it has many rare cases and adds about 300 lines.

## Domain and effects

Terms. Workspace, Participant, Conversation, Channel, Message, Thread, Mention

```domain
context Communication
agg  ReadPosition @ apps/app/src/lib/read-position.ts: ReadPositionFacts
inv  B04I1 ReadPosition: the position never passes an unread Message that the person did not see
inv  B04I2 ReadPosition: the position never decreases and never passes the snapshot
inv  B04I3 ReadPosition: the first send of a text and each retry use one key, and the failed Messages keep their order
law  L1 B04I1 no unseen Message is at or below the new position   check: prop b04-never-pass-unseen
law  L2 B04I2 more seen Messages never give a lower position   check: prop b04-monotone-position
law  L3 B04I3 a later text arrives first only when the earlier one had failed before the person wrote it   check: prop b04-outbox-order
rung R4
```

## Consequences

- A person who never opens a Thread keeps its replies unread, and the bar stays until they use its button.
- A Message that passed the view between two looks stays unread. The bar takes the person back to it.
- The access rule of the database runs for each unread Message, about 1 ms on a busy computer. The limit of 200 keeps the list short.
- The first form of the read joined two tables. With old table statistics, PostgreSQL ran the access rule for each pair, and 180 unread Messages took 14.5 s. The new form took 0.23 s with the same data.
- The app has no "Mark as unread", because the position can only increase.

## Alternatives considered

- Gaps in the sequence numbers instead of a list. Rejected because the app cannot tell its own reply from an unread one.
- The newest visible Message as the position. Rejected because it marks replies in closed Threads as read.
- A page that starts in the middle of the history. Rejected because it needs reads in two directions.
- The scroll anchor of the browser. Rejected because Safari does not have it.
- Drafts in local storage. Rejected because the text stays on a shared computer after a sign-out.
