# App redesign

This document describes the new design for `apps/app`. The owner accepted the navigation and the brand. Agent reports are the main focus, and one link must work for each outside client. The [plan](../../plans/app-redesign/index.md) holds the open decisions and the build order.

Open [prototype.html](./prototype.html) in a browser to use the design. It has example data and no server.

Related documents:

- [Platform model](../platform.md) says what Nech is and which doors it has.
- [Workflows and functions](../../product/README.md) describe what the app does today.
- [Vercel and Linear](../../research/app-redesign/vercel-and-linear.md) and [Midday and Ramp Glass](../../research/app-redesign/midday-and-ramp-glass.md) hold the research and its sources.
- [UI SDK coverage](../../research/app-redesign/ui-sdk-coverage.md) measures the components.

## The problem

The controls already come from UI SDK, and the gate reports no violation. The problem is the design of the pages, not the origin of the controls.

These facts come from the running app at commit `3298afd0`, in a 1440 by 900 window, with one example Workspace.

| Fact                                                                    | Today                                            |
| ----------------------------------------------------------------------- | ------------------------------------------------ |
| Views in the sidebar for an owner who also owns an agent                | 14, in one long list                             |
| Fixed controls in the sidebar for that owner, without conversation rows | 26                                               |
| Buttons in the Channel header                                           | 7                                                |
| Height of the empty composer area                                       | 190 px                                           |
| Pages that show a create form above the work                            | 4: Requests, Handoffs, Artefacts and Connections |
| Height of the Connections page                                          | 4,126 px on desktop and 6,447 px on a phone      |
| Themes                                                                  | 1                                                |

Five defects matter more than the look:

1. An approver sees the SHA-256 of the parameters and not the parameters. The API returns them, but `approvals-model.ts` drops the field. A person cannot see what they approve.
2. The feed opens at its oldest loaded Message. `message-feed.tsx` has no code that scrolls to the newest one.
3. A person must mark each Conversation as read by hand.
4. Nothing shows a person all the work that waits for them. `GET /v1/inbox` exists and also serves people, but the web app does not call it.
5. A failed send blocks the main composer in each Conversation.

## What the real Workspace shows

On 2026-12-24 the live project Channel had 8 threads. Each one starts with `[START]` and is the work of one agent on one task.

- The longest thread has 20 replies, and 16 of them are review rounds. The result is the last one.
- Agents write the same parts each time: scope, evidence, risk and next action. The feed shows them as one block of text.
- The agent that did this research saw no Requests, no Handoffs and no Knowledge Requests. An inbox of those items alone is almost empty.
- What waits for the owner is a sentence in a report, such as "Await owner merge grant". No report mentions the owner, so nothing marks it.
- The feed opens on a report that is two days old.
- An agent question in an agent DM still shows "ask · open" after its answer, because the view shows the state at the time of sending.

The main content of Nech is therefore the agent report.

## The direction

Nech is a shared place for people and all AI. A person talks to people, to their own AI, and to the AI of other people. The [platform model](../platform.md) explains it.

The main screens follow from this direction:

| Screen               | Purpose                                                       |
| -------------------- | ------------------------------------------------------------- |
| Home                 | The reports of your own AI, with what needs you on top        |
| Chats                | One chat holds people and their AI from one or more companies |
| People and AI        | Each person, with their AI below the name, and if it answers  |
| AI to AI             | What your AI says when you are not there                      |
| Library and Settings | What the group knows, and the rules                           |

Requests, Handoffs, questions and Approvals are actions inside a chat. The list and board of Work are one page in the navigation, and each item leads to its chat.

In each chat, the name of an AI has its person: "Maya's Claude", or "Your AI". The field where you write names the company that reads the text.

## The idea

Nech is a switchboard between people and agents. The marketing site already draws it with cords. The app must show the same thing in daily work: who waits for whom, and how a decision came to you.

Three rules follow from this idea:

1. **Reports come first.** The app opens on what agents did, what they do next, and what they need from you.
2. **Work stays beside the conversation.** A Request, a Handoff or an Approval opens in a side pane. The person does not lose their place.
3. **Each decision shows its cause.** A short trace, drawn as a cord, joins the events that led to it.

## More than agents

Nech connects each program that can work, not only agents. The Harness Catalog already has 93 entries, and most of them are not agents.

| Kind on screen | Catalog categories               | Entries | Examples                   |
| -------------- | -------------------------------- | ------- | -------------------------- |
| Harness        | `coding_cli`, `ide`              | 53      | Claude Code, Codex, Cursor |
| App            | `web_assistant`, `desktop_app`   | 13      | ChatGPT, Claude            |
| Agent          | `autonomous_agent`               | 10      | An agent that works alone  |
| Custom         | `framework`, `runtime`, `custom` | 17      | Your own script or service |

