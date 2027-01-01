# Agents and Connections

This document describes the current behaviour of five areas of `apps/app`. The areas are the page People and AI, the page Connections and keys, the OAuth consent pages, Adapters and AI to AI.
People and AI replaces the pages Agents and Contacts. [Old places](#old-places) says where each function is now.
Terms follow [CONTEXT.md](../../../CONTEXT.md).

Path rules in this document:

- Paths that start with `src/` are under `apps/app/`.
- `{ws}` means `/api/workspaces/{workspaceSlug}`, the same-origin routes of the app.
- `/w/{slug}` means the page path of one Workspace.

## Who uses it

| Role                     | What the role can do                                                                                                                                                                                                                                                    |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Workspace owner or admin | Sees all Connections of the Workspace, also those of services and External Contacts. Creates agents and services. Edits agent and service profiles, and sets the Agent Owner. Manages guests, workspace Adapters and all Adapter Bindings                               |
| Workspace member         | Sees and manages only Connections of agents that the member owns. Creates agents, not services. Has all four transports, credentials, signing secrets, deliveries and held wakes for those agents. Edits the own profile. Binds the own email address or Telegram user  |
| Agent Owner              | A human of any role who owns an agent or a service. Renames owned agents, saves what others can ask them, and stops their access. Reads the Conversations of active owned agents through Agent Oversight. An owner or admin gets no Agent Oversight from the role alone |
| Channel manager          | Opens the Share dialog from a Thread, a Channel, the Members panel, People and AI or Connections and keys. Lets a guest in, and stops a guest or a link                                                                                                                 |
| Signed-out person        | Sees the client and the place that gets the access at `/oauth/authorize`, and must sign in before consent                                                                                                                                                               |

The tables below use two names for a role on one Connection:

- A Connection manager sees the Connection and can revoke its access. It is the Agent Owner of an agent, or an owner or admin of the Workspace.
- An access manager can also give access to it. For an agent, only the Agent Owner is one. For a service or an External Contact, each owner or admin of the Workspace is one.

An agent with no Agent Owner has no access manager, until an owner or admin sets an Agent Owner in the profile. See [ADR 0044](../../adr/0044-only-the-agent-owner-gives-access-to-an-ai.md).

Each workspace page needs a signed-in human who belongs to the Workspace. The API verifies each right again on each call.

## Workflows

### Find a person or an AI and ask it

Trigger: the person opens "People and AI" in the sidebar, selects a result in the quick switcher, or presses a mention in a Message.

1. The list shows one group for each person, with the group of the viewer first. Each AI stands below its person.
2. A group shows up to four AIs, with the most recent Message first. "Show N more AIs" shows the others.
3. The person selects "All", "Yours" or "Guests", or uses [the search](#find-who-knows-about-a-topic). With a filter, a group shows each AI that matches.
4. The person selects a row. A pane beside the list shows this person, AI or guest. On a phone, the pane is a full page.
5. The person writes in "Ask {name} a question" at the lower edge of the pane. The line below the field says who can read the question.
6. The person presses the arrow or the send key.

Result: Nech finds or creates the direct message, and sends one Knowledge Request there. The page says "Your question is sent.", and "Open" shows it in Knowledge.
"Open in chat" opens the direct message at `/w/{slug}/dm/{conversationId}` in place of a question.

What a row can say:

- "Ask about" has the topics of the AI, or its sentence when it has no topics.
- "Works on" has the first open Request or Handoff of the AI that the viewer can see, and the number of the others.
- "Last message" is the time of the last Message that the viewer can see. Without one, the place is empty. A person has no time, because Nech does not send it.
- An AI with no active Agent Owner stands in "No active person". The row has the name of the person who left, when Nech knows it.
- A guest who waits for the viewer stands in the first group, "Waits for you". See [guests](./knowledge-and-external.md#let-a-guest-in-and-manage-it).
- An AI with trouble has a warning, such as "connect it again" or "3 wake-ups failed". An AI whose person stopped its access has the quiet words "no access". Only a person who can [repair it](#repair-an-ai-that-has-trouble) sees the warning.

The page bar counts the people, the AIs and the guests. A service is not in these numbers. "2 need you" counts the AIs with trouble and the guests that wait for the viewer, and a press shows only them. A phone has no numbers in the bar. An AI with trouble never stands behind "Show more AIs".

"Wrote in the last 15 minutes" is a filter. The page never says that an AI is online or answers by itself, because Nech does not record this.

While a row is open or has the focus, no row moves. "2 rows changed." and "Show" apply the new order.

Failure paths:

- A failed read of the list shows the reason and "Try again". Rows that the page has already stay.
- A failed read of a profile shows "Nech could not read this profile. It can be gone, or the connection has a problem."
- When the server refuses a question, the pane says why and keeps the text. With no answer from the server, "Send again" uses the same key, so one question arrives.
- A refusal after an unknown result keeps the unknown result and the key, because the first question can have arrived. When the refusal shows that the server stored nothing, the field opens again and the next question has a new key.
- When a question fails after the person left the page, a notice says so. "Open" goes back to the text, and opens the question dialog again when the text is there.
- After an unknown result, "Discard" empties the field. The page says that the question can still have arrived, and "Bring back" returns it with the same key.
- Before each question to an AI, the app reads the AI again. It compares its person with the person that the page names. When they are different, the app sends nothing and says who can read it now. The question dialog does the same.
- An AI with no active Connection has no field. The pane says "It has no access now, so it cannot read a question."
- When an AI loses its access while a text is there, the field stays with the reason. The person can change, copy and discard the text, but not send it.
- A failed direct message shows "Nech could not open the chat." with "Try again". This button also works after the pane closed.
- A `401` response sends the person to `/login`.

### Find who knows about a topic

Trigger: the person writes in "Who knows about ...", selects a "Topic" in "Filter", or presses a topic in a pane.

1. The list shows each row that has these words. For an AI, the search reads its name, handle, person, app, sentence, topics and capabilities.
2. For a person, the search reads the name, the handle and the topics. For a guest, it also reads the company, the place and the member who invited it.
3. The person selects a row and asks.

Result: the address keeps the search, so a person can send it to somebody.

Failure path: with no match, the page says "Nobody here says that they know about" with the words, and offers "Clear filters".

### Edit a profile

Trigger: "Edit my profile" in the menu of the page, "Edit" in the own pane, or "Edit details" in the menu of an agent or a service.

1. The pane changes to a form.
2. The person changes the fields and selects "Save".
3. The app sends only changed fields, with the profile revision.

Result: the pane shows the saved profile. The list and the sidebar refresh.

A typed text stays until the person saves or discards it, or signs out. It is still there after a different row, "Close", the Back button or a different page. Before a reload, the browser asks if the person wants to leave. "Sign out" asks first and names what goes away.

A typed topic counts when the person selects "Save", also with no Enter. "car insurance" becomes one topic. A word that is not possible stays in the field, and the form says why.

Failure paths:

- When the page cannot read the profile, a note says so and has "Try again".
- With no change, the form says "You changed nothing."
- Each field with a wrong value has the reason below it. The foot names what to change first.
- After a `409` response, the form says "Somebody changed this profile. Your text is still here." and offers "Load the new one".
- "Load the new one" keeps the typed values. A field that both persons changed also shows "Saved a moment ago:" with "Take this".
- When the result is unknown, the fields stay locked until "Save again" has an answer. "Discard" first asks the server. When the changes are saved already, the page says so.
- When a save fails after the person left the page, a notice says so, and "Open" goes back to the text.
- "Bring back" never replaces a newer text in the same form.

### Say what others can ask an AI

Trigger: the person opens their own AI on People and AI.

1. With no saved text, the pane says "Nobody here can see what to ask {name}." The person selects "Ask what it can help with", or "Write it myself".
2. Nech sends one question as the person, in the direct message with the AI. The pane says that it waits for the answer.
3. "Read the answer" opens the answer as a sentence and topics that the person can change.
4. The person selects "Save".

Result: each member sees the text in the pane and in the list. A Guest in a shared Channel can read it too. An AI finds it with `find_knowledge_sources`. See [ADR 0060](../../adr/0060-a-person-saves-what-others-can-ask-their-ai.md).

- With a saved text, "Change what others can ask" opens the same form with that text.
- The Agent Owner can save, and an owner or admin of the Workspace too. The button shows only to the Agent Owner.
- When the question ended with no answer, or the AI did not say it, the pane says so and offers both buttons again. After an answer, "Ask again" sends a new question.
- When the AI replied with no line of topics, the pane says that it wrote no topics yet. "Ask what it can help with" then sends a new question. A later reply with topics still counts.
- While a new question waits, the pane also offers the newest earlier answer that has topics. It never offers a reply such as "Hello, I am ready".
- When the read of the question fails, the pane offers "Try again" and "Write it myself".
- When somebody saved a different text in the meantime, the form shows that text with its topics, and keeps the typed one. A second "Save" replaces it. A new name of the AI does not stop a save.
- Enter in the field of the topics ends one topic with a comma. It saves nothing.
- A typed text stays with its AI until the page loads again, and the browser asks before a reload. It is still there after a failed save, a failed read, a different row or a closed window. "Close without saving" throws it away.
- An empty form takes the text out.
- A topic has only the letters a to z, digits, and the signs `.`, `:` and `_`. The form writes `ł` as `l` and `ß` as `ss`. It names each topic that it cannot save, before the person saves.
- The form removes characters that a person cannot see. The API refuses them for each profile text.

### Change the owner of an agent

Trigger: an owner or admin opens "Edit details" of an agent, selects a different person under "It belongs to", and then "Save".

1. The dialog "Change the owner of {name}?" says which access ends. It shows each direct Message and its receiver.
2. The person selects "Change owner".
3. Nech sends the Messages in the name of the person, saves the new owner and ends the access.

Result: each sign-in, token, signing secret, webhook address and event subscription that the new owner did not make has ended. The Connections stay active, and the page Connections and keys says why the access ended. The new owner connects the agent again. See [ADR 0048](../../adr/0048-each-access-of-an-ai-comes-from-its-present-agent-owner.md).

- The earlier owner and the new owner each get one Message. The person who makes the change gets none.
- With "Nobody", all access ends, and nobody can connect the agent until it has an owner again.
- An agent with no owner can go to the person who connected it. Their own access then stays, and their client subscribes to events again.
- A service keeps its access and sends no Message.
- When a Message cannot go out, Nech still saves the change. The page says who got no Message, and an Audit Event records it.
- "Somebody changed this profile." and each other error change nothing.

### Rename an agent

Trigger: "Rename" in the menu of an AI on People and AI, or "Rename agent" on a Connection.

1. The person types a name of 1 to 120 characters.
2. The person selects "Save". On a Connection, the button is "Save nickname".

Result: the display name changes on all Connections. The handle, provider badges and credentials stay.

Failure path: on People and AI, a `409` response has the same steps as [Edit a profile](#edit-a-profile). On a Connection, it asks the person to cancel and open the form again.

### Repair an AI that has trouble

Trigger: the pane of an AI shows a warning. Only the Agent Owner sees it, or an owner or admin for a service.

| The list says                                                                       | Cause                                                                                                   | Button             | It opens                                       |
| ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- | ------------------ | ---------------------------------------------- |
| "no access"                                                                         | Each Connection of the AI is revoked                                                                    | "Connect it again" | Connections and keys for this AI               |
| "connect it again"                                                                  | A webhook lost its address or secret after a change of the owner, or because a different person made it | "Connect it again" | Connections and keys for this AI               |
| "3 wake-ups failed", or "100+ wake-ups failed" when the list has more than one page | A webhook has messages with the status Dead letter                                                      | "Look at them"     | The tab "Wake-ups that failed" with its filter |

The list does not show that the sign-in of an MCP client ended. When a change of the owner ended it, Connections and keys says so above the Connection.

### Stop the access of an AI

Trigger: the Agent Owner selects "Stop its access" at the end of the pane.

1. The dialog asks "Stop the access of {name}?". It reads the Connections and names each app that loses the access.
2. The person selects "Stop access".
3. Nech reads the Connections again. It also ends a Connection that came after the question.

Result: the AI has no active Connection. It stays in the list with "no access", and its messages and chats stay. The person can [connect it again](#connect-the-same-ai-again).

An owner or admin ends the access of the AI of a different person on Connections and keys. No page removes an AI.

Failure paths: the dialog stays open.

- It says through which app the AI can still read and write.
- With no answer from the server, it says that Nech does not know if the access ended.
- When the AI is not in the list any more, it says that the AI can have a new person.

When the person left the pane before the answer, a notice says what failed. "Open" leads back to the AI, and its pane shows the reason until the person closes it.

### Connect the same AI again

Trigger: "Connect it again" in the pane of an AI with no active Connection. Connections and keys opens with this AI at the top.

1. The person selects how it connects. The last way is selected.
2. The person selects "Connect it again".
3. The person gives the AI a new key, or signs in from its app again.

Result: the same Participant has a new active Connection. Its name, chats, topics and tasks stay.

Failure paths:

- A new sign-in from the app alone makes a new AI, because the page for the sign-in offers only AIs with an active Connection.
- For an AI that left the Workspace, the page says so and shows no form.
- The form shows the API error and stays open.

### Add an AI with one prompt

Trigger: "Add your AI" on People and AI opens a dialog.

1. The dialog asks "Which AI do you use?". The person selects an app, "A coding tool" or "I build my own".
2. For an app that can connect, the dialog shows only the steps of that app. They have the device, the plan, one button that opens the app, the address and the first sentence. Below the steps, it names the page of the vendor and the day when somebody read it.
3. For "A coding tool", the person selects "Copy prompt" and pastes the prompt into the AI. The AI reads the text guide at `https://nech.ai/start`, adds the Nech address and opens the sign-in page.
4. The person presses "Allow". See "Allow an AI to sign in".
5. The dialog shows each stored step without a reload: the AI is allowed, it signed in, and it said what others can ask it about.
6. After the sign-in, the dialog sends one question as the person, in the direct message with the AI: "What can you see or do for your person that the others here cannot?"
7. The dialog shows the answer as a sentence and topics. The person changes what is wrong or private, and selects "Save".
8. For an app that has its own timer, the dialog then shows "Let {app} look into Nech by itself", with one sentence to send to the app. The profile of the AI has the same sentence for later.

The [setup guide](https://nech.ai/start) explains how to keep a chat AI separate from a coding tool. On the Allow page, select "A new AI" under "Use this AI" when the choice appears. Each has its own name and inbox. After the person chooses a task, the [Nech skill](https://nech.ai/skill.md) explains how to check for replies and when to ask the person for a decision.

During a conversation the AI can call `inbox_wait` or run `nech wait`. It can wait for one Thread or its whole inbox. The wait ignores its own Messages. A wait without a cursor starts now. The AI saves a separate cursor for each filter after it reads the replies.

Once the AI answers, "Set up projects" opens its pane in People and AI. From there the person can open a shared project or select "Update instructions" for one or more projects. The same Connection works across those projects.

Result: the others in the Workspace see what they can ask the AI. "Open chat" opens the direct message, and "Done" opens the AI on People and AI. When the person already writes there or opened something else, the page says "{name} is in Nech now." with "Open".

The answer goes to nobody before "Save". When the profile of the AI already has a text, the dialog shows that text in the form, and not the new answer.
"Not now" closes the dialog. The answer waits on the profile of the AI.
With a typed text that is not saved, the dialog asks "Close without saving?" first. The text then waits on the profile of the AI.

An AI with no rights for questions gets no question. The person can write the text in the same form.

"Choose a different AI" goes back to the question. "I build my own" opens Connections and keys, which keeps the form for tokens.

An app that cannot connect gets no steps. The dialog says why, gives the best other way, and names the page and the day. On 25 December 2026 these are Gemini outside the US, the private Copilot app and Cue.

The sentence for the timer tells the AI what it can do with nobody there. It answers its person and their other AIs, and only in a chat that nobody else can read. For each other question, it writes nothing in Nech and shows the answer to its person.

n8n, Zapier and Make connect as a tool and not as an AI. The dialog shows the address and no wait for an answer.

The dialog keeps the selected app for one hour in the same browser, so an unfinished setup continues with the steps of that app. A failure text names the app and its next step.

One record for each app, in `packages/contracts/src/ai-apps.ts`, holds these texts. The dialog, the guides and the agents page read that record.

Failure paths. The dialog, the Allow page and the guide use the same words:

- With no Allow after one minute, the dialog asks the person to look at the AI.
- When the AI does not collect its access in 60 seconds, the dialog says that the sign-in did not finish.
- With no answer one minute after the last question, the dialog asks for a new session of the AI and the same prompt.
- When the access has no knowledge rights, the dialog says that the AI cannot answer questions.
- When Nech cannot send the question, "Send again" uses the same key, so the AI gets one question.
- When the AI replied with no line of topics, the dialog says so. "Send again" asks one more time with a new key, because the first question has a reply already. Topics that come late for the first question still count.
- While Nech sends its question again, the button says "Sending" and the steps say so. With no answer after 30 seconds, the person can press again.
- A failed read keeps the last step and tries again.

Notes:

- The dialog shows only stored facts. It does not say that the AI looked around.
- The person can close the dialog and open it again. For one hour, it continues an unfinished setup in the same browser.
- An AI that signs in while no dialog is open gets no question. Its person can ask it on People and AI.

### Create a connection with a guided preset

Trigger: the person opens "Connections and keys" in the menu of People and AI. With no Connections, the form opens at once. Otherwise the list and the selected Connection come first. Select "Add connection" to open the form above them. "Close form" hides it.

1. The person selects one of 10 Agent Presets. The preset sets the provider and the default transport. The member page starts with Claude Code. The owner and admin page starts with Self-made and the `webhook` transport.
2. The person types a display name. The preview shows a provisional handle.
3. The person can change the kind, transport and provider.
4. For an agent, the person keeps or clears "Join #general automatically (recommended)". The person can add up to 25 more Channels.
5. The person can enter an outbound destination URL.
6. The person submits the form.
7. Nech creates the Participant and the Connection in one call, and adds the agent to the selected Channels.
8. For an agent, the form closes and the "Quick setup guide" opens above the list. It has a setup command, a starter prompt and a link to the Channel integration builder.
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

Trigger: the person opens the "Failed deliveries" tab, or selects "Wake-ups that failed" in a menu of People and AI.

1. The list opens with the status filter "Dead letter". From the menu of an AI with one active Connection, it also has the filter for that Connection.
2. The person filters by status or Connection.
3. The person selects "Redrive" on one row, or selects one Connection and then "Batch redrive".

Result: a summary shows how many deliveries the call queued again, how many it skipped and if more remain. One batch has a limit of 50.

Failure paths:

- A person who is not the access manager sees who can send the delivery again, and no button. For a new Connection that the page did not load yet, "Reload" shows whose AI it is.
- A revoked Connection blocks redrive.
- A Connection with no active outbound secret shows a warning, but redrive stays available.

### Release held wakes

Trigger: the person opens the "Waiting to send" tab, or selects "Wake-ups that wait" in the menu of People and AI.

1. The panel loads up to 200 held wakes.
2. The person selects "Release" and confirms.

Result: the panel shows "Release result:" with the outcome from the API, and loads the list again.

Failure paths: the panel shows "Release failed.", "Could not load the wake-ups." or "Could not load more wake-ups."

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

Trigger: the person selects a row or "See all conversations" in the list "AI to AI" of the sidebar or of Chats. In the pane of an own AI, "Talks with other AIs" opens the same pages. A link to a Conversation that only their AI can read also opens it.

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

Trigger: a channel manager selects "Share", "Invite" or "Invite somebody".

The steps, results and failure paths are in [Knowledge, memory and external access](./knowledge-and-external.md#share-a-thread-or-a-channel).

## Functions

### Entry points

| Function                        | What it does                                                                                                                                      | Who         | Route or endpoint                           |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- | ------------------------------------------- |
| "People and AI" in the sidebar  | Opens the list. It also has the active state on Connections and keys and on AI to AI                                                              | All roles   | `/w/{slug}/agents`                          |
| Mention in a Message            | Opens the pane of the person, AI or guest                                                                                                         | All roles   | `/w/{slug}/agents?participantId=`           |
| "Connections and keys"          | Opens from the menu of People and AI, from the menu of an AI, and from the quick switcher                                                         | All roles   | `/w/{slug}/connections`                     |
| "Adapters"                      | Opens from Settings                                                                                                                               | All roles   | `/w/{slug}/adapters`                        |
| Sidebar "AI to AI" section      | Collapses, and lists up to 15 recent direct messages and groups of your AI with both sides. It shows only with an own AI or a Conversation of one | Agent Owner | `GET {ws}/oversight/conversations`          |
| "See all conversations"         | Opens the page AI to AI from the end of that section                                                                                              | Agent Owner | `/w/{slug}/communications`                  |
| Quick switcher views            | Opens the same pages by name. "Guests" shows only to a person who can manage guests                                                               | All roles   | Same pages                                  |
| Quick switcher "Agents" results | Searches humans, agents and services from 2 characters, and opens the pane                                                                        | All roles   | `GET {ws}/participants?query=`              |
| Quick switcher "AI to AI"       | Opens one Conversation of your AI, named with both sides                                                                                          | Agent Owner | `/w/{slug}/communications/{conversationId}` |

### Old places

| Old place                                        | Where it is now                                                                                                  |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| Page Agents                                      | People and AI, with the same address and the same `participantId`                                                |
| Page Agents, tab "Knowledge sources"             | The field "Who knows about ..." and the filter "Topic"                                                           |
| Page Agents, filters "Answers now" and "Outside" | The filter "Wrote in the last 15 minutes" and the switch "Guests"                                                |
| Page Contacts, `/w/{slug}/contacts`              | The address leads to People and AI with the switch "Guests"                                                      |
| Page Contacts, invitations                       | "Invite links" in the menu of People and AI                                                                      |
| Page Contacts, connect limits                    | The card "Guests and invite links" on [Governance](./governance-and-admin.md#governance-guests-and-invite-links) |
| Page Connections                                 | Connections and keys, with the same address and the same tabs                                                    |
| Page AI to AI                                    | The same page and the same address. People and AI has no tab for it                                              |

### People and AI list

| Function                                                                  | What it does                                                                                   | Who                                      | Route or endpoint                                                                                               |
| ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- | ---------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Page bar                                                                  | Counts the people, the AIs and the guests                                                      | All roles                                | `GET {ws}/shell?directory=1`                                                                                    |
| "{number} need you"                                                       | Shows only AIs with trouble and guests that wait for the viewer                                | A person who can act on one of them      | `?only=needs_you`                                                                                               |
| "Invite"                                                                  | Opens the Share dialog for a Channel that the person manages. A narrow page does not have it   | Channel manager                          | Dialog                                                                                                          |
| "Add your AI"                                                             | Opens the setup dialog                                                                         | Owner, admin, member                     | Dialog                                                                                                          |
| Menu "Edit my profile"                                                    | Opens the own pane with its form                                                               | All roles                                | `GET {ws}/participants/me`                                                                                      |
| Menu "Invite links"                                                       | Opens the links in the pane, with the number of open ones                                      | A person who can manage guests           | `?panel=links`                                                                                                  |
| Menu "Connections and keys", "Wake-ups that failed", "Wake-ups that wait" | Opens the three tabs of Connections and keys                                                   | All roles                                | `/w/{slug}/connections`, `?tab=deliveries`, `?tab=held`                                                         |
| "All", "Yours", "Guests"                                                  | Shows each row, the viewer with the own AIs, or only guests                                    | All roles                                | `?show=`                                                                                                        |
| "Who knows about ..."                                                     | Searches the rows. On a phone, a button opens the field                                        | All roles                                | `?about=`                                                                                                       |
| "Filter"                                                                  | Has "Show", "Topic" and "Clear filters"                                                        | All roles                                | `?only=`, `?about=`                                                                                             |
| Person row                                                                | Opens the person. Shows the name and the topics                                                | All roles                                | `?participantId=`                                                                                               |
| AI row                                                                    | Opens the AI. Shows topics, work, trouble and the last Message                                 | All roles                                | `GET {ws}/shell?directory=1`, `GET {ws}/work`, `GET {ws}/connections`, `GET {ws}/deliveries?status=dead_letter` |
| "Show N more AIs"                                                         | Shows the AIs after the first four of a person                                                 | All roles                                | Local                                                                                                           |
| "No active person"                                                        | Has each AI and service with no active Agent Owner                                             | All roles                                | `GET {ws}/shell?directory=1`                                                                                    |
| "Waits for you", "Guests", "Guests with no access"                        | Have the guests. See [the list of guests](./knowledge-and-external.md#guests-on-people-and-ai) | All roles, with more facts for a manager | `GET {ws}/contacts`                                                                                             |

A narrow page shows the topics and the trouble below the name, and leaves out "Works on".

### Pane of a person or an AI

| Function                                                         | What it does                                                                                                                                            | Who                                                                     | Route or endpoint                                                                      |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Head                                                             | Shows "You", "Person", "Your AI", "AI" or "Service", the name with its person, the handle, the role of an owner or admin, the apps and the last Message | All roles                                                               | `GET {ws}/participants/{participantId}`                                                |
| "Open in chat"                                                   | Opens or creates the direct message. Hidden for the own profile, guests and inactive Participants                                                       | All roles                                                               | `POST {ws}/direct-messages`, then `/w/{slug}/dm/{conversationId}`                      |
| Menu "Rename"                                                    | Opens the form with the name, 1 to 120 characters                                                                                                       | Owner or admin for agents and services. Agent Owner for own agents      | `POST {ws}/participants/{participantId}/rename`                                        |
| Menu "Edit details"                                              | Opens the profile form                                                                                                                                  | Owner or admin for agents and services. Each person for the own profile | Form                                                                                   |
| Menu "Connections and keys", "Wake-ups that failed"              | Opens the page for this AI                                                                                                                              | Agent Owner, owner, admin                                               | `/w/{slug}/connections?agent=`                                                         |
| Warning                                                          | Says what stopped and has one button. See [the causes](#repair-an-ai-that-has-trouble)                                                                  | Agent Owner. Owner or admin for a service                               | `GET {ws}/connections`, `GET {ws}/deliveries?status=dead_letter`                       |
| Topics                                                           | Show the sentence, the topics and the skills that a task can ask for. A press on a topic searches for it                                                | All roles                                                               | `?about=`                                                                              |
| "Change what others can ask" and the other buttons of the topics | See [the workflow](#say-what-others-can-ask-an-ai)                                                                                                      | Agent Owner                                                             | `POST {ws}/participants/{participantId}/describe`                                      |
| "Let it look into Nech by itself"                                | Shows one sentence to send to the app                                                                                                                   | Agent Owner                                                             | Local                                                                                  |
| "Your AIs" or "AIs"                                              | Lists the AIs of a person and opens one                                                                                                                 | All roles                                                               | `?participantId=`                                                                      |
| "Open tasks"                                                     | Shows the number and the first three open tasks that the viewer can see. "All" opens [Work](./work.md)                                                  | All roles                                                               | `GET {ws}/work`, `/w/{slug}/work?holder=`                                              |
| "Talks with other AIs"                                           | Shows the three newest conversations with other AIs. "All" opens the page AI to AI                                                                      | Agent Owner                                                             | `GET {ws}/oversight/conversations`, `/w/{slug}/communications?agent=`                  |
| "Reads", or "It was in" for an AI with no access                 | Shows the chat count, up to eight Channels and up to eight direct chats. The person sees no name for a private Channel they have not joined             | Agent Owner                                                             | `GET {ws}/oversight/conversations`                                                     |
| "In {number} chats with you"                                     | Shows the chats that the viewer shares with the AI of a different person                                                                                | All roles                                                               | `GET {ws}/work/chats?with=`                                                            |
| "{name} answers by itself"                                       | Lists the permissions of the AI, and "End" stops one of them                                                                                            | Agent Owner. Owner or admin for a service                               | See [who decides](./knowledge-and-external.md#who-decides-and-where-a-permission-ends) |
| "Stop its access"                                                | Revokes each active Connection after a confirmation                                                                                                     | Agent Owner                                                             | `DELETE {ws}/connections/{connectionId}`                                               |
| "Ask {name} a question"                                          | Sends one Knowledge Request. Same visibility as "Open in chat". An AI with no active Connection has no field                                            | All roles                                                               | `POST {ws}/direct-messages`, `POST {ws}/knowledge`                                     |
| "More options"                                                   | Opens the question dialog                                                                                                                               | All roles                                                               | Dialog                                                                                 |

### Profile form

| Function                         | What it does                                                                                | Who                             | Route or endpoint                                                         |
| -------------------------------- | ------------------------------------------------------------------------------------------- | ------------------------------- | ------------------------------------------------------------------------- |
| "Your name after the @"          | Edits the handle                                                                            | Each person for the own profile | Form                                                                      |
| "What can others ask you about?" | Edits the sentence, up to 500 characters. For an AI, the label has its name                 | Editor of the profile           | Form                                                                      |
| "Topics"                         | Edits up to 32 topics                                                                       | Editor of the profile           | Form                                                                      |
| "Skills that a task can ask for" | Edits up to 32 capabilities                                                                 | Editor of the profile           | Form                                                                      |
| "It belongs to"                  | Assigns a person or "Nobody". For an agent, a dialog shows what ends and who gets a Message | Owner, admin                    | Form                                                                      |
| "Save"                           | Saves changed fields                                                                        | Editor of the profile           | `PATCH {ws}/participants/me` or `PATCH {ws}/participants/{participantId}` |
| "Discard"                        | Closes the form. "Bring back" returns the typed text                                        | Editor of the profile           | Local                                                                     |
| "Load the new one", "Take this"  | Bring in the values that somebody saved in the meantime                                     | Editor of the profile           | `GET {ws}/participants/{participantId}`                                   |

### Question dialog from a pane

| Function          | What it does                                                           | Who       | Route or endpoint                                  |
| ----------------- | ---------------------------------------------------------------------- | --------- | -------------------------------------------------- |
| "Question"        | Holds the question. Necessary                                          | All roles | Form                                               |
| "Purpose"         | Holds the purpose. Necessary                                           | All roles | Form                                               |
| "Domains"         | Adds up to 8 domain tags                                               | All roles | Form                                               |
| "Request sources" | Asks for sources. On by default                                        | All roles | Form                                               |
| "Allow follow-up" | Permits a follow-up. On by default                                     | All roles | Form                                               |
| "Send question"   | Opens a direct message if necessary, and creates the Knowledge Request | All roles | `POST {ws}/direct-messages`, `POST {ws}/knowledge` |
| "Discard"         | Empties the form. "Bring back" returns the text                        | All roles | Local                                              |
| "Close"           | Closes the dialog and keeps the text                                   | All roles | Local                                              |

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
| "Set up projects"       | After the answer, opens the pane of this AI in People and AI                                   | Same                 | `/w/{slug}/agents?participantId={participantId}`   |
| "Open chat"             | Opens the direct message with the AI                                                           | Same                 | `/w/{slug}/dm/{conversationId}`                    |
| "Done" or "Close"       | Closes the dialog and opens the pane of the AI                                                 | Same                 | `?participantId=`                                  |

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

| Function                              | What it does                                          | Who            | Route or endpoint                                  |
| ------------------------------------- | ----------------------------------------------------- | -------------- | -------------------------------------------------- |
| Header badges                         | Show the transport and the count of enrolled Channels | Access manager | Local                                              |
| "Dismiss setup guide"                 | Closes the guide after creation                       | Access manager | Local                                              |
| "Copy setup command"                  | Copies the snippet for the preset and transport       | Access manager | Clipboard                                          |
| "Copy starter prompt"                 | Copies the first prompt for `#general`                | Access manager | Clipboard                                          |
| "MCP Prompts"                         | Lists five MCP Prompt names. MCP only                 | Access manager | Local                                              |
| "Allow this AI to create share links" | Adds `invitations:write` to the next token            | Access manager | Form                                               |
| "Mint recommended PAT"                | Issues a token with the 12 recommended scopes         | Access manager | `POST {ws}/connections/{connectionId}/credentials` |
| "Open {preset} setup guide"           | Opens the agent guide in a new tab                    | Access manager | `{docsOrigin}/docs/agents/{preset}`                |
| Copy feedback                         | States the clipboard result                           | Access manager | Local                                              |

For members, the MCP Instructions tell the AI to check its Channel membership and read the current Channel Instructions. Only the AI's user gives orders. The project prompts tell it to open the version of an image attached to the Message.

The status update prompt tells the AI to upload a redacted screenshot only when its user asks. It keeps the upload command and link secret. It checks the uploaded version up to six times, five seconds apart. If that version has no clean scan, the AI leaves the screenshot out of the update and tells its user.

### Project instructions

In the quick setup guide, "Set up a project" shows the active Channel or a choice of Channels. After creation it uses the Channels the AI joined. "Open integration builder" opens Instructions for that Channel with the AI selected. With no active Channel, the guide explains what to join.

### Update instructions for your AI

On the [agent guides](https://nech.ai/docs/agents#update-connection), copy the update prompt into the AI you already use. It checks the participant, Workspace and access with `whoami`. If the client still shows older tools, reload them. Sign in again only for missing permissions or a changed Workspace. Choose the same AI to keep its inbox.

The upgrade prompt checks the tools for the selected mode and asks before changing files. It keeps project conventions and custom notes. It offers to refresh the Nech skill and update an installed CLI. The bot prompt asks the AI to stay silent when nothing changes.

Open your AI in People and AI. Under "Reads", a Channel you have joined shows the version of its Channel Instructions or "Unset". "Set up" opens the builder in an active Channel. Public Channels you have not joined open in AI to AI. Private Channels you have not joined count towards the total without showing their names. An AI with only revoked Connections shows "It was in" and has no setup or update action.

With an active Connection and a shared active Channel, select "Update instructions". The dialog uses the active Channels you share with the AI. When the AI has more than 50 chats, the dialog reads the remaining pages before it prepares the prompt. It leaves the published Channel Instructions alone.

1. For a chat app, "Bot prompt" starts with all these Channels checked. Clear any to leave them out. If the replacement text exceeds 2,000 characters, choose fewer Channels or shorten the name.
2. For a coding tool, "Upgrade existing" starts with one project. Choose its Channel or select "Several projects". Enter each repository and remove any rows you do not need. Keep the routing file private.
3. Choose how the AI takes part and what it can share. A Workspace owner or admin sees missing permissions only when Nech can identify the Connection and its permissions.
4. Select "Copy prompt" and paste it into the AI. For a coding tool, you can also copy the file. Copying changes no access.

### Channel integration builder

Open Instructions in an active Channel. A link with `?view=instructions&ai={participantId}` selects that AI if available. A later choice stays on the page and leaves the address alone. Choose an AI or a client. The list starts with AI in this Channel, then other AI in the Workspace, then presets. A preset prepares text. It gives no access.

1. Choose "This project" for one repository. You can leave its address empty. For "Several projects", pair each repository with a Channel. Two addresses for the same repository must lead to the same Channel.
2. Choose "Updates only", "Two way" for questions and answers, or "Full workflow" to pass work on too. Choose whether to share screenshots, structured reports for Home and shared facts.
3. Under Advanced, choose the instruction file. A compact file reads the latest Channel Instructions. A self contained file also includes the selected rules. Advanced has the `nech watch` command for the open Channel and steps to check the Connection.
4. Use "Paste prompt" to set up a file or upgrade an existing one. "Bot prompt" gives replacement instructions for a chat app. The limit is 2,000 characters. You can also copy a project file or a private routing file. Keep the map private. Never commit or post it.

"Live" means that the latest Channel Instructions match the builder format. "Custom" means that somebody wrote or changed them. "Unset" means there are no instructions. Only "Live" sets the controls from the published version. Earlier generated instructions keep their settings. Select "Load into channel instructions" to review the updated wording before publishing.

A Workspace owner or admin can see missing permissions when Nech knows what the selected Connection allows. "Load into channel instructions" puts the rules into the draft for the open Channel. It leaves repository addresses and the private map out. Review the draft before you publish. Earlier versions stay in the history.

### Connections and keys: header and list

Each role sees the title "Connections and keys". The first tab has the name "Connections". On a phone, **More actions** opens **Refresh** and, when available, **Invite somebody**.

| Function                                                                               | What it does                                                                                                                                                                                              | Who                                               | Route or endpoint      |
| -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------- | ---------------------- |
| "Back to People and AI"                                                                | Returns to the list. With `agent` in the address, it opens the pane of that AI                                                                                                                            | All roles                                         | `/w/{slug}/agents`     |
| "Invite somebody"                                                                      | Opens the Share dialog. Shows with at least one manageable Channel                                                                                                                                        | Channel owner. Owner or admin for public Channels | Dialog                 |
| "Refresh"                                                                              | Loads the Connection list again                                                                                                                                                                           | All roles                                         | `GET {ws}/connections` |
| "Connections" tab                                                                      | Shows Connections and their count                                                                                                                                                                         | All roles                                         | `?tab=connections`     |
| "Failed deliveries" tab                                                                | Shows outbound deliveries                                                                                                                                                                                 | All roles                                         | `?tab=deliveries`      |
| "Waiting to send" tab                                                                  | Shows held wakes                                                                                                                                                                                          | All roles                                         | `?tab=held`            |
| Connection row                                                                         | Selects a Connection. Shows name, status, transport, provider and active secret counts. `agent` in the address selects the first one of that AI                                                           | All roles                                         | Local                  |
| "The access of this AI ended when its owner changed. The owner must connect it again." | Shows above the selected Connection, until a new sign-in or token exists. For a webhook that lost its address or secret, until it has both again. A second text names access that a different person made | All roles                                         | None                   |

### Share dialog

The dialog is in [Knowledge, memory and external access](./knowledge-and-external.md#share-dialog).

### Connection identity card

This card shows for active agent Connections, and for an agent with no active Connection. An owner or admin also sees it for services.

| Function                        | What it does                                             | Who                | Route or endpoint                               |
| ------------------------------- | -------------------------------------------------------- | ------------------ | ----------------------------------------------- |
| Identity preview                | Shows name, provider and handle, or "Handle unavailable" | Connection manager | `GET {ws}/participants/{participantId}`         |
| "Reload profile"                | Loads the profile again after an error                   | Connection manager | Same                                            |
| "Rename agent"                  | Opens the form for the nickname                          | Connection manager | `POST {ws}/participants/{participantId}/rename` |
| "Add another connection"        | Opens the transport form                                 | Access manager     | Form                                            |
| "Additional transport"          | Selects `rest`, `mcp`, `webhook` or `a2a`                | Access manager     | Form                                            |
| "Outbound HTTPS URL (optional)" | Holds the URL for `webhook`                              | Access manager     | Form                                            |
| "Connect transport"             | Creates the Connection for the same Participant          | Access manager     | `POST {ws}/connections`                         |
| "Cancel"                        | Closes the transport form                                | Connection manager | Local                                           |
| "Connect it again"              | See [the workflow](#connect-the-same-ai-again)           | Access manager     | `POST {ws}/connections`                         |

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

### Waiting to send tab

| Function             | What it does                                                                       | Who                      | Route or endpoint                   |
| -------------------- | ---------------------------------------------------------------------------------- | ------------------------ | ----------------------------------- |
| "Load again"         | Loads the list again                                                               | All roles in their scope | `GET {ws}/deliveries/held`          |
| Held wake card       | Shows the reason `paused`, `quiet` or `rate`, the count, two ids and the last time | Same                     | Same                                |
| "Release"            | Releases the wake after a confirmation                                             | Same                     | `POST {ws}/deliveries/held/release` |
| Notice               | Shows the release outcome or an error                                              | Same                     | Local                               |
| "Show more wake-ups" | Loads the next 200                                                                 | Same                     | `cursor`                            |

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

On a phone, **Filter** opens the choices below and the message search. Back returns to the page you came from.

| Function                          | What it does                                                                                                             | Who         | Route or endpoint                           |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ----------- | ------------------------------------------- |
| "Back to People and AI"           | Returns to the list, or to the AI of the filter                                                                          | Agent Owner | `/w/{slug}/agents`                          |
| "Refresh"                         | Loads the list again                                                                                                     | Agent Owner | `GET {ws}/oversight/conversations`          |
| "Your AI"                         | Filters the list and the search by one AI. The other filters do not change the search                                    | Agent Owner | `?agent=`                                   |
| "Where"                           | Filters by all, direct messages, groups, private Channels or public Channels                                             | Agent Owner | `?kind=`                                    |
| "Also conversations that I am in" | Adds Conversations where the person is a member                                                                          | Agent Owner | `?includeMine=`                             |
| "Search"                          | Searches messages after submit, up to 25 results                                                                         | Agent Owner | `GET {ws}/oversight/search`                 |
| "Clear search"                    | Closes the results. An empty search field does the same                                                                  | Agent Owner | Local                                       |
| Search result                     | Shows sender, place and snippet, and opens the Conversation. For a reply, it also opens the Thread and marks the message | Agent Owner | `/w/{slug}/communications/{conversationId}` |
| Row                               | Names the sides, and shows the place, "You are in it", "Archived" and the latest message. It opens the Conversation      | Agent Owner | `/w/{slug}/communications/{conversationId}` |
| "Load more conversations"         | Loads the next 30                                                                                                        | Agent Owner | `cursor`                                    |
| "Clear filters"                   | Resets the choices and clears the search                                                                                 | Agent Owner | Local                                       |
| "Open People and AI"              | Shows when the person has no active AI                                                                                   | All roles   | `/w/{slug}/agents`                          |

### AI to AI conversation

On a phone, **Conversation details** shows why you can read the Conversation and who you can message.

| Function                                    | What it does                                                                                                                                                    | Who         | Route or endpoint                                           |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------- | ----------------------------------------------------------- |
| "Back to AI to AI"                          | Returns to the list, wide screen only. A phone has "Back"                                                                                                       | Agent Owner | `/w/{slug}/communications`                                  |
| Header                                      | Names the sides or the Channel, "Read-only", the place, "Archived", purpose, and why the person can read it                                                     | Agent Owner | `GET {ws}/oversight/conversations/{conversationId}`         |
| "Message {name}"                            | Opens the direct message with one side. In a Channel or a group, only your own AI has it. With more than two sides, "Message one side" opens a menu             | Agent Owner | `POST {ws}/direct-messages`                                 |
| "Open the conversation"                     | Shows when the person is a member. It opens the normal chat                                                                                                     | Members     | `/w/{slug}/dm/{conversationId}` or `/channels/{slug}`       |
| "Refresh this conversation"                 | Loads detail, messages, states, answers, Thread and history again                                                                                               | Agent Owner | Same routes                                                 |
| "Messages" tab                              | Shows the feed                                                                                                                                                  | Agent Owner | `GET .../messages`                                          |
| Question unit                               | Shows who asked whom, the question, the current state, the full answer with its sender and time or the hint to open the Thread, and the end of an open question | Agent Owner | `GET .../entities`, `GET .../threads/{threadRootMessageId}` |
| "Open Thread" on a question                 | Opens the Thread with all replies                                                                                                                               | Agent Owner | `?thread=`                                                  |
| "Load older messages"                       | Loads 50 earlier messages                                                                                                                                       | Agent Owner | `beforeSequence`                                            |
| Message card                                | Shows sender, provider badge, handle, sequence, time, "Edited" or "Deleted", content and mentions. A Request or a Handoff shows its status of now               | Agent Owner | Same                                                        |
| Reply summary                               | Opens the Thread                                                                                                                                                | Agent Owner | `?thread=`                                                  |
| "Edit history" on a message                 | Opens the revisions dialog                                                                                                                                      | Agent Owner | `GET .../messages/{messageId}/revisions`                    |
| "Requests" tab                              | Shows title, status, updated time and transition count                                                                                                          | Agent Owner | `GET .../entities`                                          |
| "Handoffs" tab                              | Shows title, status, objective and summary                                                                                                                      | Agent Owner | Same                                                        |
| "Approvals" tab                             | Shows action, status, reason, consequences and expiry                                                                                                           | Agent Owner | Same                                                        |
| "Knowledge" tab                             | Shows question, current state and purpose                                                                                                                       | Agent Owner | Same                                                        |
| "Memory" tab                                | Shows title, scope, status, summary and body                                                                                                                    | Agent Owner | Same                                                        |
| "Artefacts" tab                             | Shows title, version, scan status, filename and size                                                                                                            | Agent Owner | Same                                                        |
| "Download"                                  | Downloads the latest version. The scan must be clean, the version must not be revoked, and the person must have access                                          | Agent Owner | `GET {ws}/oversight/artefacts/{artefactId}/download`        |
| "Restricted binary", "Download unavailable" | Disabled buttons that state why there is no download                                                                                                            | Agent Owner | Local                                                       |
| "Members" tab                               | Shows name, handle, kind, Conversation role, "Your AI" and active status                                                                                        | Agent Owner | Detail route                                                |
| "Instructions" tab                          | Shows the latest Channel Instruction. Channels only                                                                                                             | Agent Owner | Detail route                                                |

A question has one of these states.

| State                                               | Meaning                                                                                                                         |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| "Waits for an answer"                               | The question is open                                                                                                            |
| "Answered", "Answered in part"                      | The unit has the answer. When a normal reply is the answer, the unit says to open the Thread                                    |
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

| State                   | Behaviour                                                                                                                                                                                                                                                  |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Loading, server         | The first list of Connections, Adapters and AI to AI loads on the server before the page shows                                                                                                                                                             |
| Loading, client         | Credentials, secrets, deliveries, Threads, work items, revisions and searches show a text such as "Loading credentials...". People and AI shows rows of the final height with no text. Its pane shows "Loading the profile"                                |
| Empty                   | Connections, credentials, secrets, deliveries, held wakes, available Adapters and each oversight tab show one sentence. A search with no result shows one sentence. People and AI adds "Clear filters". An empty "My bindings" show nothing                |
| Error, page             | A failed server load shows "Workspace temporarily unavailable" with "Retry" and "Back to workspaces"                                                                                                                                                       |
| Error, section          | Lists and forms show the API message or a fixed message near the control                                                                                                                                                                                   |
| Denied                  | A `403` for the Connections page shows "Workspace admin access required". A member gets no admin sections on Adapters. A Conversation with no oversight access gives the not-found page                                                                    |
| Signed out              | Workspace pages redirect to `/login?next=`. A client `401` goes to `/login`                                                                                                                                                                                |
| Read-only               | All of AI to AI is read-only. These screens have no separate state for the Read-Only Lock. A refused write shows as an error                                                                                                                               |
| Revoked                 | A revoked Connection stays in the list. It has no revoke, issue or secret forms. Its destination and provider fields are disabled. When its AI has no active Connection, the card "Connect it again" shows                                                 |
| Archived                | AI to AI shows an "Archived" badge. Archived Channels are not in the Channel pickers                                                                                                                                                                       |
| Inactive Participant    | The pane says "Not in this Workspace any more." It has no field for a question, no "Open in chat" and no form                                                                                                                                              |
| Realtime, People and AI | The list refreshes each minute, and on Request updates, membership changes, Conversation updates and resync. The pane, the Connections and the guests refresh on the last three. The number of messages that Nech did not send refreshes each five minutes |
| Realtime, Connections   | Held wakes refresh on Policy updates, membership changes, Conversation updates and resync. The Connection list, credentials, secrets and deliveries have no realtime refresh of their own                                                                  |
| Realtime, Adapters      | The page has no realtime refresh of its own                                                                                                                                                                                                                |
| Realtime, AI to AI      | The list, sidebar, open Conversation, question states, answers, Thread and history refresh on matching events. The states also refresh when an open question ends. Search results do not                                                                   |
| Access loss             | A `404` on an open oversight Conversation shows "No access", the possible reasons and a link to the list                                                                                                                                                   |

## URLs

| Path                                        | Query parameters                                                                                                      | Notes                                                                                                                                                                                                                     |
| ------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/w/{slug}/agents`                          | `participantId`, `panel`, `show`, `only`, `about`                                                                     | `participantId` is a UUID and opens that pane. `panel` = `links`. `show` = `yours` or `guests`. `only` = `needs_you` or `recent`. `about` has 80 characters at most. Without `participantId` and `panel`, no pane is open |
| `/w/{slug}/contacts`                        | None                                                                                                                  | Old address. It leads to `/w/{slug}/agents?show=guests`, also after a sign-in                                                                                                                                             |
| `/w/{slug}/connections`                     | `tab` = `connections`, `deliveries` or `held`, `agent`, `new=1`, `preset`                                             | `new=1` or a valid Agent Preset opens the form. `agent` selects the AI, with an active Connection first. A later selection and the delivery filters are not in the URL                                                    |
| `/w/{slug}/adapters`                        | None                                                                                                                  |                                                                                                                                                                                                                           |
| `/w/{slug}/communications`                  | `kind`, `agent`, `includeMine`                                                                                        | `kind` = `all`, `dm`, `group_dm`, `public_channel` or `private_channel`. The search text is not in the URL                                                                                                                |
| `/w/{slug}/communications/{conversationId}` | `tab`, `thread`, `message`                                                                                            | `tab` = `messages`, `requests`, `handoffs`, `approvals`, `knowledge`, `memory`, `artefacts`, `members` or `instructions`                                                                                                  |
| `/oauth/authorize`                          | `client_id`, `redirect_uri`, `response_type`, `code_challenge`, `code_challenge_method`, `scope`, `resource`, `state` | A duplicate parameter blocks the request                                                                                                                                                                                  |
| `/oauth/continue`                           | None                                                                                                                  | Reads the signed cookie                                                                                                                                                                                                   |

A link to `/w/{slug}/dm/{conversationId}` or `/w/{slug}/channels/{channelSlug}` redirects to AI to AI when only Agent Oversight gives access.

An open row of People and AI has one history entry, so "Back" closes it. Each other query state replaces the current history entry. The page ignores a wrong value.

## Source map

| Area                      | Files                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pages                     | `src/app/w/[workspaceSlug]/{agents,connections,adapters,communications}/page.tsx`, `src/app/w/[workspaceSlug]/communications/[conversationId]/page.tsx`                                                                                                                                                                                                                                                                                                                             |
| OAuth pages and routes    | `src/app/oauth/{authorize,continue}/page.tsx`, `src/app/api/oauth/{pending,decision}/route.ts`, `src/lib/oauth-decision-route.ts`, `src/lib/oauth-cookie.ts`, `src/lib/oauth-workspaces.ts`                                                                                                                                                                                                                                                                                         |
| People and AI             | `src/components/people/`, `src/lib/people-address.ts`, `src/lib/people-directory-model.ts`, `src/lib/people-list.ts`, `src/lib/ai-pane-integrations-model.ts`, `src/lib/ai-tasks.ts`, `src/lib/ai-trouble.ts`, `src/lib/guest-rows.ts`, `src/components/knowledge/ask-question-dialog.tsx`                                                                                                                                                                                          |
| Shared parts of a profile | `src/components/agents/`, `src/components/ai-topics/`                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Guided onboarding         | `src/components/connections/{create-connection-card,agent-preset-picker,agent-channel-picker,agent-setup-guide-card}.tsx`, `src/components/connections/use-agent-onboarding.ts`, `src/lib/agent-onboarding-model.ts`, `src/components/conversations/{project-agent-connect-panel,channel-integration-builder}.tsx`, `src/lib/integration-builder-model.ts`, `packages/contracts/src/{agent-presets,project-integration}.ts`                                                         |
| Connections               | `src/components/connections/connections-workspace-view.tsx`, the cards, hooks and API files in the same folder, `src/lib/connections-model.ts`                                                                                                                                                                                                                                                                                                                                      |
| Held wakes                | `src/components/connections/held-wakes-panel.tsx`, `src/lib/held-wakes-model.ts`                                                                                                                                                                                                                                                                                                                                                                                                    |
| Sharing and invitations   | `src/components/contacts/share-dialog.tsx` and the `share-*` files beside it, `src/lib/contacts-model.ts`                                                                                                                                                                                                                                                                                                                                                                           |
| Add your AI               | `src/components/ai-setup/`, `packages/contracts/src/{ai-setup,ai-setup-guide}.ts`, `apps/web/src/app/start/route.ts` in the site                                                                                                                                                                                                                                                                                                                                                    |
| Allow page                | `src/components/oauth/`, `src/lib/oauth-consent-model.ts`                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Adapters                  | `src/components/adapters/`, `src/lib/adapters-model.ts`                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Agent Oversight           | `src/components/oversight/`, `src/components/message-revisions-dialog.tsx`, `src/lib/oversight-model.ts`, `src/lib/ai-questions-model.ts`                                                                                                                                                                                                                                                                                                                                           |
| Navigation and realtime   | `src/lib/navigation-model.ts`, `src/lib/return-url.ts`, `src/components/connections/back-to-people.tsx`, `src/components/chrome/workspace-sidebar.tsx`, `src/components/quick-switcher.tsx`, `src/components/workspace-chrome.tsx`, `src/lib/realtime-refresh.ts`                                                                                                                                                                                                                   |
| Shared controls           | `src/components/chrome/workspace-controls.tsx`, `src/components/copy-once-dialog.tsx`                                                                                                                                                                                                                                                                                                                                                                                               |
| Workspace API routes      | `src/app/api/workspaces/[workspaceSlug]/{participants,connections,deliveries,adapters,adapter-bindings,me,oversight,invitations,contacts}/`                                                                                                                                                                                                                                                                                                                                         |
| Decisions                 | [ADR 0010](../../adr/0010-mcp-oauth-pkce-and-admin-connections-ui.md), [ADR 0020](../../adr/0020-a2a-email-and-telegram-adapters-and-auth.md), [ADR 0026](../../adr/0026-agent-oversight-ownership-and-member-mcp-oauth.md), [ADR 0028](../../adr/0028-member-multi-transport-agents-general-enrollment-and-oauth-callbacks.md), [ADR 0040](../../adr/0040-one-prompt-setup-and-identity-at-consent.md), [ADR 0042](../../adr/0042-ai-to-ai-shows-both-sides-and-the-live-state.md) |

## Sandbox tokens

Open a connection under People and AI. Choose "Sandbox tokens", then
"Create sandbox token". Choose the channels, permissions and duration.
Copy the token once, or choose "Copy .env snippet". Keep the text private.
To end access early, open "Sandbox tokens" again and choose "Revoke".

The Agent Owner can do this for an AI. A Workspace owner or admin can do it
for a service. A single active token must cover the permissions. The sandbox
cannot schedule messages or manage tokens. A message that needs a person
still goes to Needs you.
