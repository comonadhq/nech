# Access and navigation

This document describes how a person enters Nech, gets into a Workspace, and moves between its views. It records the current behaviour of `apps/app`. Paths that start with `src/` are under `apps/app/`. Routes that start with `/v1/` are on `apps/api`.

## Who uses it

| Role                               | What the role can do in this area                                                                                                            |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Signed-out person                  | Sign in, create an account, open a Workspace Invite link, and start Google sign-in.                                                          |
| Signed-in person with no Workspace | Create a Workspace, accept a Workspace Invite, and sign out.                                                                                 |
| Workspace member                   | Switch Workspace, create a Workspace, open Workspace details, navigate, search, join a public Channel, and sign out.                         |
| Channel owner                      | All member functions. An owner of an open Channel also manages its guests on People and AI.                                                  |
| Workspace admin                    | All member functions. An admin also manages guests, sees Activity, issues member Workspace Invites, and lists and revokes Workspace Invites. |
| Workspace owner                    | All admin functions. An owner also issues admin Workspace Invites and renames the Workspace.                                                 |
| Agent Owner                        | All functions of the Workspace role. The sidebar also shows AI to AI, with a link to its page.                                               |

The create Channel and new direct message buttons follow the `canCreateChannel` and `canCreateDm` flags that the API returns. External Contacts do not use this shell. They use the Guest Web View at `/guest`.

## Workflows

### Sign in with a password

Trigger: a signed-out person opens `/login`, `/`, or a protected page.

1. The proxy sends a signed-out request for a protected page to `/login?next=<path>`. It sends `/` to `/login` with no `next`. An address with an encoded letter, such as `/%77/team`, also goes to `/login` with no `next`.
2. The page shows the Sign in tab, which is the default.
3. The person enters an email and a password and selects Sign in. A text that comes before the scripts of the page are ready stays in its field. The Create account tab, the form for a new Workspace and the page of an invite do the same.
4. The browser sends `POST /api/auth/login`. The route sets the session cookies.
5. The browser opens the cleaned `next` path. The default is `/`.

Result: the person is on the requested page. From `/`, the entry rules in "Enter the last Workspace" apply.

Failure paths:

- Wrong credentials show "Sign-in failed" and "Invalid email or password." The focus goes to the password.
- An auth service failure shows "Authentication service is temporarily unavailable."
- A network failure shows "Network error while contacting authentication service."
- An unsafe or unknown `next` path becomes `/`.
- When the person selects Sign in before the scripts of the page are ready, nothing goes out, and the page does not load again. This is true for each form. The person selects it again when the page is ready.
- When a script of the page gets lost, the page says "This page did not load completely." with the button "Load it again". The same line shows 10 seconds after a press when the page does not start. It goes away when the page starts after all.
- Such an early text stays in the sign-in, a new account, a new Workspace, an invite and a chat. It also stays in a new request, a new handoff, a new connection and the upload of a file.
- `/login` keeps only `next`, `error` and `mode` in its address when a field of the form is there.
- The page has no password recovery link.

### Sign in or sign up with Google

Trigger: the person selects Continue with Google on `/login`.

1. The browser sends `POST /api/auth/google` with the `next` path.
2. The route returns an authorize URL. The browser opens it.
3. The person completes the Google step.
4. Google sign-in returns to `/api/auth/callback`. The route exchanges the code for a session.
5. The route redirects to the cleaned `next` path.

Result: the person has a session. The same button is on the sign-in and sign-up tabs.

Failure paths:

- A provider error, a missing code or a refused code returns to `/login?error=oauth_failed`. The page shows "Unable to sign in with Google. Try again."
- An auth service failure returns to `/login?error=auth_unavailable`. The callback keeps a `next` path other than `/`.
- A start failure shows an error on the login card.

### Create an account

Trigger: the person selects the Create account tab, or opens `/login?mode=signup`.

1. The person enters an email and a password of at least 8 characters.
2. The person selects Create account. The browser sends `POST /api/auth/signup`.
3. The browser opens the `next` path. The default is `/`.
4. With a session and no Workspace, `/` redirects to `/onboarding`.

Result: the person can create or join a Workspace. The form does not ask for a name.

Failure paths:

- A short password or an empty email shows "Provide a valid email and a password with at least 8 characters."
- A refused sign-up shows "Unable to create account with those credentials."
- An auth service failure or a network failure shows the same messages as sign-in.
- The route returns success when the auth service returns a user. It does not examine the session. When there is no session, `/` sends the person to `/login` with no message.

### Enter the last Workspace

Trigger: a signed-in person opens `/` or `/w/<workspaceSlug>`.

1. `/` loads the memberships and reads the active Workspace cookie.
2. It selects the most recent Workspace in the cookie that is still a membership. With no match, it selects the first membership, in slug order.
3. `/w/<workspaceSlug>` opens [Home](./home.md), with what waits for you and the tasks of each AI.
4. `/w/<workspaceSlug>?channel=<channelSlug>` opens that Channel, or `#general` when the Channel is not available.
5. That address shows "No accessible channels" for a person with no open joined Channel.

Result: the person sees what needs them. The cookie holds up to 10 Workspaces and lasts 180 days.

Failure paths:

- With no membership, `/` redirects to `/onboarding`.
- A load failure shows "Workspace temporarily unavailable" with Retry and Back to workspaces.
- An unknown Workspace Slug, or one the person cannot access, shows "Not found". The warning "Workspace navigation is unavailable." also shows above it.

### Create a Workspace

Trigger: the person uses the form on `/onboarding`, or selects Create workspace in the Workspace menu.

1. The person enters a Workspace name. The form fills the Workspace Slug from the name until the person edits the slug.
2. The form shows a URL preview and applies the naming rules as the person types.
3. The person can enter a display name. The default is "Workspace Owner".
4. The person selects Create workspace. The browser sends `POST /api/workspaces` with an idempotency key.
5. The browser opens `/w/<workspaceSlug>/channels/general`.

Result: the person is the owner of a new Workspace with a `#general` Channel.

Failure paths:

- A name or slug that breaks the naming rules shows the rule. A Blocked Workspace Name shows that the value is not allowed.
- A server refusal shows "Could not create workspace" and the API message. Examples are a slug that is in use and the Workspace creation limit.
- After a network failure, the same values use the same idempotency key, so a second submit is safe.
- An expired session opens `/login?next=/onboarding`.

### Invite people to a Workspace

Trigger: an owner or admin selects Invite people in the Workspace menu.