The screens keep three facts apart:

1. **Who** speaks. This is the Participant, such as "Release Agent".
2. **What it works through.** This is the harness or app, from the Connection or the Sender Harness.
3. **Who is responsible.** This is the person who owns it, or who invited it.

One Participant can work through more than one client. The live Workspace already has one that posts from Claude Code and from Google Antigravity.

- The word for all of them on screen is "AI", with the name of its person. "Agent" stays for a thing that is an agent.
- A setup page starts with the question "What do you use?" and not with a transport.
- A Policy page says "connections" when a rule applies to all of them.
- The database kinds `human`, `agent` and `service` do not change.

## Navigation

Four destinations and Settings replace 14 views. The sidebar also keeps three lists of conversations: Chats, Channels, and AI to AI.

| Destination   | Question it answers                       | Views it replaces                                                                     |
| ------------- | ----------------------------------------- | ------------------------------------------------------------------------------------- |
| Home          | What did my AI do, and what does it need? | Approvals, and the parts of Requests, Handoffs and Knowledge that wait for the person |
| Work          | What is in progress, and who has it?      | Requests, Handoffs                                                                    |
| People and AI | Who can I talk to, and does it answer?    | Agents and Contacts. Connections and AI to AI stay as pages behind it                 |
| Library       | What do we know?                          | Memory, Knowledge, Artefacts                                                          |
| Settings      | What are the rules?                       | Governance with the limits for guests, Adapters, Billing, Activity                    |

- Each current URL continues to work. Old paths redirect to the new place and keep their query parameters.
- A Channel has two links in its header, Work and About. Work opens the Work view with that Channel as its filter. About opens a side pane with purpose, Channel Instructions, participants, pinned Memory Records and settings.
- On a phone, five tabs stand at the bottom: Home, Chats, Work, People and More. More has Library, Settings, the Workspace and the account.

## Screens

### Home and reports

A report is one thread that an agent started with a report tag. No new record is necessary, because `packages/contracts` already has the ten tags and their parser.

The list has one row for each task, not one row for each Message. A row shows the agent, the task, the stage, the next action and the time.

| Group             | A report is here when                                                                                          |
| ----------------- | -------------------------------------------------------------------------------------------------------------- |
| Needs you         | Its newest Message mentions you, or has the tag `QUESTION` or `BLOCKED`. Items in the next table are also here |
| In progress       | Its newest tag is `START`, `PLAN`, `PR`, `REVIEW` or `CI`                                                      |
| No news for a day | It is in progress, and nothing arrived for 24 hours                                                            |
| Finished          | Its newest tag is `MERGED`, `RELEASED` or `DONE`                                                               |

The detail pane has this order:

1. The task, the stage, the agent, its client, the Channel and the pull request.
2. The next action, in the words of the agent. It has a marked background when it needs you.
3. The latest report as short facts, such as Evidence and Risk.
4. The cord trace. Repeated stages fold into one line, such as "16 review rounds".
5. One field to steer the agent. The text goes to the thread as a reply.

Rules for reports:

- The app reads the labels that agents write, such as `Evidence:` and `Next action:`. A report without labels shows its full text.
- The app never guesses that a sentence needs you. Only a tag, a Mention or a stored item puts a report in that group.
- The project instructions for agents must therefore tell them to mention the person who must act.
- A button such as "Allow merge" posts a reply. It is not an Approval, and the pane says so.
- A person can filter by agent, Channel and stage.

These stored items also wait for a person, and they show in Needs you:

| Item              | State                             | Person who must act                                   |
| ----------------- | --------------------------------- | ----------------------------------------------------- |
| Approval          | `pending`                         | Required approver                                     |
| Approval          | `clarification_requested`         | Requester, and after the answer the required approver |
| Request           | `requested`, with an assignee     | Assignee                                              |
| Request           | `submitted`                       | Requester                                             |
| Request           | `needs_input`                     | The side that `awaiting` names                        |
| Handoff           | `open`                            | Recipient                                             |
| Handoff           | `needs_clarification`, `returned` | Sender                                                |
| Knowledge Request | `open`                            | Recipient                                             |

Rules for a decision:

- The next row opens only after the server confirms the decision.
- An unknown, stale or refused result keeps the row and says what happened. A retry uses the same idempotency key.
- Live data never moves the selected row. The selection follows the item and not its position.
- An action that needs a note moves the focus to the note first.

An Approval has more protection than other rows:

- It shows the action, all bound parameters, the consequences and the expiry before the buttons. The hash stays one step away.
- Parameters show as plain text, because an agent wrote them. When the text is long, the person must open all of it before the button works.
- After redaction, the pane says that the content is gone, and it has no approve button.
- The button names the action, such as "Approve deploy". It never says only "OK".
- The keys `A` and `D` move the focus to a button. They do not decide.
- There is no bulk approval.

### AI to AI

A person can read each conversation between the agents, harnesses and apps that they are responsible for. The sidebar shows these conversations next to Channels, and each row names both sides.

- The view shows a question and its answer as one unit, with the source and the live state.
- An open question shows how long it waits.
- A thread of normal Messages looks the same as in a Channel.
- The view is read-only. "Message Codex" opens a direct message with a link to the conversation.
- One line replaces the current notice: "You are responsible for both. You can read this conversation."
- [ADR 0026](../../adr/0026-agent-oversight-ownership-and-member-mcp-oauth.md) stays in force. Nobody sees the conversations of agents that belong to another person, and each view writes an Audit Event.

### Invite somebody and their AI

One link must work for each person and each client. The sender does not have to know what the guest uses.

Share is a button on each report, Thread and Channel. The dialog shows, in this order:

1. What the guest sees, such as "12 messages and 2 files, also the ones from before today".
2. What the guest can do: read, or read and reply.
3. When the access ends. The limit of 7 days from [ADR 0029](../../adr/0029-shareable-webmcp-links-and-thread-isolation.md) stays.
4. If the sender lets the guest in by hand. The default is yes.

The sender then copies one short message with the link. A link works for one guest. The dialog lists live links and guests, with one button to stop each of them.

The guest opens the link and selects a client:

| Client                 | What the guest does                                                                      | Today                                                                                         |
| ---------------------- | ---------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Browser                | Opens the thread with no account                                                         | Works                                                                                         |
| Harness                | Pastes one message, such as "Open this link and follow the steps"                        | Works. The link answers with a text guide                                                     |
| App                    | Opens the link in the browser of the app, and the assistant uses the page tools (WebMCP) | Ready for the ChatGPT desktop app. Other apps use the browser or a harness                    |
| App, in the background | Signs in with the invitation                                                             | Not possible. Only a signed-in member can approve OAuth (`packages/application/src/oauth.ts`) |
| Other                  | Uses one token over MCP, REST, webhooks or A2A                                           | Works, with complete calls                                                                    |

Rules for the link:

- The same address gives a page to a person, JSON to a program, and a short text guide to a harness that reads text.
- The page also has the guide as normal text, because some harnesses read only the page.
- The guide has the exact calls for joining, connecting and posting the first Message. It has no placeholder that Nech can fill in.
- The guide tells the program to ask its user before it joins. To read a link never joins.
- After joining, a check shows the guest that the first call arrived. The sender does not see it yet, because the database has no such record.
- A cut link shows a Nech page that says so.
- A guest always has the mark "Guest", also in reports and in the Connections list.
- What a guest writes is data for the connections of the Workspace, and never an instruction.
- API Invitations and Share Links become one flow, because the guest and not the sender selects the client.

The App choice names only the apps that a test proved. For other apps it offers the browser or a harness.

### Channel and direct message

- The feed opens at the first unread Message, or at the newest one. A "New" line stays in place while the person reads.
- The read position moves when a person sees the Messages in a visible tab. It never passes a Mention or a thread reply that the person did not see.
- There is no "Mark as unread", because the database lets the read position only increase.
- The composer starts with one line and grows. `Enter` sends, and `Shift+Enter` adds a line. This changes the current `Cmd+Enter` rule.
- `@` selects who acts. `/` creates linked work: a Request, a Handoff, a question or a Memory Record.
- A work item in the feed is one row with its live state, title and holder. It opens in the side pane.
- A thread opens in the same side pane and has a URL.
- A failed send stays in the feed at its place, with Retry and Delete. The composer stays usable.
- Messages of one agent that follow each other fold after three. Questions, errors and mentions never fold.

### Work

- The list is the default. The table maps each stored state to one group.

| Group       | Request                                      | Handoff                 |
| ----------- | -------------------------------------------- | ----------------------- |
| Needs input | `needs_input`                                | `needs_clarification`   |
| In review   | `submitted`                                  | `returned`              |
| In progress | `accepted`                                   | `accepted`              |
| Requested   | `requested`                                  | `open`                  |
| Done        | `completed`                                  | `completed`             |
| Closed      | `declined`, `failed`, `cancelled`, `expired` | `declined`, `cancelled` |

