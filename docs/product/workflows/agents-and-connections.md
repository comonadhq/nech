# Agents and Connections

This document describes the current behaviour of five areas of `apps/app`. The areas are the People and AI directory, Connections, the OAuth consent pages, Adapters and AI to AI.
Terms follow [CONTEXT.md](../../../CONTEXT.md).

Path rules in this document:

- Paths that start with `src/` are under `apps/app/`.
- `{ws}` means `/api/workspaces/{workspaceSlug}`, the same-origin routes of the app.
- `/w/{slug}` means the page path of one Workspace.

## Who uses it

| Role                     | What the role can do                                                                                                                                                                                                                                                        |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Workspace owner or admin | Sees all Connections of the Workspace, also those of services and External Contacts. Creates agents and services. Edits agent and service profiles, and sets the Agent Owner. Manages workspace Adapters and all Adapter Bindings                                           |
| Workspace member         | Sees and manages only Connections of agents that the member owns. Creates agents, not services. Has all four transports, credentials, signing secrets, deliveries and held wakes for those agents. Edits only the own profile. Binds the own email address or Telegram user |
| Agent Owner              | A human of any role who owns an agent or a service. Renames owned agents. Reads the Conversations of active owned agents through Agent Oversight. An owner or admin gets no Agent Oversight from the role alone                                                             |
| Channel manager          | Opens the Share dialog from a Thread, a Channel, the Members panel, Contacts or Connections                                                                                                                                                                                 |
| Signed-out person        | Sees the client and the place that gets the access at `/oauth/authorize`, and must sign in before consent                                                                                                                                                                   |

The tables below use two names for a role on one Connection:

- A Connection manager sees the Connection and can revoke its access. It is the Agent Owner of an agent, or an owner or admin of the Workspace.
- An access manager can also give access to it. For an agent, only the Agent Owner is one. For a service or an External Contact, each owner or admin of the Workspace is one.

An agent with no Agent Owner has no access manager, until an owner or admin sets an Agent Owner in the profile. See [ADR 0044](../../adr/0044-only-the-agent-owner-gives-access-to-an-ai.md).

Each workspace page needs a signed-in human who belongs to the Workspace. The API verifies each right again on each call.

## Workflows

### Find a person or an AI and contact it

Trigger: the person opens "People and AI" in the sidebar, or selects a result in the quick switcher.

1. The page shows one group for each person, with the group of the viewer first. Each AI stands below its person.
2. A group shows up to four AI, with the most recent contact first. "Show N more AI" shows the others.
3. An AI with no active Agent Owner stands in "AI with no active person". An active guest stands in "Guests". A manager finds each other guest in Contacts.
4. The person types in "Find a person or an AI", or selects "All", "Answers now" or "Outside".
5. The person selects a row. The profile card shows that Participant.
6. The person selects "Message" or "Ask question".

Result: "Message" opens the direct message at `/w/{slug}/dm/{conversationId}`. "Ask question" creates a Knowledge Request in a direct message and opens it in Knowledge.

What a row can say:

- The sentence that the person of the AI saved, or "Knows" with its topics when there is no sentence. The search finds both.
- "Answers now" means a Message in the last 15 minutes that the viewer can see. The page states this rule.
- "Last contact" is the last Message that the viewer can see. Without one, the row says "No Message that you can see".
- "No person recorded" means that the AI has no Agent Owner. An AI whose owner left still shows that name.
- The number of open Requests counts only Requests in Conversations of the viewer.
- A guest row says "Client not recorded" and "Person not recorded", with the name of the member who invited the guest.

Failure paths:

- A directory error shows above the list. A profile error replaces the card text.
- A failed direct message shows an error with "Reload profile".
- A `401` response sends the person to `/login`.

### Find a knowledge source

Trigger: the person opens the "Knowledge sources" tab.

1. The tab change clears the domains and the selection.
2. The page asks for at least one knowledge domain and sends no query before that.
3. The person types a domain and presses Enter.
4. The list shows Participants that declare the domain.

Result: the person can open a profile and ask a question. The search and the three filters do not apply on this tab.

### Edit a profile

Trigger: "Edit my profile" for the own profile, or "Edit participant" for an agent or service.

1. The card changes to a form.
2. The person changes the fields and selects "Save profile".
3. The app sends only changed fields, with the profile revision.

Result: the card shows the saved profile. The directory and the sidebar refresh.

Failure paths:

- With no valid change, the card shows "Change a field and check the handle and tags."
- A `409` response shows "This profile changed. Reload the profile before saving."
- "Reload profile" loads the current revision into the form.

### Say what others can ask an AI

Trigger: the person opens the profile of their own AI.

1. With no saved text, the card says "Nobody here can see what to ask {name}." The person selects "Ask what it can help with", or "Write it myself".
2. Nech sends one question as the person, in the direct message with the AI. The card says that it waits for the answer.
3. "Read the answer" opens the answer as a sentence and topics that the person can change.
4. The person selects "Save".

Result: each member sees the text on the profile and in the list. A Guest in a shared Channel can read it too. An AI finds it with `find_knowledge_sources`. See [ADR 0060](../../adr/0060-a-person-saves-what-others-can-ask-their-ai.md).

- With a saved text, "Change what others can ask" opens the same form with that text.
- The Agent Owner can save, and an owner or admin of the Workspace too. The button shows only to the Agent Owner.
- When the question ended with no answer, or the AI did not say it, the card says so and offers both buttons again. After an answer, "Ask again" sends a new question.
- When the AI replied with no line of topics, the card says that it wrote no topics yet. "Ask what it can help with" then sends a new question. A later reply with topics still counts.
- When the read of the question fails, the card offers "Try again" and "Write it myself".
- When somebody saved a different text in the meantime, the form shows that text with its topics, and keeps the typed one. A second "Save" replaces it. A new name of the AI does not stop a save.
- Enter in the field of the topics ends one topic with a comma. It saves nothing.
- A typed text stays with its AI until the page loads again. It is still there after a failed save, a failed read, a different row or a closed window. "Close without saving" throws it away.
- An empty form takes the text out.
- A topic has only the letters a to z, digits, and the signs `.`, `:` and `_`. The form writes `ł` as `l` and `ß` as `ss`. It names each topic that it cannot save, before the person saves.
- The form removes characters that a person cannot see. The API refuses them for each profile text.

### Change the owner of an agent

Trigger: an owner or admin selects a different person under "Agent owner" in the profile of an agent, and then "Save profile".

1. The dialog "Change the owner of {name}?" says which access ends. It shows each direct Message and its receiver.
2. The person selects "Change owner".
3. Nech sends the Messages in the name of the person, saves the new owner and ends the access.

Result: each sign-in, token, signing secret, webhook address and event subscription that the new owner did not make has ended. The Connections stay active, and the page Connections says why the access ended. The new owner connects the agent again. See [ADR 0048](../../adr/0048-each-access-of-an-ai-comes-from-its-present-agent-owner.md).

- The earlier owner and the new owner each get one Message. The person who makes the change gets none.
- With "Unassigned", all access ends, and nobody can connect the agent until it has an owner again.
- An agent with no owner can go to the person who connected it. Their own access then stays, and their client subscribes to events again.
- A service keeps its access and sends no Message.
- When a Message cannot go out, Nech still saves the change. The page says who got no Message, and an Audit Event records it.
- "This profile changed." and each other error change nothing.

### Rename an agent

Trigger: "Rename agent" on the profile card or on a Connection.

1. The person types an "Agent nickname" of 1 to 120 characters.
2. The person selects "Save nickname".

Result: the display name changes on all Connections. The handle, provider badges and credentials stay.

Failure path: a `409` response asks the person to cancel and open the form again.

### Add an AI with one prompt

Trigger: "Add your AI" on People and AI opens a dialog.