1. The dialog opens and loads the existing Workspace Invites.
2. The person selects a role. Only an owner can select Admin.
3. The person selects an expiry of 24 hours, 72 hours or 7 days. The default is 72 hours.
4. The person selects Create invite link.
5. The dialog shows the link once. The person copies it and sends it outside Nech.

Result: one single-use link exists. The list shows it as `active`.

Failure paths:

- A refusal or a network failure shows an error at the top of the dialog.
- When the dialog closes, the link is gone. The person must create another Workspace Invite.
- A second Create invite link action removes the first link from the dialog. The first Workspace Invite stays active.
- The Copy button shows Copied even when the clipboard write fails.
- An owner or admin can revoke an `active` Workspace Invite. There is no confirmation step.

### Accept a Workspace Invite

Trigger: a person opens `/invite/<token>`.

1. A signed-out person sees "Sign in to review your invite". Workspace details stay hidden.
2. The person selects Sign in to continue or Create account to continue.
3. `POST /api/invites/pending` stores the token in an HTTP-only cookie for 15 minutes. The browser opens `/login` with `next=/invite/continue`.
4. After sign-in, `/invite/continue` previews the Workspace Invite from the cookie.
5. A signed-in person skips steps 1 to 4 and sees the preview on `/invite/<token>`.
6. The preview shows the Workspace name, slug, role and expiry. The person can enter a display name. The default is "Workspace Member".
7. The person selects Join workspace. The browser sends `POST /api/invites/redeem`.

Result: the person is a member with the role on the Workspace Invite. The browser opens `/w/<workspaceSlug>`.

Failure paths:

- Any preview failure shows "Invite unavailable" with a link to `/onboarding`. This includes an expired, revoked, used or unknown link, and a service failure.
- A missing or expired pending cookie shows the same card on `/invite/continue`.
- When the auth service is not available, `/invite/<token>` shows the signed-out card. `/invite/continue` redirects to `/login`.
- An active member sees "Could not join workspace" and an Open workspace link.
- After an answer that cannot change, the page keeps the text and the Join button is off. After a short failure of the service, the person can select Join again.
- A different tab can store a second invite after `/invite/continue` opened. Join then joins nothing and says to load the page again.
- A different tab can finish the invite after `/invite/continue` opened. The cookie is then gone. Join joins nothing and says to open the invite link again.
- A person with a revoked membership sees the API refusal.
- An expired session at the Join step opens `/login?next=/invite/continue`. The page `/invite/<token>` stores no pending cookie for a person with a session. The continue page then shows "Invite unavailable" or the invite that a different tab stored, and the person must open the link again.

### Switch Workspace

Trigger: the person opens the Workspace menu or the quick switcher.

1. The person selects another Workspace.
2. The browser opens `/w/<workspaceSlug>`.
3. Home of that Workspace opens.

Result: the shell, sidebar and realtime stream belong to the new Workspace. The All workspaces item opens `/onboarding`, which lists each Workspace with its role.

Failure path: a lost membership shows "Not found" with a link to `/`. The navigation warning shows above it.

### Rename a Workspace

Trigger: an owner selects Rename workspace in the Workspace menu.