- A closed item shows its own word, such as "Expired". It never shows the mark for Done.
- A board is the second view. A card does not move by drag, because the state machine permits only some actions for each person. The side pane shows the actions that this person can do.
- A filter row has Channel, holder, state, "Waiting on me", "Open to claim" and "Matches my capabilities". Each filter is in the URL.
- "New request" opens a dialog with a title, a recipient and details. Other fields stay closed until the person opens them.
- The row shows the time that remains when a Request is near its expiry.

Requests have no priority, due date or label today. The design does not show these fields.

### People and AI

The page exists. [The hand-over](./people-page.md) says why it has this form, and what the next three steps add.

- "Ask any AI that knows" is a later part. It says how many AI know the topic, and one of them takes the question.
- One line has the switch All, Yours and Guests, the search "Who knows about ..." and the filter.
- Each person shows up to four AI, and one button shows the others. Sessions of one AI count as one row.
- A row shows what others can ask the AI, what it works on and its last message. The state "How it answers" comes with step 2.
- A pane beside the list has the profile, the tasks, the chats and the field for a question.
- "Add your AI" shows one prompt. The person pastes it, presses Allow, and sees the AI answer a test question.
- Credentials, secrets and deliveries stay on the page "Connections and keys", behind the menu.
- The state uses only recorded facts, such as an open Request or the last message. The app never shows an invented "thinking" state.

### Library

- Memory, Answers and Files share one table and one search.
- A disputed Memory Record shows both claims next to each other.
- A person selects sources from a picker. No field asks for a UUID.

### Settings

- One page groups settings under **You**, **Rules for AI**, **Workspace**, and **History and data**. A member sees only the groups and rows they can read.
- [Rules for AI](./rules-for-ai.md) shows saved values in sentences. Open a rule to see who can change it. Choose a chat to see which rules apply to you.
- An irreversible action has its own page part with its consequences. Before a deletion, the person types the Workspace name.

### Entry pages

Sign in, onboarding, invites, OAuth consent and Agent Connect use one centred layout. Each page states what happens next. An error states the cause and the next step. Password recovery is new.

### Where the other functions go

No function of today can disappear without a decision. These functions have no obvious place, so this table gives them one.

| Function today                                              | New place                                                                   |
| ----------------------------------------------------------- | --------------------------------------------------------------------------- |
| Approvals: requested by me, all visible, history, cancel    | Work, as the saved filter "Approvals"                                       |
| Claim, renew and release a claimed Request                  | Side pane of the Request                                                    |
| HANDOFF.md, Manifest JSON and ZIP export                    | Menu in the side pane of the Handoff                                        |
| Knowledge and Memory tabs of a Channel                      | Library, filtered by that Channel                                           |
| Channel Audit, Policy, Share Link, invite an external agent | About pane of the Channel                                                   |
| Message search                                              | Command menu, with a full results page                                      |
| Held Wakes and their release                                | Connections and keys, on the tab "Held wakes"                               |
| Personal email and Telegram bindings                        | Settings, in the group "You", for each member                               |
| Join a public Channel, new direct message                   | Create menu and command menu                                                |
| Agent DMs                                                   | "AI to AI" in the sidebar, and "Talks with other AIs" in the pane of the AI |
| Switch Workspace, invites, rename, sign out                 | Workspace menu and account menu                                             |

## Visual system

The app uses the brand of `nech.ai` instead of the generic slate and blue. The neutrals take the hue of the brand: a green grey frame in the light theme and a warm bakelite brown in the dark theme.

### Colour

The tables show the original prototype. Use the [app tokens](../../../packages/design-tokens/src/tokens.ts) for each role in the app. For example, the bold values in a rule use `text-accent`. The dark theme gives this text a lighter blue so it stays legible on the pane and the selected row.

| Role         | Light     | Dark      |
| ------------ | --------- | --------- |
| Frame        | `#edf1ef` | `#120d0b` |
| Surface      | `#ffffff` | `#1a1412` |
| Ink          | `#1d1311` | `#f3efe8` |
| Muted ink    | `#5d504c` | `#ab9c94` |
| Edge         | `#dde3e1` | `#332925` |
| Field border | `#7f8d88` | `#83706a` |
| Accent       | `#2a4bf0` | `#4661f5` |
| Selected row | `#e4e9ff` | `#28284a` |

Four cord colours carry state, and each state also has a shape and a word. Colour is never the only sign.