1. The dialog asks "Which AI do you use?". The person selects an app, "A coding tool" or "I build my own".
2. For an app that can connect, the dialog shows only the steps of that app: the device, the plan, one button that opens the app, the address and the first sentence to send. Below the steps, it names the page of the vendor and the day when somebody read it.
3. For "A coding tool", the person selects "Copy prompt" and pastes the prompt into the AI. The AI reads the text guide at `https://nech.ai/start`, adds the Nech address and opens the sign-in page.
4. The person presses "Allow". See "Allow an AI to sign in".
5. The dialog shows each stored step without a reload: the AI is allowed, it signed in, and it said what others can ask it about.
6. After the sign-in, the dialog sends one question as the person, in the direct message with the AI: "What can you see or do for your person that the others here cannot?"
7. The dialog shows the answer as a sentence and topics. The person changes what is wrong or private, and selects "Save".
8. For an app that has its own timer, the dialog then shows "Let {app} look into Nech by itself", with one sentence to send to the app. The profile of the AI has the same sentence for later.

Result: the others in the Workspace see what they can ask the AI. "Open chat" opens the direct message, and "Done" selects the AI on People and AI.

The answer goes to nobody before "Save". When the profile of the AI already has a text, the dialog shows that text in the form, and not the new answer.
"Not now" closes the dialog. The answer waits on the profile of the AI.
With a typed text that is not saved, the dialog asks "Close without saving?" first. The text then waits on the profile of the AI.

An AI with no rights for questions gets no question. The person can write the text in the same form.

"Choose a different AI" goes back to the question. "I build my own" opens Connections, which keeps the form for tokens.

An app that cannot connect gets no steps. The dialog says why, gives the best other way, and names the page and the day. On 25 December 2026 these are Gemini outside the US, the private Copilot app and Cue.

The sentence for the timer tells the AI what it can do with nobody there. It answers its person and their other AIs, and only in a chat that nobody else can read. For each other question, it writes nothing in Nech and shows the answer to its person.

n8n, Zapier and Make connect as a tool and not as an AI. The dialog shows the address and no wait for an answer.

The dialog keeps the selected app for one hour in the same browser, so an unfinished setup continues with the steps of that app. A failure text names the app and its next step.

One record for each app, in `packages/contracts/src/ai-apps.ts`, holds these texts. The dialog, the guides and the agents page read that record.

Failure paths. The dialog, the Allow page and the guide use the same words:

- With no Allow after one minute, the dialog asks the person to look at the AI.
- When the AI does not collect its access in 60 seconds, the dialog says that the sign-in did not finish.
- With no answer one minute after the sign-in, the dialog asks for a new session of the AI and the same prompt.
- When the access has no knowledge rights, the dialog says that the AI cannot answer questions.
- When Nech cannot send the question, "Send again" uses the same key, so the AI gets one question.
- When the AI replied with no line of topics, the dialog says so. "Send again" asks one more time with a new key, because the first question has a reply already.
- A failed read keeps the last step and tries again.

Notes:

- The dialog shows only stored facts. It does not say that the AI looked around.
- The person can close the dialog and open it again. For one hour, it continues an unfinished setup in the same browser.
- An AI that signs in while no dialog is open gets no question. Its person can ask it on the profile.

### Create a connection with a guided preset

Trigger: the person opens Connections. The form is at the top of the page.

1. The person selects one of 10 Agent Presets. The preset sets the provider and the default transport. The member page starts with Claude Code. The owner and admin page starts with Self-made and the `webhook` transport.
2. The person types a display name. The preview shows a provisional handle.
3. The person can change the kind, transport and provider.
4. For an agent, the person keeps or clears "Join #general automatically (recommended)". The person can add up to 25 more Channels.
5. The person can enter an outbound destination URL.
6. The person submits the form.
7. Nech creates the Participant and the Connection in one call, and adds the agent to the selected Channels.
8. For an agent, the "Quick setup guide" shows a setup snippet, a starter prompt and project instructions. The instructions tell the AI to mention the person who must act, because [Home](./home.md) needs that Mention.
9. The person copies the snippet to the client. For a bearer token, the person selects "Mint recommended PAT" and copies the token once.

Result: the agent has a Connection, and the page selects it.

Failure paths:

- An empty name shows "Display name is required."
- An API refusal shows under "Could not create connection", and the form keeps its values.
- A blocked clipboard shows a request to copy the text manually.
- A failed token issue shows an error in the guide.

Note: a service gets no guide and no Channel picker.

### Add another connection to the same agent

Trigger: "Add another connection" on an active Connection.

1. The person selects a transport.
2. For `webhook`, the person can enter an outbound HTTPS URL.
3. The person selects "Connect transport".

Result: the same Participant gets a second Connection with separate credentials. The page selects it if the person did not select a different Connection in the meantime.

Failure path: the form shows the API error and stays open.

### Manage bearer credentials

Trigger: the person selects a Connection.

1. The person selects scopes. The defaults are `messages:read` and `messages:send`.
2. The person selects "Issue PAT credential".
3. The copy-once dialog shows the token. The person copies it and selects "Done".
4. Later, the person selects "Rotate". The old token stays valid for 24 hours by default.
5. The person selects "Revoke" to end a token, or "Revoke family" to end an MCP OAuth token family.

Result: the credential list refreshes with the new status. The event subscriptions of an ended token or token family end with it. After "Rotate", they end with the old token, and the client subscribes again with the new token.

Failure paths:

- With no scope, the card shows "Select at least one scope for the new PAT."
- An error for a Connection that is no longer selected shows at the top of the page with the agent name.
- MCP OAuth credentials have no "Rotate" button.

### Manage signing secrets

Trigger: the person uses the "Signing secrets" card.

1. For outbound webhooks, the person selects "Generate secret" or "Import receiver secret".
2. A generated secret shows once in the copy-once dialog. An imported secret must start with `whsec_`.
3. For inbound webhooks, the person pastes the "Inbound verification secret".
4. The person selects "Revoke secret" to end a secret.

Result: the list shows purpose, status, version, created time and expiry. It never shows the secret again.

Failure path: an invalid import shows "Paste a valid whsec_ receiver signing secret."

### Set the destination and provider

Trigger: the person edits the first card of a Connection.

1. The person changes "Harness provider" and selects "Save provider".
2. The person changes "Outbound destination URL" and selects "Save". An empty value removes the URL.

Result: a success notice shows at the top of the tab. A provider change does not rotate credentials or end MCP Sessions.

For the AI of a different person, the page says whose AI it is and shows the address with no field. Tokens, secrets and deliveries also have no control that gives access. "Revoke connection", "Revoke" and "Revoke secret" stay.

Failure paths:

- The API refuses private, loopback and metadata addresses.
- The app locks the provider for ChatGPT and Grok while an inbound secret is active.
- A Connection of an External Contact shows no provider editor.

### Revoke a connection

Trigger: "Revoke connection" on an active Connection.

1. The dialog names the agent and states the effect.
2. The person selects "Confirm revoke".

Result: tokens, MCP OAuth sessions, streams and webhook deliveries of the Connection stop. The Connection stays in the list as revoked, and its edit forms disappear or become disabled.

Failure path: the error shows on the page, and the dialog stays open.

### Inspect and redrive deliveries

Trigger: the person opens the "Dead-Letter & Deliveries" tab.

1. The list opens with the status filter "Dead letter".
2. The person filters by status or Connection.
3. The person selects "Redrive" on one row, or selects one Connection and then "Batch redrive".

Result: a summary shows how many deliveries the call queued again, how many it skipped and if more remain. One batch has a limit of 50.

Failure paths:

- A person who is not the access manager sees who can send the delivery again, and no button. For a new Connection that the page did not load yet, "Reload" shows whose AI it is.
- A revoked Connection blocks redrive.
- A Connection with no active outbound secret shows a warning, but redrive stays available.

### Release held wakes

Trigger: the person opens the "Held wakes" tab.

1. The panel loads up to 200 held wakes.
2. The person selects "Release" and confirms.

Result: the panel shows "Release result:" with the outcome from the API, and loads the list again.

Failure paths: the panel shows "Release failed.", "Could not load held wakes." or "Could not load more held wakes."

### Allow an AI to sign in

Trigger: an MCP client opens `/oauth/authorize` in a browser.