1. The dialog shows the current name and Workspace Slug.
2. The owner changes one or both values. The dialog shows a URL preview and naming errors.
3. The owner selects Save changes. The browser sends `PATCH /api/workspaces/<workspaceSlug>`.
4. If only the name changed, a toast shows the new name and the page refreshes.
5. If the address changed, the page stays open and says "This workspace has a new address." Other open tabs show the same notice when they next hear from the server about the move. A change to the members or the rules leaves an unsaved rule in place until the person chooses to leave.
6. The person selects Open the new address. Nech checks their membership by Workspace ID and opens the same page at the latest address in that tab. If the owner has already restored the original address, live updates resume on the open page. In either case, a [chat keeps its draft](./conversations.md#send-a-message).
7. If the address changes again while the chat opens, the tab keeps the same chat and draft. Select Open the new address again to follow the latest move.

The old address is free at once. A bookmark can now lead to a different Workspace if the person belongs to it. A tab that was already open cannot send a message to that Workspace.

The dialog shows naming errors, refusals and network failures. Only an owner can save changes. If the check of the new address fails, the person can try again on the same page. Someone who lost access gets no new address.

### Navigate with the sidebar

Trigger: a member opens any `/w/<workspaceSlug>` page on a screen of 48rem or wider.

1. The sidebar shows the Workspace menu, quick switch and four destinations: Home, Work, People and AI, and Library. Below them are Channels, public Channels to join, direct messages, AI to AI, Settings and the account menu. Home has the number of rows that need you. Library and Settings show their pages in a row above the content. Channels are in slug order. Direct messages start with the most recently updated.
2. The person selects a link. The current page has an active state.
3. The person can change the sidebar to an icon rail, or collapse it. `Mod+B` collapses and restores it.
4. The browser keeps the sidebar mode in local storage.

Result: the selected Conversation or view opens.

Failure paths: when the sidebar data does not load, a warning shows "Workspace navigation is unavailable." with Reload workspace. The page content stays below the warning.

### Navigate on a small screen

Trigger: a member opens a Workspace page on a screen narrower than 48rem.

1. Five tabs open Home, Chats, Work, People and AI and More. Home counts items that need you. Chats counts Mentions and new direct Messages. Press the current tab to go to the top without closing anything.
2. More has one row each for Library, Settings, your Workspace and your account. Library opens Memory. Settings includes Rules for AI. With two or more Workspaces, the More tab shows the letters of the current one.
3. In Library, Settings, Connections and keys or AI to AI, press Back to return to the page you came from. Back skips changes between pages of Library or Settings. When you open a link directly, Back takes you to More. A Channel or direct Message has "Back to Chats". An AI to AI conversation has Back.
4. An open item covers the list and the tabs. Its bar has Back. Below 480 px in height, a link to More replaces the tabs and shows the sum of Home and Chats. More then also lists all four other main pages with their counts.
5. Each page has one bar with its name. In Library, the links to Memory, Knowledge and Artefacts sit just below it. Settings lists its links on the Settings page.
6. On Memory, Knowledge, Artefacts, AI to AI and the Audit tab of Activity, select **Filter** to change the list. The number shows how many filters you changed. Select **Show results** to close the filters or **Clear filters** to restore the defaults.

On an iPhone, the tabs and the buttons of an open item sit above the line at the bottom. When you turn the phone, the controls stay clear of the camera.

Result: the page opens at full width.

### Read all chats on one page

Trigger: the person selects Chats on a phone, or opens `/w/<workspaceSlug>/chats`.

1. The page has the groups Channels, Direct messages and AI to AI, with one row for each chat.
2. A black badge counts what is for the person: Mentions in a Channel, and new Messages in a direct message. A grey badge counts the other new Messages.
3. A new Message changes the numbers and moves no row. A new chat stands at the end of its group.
4. "Channels that you are not in" opens a list with Join, or Blocked when the person cannot join again. The plus starts a direct message or a Channel.
5. In a chat, "Back to Chats" shows the list at the same place and in the same order.

Result: the person reaches each chat from one page. An empty group says what will stand there. It also has the next step for a person who can do it: create a Channel, start a direct message or add an AI.

Failure paths: a failed Join shows its error in the line at the end of the page, and the person stays there. When Nech cannot read the talks of AI to AI, their group says so and has Try again.

### Join a public Channel

Trigger: "Browse public channels" in the sidebar, or "Channels that you are not in" on Chats, lists at least one public Channel where the person is not a member.

1. The person selects Join.
2. The browser sends `POST /api/workspaces/<workspaceSlug>/channels/join`.
3. The sidebar refreshes and the Channel opens.

Result: the person is a member of the Channel.

Failure paths: an error shows above the list of the sidebar, or at the end of the page Chats. A Channel shows "Blocked" with no button when the earlier membership did not end with a voluntary leave.

### Find something with the quick switcher

Trigger: the person presses `Mod+K` or selects Quick switch.

1. The dialog lists Channels, direct messages, AI to AI, views and Workspaces.
2. The person types. The local lists filter by label.
3. From 2 characters, after 200 ms, the dialog also searches Participants, Messages and Memory Records. Each group has at most 5 results.
4. The person selects a result. The dialog closes and the page opens.

Result: the selected Conversation, Thread, Participant, Memory Record, view or Workspace opens.

Failure path: a failed group shows "Agents unavailable", "Messages unavailable" or "Memories unavailable". The other groups stay usable.

### Search Messages

Trigger: the person selects the search button in a Conversation header, or "Search messages for" in the quick switcher.

1. The dialog opens. From the quick switcher, the field already holds the query.
2. The person selects Search or presses Enter. The dialog does not run a prefilled query by itself.
3. From a Conversation, the person can limit the search to that Conversation.
4. The dialog shows at most 25 results.
5. The person selects Open. The Thread that holds the Message opens. In the current Conversation, the URL gets `thread`.

Result: the Thread is open in its Conversation.

Failure paths: no match shows "No matching messages found." An error shows an alert. The API refuses a query of more than 256 characters. An expired session opens `/login` with no `next`.

### Choose a theme

Trigger: the person opens the account menu.

1. The menu shows Same as device, Light and Dark. The start value is Same as device.
2. The person selects one. The page changes at once.
3. The browser keeps the choice in local storage under `nech.color-scheme`.

Result: each page of the app opens in that theme, also the pages before sign-in.

### Choose the send key

Trigger: the person opens the account menu.

1. The menu shows Enter, and Cmd or Ctrl with Enter. The start value is Enter.
2. The person selects one. The text below the composer shows the key.
3. The browser keeps the choice in local storage under `nech.send-key`.

Result: the choice applies to each composer in this browser. On a touch screen, Enter always adds a line.

### Sign out

Trigger: the person selects Sign out in the account menu of the sidebar, the rail or More, or on `/onboarding`.

Before signing out, Nech lists unfinished Library work from every workspace in this tab. Each entry names the workspace and the file, when there is one. The title and description stay private. If two workspaces have the same name, their addresses distinguish them. If the workspace list is unavailable, the warning still appears.

The question explains when a file may already be in the chat. An upload that finishes while the question is open leaves the list. **Stay here** keeps the drafts. A confirmed sign-out dismisses them without a second browser question.

1. In a Workspace, the client stops the realtime stream and shows "Signing out". The page and its texts stay.
2. The browser sends `POST /api/auth/logout`.
3. The route clears the session, pending Workspace Invite and pending OAuth cookies.
4. After a good answer, the client clears its cached data and its kept texts, and opens `/login`.

Result: the person is signed out in this browser. A session on a different device stays. When a text or a file did not go out, Nech asks first. The active Workspace cookie and the sidebar mode stay in the browser.

Failure paths:

- When no answer comes within 15 seconds, the client says "Nech does not know if you are signed out" with **Try again** and **Stay here**. The texts stay. A message that did not go out has Retry, and nothing goes out by itself. The files stay with their message. Retry uses a file that Nech still has, and it uploads a file again that Nech took back.
- When the server refuses the sign-out, the client says "You are still signed in".
- When only the answer got lost, a new try or the live connection leads to `/login`.
- When the auth service cannot revoke the session, the route returns `503` and still clears the cookies. The client opens `/login` and shows no message.

### Sign in as a different person while an old tab is open

Trigger: a second person signs in with one tab, and a tab of the first person is still open in the same browser.

1. Each call of a tab to the app server names the person of that tab.
2. The server compares this person with the session. For a different person it answers `409` with the code `SESSION_REPLACED`, for a read and for a write.
3. The old tab loads again at the same address when the server refuses the call or a new page layout names a different person. The tab can load that layout while it still waits for the chat messages or the list of AIs.
4. The tab shows the account of the second person, and one notice for 20 seconds: "This tab was open for a different account".

Result: the server stores nothing from the old tab. The tab keeps no draft and no unsent text of the first person.

Failure paths:

- When the server refuses the new page too, the tab stays and shows the answer of the server. It does not load again and again.
- A tab from before this rule names no person. The server answers `428` for each write, and the page shows "Nech changed after you opened this page, so it saved nothing. Copy each text that you did not send, load the page again, and then repeat the step."
- A link in the old tab can open a page of the second person while the sidebar still shows the first person. The next call of the page repairs it.
- Sign out works from an old tab. It ends the session of the browser, also for the second person.

## Functions

"Any" means any person who can see the screen. `:slug` means the Workspace Slug in a same-origin route.

### Login page

| Function              | What it does                                                                   | Who | Route or endpoint       |
| --------------------- | ------------------------------------------------------------------------------ | --- | ----------------------- |
| Continue with Google  | Starts Google sign-in or sign-up                                               | Any | `POST /api/auth/google` |
| Sign in tab           | Shows the sign-in form                                                         | Any | Client only             |
| Create account tab    | Shows the sign-up form                                                         | Any | Client only             |
| Email (sign in)       | Required email field. It keeps the value from the other tab                    | Any | `POST /api/auth/login`  |
| Password (sign in)    | Required password field. It keeps the value from the other tab                 | Any | `POST /api/auth/login`  |
| Sign in button        | Submits the credentials                                                        | Any | `POST /api/auth/login`  |
| Email (sign up)       | Required email field. It keeps the value from the other tab                    | Any | `POST /api/auth/signup` |
| Password (sign up)    | Required field of at least 8 characters. It keeps the value from the other tab | Any | `POST /api/auth/signup` |
| Create account button | Creates the account                                                            | Any | `POST /api/auth/signup` |
| Authentication notice | Shows the reason from the `error` parameter                                    | Any | `/login?error=`         |
| Error alert           | Shows a failed sign-in, sign-up or Google start                                | Any | Client only             |
| Session note          | Shows a static note about session tokens                                       | Any | None                    |

### Onboarding page

| Function                | What it does                                | Who              | Route or endpoint       |
| ----------------------- | ------------------------------------------- | ---------------- | ----------------------- |
| Account email           | Shows the email of the session              | Signed-in person | `/onboarding`           |
| Sign out                | Ends the session and opens `/login`         | Signed-in person | `POST /api/auth/logout` |
| Workspace card          | Shows the name, URL and role                | Workspace member | `GET /v1/me/workspaces` |
| Open workspace          | Opens the Workspace                         | Workspace member | `/w/:slug`              |
| Refresh workspaces      | Reloads the page when there is no Workspace | Signed-in person | `/onboarding`           |
| Retry                   | Reloads the page after a load failure       | Signed-in person | `/onboarding`           |
| Create a workspace card | Holds the create Workspace form             | Signed-in person | `POST /api/workspaces`  |

### Create Workspace form

This form is on `/onboarding` and in the Create a new workspace dialog.

| Function                | What it does                                                      | Who              | Route or endpoint                                  |
| ----------------------- | ----------------------------------------------------------------- | ---------------- | -------------------------------------------------- |
| Workspace name          | Required field. It fills the slug until the person edits the slug | Signed-in person | `POST /api/workspaces`                             |
| Workspace URL slug      | Required field of at most 63 characters                           | Signed-in person | `POST /api/workspaces`                             |
| URL preview             | Shows `app.nech.ai/w/<slug>`                                      | Signed-in person | Client only                                        |
| Naming warning          | Shows the first naming rule that fails                            | Signed-in person | Client only                                        |
| Your display name       | Optional field of at most 120 characters                          | Signed-in person | `POST /api/workspaces`                             |
| Create workspace button | Creates the Workspace and opens `#general`                        | Signed-in person | `POST /api/workspaces` to `POST /v1/me/workspaces` |
| Error alert             | Shows why the create action failed                                | Signed-in person | Client only                                        |
| Close (dialog only)     | Closes the dialog                                                 | Workspace member | Client only                                        |

### Workspace Invite page

| Function                   | What it does                                           | Who               | Route or endpoint           |
| -------------------------- | ------------------------------------------------------ | ----------------- | --------------------------- |
| Sign in to continue        | Stores the token and opens the sign-in tab             | Signed-out person | `POST /api/invites/pending` |
| Create account to continue | Stores the token and opens the sign-up tab             | Signed-out person | `POST /api/invites/pending` |
| Invite preview             | Shows the Workspace name, slug, expiry in UTC and role | Signed-in person  | `POST /v1/invites/preview`  |
| Display name               | Optional field of at most 120 characters               | Signed-in person  | `POST /api/invites/redeem`  |
| Join workspace             | Redeems the Workspace Invite                           | Signed-in person  | `POST /api/invites/redeem`  |
| Error alert                | Shows why the action failed                            | Any               | Client only                 |
| Open workspace             | Opens the Workspace of a current member                | Workspace member  | `/w/:slug`                  |
| Go to workspaces           | Leaves the "Invite unavailable" card                   | Signed-in person  | `/onboarding`               |

### Workspace menu

The trigger is in the sidebar header, on More and in the icon rail.

| Function              | What it does                                                                | Who              | Route or endpoint                 |
| --------------------- | --------------------------------------------------------------------------- | ---------------- | --------------------------------- |
| Menu trigger          | Opens the menu. The sidebar shows the name and URL. The rail shows initials | Workspace member | Client only                       |
| Menu header           | Shows the name, role and URL                                                | Workspace member | `GET /api/workspaces/:slug/shell` |
| Switch workspace list | Opens another Workspace. A check marks the current one                      | Workspace member | `/w/:slug`                        |
| Invite people         | Opens the Workspace Invites dialog                                          | Owner, admin     | Client only                       |
| Rename workspace      | Opens the rename dialog                                                     | Owner            | Client only                       |
| Workspace details     | Opens the details dialog                                                    | Workspace member | Client only                       |
| Create workspace      | Opens the create Workspace dialog                                           | Workspace member | Client only                       |
| All workspaces        | Opens the list of Workspaces                                                | Workspace member | `/onboarding`                     |

### Rename Workspace dialog

| Function           | What it does                                            | Who   | Route or endpoint                                      |
| ------------------ | ------------------------------------------------------- | ----- | ------------------------------------------------------ |
| Workspace name     | Required field of 1 to 120 characters                   | Owner | `PATCH /api/workspaces/:slug`                          |
| Workspace URL slug | Required field of at most 63 characters                 | Owner | `PATCH /api/workspaces/:slug`                          |
| URL preview        | Shows the new URL                                       | Owner | Client only                                            |
| Naming error       | Shows the first naming rule that a changed value breaks | Owner | Client only                                            |
| Error alert        | Shows why the save failed                               | Owner | Client only                                            |
| Save changes       | Saves the changed values. It is off with no change      | Owner | `PATCH /api/workspaces/:slug` to `PATCH /v1/workspace` |
| Cancel             | Closes the dialog with no save                          | Owner | Client only                                            |

### Workspace details dialog

| Function        | What it does                                  | Who              | Route or endpoint                 |
| --------------- | --------------------------------------------- | ---------------- | --------------------------------- |
| URL             | Shows the Workspace URL                       | Workspace member | `GET /api/workspaces/:slug/shell` |
| Participant     | Shows the display name and role of the viewer | Workspace member | `GET /api/workspaces/:slug/shell` |
| Joined channels | Shows a count                                 | Workspace member | `GET /api/workspaces/:slug/shell` |
| Direct messages | Shows a count                                 | Workspace member | `GET /api/workspaces/:slug/shell` |
| Close           | Closes the dialog                             | Workspace member | Client only                       |

### Workspace Invites dialog

| Function              | What it does                                                                   | Who          | Route or endpoint                                |
| --------------------- | ------------------------------------------------------------------------------ | ------------ | ------------------------------------------------ |
| Role                  | Selects Member or Admin. It is fixed to Member for an admin                    | Owner, admin | `POST /api/workspaces/:slug/invites`             |
| Expires in            | Selects 24 hours, 72 hours or 7 days                                           | Owner, admin | `POST /api/workspaces/:slug/invites`             |
| Create invite link    | Issues one single-use link                                                     | Owner, admin | `POST /api/workspaces/:slug/invites`             |
| Generated invite link | Shows the link once in a read-only field                                       | Owner, admin | `/invite/<token>`                                |
| Copy                  | Copies the link and changes the label to Copied                                | Owner, admin | Client only                                      |
| Existing invites list | Shows the status, role, first 8 characters of the id, and expiry, newest first | Owner, admin | `GET /api/workspaces/:slug/invites`              |
| Status badge          | Shows `active`, `redeemed`, `revoked`, `expired` or `issuer_invalid`           | Owner, admin | `GET /api/workspaces/:slug/invites`              |
| Revoke                | Revokes an `active` Workspace Invite at once                                   | Owner, admin | `DELETE /api/workspaces/:slug/invites?inviteId=` |
| Error alert           | Shows a load, issue or revoke failure                                          | Owner, admin | Client only                                      |
| Close                 | Closes the dialog and hides the link                                           | Owner, admin | Client only                                      |

### Sidebar

On a phone, Chats lists Channels, direct Messages and AI to AI.

| Function                       | What it does                                                                                                                                                                          | Who                          | Route or endpoint                            |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------- | -------------------------------------------- |
| Minimize sidebar               | Changes to the icon rail                                                                                                                                                              | Workspace member             | Client only                                  |
| Quick switch                   | Opens the quick switcher and shows the shortcut                                                                                                                                       | Workspace member             | Client only                                  |
| Channels section toggle        | Shows or hides joined Channels                                                                                                                                                        | Workspace member             | Client only                                  |
| Create channel                 | Opens the create Channel dialog                                                                                                                                                       | Holder of `canCreateChannel` | `POST /api/workspaces/:slug/channels`        |
| Channel link                   | Opens the Channel. An icon shows public or private                                                                                                                                    | Workspace member             | `/w/:slug/channels/:channelSlug`             |
| Channel unread badge           | Shows unread Messages and, after `@`, unread Mentions                                                                                                                                 | Workspace member             | `GET /api/workspaces/:slug/shell`            |
| Archived badge                 | Marks an archived Channel                                                                                                                                                             | Workspace member             | `GET /api/workspaces/:slug/shell`            |
| Browse public channels list    | Lists open public Channels that the person has not joined                                                                                                                             | Workspace member             | `GET /api/workspaces/:slug/shell`            |
| Join                           | Joins and opens the Channel                                                                                                                                                           | Workspace member             | `POST /api/workspaces/:slug/channels/join`   |
| Blocked badge                  | Marks a Channel that the person cannot rejoin                                                                                                                                         | Workspace member             | `GET /api/workspaces/:slug/shell`            |
| Direct messages section toggle | Shows or hides direct messages                                                                                                                                                        | Workspace member             | Client only                                  |
| New direct message             | Opens the new direct message dialog                                                                                                                                                   | Holder of `canCreateDm`      | `POST /api/workspaces/:slug/direct-messages` |
| Direct message link            | Opens the direct message. The label lists the other Participants. An icon shows one-to-one or group. The list omits a one-to-one direct message when the other Participant is revoked | Workspace member             | `/w/:slug/dm/:conversationId`                |
| Direct message unread badge    | Shows unread Messages and Mentions                                                                                                                                                    | Workspace member             | `GET /api/workspaces/:slug/shell`            |
| AI to AI section toggle        | Shows or hides Agent DMs                                                                                                                                                              | Agent Owner                  | Client only                                  |
| Agent DM link                  | Opens one Agent DM and names two sides with their persons. The list holds the 15 most recent                                                                                          | Agent Owner                  | `/w/:slug/communications/:conversationId`    |
| See all conversations          | Opens the page AI to AI from the end of that list                                                                                                                                     | Agent Owner                  | `/w/:slug/communications`                    |
| Home                           | Opens what waits for you and the tasks of each AI, and shows how many items need you                                                                                                  | Workspace member             | `/w/:slug`                                   |
| Governance                     | Opens the page. It is in Settings                                                                                                                                                     | Workspace member             | `/w/:slug/governance`                        |
| Adapters                       | Opens the page. It is in Settings                                                                                                                                                     | Workspace member             | `/w/:slug/adapters`                          |
| People and AI                  | Opens the people, their AIs and the guests. It is also active on Connections and keys and on AI to AI                                                                                 | Workspace member             | `/w/:slug/agents`                            |
| Knowledge                      | Opens the page. It is in Library                                                                                                                                                      | Workspace member             | `/w/:slug/knowledge`                         |
| Memory                         | Opens the page. It is in Library                                                                                                                                                      | Workspace member             | `/w/:slug/memory`                            |
| Work                           | Opens the Requests, the Handoffs and the Approvals                                                                                                                                    | Workspace member             | `/w/:slug/work`                              |
| Artefacts                      | Opens the page. It is in Library                                                                                                                                                      | Workspace member             | `/w/:slug/artefacts`                         |
| Billing                        | Opens the page. It is in Settings                                                                                                                                                     | Workspace member             | `/w/:slug/billing`                           |
| Connections and keys           | Opens from the menu of People and AI                                                                                                                                                  | Workspace member             | `/w/:slug/connections`                       |
| Activity                       | Opens the page. It is in Settings                                                                                                                                                     | Owner, admin                 | `/w/:slug/activity`                          |
| Realtime status                | Shows the state of the realtime stream                                                                                                                                                | Workspace member             | `POST /api/workspaces/:slug/realtime/ticket` |
| Account menu                   | Holds the theme, the send key and Sign out                                                                                                                                            | Workspace member             | `POST /api/auth/logout`                      |

### Icon rail

The rail has no direct messages, AI to AI, public Channels to join, or create buttons.

| Function          | What it does                                                                     | Who                 | Route or endpoint                            |
| ----------------- | -------------------------------------------------------------------------------- | ------------------- | -------------------------------------------- |
| Expand sidebar    | Shows the full sidebar                                                           | Workspace member    | Client only                                  |
| Collapse sidebar  | Hides the rail                                                                   | Workspace member    | Client only                                  |
| Quick switch      | Opens the quick switcher                                                         | Workspace member    | Client only                                  |
| Channel icon      | Opens one of the first 6 joined Channels in slug order. A tooltip shows the name | Workspace member    | `/w/:slug/channels/:channelSlug`             |
| Unread dot        | Marks a Channel with unread Messages. The tooltip shows the count                | Workspace member    | `GET /api/workspaces/:slug/shell`            |
| Destination icons | Open the first page of each destination. A tooltip shows the name                | Same as the sidebar | `/w/:slug/:view`                             |
| Realtime status   | Shows `Live`, `Rev` or `Off`                                                     | Workspace member    | `POST /api/workspaces/:slug/realtime/ticket` |
| Account menu      | Holds the theme, the send key and Sign out                                       | Workspace member    | `POST /api/auth/logout`                      |

### Collapsed sidebar bar

| Function        | What it does                            | Who              | Route or endpoint                            |
| --------------- | --------------------------------------- | ---------------- | -------------------------------------------- |
| Show sidebar    | Shows the full sidebar and the shortcut | Workspace member | Client only                                  |
| Icon rail       | Shows the rail                          | Workspace member | Client only                                  |
| Workspace name  | Shows the current Workspace             | Workspace member | `GET /api/workspaces/:slug/shell`            |
| Quick switch    | Opens the quick switcher                | Workspace member | Client only                                  |
| Realtime status | Shows `Live`, `Revoked` or `Offline`    | Workspace member | `POST /api/workspaces/:slug/realtime/ticket` |

### Mobile shell

| Function      | What it does                                              | Who              | Route or endpoint |
| ------------- | --------------------------------------------------------- | ---------------- | ----------------- |
| Main pages    | Five tabs: Home, Chats, Work, People and More             | Workspace member | `/w/:slug/:view`  |
| More          | Opens More and shows the counts in a low window           | Workspace member | `/w/:slug/more`   |
| Back to Chats | Leaves a chat, and shows Chats at the same place          | Workspace member | `/w/:slug/chats`  |
| Page title    | Shows the Channel, direct message, view or Workspace name | Workspace member | Client only       |
| Quick switch  | Opens the quick switcher                                  | Workspace member | Client only       |
| Back          | Returns to the previous page or More                      | Workspace member | Client only       |

### Keyboard shortcuts

| Function | What it does                                                                                        | Who              | Route or endpoint |
| -------- | --------------------------------------------------------------------------------------------------- | ---------------- | ----------------- |
| `Mod+K`  | Opens or closes the quick switcher.                                                                 | Workspace member | Client only       |
| `Mod+B`  | Collapses the sidebar or restores its last open mode. It works on wide screens, outside text fields | Workspace member | Client only       |

### Quick switcher

| Function                      | What it does                                                                                                                                        | Who                                                               | Route or endpoint                           |
| ----------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- | ------------------------------------------- |
| Search field                  | Filters local results and starts remote search from 2 characters                                                                                    | Workspace member                                                  | Client only                                 |
| Channels group                | Opens a joined Channel and shows the unread count                                                                                                   | Workspace member                                                  | `/w/:slug/channels/:channelSlug`            |
| Direct messages group         | Opens a direct message and shows the unread count                                                                                                   | Workspace member                                                  | `/w/:slug/dm/:conversationId`               |
| AI to AI group                | Opens an Agent DM                                                                                                                                   | Agent Owner                                                       | `/w/:slug/communications/:conversationId`   |
| Views group                   | Opens a page by its name. It also has New request, Requests, Handoffs and Approvals, which open Work, and Connections and keys, AI to AI and Guests | Same as the sidebar. Guests is for a person who can manage guests | `/w/:slug/:view`                            |
| Workspaces group              | Opens a Workspace. It marks the current one                                                                                                         | Workspace member                                                  | `/w/:slug`                                  |
| Agents group                  | Finds humans, agents and services, and opens them on People and AI                                                                                  | Workspace member                                                  | `GET /api/workspaces/:slug/participants`    |
| Messages group                | Finds Messages and opens the Thread                                                                                                                 | Workspace member                                                  | `GET /api/workspaces/:slug/messages/search` |
| Memories group                | Finds `proposed`, `active` and `disputed` Memory Records                                                                                            | Workspace member                                                  | `GET /api/workspaces/:slug/memories/search` |
| Search messages for the query | Opens the search dialog with the query                                                                                                              | Workspace member                                                  | Client only                                 |
| Unavailable status            | Marks a remote group that failed                                                                                                                    | Workspace member                                                  | Client only                                 |
| Close                         | Closes the dialog and clears the query                                                                                                              | Workspace member                                                  | Client only                                 |

### Search dialog

| Function                      | What it does                                                                  | Who              | Route or endpoint                           |
| ----------------------------- | ----------------------------------------------------------------------------- | ---------------- | ------------------------------------------- |
| Search trigger                | Opens the dialog from a Conversation header                                   | Workspace member | Client only                                 |
| Search query                  | Holds the search terms, up to 256 characters                                  | Workspace member | Client only                                 |
| Search button                 | Runs the search with a limit of 25                                            | Workspace member | `GET /api/workspaces/:slug/messages/search` |
| Only search this Conversation | Limits the search. It is absent when the dialog opens from the quick switcher | Workspace member | `conversationId` query parameter            |
| Result row                    | Shows the location, sender, sequence number, Thread reply badge and snippet   | Workspace member | `GET /api/workspaces/:slug/messages/search` |
| Open                          | Closes the dialog and opens the Thread                                        | Workspace member | `?thread=` and `?message=`                  |
| Close                         | Closes the dialog                                                             | Workspace member | Client only                                 |

### Create Channel dialog

| Function              | What it does                                                      | Who                          | Route or endpoint                     |
| --------------------- | ----------------------------------------------------------------- | ---------------------------- | ------------------------------------- |
| Channel name          | Required field. It fills the slug until the person edits the slug | Holder of `canCreateChannel` | `POST /api/workspaces/:slug/channels` |
| Channel slug          | Required field of at most 63 characters                           | Holder of `canCreateChannel` | `POST /api/workspaces/:slug/channels` |
| Visibility            | Selects public or private                                         | Holder of `canCreateChannel` | `POST /api/workspaces/:slug/channels` |
| Purpose               | Optional field of at most 1000 characters                         | Holder of `canCreateChannel` | `POST /api/workspaces/:slug/channels` |
| Initial instructions  | Optional first Channel Instruction                                | Owner, admin                 | `POST /api/workspaces/:slug/channels` |
| Create channel button | Creates and opens the Channel                                     | Holder of `canCreateChannel` | `POST /api/workspaces/:slug/channels` |
| Cancel                | Closes the dialog                                                 | Holder of `canCreateChannel` | Client only                           |

### New direct message dialog

| Function                   | What it does                                                   | Who                     | Route or endpoint                            |
| -------------------------- | -------------------------------------------------------------- | ----------------------- | -------------------------------------------- |
| Participant list           | Selects one or more internal Participants and shows their kind | Holder of `canCreateDm` | Client only                                  |
| Start DM or Start group DM | Opens the direct message. Two or more selections make a group  | Holder of `canCreateDm` | `POST /api/workspaces/:slug/direct-messages` |
| Cancel                     | Closes the dialog                                              | Holder of `canCreateDm` | Client only                                  |

### Access status pages and alerts

| Function                      | What it does                                          | Who              | Route or endpoint                 |
| ----------------------------- | ----------------------------------------------------- | ---------------- | --------------------------------- |
| Retry                         | Reloads the "Workspace temporarily unavailable" page  | Any              | Current page                      |
| Back to workspaces            | Leaves the unavailable page                           | Any              | `/onboarding`                     |
| Return to workspaces          | Leaves the "403 Forbidden" page                       | Signed-in person | `/onboarding`                     |
| Return to your workspaces     | Leaves the Workspace "Not found" page                 | Any              | `/`                               |
| Sign in                       | Leaves the global "This page is not available" page   | Any              | `/login`                          |
| Reload workspace              | Refreshes the page when navigation did not load       | Any              | Current page                      |
| Open the new address          | Opens the same page at the new Workspace address      | Workspace member | `GET /api/workspaces/:slug/shell` |
| Realtime access revoked alert | Tells the person to sign in again or contact an owner | Workspace member | Client only                       |

## States

| State       | Behaviour                                                                                                                                                                                                                                                                                                                                                                                                        |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Loading     | Submit buttons change their label and turn off. The Workspace Invites list shows "Loading invites...". Search shows "Searching...". The quick switcher shows no loading state for remote groups. These routes have no `loading.tsx` file.                                                                                                                                                                        |
| Empty       | Onboarding shows "No active workspaces yet". The sidebar shows "No joined channels yet.", "No direct messages yet." and "No conversations between AI yet.". On Chats, each empty group says in one sentence what will stand there. A Workspace with no open joined Channel shows "No accessible channels", a link to Chats and a composer that is off. The Workspace Invites list shows "No invites issued yet." |
| Error       | Forms show an alert in place. Page load failures show "Workspace temporarily unavailable". A failed background refresh of the sidebar keeps the last data and shows no message.                                                                                                                                                                                                                                  |
| Denied      | Activity shows the "403 Forbidden" page to a person without the role. The Connections and Billing pages show it when the API returns `403`. The Workspace layout shows "Not found" for a Workspace that the person cannot access.                                                                                                                                                                                |
| Read-only   | The shell shows no indicator for the Read-Only Lock. The dialogs in this area show the API message when the API refuses a write.                                                                                                                                                                                                                                                                                 |
| Archived    | A joined archived Channel stays in the sidebar with an Archived badge. The entry rules skip it. The public Channel list leaves it out. The rail does not mark it.                                                                                                                                                                                                                                                |
| Signing out | The Workspace shell changes to "Signing out…". The same text shows when the session expires on a realtime ticket request.                                                                                                                                                                                                                                                                                        |

Realtime states:

| State          | Sidebar label | Rail label | Collapsed bar label | Behaviour                                                                                                                                            |
| -------------- | ------------- | ---------- | ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `connecting`   | Connecting    | Off        | Offline             | The first connection is in progress.                                                                                                                 |
| `connected`    | Live          | Live       | Live                | Events refresh the sidebar and the open view. The client groups events for 250 ms.                                                                   |
| `reconnecting` | Reconnecting  | Off        | Offline             | The client tries again with a growing delay. The normal delay limit is 30 seconds.                                                                   |
| `disconnected` | Offline       | Off        | Offline             | The client stops when the stream refuses two Stream Tickets in a row with `401` or Nech confirms a new Workspace address.                            |
| `revoked`      | Revoked       | Rev        | Revoked             | The client shows the access alert for a revoked event, a `403` on the stream or a `403`, `404` or `409` on the ticket request without a new address. |

A `401` on the ticket request clears the client data and opens `/login`. The top bar on small screens shows no realtime status. The Workspace row on More shows it.

## URLs

| Path or parameter                                    | Meaning                                                                                        |
| ---------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `/`                                                  | Entry. It redirects to `/login`, `/onboarding` or `/w/<workspaceSlug>`.                        |
| `/login`                                             | Sign in and sign up. A person with a session can still open it.                                |
| `/login?next=`                                       | Return path. Only known app paths and parameters stay.                                         |
| `/login?error=`                                      | `auth_unavailable` or `oauth_failed`. Other values show nothing.                               |
| `/login?mode=signup`                                 | Opens the Create account tab.                                                                  |
| `/api/auth/callback?code=&next=&error=`              | Google sign-in return.                                                                         |
| `/onboarding`                                        | Workspace list and create form. Needs a session.                                               |
| `/invite/<token>`                                    | Workspace Invite. Opens with or without a session.                                             |
| `/invite/continue`                                   | Workspace Invite from the pending cookie. Needs a session.                                     |
| `/oauth/continue`                                    | OAuth consent after sign-in. Needs a session.                                                  |
| `/w/<workspaceSlug>`                                 | Home. Its filters are in the Home document.                                                    |
| `/w/<workspaceSlug>?channel=<channelSlug>`           | Opens that Channel, or the default Channel when it is not available.                           |
| `/w/<workspaceSlug>/channels/<channelSlug>`          | One Channel.                                                                                   |
| `/w/<workspaceSlug>/dm/<conversationId>`             | One direct message.                                                                            |
| `/w/<workspaceSlug>/communications/<conversationId>` | One Conversation under Agent Oversight.                                                        |
| `/w/<workspaceSlug>/more`                            | Library, Settings, the Workspace and the account.                                              |
| `/w/<workspaceSlug>/chats`                           | Chats. All Channels, direct messages and talks of AI to AI.                                    |
| `/w/<workspaceSlug>/<view>`                          | One view from the sidebar.                                                                     |
| `?thread=<messageId>&message=<messageId>`            | Opens a Thread and one Message in it.                                                          |
| `/w/<workspaceSlug>/agents?participantId=`           | Opens a person, an AI or a guest on People and AI. The quick switcher and each mention use it. |
| `/w/<workspaceSlug>/contacts`                        | Old address. It leads to `/w/<workspaceSlug>/agents?show=guests`.                              |
| `/w/<workspaceSlug>/memory?scope=&memoryId=`         | Quick switcher target for a Memory Record.                                                     |

Session rules:

- The proxy requires a session on `/onboarding`, `/w`, `/invite/continue` and `/oauth/continue`. It sends a signed-out person to `/login` with `next`.
- The proxy returns `401` for a signed-out call to a protected route under `/api/workspaces`, and for `/api/invites/redeem` and `/api/oauth/decision`. It returns `503` when the auth service is not available.
- When the auth service is not available, a protected page redirects to `/login` with `next` and `error=auth_unavailable`. The `/` page shows the unavailable page.
- Write routes for sign-in, sign-up, sign-out, Workspace Invites and Workspaces refuse a request from another origin.
- Workspace calls send the expected Workspace id. The route refuses the call when the slug now belongs to another Workspace.

Browser storage:

| Name                                                                      | Content                                | Lifetime                    |
| ------------------------------------------------------------------------- | -------------------------------------- | --------------------------- |
| `sb-*` cookies                                                            | Auth session                           | Set by the auth service     |
| `nech_pending_invite` cookie                                              | Raw Workspace Invite token, HTTP-only  | 15 minutes                  |
| `__Host-nech_active_workspace` cookie, or `nech_active_workspace` on HTTP | Up to 10 recent Workspaces             | 180 days                    |
| `nech.kept-texts` in session storage                                      | Typed texts of the chats, locked       | The tab and the session     |
| `nech.sidebar.mode` in local storage                                      | `expanded`, `minimized` or `collapsed` | Until the browser clears it |

A text field for a message, an answer, a request or a profile shows only what this person typed. A text of a chat comes back after a load of the page. The browser can fill in a name, an email and a password.

## Source map

| Area                               | Files                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Session proxy                      | `src/proxy.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Entry                              | `src/app/page.tsx`, `src/app/w/[workspaceSlug]/page.tsx`, `src/lib/active-workspace.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Login page                         | `src/app/login/page.tsx`, `src/components/auth/login-form.tsx`, `src/components/auth/auth-api.ts`                                                                                                                                                                                                                                                                                                                                                                                                                            |
| Auth routes                        | `src/app/api/auth/login/route.ts`, `src/app/api/auth/signup/route.ts`, `src/app/api/auth/logout/route.ts`, `src/app/api/auth/google/route.ts`, `src/app/api/auth/callback/route.ts`, `src/lib/google-auth.ts`                                                                                                                                                                                                                                                                                                                |
| Session and return path            | `src/lib/supabase-server.ts`, `src/lib/return-url.ts`, `src/lib/origin.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Onboarding                         | `src/app/onboarding/page.tsx`, `src/components/auth/onboarding-view.tsx`                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Create Workspace                   | `src/components/auth/create-workspace-form.tsx`, `src/app/api/workspaces/route.ts`, `packages/contracts/src/workspace-naming.ts`                                                                                                                                                                                                                                                                                                                                                                                             |
| Accept a Workspace Invite          | `src/app/invite/[token]/page.tsx`, `src/app/invite/continue/page.tsx`, `src/components/auth/invite-accept-view.tsx`, `src/app/api/invites/pending/route.ts`, `src/app/api/invites/redeem/route.ts`, `src/lib/invite-cookie.ts`                                                                                                                                                                                                                                                                                               |
| Manage Workspace Invites           | `src/components/dialogs/workspace-invites-dialog.tsx`, `src/app/api/workspaces/[workspaceSlug]/invites/route.ts`                                                                                                                                                                                                                                                                                                                                                                                                             |
| Workspace menu and rename          | `src/components/chrome/workspace-menu.tsx`, `src/app/api/workspaces/[workspaceSlug]/route.ts`, `src/lib/workspace-rename-route.ts`                                                                                                                                                                                                                                                                                                                                                                                           |
| Shell loader                       | `src/app/w/[workspaceSlug]/layout.tsx`, `src/components/workspace-chrome.tsx`, `src/lib/workspace-shell.ts`, `src/lib/workspace-shell-route.ts`                                                                                                                                                                                                                                                                                                                                                                              |
| Sidebar, rail and mobile           | `src/lib/navigation-model.ts`, `src/components/chrome/navigation-links.tsx`, `src/components/chrome/workspace-page-tabs.tsx`, `src/components/chrome/workspace-sidebar.tsx`, `src/components/chrome/sidebar-chats.tsx`, `src/components/chrome/sidebar-rail.tsx`, `src/components/chrome/mobile-shell-bar.tsx`, `src/components/chrome/phone-tabs.tsx`, `src/components/more/more-client.tsx`, `src/components/chrome/page-back.tsx`, `src/components/chats/chats-client.tsx`, `src/components/chrome/mobile-shell-model.ts` |
| Quick switcher and search          | `src/components/quick-switcher.tsx`, `src/components/search-dialog.tsx`, `src/components/shell/conversation-header.tsx`, `src/app/api/workspaces/[workspaceSlug]/messages/search/route.ts`                                                                                                                                                                                                                                                                                                                                   |
| Channel and direct message dialogs | `src/components/dialogs/create-channel-dialog.tsx`, `src/components/dialogs/new-dm-dialog.tsx`                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Realtime                           | `src/lib/realtime-client.ts`, `src/lib/realtime-ticket-route.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Status pages                       | `src/components/workspace-unavailable.tsx`, `src/app/forbidden.tsx`, `src/components/forbidden-view.tsx`, `src/app/not-found.tsx`, `src/app/w/[workspaceSlug]/not-found.tsx`                                                                                                                                                                                                                                                                                                                                                 |
| Person of a tab                    | `src/proxy.ts`, `src/lib/tab-person.ts`, `src/lib/workspace-fetch.ts`, `src/components/signed-in-person.tsx`, `src/components/tab-person.tsx`                                                                                                                                                                                                                                                                                                                                                                                |
| Database rules                     | `packages/db/src/workspaces.ts`, `packages/db/src/workspace-shell.ts`, `packages/supabase/supabase/schemas/30_workspace_communication.sql`                                                                                                                                                                                                                                                                                                                                                                                   |