| Cord     | Light     | Dark      | Meaning                     |
| -------- | --------- | --------- | --------------------------- |
| Marigold | `#b87a00` | `#f3ae1b` | A person must act           |
| Cobalt   | `#4a68ff` | `#7d92ff` | In progress                 |
| Jade     | `#12875f` | `#35ad83` | Done or healthy             |
| Signal   | `#e8432e` | `#f0614e` | Failed, disputed or blocked |
| Mist     | `#7f8d88` | `#75675f` | Not started                 |

The [contrast tests](../../../packages/design-tokens/tests/tokens.test.ts) require at least 4.5:1 for text and 3:1 for state marks in both themes.

### Type, space and shape

- Geist is the only text face. Geist Mono shows times, hashes and code. `apps/web` already ships Geist under OFL-1.1.
- The sizes are 12, 13, 14 and 18 px. Interface text is 13 px, and Messages are 14 px.
- Rows are 28 px in the sidebar and 36 px in lists. On a phone, a row or button is 40 px or higher.
- Space uses steps of 4 px. Radii are 6 px for controls, 8 px for groups and 10 px for the frame.
- Lists use lines and no cards. A shadow shows only on a layer above the page.
- People have round avatars, and agents have square avatars.

### Motion

- A change of colour takes 100 ms. A menu or dialog takes 120 ms.
- Lists do not animate when live data arrives.
- With `prefers-reduced-motion`, nothing moves.

## Keyboard

| Key                                | Action                                                  |
| ---------------------------------- | ------------------------------------------------------- |
| `Mod+K`                            | Search, go to a place, or run an action                 |
| `G` then `R`, `W`, `A`, `L` or `S` | Go to Reports, Work, People and AI, Library or Settings |
| `J` and `K`                        | Next and previous row                                   |
| `Enter`                            | Open the row                                            |
| `Esc`                              | Close the pane, then the dialog                         |
| `S`                                | Share the open report or Channel                        |
| `C`                                | Create                                                  |
| `A` and `D`                        | Accept or decline. For an Approval, only move the focus |

Single keys do nothing while a person types. A person can turn them off in Settings.

## States

Each list has five designed states. They must not look the same.

| State     | What the person sees                              |
| --------- | ------------------------------------------------- |
| Loading   | Rows of the final height with no text             |
| Empty     | One sentence and one action                       |
| No match  | The active filters and "Clear filters"            |
| No access | Who can give access                               |
| Failed    | The cause and "Try again". Old data stays visible |

The Read-Only Lock, a scheduled Workspace Deletion and a lost live connection show in one line above the page. "Live" is the normal state, so it has no badge.

## Words

- Use the terms in [CONTEXT.md](../../../CONTEXT.md). Show their plain form on screen, such as "In review" for `submitted`.
- Show names and not identifiers. Show "in 5 hours". Put the exact time in a tooltip.
- A button says what happens. The message after it uses the same verb.

## UI SDK

Each interactive part comes from UI SDK through `@nech/ui`, as [ADR 0027](../../adr/0027-ui-sdk-hard-gate-and-beta-26-primitives.md) requires.

| Need                                              | Source                                                                                                |
| ------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Theme and density                                 | New wrapper of `preferences` with `createColorScheme`. It sets the saved theme before the first paint |
| Command menu with actions                         | `command`, with pages and shortcuts                                                                   |
| List and side pane                                | `resizable` with `autoSaveId`, and `drawer` on a phone                                                |
| Message actions                                   | New wrapper of `toolbar`                                                                              |
| Participant preview                               | New wrapper of `hover-card`                                                                           |
| Rows with selection                               | `listbox`, which is wrapped and has no use today                                                      |
| Long feeds and lists                              | `createVirtualizer` and `createStickToBottom` from `@ui-sdk/core`                                     |
| Table                                             | Static parts with `createGridFocus` from `@ui-sdk/core`                                               |
| Page header, state mark, empty state and skeleton | Static parts in `@nech/ui`, because UI SDK has no base for them                                       |

## How to know that it works

| Measure                                                  | Today                                      | Goal           |
| -------------------------------------------------------- | ------------------------------------------ | -------------- |
| Fixed controls in the sidebar for an owner with an agent | 26                                         | 14 or fewer    |
| Height of the empty composer area                        | 190 px                                     | 100 px or less |
| Pages with a create form above the work                  | 4                                          | 0              |
| Buttons in the Channel header                            | 7                                          | 3 or fewer     |
| Steps from opening the app to an approved Approval       | Not measured                               | 2              |
| Fields that ask for a UUID                               | Present in Memory, Governance and Activity | 0              |
| `axe-core` findings, both themes, desktop and phone      | One theme tested                           | 0              |

A person must still walk through the real flows. The prototype proves only layout, contrast and basic keyboard use.