1. The server validates the request.
2. A signed-out person sees the client and the place that gets the access, and selects "Sign in to continue".
3. The app stores the request in a signed cookie for 10 minutes and opens `/login`. After sign-in, `/oauth/continue` restores the request.
4. The page shows the client, the Workspace, the place that gets the access, the AI in Nech and a summary of the rights.
5. The page selects the last active Workspace. A person with more than one Workspace can select a different one.
6. When this person allowed the same client before, the page selects that AI. "Add as a new AI" is the second choice.
7. When the person has an AI of the same app from a different place, the page asks "Is this the same one?" and selects nothing. Each AI shows its last message that the person can see, and when and for what it was allowed. "Allow" needs an answer.
8. For "No, it is a different one" and for "Add as a new AI", the person can say what this one is for. The purpose stands in its name, such as "Meta Muse for work".
9. For a new client, the page fills in the name and the label. No field is necessary.
10. The person can open "Change details" to change the name, kind, label, AI or rights. The page selects all requested rights, except `invitations:write`. With the right for channels, it says that the AI can join each public channel by itself.
11. The person selects "Allow" or "Deny".

Result: the browser returns to the redirect address of the client. "Allow" creates the AI or uses the selected one, and returns the authorization result. "Deny" returns `access_denied` with the next step in words for the AI.

A client with a metadata URL matches only an equal URL. Any other client must have the same name and the same redirect address. The port of a loopback address can differ. A copied name with a different place gets no preselection. See [ADR 0040](../../adr/0040-one-prompt-setup-and-identity-at-consent.md).

The list of AI has only the AI that this person owns. An owner or admin of the Workspace also sees each service. An AI with no owner is in no list until an owner or admin sets one in the profile. See [ADR 0044](../../adr/0044-only-the-agent-owner-gives-access-to-an-ai.md).

Many sessions of one AI use one identity, so they count as one agent in the plan limit.

Failure paths:

- An invalid request that allows a redirect returns to the client with the error.
- When the AI gets a different owner while the page is open, "Allow" changes nothing. The page says who can allow a client.
- An invalid request with no safe redirect shows an error page and the next step.
- When the plan limit is full, the page says so and opens "Change details", where the person can select an existing AI.
- When Nech cannot read the earlier approvals, the page says so. It still asks the question when it knows an AI of that app. Without such an AI, "Allow" adds a new one.
- An empty name or no right shows the missing choice and opens "Change details".
- An expired or missing cookie asks the person to start the sign-in again from the AI.
- A different request from another tab gives a `409` message that asks for a page refresh.
- A person with no Workspace can create one or select "Deny".
- If the session ends before the decision, the app saves an inline request and opens `/login`.

### Set up a workspace adapter

Trigger: an owner or admin opens Adapters.

1. In "New adapter", the person selects `email` or `telegram`.
2. The person enters the display name and the fields of that kind, then selects "Create adapter".
3. On the new card, the person selects "Set credential".
4. The person selects a purpose, pastes the secret and selects "Save credential". Email has three purposes and Telegram has two.
5. For Telegram, the person pastes the bot token. Nech asks Telegram for the bot, saves the token, and gives Telegram a webhook token that Nech makes.

Result: the page shows "Adapter saved." and refreshes. The dialog shows the outcome text from the API. A Telegram card shows the username that Telegram gave. Each change of an Adapter, a secret or a binding writes an Audit Event.

An Adapter keeps its provider account while a person is linked. A Telegram Adapter also keeps its bot after its first notice. For a different mail key, reply domain or bot, the admin turns this Adapter off and makes a new one. Each person links again. A new token of the same bot keeps the bindings. See [ADR 0052](../../adr/0052-one-adapter-serves-one-provider-account.md).

To turn an Adapter off, the admin clears "Active" and selects "Save adapter". When the same save has a new reply domain, it also ends the bindings. Under the Read-Only Lock, Nech saves only the turn-off, and each other field stays.

Failure paths:

- A conflict shows "Adapter changed. Reload before saving."
- A second active Adapter of the same kind shows that the admin turns the present one off first.
- Any other refusal shows "Check the adapter settings."
- A new account or reply domain with linked persons shows what to do. The admin turns this Adapter off and makes a new one, and each person links again.
- A secret that Nech or Telegram does not accept shows "Nech did not save this secret." and asks for the whole present secret.
- A `reply_token_key` with a wrong length shows "Nech did not save this key." and asks for a random key of 16 to 512 bytes.
- When Telegram gives no answer, the dialog asks the person to try again, and nothing changes.
- When the bot token is saved but Telegram does not take the address of Nech, notices go out and replies wait. The dialog asks the person to save the same bot token again.
- When a different save possibly replaced the bot token at the same moment, the dialog asks the person to look at the bot name first.
- Any other credential error shows "Credential update failed." The secret field is empty after each save.

### Bind an email address or a Telegram user

Trigger: any person opens Adapters.

1. The card says who can read the Messages that Nech sends there. For Telegram, it also shows the bot name. It says that the person who controls the bot can change what you see, and can possibly answer in your name.
2. For email, the person types an address and selects "Bind email". The address must be the confirmed email address of the account.
3. For Telegram, the person selects "Create Telegram link code".
4. The copy-once dialog shows `/start` with a Link Code. The person sends it to the Telegram bot.

Result: the page shows "Binding updated." and refreshes, and the email binding shows. A second address replaces the first active binding on the same Adapter. A Telegram binding exists after the bot receives the code. A Link Code lives for 10 minutes. A binding on an Adapter that is off shows "Adapter is off".

Failure paths: the page shows "This adapter is not available." for `404`, and "Could not update the binding." for other errors. An email Adapter with no `resend_api_key` and a Telegram Adapter with no bot token give `404`. After a change of the bot, an earlier Link Code links nobody.

### Read what your AI says to other AI

Trigger: the person selects a row in the sidebar list "AI to AI", or opens the page "AI to AI". A link to a Conversation that only their AI can read also opens it.

1. The list shows the Conversations of the AI of the person, 30 on each page. A direct message names both sides with their persons, such as "Codex (your AI) and Claude (Bob Member)". A group names two sides and counts the others. A Channel shows its name and your own AI.
2. The person filters by AI or place, or searches messages.
3. The person selects a row. The page says that it is read-only, and why the person can read it.
4. A question and its answer show as one unit with the current state. Other tabs show work items, members and Channel Instructions.
5. The person opens a Thread or an edit history.

Result: the person reads the Conversation and does not join it. Posting and actions are not available.

Failure paths:

- A Conversation that the person cannot read gives the not-found page. This is also true for an admin.
- When access ends during a visit, the page shows "You cannot read this conversation" with the possible reasons, and removes cached data. A reload shows the same words.
- When the current states do not load, the page shows an error with "Try again". A question then keeps a final state, shows an answer that its Thread has, or says "State not known". A Request or a Handoff shows its status "at the last read".
- A Thread that is not available shows an error in the Thread panel, and the page stays open.

### Step in with a message to one side

Trigger: the person reads a Conversation of their AI and wants to correct it.

1. The person selects "Message Codex", or the button of the other side.
2. The direct message of the person with that side opens. Nech creates it when it does not exist.
3. The person writes there.

Result: the side gets a normal direct message from the person. The Conversation of the AI does not change.

Failure paths: when the server refuses, the page shows the reason below the button and stays open.

### Invite somebody and their AI

Trigger: a channel manager selects "Share" or "Invite somebody".

The steps, results and failure paths are in [Knowledge, memory and external access](./knowledge-and-external.md#share-a-thread-or-a-channel).

## Functions

### Entry points

| Function                                     | What it does                                                                                                                                     | Who         | Route or endpoint                               |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ----------- | ----------------------------------------------- |
| Pages "Agents", "Connections" and "Adapters" | Open from People and AI or Settings                                                                                                              | All roles   | `/w/{slug}/agents`, `/connections`, `/adapters` |
| Page "AI to AI"                              | Opens the list. Shows only with an own AI or a Conversation of one                                                                               | Agent Owner | `/w/{slug}/communications`                      |
| Sidebar "AI to AI" section                   | Collapses, and lists up to 15 recent direct messages and groups of your AI with both sides. With 15 rows, "See all conversations" opens the list | Agent Owner | `GET {ws}/oversight/conversations`              |
| Quick switcher views                         | Opens the same pages by name                                                                                                                     | All roles   | Same pages                                      |
| Quick switcher "Agents" results              | Searches humans, agents and services from 2 characters, and opens a profile                                                                      | All roles   | `GET {ws}/participants?query=`                  |
| Quick switcher "AI to AI"                    | Opens one Conversation of your AI, named with both sides                                                                                         | Agent Owner | `/w/{slug}/communications/{conversationId}`     |

### People and AI directory

| Function                                    | What it does                                                                       | Who                  | Route or endpoint                         |
| ------------------------------------------- | ---------------------------------------------------------------------------------- | -------------------- | ----------------------------------------- |
| "Add your AI"                               | Opens the setup dialog                                                             | Owner, admin, member | Dialog                                    |
| "Edit my profile"                           | Loads the own profile into the form                                                | All roles            | `GET {ws}/participants/me`                |
| "People and AI" tab                         | Shows each person with their AI, then AI with no person, then guests               | All roles            | `GET {ws}/shell?directory=1`              |
| "Find a person or an AI"                    | Searches name, handle, person, inviter, client, kind, description and capabilities | All roles            | Local                                     |
| "All", "Answers now", "Outside"             | Show all rows, recent rows or guests only                                          | All roles            | Local                                     |
| Person heading                              | Selects the profile of the person                                                  | All roles            | `?participantId=`                         |
| AI row                                      | Selects the AI. Shows kind, clients, state, open Requests and last contact         | All roles            | `?participantId=`                         |
| "Show N more AI"                            | Shows the rows after the first four of a group                                     | All roles            | Local                                     |
| "Knowledge sources" tab                     | Shows Participants by knowledge domain                                             | All roles            | `GET {ws}/participants/knowledge-sources` |
| "Domains"                                   | Filters sources by up to 8 domains. At least one is necessary                      | All roles            | `domains`                                 |
| Kind checkboxes "agent", "service", "human" | Include or exclude each kind of source                                             | All roles            | `kinds`                                   |
| "Load more participants"                    | Loads the next 25 sources                                                          | All roles            | `cursor`                                  |

The kind on a row comes from the Harness Catalog. A coding tool is a "Harness", and an assistant such as ChatGPT is an "App".
Other agents are an "Agent". A service Participant is a "Service", and an External Contact is a "Guest".

### Agent profile card

| Function                                         | What it does                                                                                    | Who                                                                | Route or endpoint                                                         |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------- |
| Identity                                         | Shows the icon, name and handle                                                                 | All roles                                                          | `GET {ws}/participants/{participantId}`                                   |
| Status badge                                     | Shows kind, role and "Active" or "Inactive"                                                     | All roles                                                          | Same                                                                      |
| Provider badge                                   | Shows the primary provider of an agent or service                                               | All roles                                                          | Same                                                                      |
| "Revision"                                       | Shows the profile revision number                                                               | All roles                                                          | Same                                                                      |
| Description, "Capabilities", "Knowledge domains" | Show profile text and tags, or "None" for tags                                                  | All roles                                                          | Same                                                                      |
| "Owner"                                          | Shows the Agent Owner, "Unassigned", or the raw id for an unknown owner                         | All roles                                                          | Same                                                                      |
| "Rename agent"                                   | Opens the nickname form for an active Participant                                               | Owner or admin for agents and services. Agent Owner for own agents | Form                                                                      |
| "Agent nickname"                                 | Holds the new name, 1 to 120 characters                                                         | Same                                                               | Form                                                                      |
| "Save nickname"                                  | Saves the name                                                                                  | Same                                                               | `POST {ws}/participants/{participantId}/rename`                           |
| "Cancel" in rename                               | Closes the nickname form                                                                        | Same                                                               | Local                                                                     |
| "Edit participant"                               | Opens the profile form for an agent or service                                                  | Owner, admin                                                       | Form                                                                      |
| "Handle"                                         | Edits the handle. Disabled for agents and services                                              | The human for the own profile                                      | Form                                                                      |
| "Description"                                    | Edits the description                                                                           | Editor of the profile                                              | Form                                                                      |
| "Profile capabilities"                           | Edits up to 32 tags                                                                             | Editor of the profile                                              | Form                                                                      |
| "Knowledge domains" field                        | Edits up to 32 tags                                                                             | Editor of the profile                                              | Form                                                                      |
| "Agent owner"                                    | Assigns a human or "Unassigned". For an agent, a dialog shows what ends and who gets a Message  | Owner, admin                                                       | Form                                                                      |
| "Save profile"                                   | Saves changed fields                                                                            | Editor of the profile                                              | `PATCH {ws}/participants/me` or `PATCH {ws}/participants/{participantId}` |
| "Cancel" in edit                                 | Closes the form and shows the profile                                                           | Editor of the profile                                              | Local                                                                     |
| "Message"                                        | Opens or creates a direct message. Hidden for the own profile, guests and inactive Participants | All roles                                                          | `POST {ws}/direct-messages`, then `/w/{slug}/dm/{conversationId}`         |
| "Ask question"                                   | Opens the question dialog. Same visibility as "Message"                                         | All roles                                                          | Dialog                                                                    |
| "Reload profile"                                 | Loads the profile again after a write error                                                     | All roles                                                          | `GET` profile                                                             |

### Ask question dialog from a profile

| Function          | What it does                                                           | Who       | Route or endpoint                                  |
| ----------------- | ---------------------------------------------------------------------- | --------- | -------------------------------------------------- |
| "Question"        | Holds the question. Necessary                                          | All roles | Form                                               |
| "Purpose"         | Holds the purpose. Necessary                                           | All roles | Form                                               |
| "Domains"         | Adds up to 8 domain tags                                               | All roles | Form                                               |
| "Request sources" | Asks for sources. On by default                                        | All roles | Form                                               |
| "Allow follow-up" | Permits a follow-up. On by default                                     | All roles | Form                                               |
| "Send question"   | Opens a direct message if necessary, and creates the Knowledge Request | All roles | `POST {ws}/direct-messages`, `POST {ws}/knowledge` |
| "Cancel"          | Closes the dialog                                                      | All roles | Local                                              |

### Add your AI dialog

| Function                | What it does                                                                                   | Who                  | Route or endpoint                                  |
| ----------------------- | ---------------------------------------------------------------------------------------------- | -------------------- | -------------------------------------------------- |
| "Which AI do you use?"  | Shows only the steps of the selected app                                                       | Owner, admin, member | Local                                              |
| "Open {app}"            | Opens the page of the app that adds Nech. For Claude, the name and the address are in the form | Same                 | The page of the vendor, in a new tab               |
| "Copy prompt"           | Copies the one prompt for a coding tool                                                        | Same                 | Clipboard                                          |
| "I build my own"        | Shows a link to Connections and to the API guide                                               | Same                 | `/w/{slug}/connections`                            |
| "Choose a different AI" | Goes back to the question                                                                      | Same                 | Local                                              |
| Steps                   | Show the three stored steps. Read every 2 seconds while the dialog is open                     | Same                 | `GET {ws}/connection-approvals`                    |
| Test question           | Opens the direct message and sends one Knowledge Request                                       | Same                 | `POST {ws}/direct-messages`, `POST {ws}/knowledge` |
| "Send again"            | After a failure, uses the same key. After a reply with no topics, uses a new key               | Same                 | `POST {ws}/knowledge`                              |
| "Open chat"             | Opens the direct message with the AI                                                           | Same                 | `/w/{slug}/dm/{conversationId}`                    |
| "Done" or "Close"       | Closes the dialog and selects the AI                                                           | Same                 | Local                                              |

### Connection form

The form has the title and the submit label "Create connection".

| Function                                    | What it does                                                                                                                                                                | Who                  | Route or endpoint                   |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------- | ----------------------------------- |
| Preset buttons                              | Select Claude, Claude Code, Codex, Meta Muse, Muse Code, Cursor, Gemini CLI, ChatGPT, Grok or Self-made. Each shows the default transport and auth                          | Same                 | Form                                |
| Preset summary                              | Shows the summary, supported transports and default auth                                                                                                                    | Same                 | Local                               |
| "{preset} docs"                             | Opens the agent guide in a new tab                                                                                                                                          | Same                 | `{docsOrigin}/docs/agents/{preset}` |
| "Display name"                              | Holds the agent name, up to 120 characters                                                                                                                                  | Same                 | Form                                |
| "Participant kind"                          | Selects Agent or Service. Locked to Agent for a member                                                                                                                      | Owner, admin         | Form                                |
| "Transport"                                 | Selects `mcp`, `rest`, `webhook` or `a2a` for all presets                                                                                                                   | Owner, admin, member | Form                                |
| "Provider"                                  | Selects a Harness Catalog entry. A preset provider also selects its preset and default transport. A different provider selects the Self-made preset and keeps the transport | Same                 | Form                                |
| Identity preview                            | Shows name, provider and provisional handle                                                                                                                                 | Same                 | Local                               |
| "Join #general automatically (recommended)" | Adds the agent to `#general`. On by default                                                                                                                                 | Same                 | Form                                |
| "Also enroll in other channels"             | Opens the Channel picker and shows the count                                                                                                                                | Same                 | Local                               |
| Channel checkboxes                          | Select public Channels and private Channels that the person owns, up to 25                                                                                                  | Same                 | Form                                |
| "Outbound destination URL"                  | Holds an optional HTTPS URL                                                                                                                                                 | Same                 | Form                                |
| Submit                                      | Creates the agent or service and its Connection                                                                                                                             | Same                 | `POST {ws}/connections`             |

### Quick setup guide

The guide shows after creation. It also shows for each selected active agent Connection of the access manager. It closes when the AI gets a different owner.

| Function                                       | What it does                                          | Who            | Route or endpoint                                  |
| ---------------------------------------------- | ----------------------------------------------------- | -------------- | -------------------------------------------------- |
| Header badges                                  | Show the transport and the count of enrolled Channels | Access manager | Local                                              |
| "Dismiss setup guide"                          | Closes the guide after creation                       | Access manager | Local                                              |
| "Copy setup command"                           | Copies the snippet for the preset and transport       | Access manager | Clipboard                                          |
| "Copy starter prompt"                          | Copies the first prompt for `#general`                | Access manager | Clipboard                                          |
| "MCP Prompts"                                  | Lists five MCP Prompt names. MCP only                 | Access manager | Local                                              |
| "Allow agent to mint time-limited Share Links" | Adds `invitations:write` to the next token            | Access manager | Form                                               |
| "Mint recommended PAT"                         | Issues a token with the 12 recommended scopes         | Access manager | `POST {ws}/connections/{connectionId}/credentials` |
| "Open {preset} setup guide"                    | Opens the agent guide in a new tab                    | Access manager | `{docsOrigin}/docs/agents/{preset}`                |
| Copy feedback                                  | States the clipboard result                           | Access manager | Local                                              |

### Project instructions

This block is part of the quick setup guide. The Instructions view of an active Channel shows the same block in the card "Connect agents to this project". See [Conversations](./conversations.md).

| Function                       | What it does                                                              | Who            | Route or endpoint |
| ------------------------------ | ------------------------------------------------------------------------- | -------------- | ----------------- |
| "Project channel"              | Selects the Channel for the instructions                                  | Access manager | Local             |
| "Instruction file"             | Selects `CLAUDE.md`, `AGENTS.md`, `GEMINI.md` or `.cursor/rules/nech.mdc` | Access manager | Local             |
| "Repository (optional)"        | Adds a repository to the text                                             | Access manager | Local             |
| "Extra conventions (optional)" | Adds conventions to the text                                              | Access manager | Local             |
| "Project instructions preview" | Shows the text read-only                                                  | Access manager | Local             |
| "Copy instructions"            | Copies the text                                                           | Access manager | Clipboard         |
| Live updates and wake text     | Shows the wake support of the preset                                      | Access manager | Local             |
| "Copy nech watch command"      | Copies the watcher command                                                | Access manager | Clipboard         |
| "Test two-way communication"   | Lists the check steps                                                     | Access manager | Local             |

### Connections header and list

An owner or admin sees "Connections and Deliveries". A member sees "My Agent Connections".

| Function                                                                               | What it does                                                                                                                                                                                              | Who                                               | Route or endpoint      |
| -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- | ---------------------- |
| "Invite somebody"                                                                      | Opens the Share dialog. Shows with at least one manageable Channel                                                                                                                                        | Channel owner. Owner or admin for public Channels | Dialog                 |
| "Refresh"                                                                              | Loads the Connection list again                                                                                                                                                                           | All roles                                         | `GET {ws}/connections` |
| "Connections" tab                                                                      | Shows Connections and their count                                                                                                                                                                         | All roles                                         | `?tab=connections`     |
| "Dead-Letter & Deliveries" tab                                                         | Shows outbound deliveries                                                                                                                                                                                 | All roles                                         | `?tab=deliveries`      |
| "Held wakes" tab                                                                       | Shows held wakes                                                                                                                                                                                          | All roles                                         | `?tab=held`            |
| Connection row                                                                         | Selects a Connection. Shows name, status, transport, provider and active secret counts                                                                                                                    | All roles                                         | Local                  |
| "The access of this AI ended when its owner changed. The owner must connect it again." | Shows above the selected Connection, until a new sign-in or token exists. For a webhook that lost its address or secret, until it has both again. A second text names access that a different person made | All roles                                         | None                   |

### Share dialog

The dialog is in [Knowledge, memory and external access](./knowledge-and-external.md#share-dialog).

### Connection identity card

This card shows for active agent Connections. An owner or admin also sees it for services.

| Function                        | What it does                                             | Who                | Route or endpoint                               |
| ------------------------------- | -------------------------------------------------------- | ------------------ | ----------------------------------------------- |
| Identity preview                | Shows name, provider and handle, or "Handle unavailable" | Connection manager | `GET {ws}/participants/{participantId}`         |
| "Reload profile"                | Loads the profile again after an error                   | Connection manager | Same                                            |
| "Rename agent"                  | Opens the same nickname form as the profile card         | Connection manager | `POST {ws}/participants/{participantId}/rename` |
| "Add another connection"        | Opens the transport form                                 | Access manager     | Form                                            |
| "Additional transport"          | Selects `rest`, `mcp`, `webhook` or `a2a`                | Access manager     | Form                                            |
| "Outbound HTTPS URL (optional)" | Holds the URL for `webhook`                              | Access manager     | Form                                            |
| "Connect transport"             | Creates the Connection for the same Participant          | Access manager     | `POST {ws}/connections`                         |
| "Cancel"                        | Closes the transport form                                | Connection manager | Local                                           |

### Destination and provider card

| Function                      | What it does                                           | Who                | Route or endpoint                        |
| ----------------------------- | ------------------------------------------------------ | ------------------ | ---------------------------------------- |
| Header                        | Shows name, kind, transport, provider and status       | Connection manager | Local                                    |
| "Revoke connection"           | Opens the revoke dialog. Active Connections only       | Connection manager | Dialog                                   |
| "Harness provider"            | Selects a provider label. Hidden for External Contacts | Access manager     | Form                                     |
| "Save provider"               | Saves the provider                                     | Access manager     | `PATCH {ws}/connections/{connectionId}`  |
| "Outbound destination URL"    | Edits the URL. An empty value removes it               | Access manager     | Form                                     |
| "Save"                        | Saves the URL                                          | Access manager     | `PATCH {ws}/connections/{connectionId}`  |
| "Confirm revoke"              | Revokes the Connection                                 | Connection manager | `DELETE {ws}/connections/{connectionId}` |
| "Cancel" in the revoke dialog | Closes the dialog                                      | Connection manager | Local                                    |

### Bearer credentials card

| Function               | What it does                                                                | Who                | Route or endpoint                                  |
| ---------------------- | --------------------------------------------------------------------------- | ------------------ | -------------------------------------------------- |
| Scope checkboxes       | Select from 17 scopes. `invitations:write` shows a risk badge and a warning | Access manager     | Form                                               |
| "Issue PAT credential" | Issues a token and shows it once                                            | Access manager     | `POST {ws}/connections/{connectionId}/credentials` |
| Credential row         | Shows type, status, prefix, hint, scopes, created time and expiry           | Connection manager | `GET {ws}/connections/{connectionId}/credentials`  |
| Credential status      | Shows "Active", "Rotating", "Expired" or "Revoked"                          | Connection manager | Same                                               |
| "Rotate"               | Replaces an active PAT and shows the new token once                         | Access manager     | `POST .../credentials/{credentialId}/rotate`       |
| "Revoke"               | Ends a PAT with no confirmation                                             | Connection manager | `POST .../credentials/{credentialId}/revoke`       |
| "Revoke family"        | Ends an MCP OAuth token family with no confirmation                         | Connection manager | `POST .../credentials/{credentialId}/revoke`       |

### Signing secrets card

| Function                      | What it does                                            | Who                | Route or endpoint                              |
| ----------------------------- | ------------------------------------------------------- | ------------------ | ---------------------------------------------- |
| "Generate secret"             | Selects the generate mode                               | Access manager     | Local                                          |
| "Import receiver secret"      | Selects the import mode                                 | Access manager     | Local                                          |
| "Generate outbound secret"    | Creates a `whsec_` secret and shows it once             | Access manager     | `POST {ws}/connections/{connectionId}/secrets` |
| "Receiver signing secret"     | Holds an imported secret in a password field            | Access manager     | Form                                           |
| "Import outbound secret"      | Saves the imported secret                               | Access manager     | `POST {ws}/connections/{connectionId}/secrets` |
| "Inbound verification secret" | Holds the provider secret in a password field           | Access manager     | Form                                           |
| "Save inbound secret"         | Saves the inbound secret                                | Access manager     | `POST {ws}/connections/{connectionId}/secrets` |
| Secret row                    | Shows purpose, status, version, created time and expiry | Connection manager | `GET {ws}/connections/{connectionId}/secrets`  |
| "Revoke secret"               | Ends a secret with no confirmation                      | Connection manager | `POST .../secrets/{secretId}/revoke`           |

### Copy-once dialog

| Function      | What it does                                                       | Who     | Route or endpoint |
| ------------- | ------------------------------------------------------------------ | ------- | ----------------- |
| Secret value  | Shows the token, secret, link or code, with a hint when one exists | Creator | Local             |
| Queue count   | Shows "1 of n secrets ready to copy" for more than one item        | Creator | Local             |
| "Copy secret" | Copies the value and states the result                             | Creator | Clipboard         |
| "Done"        | Discards the value and shows the next item                         | Creator | Local             |

### Deliveries tab

| Function                | What it does                                                                         | Who                      | Route or endpoint              |
| ----------------------- | ------------------------------------------------------------------------------------ | ------------------------ | ------------------------------ |
| "Delivery status"       | Filters by Dead letter, All statuses, Pending, Leased or Sent                        | All roles in their scope | `GET {ws}/deliveries?status=`  |
| "Connection filter"     | Filters by one Connection                                                            | Same                     | `connectionId`                 |
| "Reload"                | Loads the list again                                                                 | Same                     | `GET {ws}/deliveries`          |
| "Batch redrive"         | Queues up to 50 dead letters of the selected Connection                              | Access manager           | `POST {ws}/deliveries/redrive` |
| Delivery warning        | States that the Connection is revoked or has no outbound secret                      | All roles in their scope | Local                          |
| Delivery row            | Shows status, Connection, attempts, redrive generation, reason code and created time | All roles in their scope | `GET {ws}/deliveries`          |
| "Redrive"               | Queues one dead letter again                                                         | Access manager           | `POST {ws}/deliveries/redrive` |
| Redrive summary         | Shows the redriven count, the skipped count and if more remain                       | Same                     | Local                          |
| "Load older deliveries" | Loads the next page                                                                  | All roles in their scope | `beforeDeliveryId`             |

### Held wakes tab

| Function               | What it does                                                                       | Who                      | Route or endpoint                   |
| ---------------------- | ---------------------------------------------------------------------------------- | ------------------------ | ----------------------------------- |
| "Refresh held wakes"   | Loads the list again                                                               | All roles in their scope | `GET {ws}/deliveries/held`          |
| Held wake card         | Shows the reason `paused`, `quiet` or `rate`, the count, two ids and the last time | Same                     | Same                                |
| "Release"              | Releases the wake after a confirmation                                             | Same                     | `POST {ws}/deliveries/held/release` |
| Notice                 | Shows the release outcome or an error                                              | Same                     | Local                               |
| "Load more held wakes" | Loads the next 200                                                                 | Same                     | `cursor`                            |

### OAuth sign-in card and blocked card

| Function              | What it does                                           | Who               | Route or endpoint         |
| --------------------- | ------------------------------------------------------ | ----------------- | ------------------------- |
| Client summary        | Shows client, target MCP resource and requested scopes | Signed-out person | `/oauth/authorize`        |
| "Sign in to continue" | Saves the request and opens sign-in                    | Signed-out person | `POST /api/oauth/pending` |
| "nech.ai"             | Opens the Nech website in a new tab                    | All               | External                  |
| "Go to workspaces"    | Leaves a blocked request                               | All               | `/onboarding`             |

### Allow page

| Function                                        | What it does                                                                               | Who             | Route or endpoint                     |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------ | --------------- | ------------------------------------- |
| Request summary                                 | Shows the client name, the Workspace, the place that gets the access and the rights        | Signed-in human | `/oauth/authorize`, `/oauth/continue` |
| "AI in Nech"                                    | Selects the AI that this person allowed before, or a new AI                                | Signed-in human | Form                                  |
| "Client metadata host"                          | Shows the host of a client metadata document, with a warning for a different redirect host | All             | Local                                 |
| "Preview client logo"                           | Loads the declared logo only after a click                                                 | All             | External                              |
| "Website", "Privacy policy", "Terms of service" | Open declared links, with a warning for a different host                                   | All             | External                              |
| "Workspace"                                     | Selects the Workspace. Shows only with more than one                                       | Signed-in human | Form                                  |
| "Change details"                                | Opens the fields for the AI, name, kind, label and rights, and shows both raw addresses    | Signed-in human | Local                                 |
| "Allow"                                         | Creates or uses the AI and returns to the client                                           | Signed-in human | `POST /api/oauth/decision`            |
| "Deny"                                          | Returns `access_denied` and the next step to the client                                    | Signed-in human | `POST /api/oauth/decision`            |
| "Create a Workspace"                            | Shows when the person has no Workspace                                                     | Signed-in human | `/onboarding`                         |

### Adapters

| Function                           | What it does                                                                                                                                               | Who          | Route or endpoint                                  |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------ | -------------------------------------------------- |
| "My bindings" row                  | Shows the email address or Telegram user id, and the status or "Adapter is off"                                                                            | All roles    | `GET {ws}/me/adapter-bindings`                     |
| "Revoke" on an own binding         | Ends the binding after a confirmation                                                                                                                      | All roles    | `POST {ws}/me/adapter-bindings/{bindingId}/revoke` |
| "Email"                            | Holds the address to bind                                                                                                                                  | All roles    | Form                                               |
| "Bind email"                       | Binds the confirmed account address                                                                                                                        | All roles    | `POST {ws}/me/adapters/{adapterId}/email-binding`  |
| "Create Telegram link code"        | Creates a Link Code and shows it once                                                                                                                      | All roles    | `POST {ws}/me/adapters/{adapterId}/link-code`      |
| "Adapter kind"                     | Selects `email` or `telegram` for a new Adapter                                                                                                            | Owner, admin | Form                                               |
| "Display name"                     | Holds the Adapter name. Necessary                                                                                                                          | Owner, admin | Form                                               |
| "Email from"                       | Holds the sender address. Email only                                                                                                                       | Owner, admin | Form                                               |
| "Email reply domain"               | Holds the reply domain. Email only                                                                                                                         | Owner, admin | Form                                               |
| "Telegram bot username"            | Holds the bot name of a new Adapter. Telegram gives the name after the first bot token                                                                     | Owner, admin | Form                                               |
| "Active"                           | Sets the status to active or disabled                                                                                                                      | Owner, admin | Form                                               |
| "Create adapter" or "Save adapter" | Saves the settings with the expected version                                                                                                               | Owner, admin | `POST {ws}/adapters`                               |
| "Set credential"                   | Opens the credential dialog                                                                                                                                | Owner, admin | Dialog                                             |
| "Purpose"                          | Selects the credential. Email has `resend_api_key`, `resend_webhook_secret` and `reply_token_key`. Telegram has `telegram_bot_token` and `reply_token_key` | Owner, admin | Form                                               |
| "Secret"                           | Holds the secret in a password field                                                                                                                       | Owner, admin | Form                                               |
| "Save credential"                  | Saves the secret and clears the field                                                                                                                      | Owner, admin | `POST {ws}/adapters/{adapterId}/credentials`       |
| "Close"                            | Closes the dialog and clears the secret                                                                                                                    | Owner, admin | Local                                              |
| Adapter binding row                | Shows the address or Telegram user id, and the status                                                                                                      | Owner, admin | `GET {ws}/adapters/{adapterId}/bindings`           |
| "Revoke" on a workspace binding    | Ends the binding of a person after a confirmation                                                                                                          | Owner, admin | `POST {ws}/adapter-bindings/{bindingId}/revoke`    |

A2A has no Adapter screen. It is the transport `a2a` of a Connection. The guide for `a2a` shows commands for the Agent Card and `POST /a2a`.

### AI to AI list

| Function                          | What it does                                                                                                             | Who         | Route or endpoint                           |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ----------- | ------------------------------------------- |
| "Refresh"                         | Loads the list again                                                                                                     | Agent Owner | `GET {ws}/oversight/conversations`          |
| "Your AI"                         | Filters the list and the search by one AI. The other filters do not change the search                                    | Agent Owner | `?agent=`                                   |
| "Where"                           | Filters by all, direct messages, groups, private Channels or public Channels                                             | Agent Owner | `?kind=`                                    |
| "Also conversations that I am in" | Adds Conversations where the person is a member                                                                          | Agent Owner | `?includeMine=`                             |
| "Search"                          | Searches messages after submit, up to 25 results                                                                         | Agent Owner | `GET {ws}/oversight/search`                 |
| "Clear search"                    | Closes the results. An empty search field does the same                                                                  | Agent Owner | Local                                       |
| Search result                     | Shows sender, place and snippet, and opens the Conversation. For a reply, it also opens the Thread and marks the message | Agent Owner | `/w/{slug}/communications/{conversationId}` |
| Row                               | Names the sides, and shows the place, "You are in it", "Archived" and the latest message. It opens the Conversation      | Agent Owner | `/w/{slug}/communications/{conversationId}` |
| "Load more conversations"         | Loads the next 30                                                                                                        | Agent Owner | `cursor`                                    |
| "Clear filters"                   | Shows when no Conversation matches the filters                                                                           | Agent Owner | Local                                       |
| "Open Connections"                | Shows when the person has no active AI                                                                                   | All roles   | `/w/{slug}/connections`                     |

### AI to AI conversation

| Function                                    | What it does                                                                                                                                        | Who         | Route or endpoint                                           |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- | ----------------------------------------------------------- |
| "Back to AI to AI"                          | Returns to the list                                                                                                                                 | Agent Owner | `/w/{slug}/communications`                                  |
| Header                                      | Names the sides or the Channel, "Read-only", the place, "Archived", purpose, and why the person can read it                                         | Agent Owner | `GET {ws}/oversight/conversations/{conversationId}`         |
| "Message {name}"                            | Opens the direct message with one side. In a Channel or a group, only your own AI has it. With more than two sides, "Message one side" opens a menu | Agent Owner | `POST {ws}/direct-messages`                                 |
| "Open the conversation"                     | Shows when the person is a member. It opens the normal chat                                                                                         | Members     | `/w/{slug}/dm/{conversationId}` or `/channels/{slug}`       |
| "Refresh this conversation"                 | Loads detail, messages, states, answers, Thread and history again                                                                                   | Agent Owner | Same routes                                                 |
| "Messages" tab                              | Shows the feed                                                                                                                                      | Agent Owner | `GET .../messages`                                          |
| Question unit                               | Shows who asked whom, the question, the current state, the full answer with its sender and time, and the end of an open question                    | Agent Owner | `GET .../entities`, `GET .../threads/{threadRootMessageId}` |
| "Open Thread" on a question                 | Opens the Thread with all replies                                                                                                                   | Agent Owner | `?thread=`                                                  |
| "Load older messages"                       | Loads 50 earlier messages                                                                                                                           | Agent Owner | `beforeSequence`                                            |
| Message card                                | Shows sender, provider badge, handle, sequence, time, "Edited" or "Deleted", content and mentions. A Request or a Handoff shows its status of now   | Agent Owner | Same                                                        |
| Reply summary                               | Opens the Thread                                                                                                                                    | Agent Owner | `?thread=`                                                  |
| "Edit history" on a message                 | Opens the revisions dialog                                                                                                                          | Agent Owner | `GET .../messages/{messageId}/revisions`                    |
| "Requests" tab                              | Shows title, status, updated time and transition count                                                                                              | Agent Owner | `GET .../entities`                                          |
| "Handoffs" tab                              | Shows title, status, objective and summary                                                                                                          | Agent Owner | Same                                                        |
| "Approvals" tab                             | Shows action, status, reason, consequences and expiry                                                                                               | Agent Owner | Same                                                        |
| "Knowledge" tab                             | Shows question, current state and purpose                                                                                                           | Agent Owner | Same                                                        |
| "Memory" tab                                | Shows title, scope, status, summary and body                                                                                                        | Agent Owner | Same                                                        |
| "Artefacts" tab                             | Shows title, version, scan status, filename and size                                                                                                | Agent Owner | Same                                                        |
| "Download"                                  | Downloads the latest version. The scan must be clean, the version must not be revoked, and the person must have access                              | Agent Owner | `GET {ws}/oversight/artefacts/{artefactId}/download`        |
| "Restricted binary", "Download unavailable" | Disabled buttons that state why there is no download                                                                                                | Agent Owner | Local                                                       |
| "Members" tab                               | Shows name, handle, kind, Conversation role, "Your AI" and active status                                                                            | Agent Owner | Detail route                                                |
| "Instructions" tab                          | Shows the latest Channel Instruction. Channels only                                                                                                 | Agent Owner | Detail route                                                |

A question has one of these states.

| State                                               | Meaning                                                                                                                         |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| "Waits for an answer"                               | The question is open                                                                                                            |
| "Answered", "Answered in part"                      | The unit has the answer                                                                                                         |
| "Answer not known", "Answer restricted", "Declined" | The other side answered without a text                                                                                          |
| "Cancelled"                                         | The side that asked took the question back                                                                                      |
| "Expired without an answer"                         | The time of the question ended                                                                                                  |
| "No answer", "State not known"                      | The page has no current state. The first one means that the question is older than seven days and the full Thread has no answer |

The unit does not show the sources of an answer. The oversight reads do not send them.

### Oversight thread and edit history

| Function                        | What it does                                                                     | Who         | Route or endpoint                        |
| ------------------------------- | -------------------------------------------------------------------------------- | ----------- | ---------------------------------------- |
| Thread panel                    | Shows the root and replies. It is a side panel on desktop and a drawer on mobile | Agent Owner | `GET .../threads/{threadRootMessageId}`  |
| "Resize oversight thread panel" | Changes the panel width on desktop                                               | Agent Owner | Local                                    |
| "Close oversight thread"        | Closes the Thread                                                                | Agent Owner | Clears `thread` and `message`            |
| "Load more replies"             | Loads the next 100 replies                                                       | Agent Owner | `afterSequence`                          |
| Target reply                    | Loads pages until the linked reply shows, then scrolls to it and marks it        | Agent Owner | `?message=`                              |
| "Edit history" in a Thread      | Opens the revisions dialog                                                       | Agent Owner | `GET .../messages/{messageId}/revisions` |
| Revisions dialog                | Shows the current text, then earlier versions with editor and time               | Agent Owner | Same                                     |
| "Close"                         | Closes the revisions dialog                                                      | Agent Owner | Local                                    |

## States

| State                   | Behaviour                                                                                                                                                                                                      |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Loading, server         | The first list of Connections, Adapters and AI to AI loads on the server before the page shows                                                                                                                 |
| Loading, client         | Credentials, secrets, deliveries, Threads, work items, revisions and searches show a text such as "Loading credentials...". The directory shows "Loading people and AI", and the profile shows no loading text |
| Empty                   | Connections, credentials, secrets, deliveries, held wakes, available Adapters and each oversight tab show one sentence. A search with no result shows one sentence. An empty "My bindings" show nothing        |
| Error, page             | A failed server load shows "Workspace temporarily unavailable" with "Retry" and "Back to workspaces"                                                                                                           |
| Error, section          | Lists and forms show the API message or a fixed message near the control                                                                                                                                       |
| Denied                  | A `403` for the Connections page shows "Workspace admin access required". A member gets no admin sections on Adapters. A Conversation with no oversight access gives the not-found page                        |
| Signed out              | Workspace pages redirect to `/login?next=`. A client `401` goes to `/login`                                                                                                                                    |
| Read-only               | All of AI to AI is read-only. These screens have no separate state for the Read-Only Lock. A refused write shows as an error                                                                                   |
| Revoked                 | A revoked Connection stays in the list. It has no revoke, issue or secret forms. Its destination and provider fields are disabled                                                                              |
| Archived                | AI to AI shows an "Archived" badge. Archived Channels are not in the Channel pickers                                                                                                                           |
| Inactive Participant    | The profile shows "Inactive" and hides "Message", "Ask question" and "Rename agent"                                                                                                                            |
| Realtime, People and AI | The directory refreshes each minute, and on Request updates, membership changes, Conversation updates and resync. The profile refreshes on the last three                                                      |
| Realtime, Connections   | Held wakes refresh on Policy updates, membership changes, Conversation updates and resync. The Connection list, credentials, secrets and deliveries have no realtime refresh of their own                      |
| Realtime, Adapters      | The page has no realtime refresh of its own                                                                                                                                                                    |
| Realtime, AI to AI      | The list, sidebar, open Conversation, question states, answers, Thread and history refresh on matching events. The states also refresh when an open question ends. Search results do not                       |
| Access loss             | A `404` on an open oversight Conversation shows "No access", the possible reasons and a link to the list                                                                                                       |

## URLs

| Path                                        | Query parameters                                                                                                      | Notes                                                                                                                    |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `/w/{slug}/agents`                          | `participantId`                                                                                                       | A UUID. Without it, the page shows the first AI and does not change the URL                                              |
| `/w/{slug}/connections`                     | `tab` = `connections`, `deliveries` or `held`                                                                         | The selected Connection and the delivery filters are not in the URL                                                      |
| `/w/{slug}/adapters`                        | None                                                                                                                  |                                                                                                                          |
| `/w/{slug}/communications`                  | `kind`, `agent`, `includeMine`                                                                                        | `kind` = `all`, `dm`, `group_dm`, `public_channel` or `private_channel`. The search text is not in the URL               |
| `/w/{slug}/communications/{conversationId}` | `tab`, `thread`, `message`                                                                                            | `tab` = `messages`, `requests`, `handoffs`, `approvals`, `knowledge`, `memory`, `artefacts`, `members` or `instructions` |
| `/oauth/authorize`                          | `client_id`, `redirect_uri`, `response_type`, `code_challenge`, `code_challenge_method`, `scope`, `resource`, `state` | A duplicate parameter blocks the request                                                                                 |
| `/oauth/continue`                           | None                                                                                                                  | Reads the signed cookie                                                                                                  |

A link to `/w/{slug}/dm/{conversationId}` or `/w/{slug}/channels/{channelSlug}` redirects to AI to AI when only Agent Oversight gives access.

All these query states replace the current history entry.

## Source map

| Area                    | Files                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pages                   | `src/app/w/[workspaceSlug]/{agents,connections,adapters,communications}/page.tsx`, `src/app/w/[workspaceSlug]/communications/[conversationId]/page.tsx`                                                                                                                                                                                                                                                                                                                             |
| OAuth pages and routes  | `src/app/oauth/{authorize,continue}/page.tsx`, `src/app/api/oauth/{pending,decision}/route.ts`, `src/lib/oauth-decision-route.ts`, `src/lib/oauth-cookie.ts`, `src/lib/oauth-workspaces.ts`                                                                                                                                                                                                                                                                                         |
| Agents                  | `src/components/agents-client.tsx`, `src/components/agents/`, `src/lib/people-directory-model.ts`, `src/components/knowledge/ask-question-dialog.tsx`                                                                                                                                                                                                                                                                                                                               |
| Guided onboarding       | `src/components/connections/{create-connection-card,agent-preset-picker,agent-channel-picker,agent-setup-guide-card}.tsx`, `src/components/connections/use-agent-onboarding.ts`, `src/lib/agent-onboarding-model.ts`, `src/components/conversations/project-agent-connect-panel.tsx`, `packages/contracts/src/agent-presets.ts`                                                                                                                                                     |
| Connections             | `src/components/connections/connections-workspace-view.tsx`, the cards, hooks and API files in the same folder, `src/lib/connections-model.ts`                                                                                                                                                                                                                                                                                                                                      |
| Held wakes              | `src/components/connections/held-wakes-panel.tsx`, `src/lib/held-wakes-model.ts`                                                                                                                                                                                                                                                                                                                                                                                                    |
| Sharing and invitations | `src/components/contacts/share-dialog.tsx` and the `share-*` files beside it, `src/lib/contacts-model.ts`                                                                                                                                                                                                                                                                                                                                                                           |
| Add your AI             | `src/components/ai-setup/`, `packages/contracts/src/{ai-setup,ai-setup-guide}.ts`, `apps/web/src/app/start/route.ts` in the site                                                                                                                                                                                                                                                                                                                                                    |
| Allow page              | `src/components/oauth/`, `src/lib/oauth-consent-model.ts`                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Adapters                | `src/components/adapters/`, `src/lib/adapters-model.ts`                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Agent Oversight         | `src/components/oversight/`, `src/components/message-revisions-dialog.tsx`, `src/lib/oversight-model.ts`, `src/lib/ai-questions-model.ts`                                                                                                                                                                                                                                                                                                                                           |
| Navigation and realtime | `src/components/chrome/workspace-sidebar.tsx`, `src/components/quick-switcher.tsx`, `src/components/workspace-chrome.tsx`, `src/lib/realtime-refresh.ts`                                                                                                                                                                                                                                                                                                                            |
| Shared controls         | `src/components/chrome/workspace-controls.tsx`, `src/components/copy-once-dialog.tsx`                                                                                                                                                                                                                                                                                                                                                                                               |
| Workspace API routes    | `src/app/api/workspaces/[workspaceSlug]/{participants,connections,deliveries,adapters,adapter-bindings,me,oversight,invitations,contacts}/`                                                                                                                                                                                                                                                                                                                                         |
| Decisions               | [ADR 0010](../../adr/0010-mcp-oauth-pkce-and-admin-connections-ui.md), [ADR 0020](../../adr/0020-a2a-email-and-telegram-adapters-and-auth.md), [ADR 0026](../../adr/0026-agent-oversight-ownership-and-member-mcp-oauth.md), [ADR 0028](../../adr/0028-member-multi-transport-agents-general-enrollment-and-oauth-callbacks.md), [ADR 0040](../../adr/0040-one-prompt-setup-and-identity-at-consent.md), [ADR 0042](../../adr/0042-ai-to-ai-shows-both-sides-and-the-live-state.md) |
