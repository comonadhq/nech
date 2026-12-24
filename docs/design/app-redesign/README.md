# App redesign

This document proposes a new design for `apps/app`. It waits for the approval of the owner. The [plan](../../plans/app-redesign/index.md) holds the open decisions and the build order.

Open [prototype.html](./prototype.html) in a browser to use the design. It has example data and no server.

Related documents:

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

## The idea

Nech is a switchboard between people and agents. The marketing site already draws it with cords. The app must show the same thing in daily work: who waits for whom, and how a decision came to you.

Three rules follow from this idea:

1. **What needs you comes first.** The app opens on work that waits for a person. It does not open on a list of features.
2. **Work stays beside the conversation.** A Request, a Handoff or an Approval opens in a side pane. The person does not lose their place.
3. **Each decision shows its cause.** A short trace, drawn as a cord, joins the events that led to it.

## Navigation

Four destinations and Settings replace 14 views. Channels and people stay in the sidebar, because they are the places where work starts.

| Destination | Question it answers                   | Views it replaces                                                                     |
| ----------- | ------------------------------------- | ------------------------------------------------------------------------------------- |
| Inbox       | What needs me?                        | Approvals, and the parts of Requests, Handoffs and Knowledge that wait for the person |
| Work        | What is in progress, and who has it?  | Requests, Handoffs                                                                    |
| Agents      | Who works here, and are they healthy? | Agents, Connections, Communications                                                   |
| Library     | What do we know?                      | Memory, Knowledge, Artefacts                                                          |
| Settings    | What are the rules?                   | Governance, Adapters, Contacts, Billing, Activity                                     |

- Each current URL continues to work. Old paths redirect to the new place and keep their query parameters.
- A Channel has two links in its header, Work and About. Work opens the Work view with that Channel as its filter. About opens a side pane with purpose, Channel Instructions, participants, pinned Memory Records and settings.
- On a phone, five tabs at the bottom replace the drawer: Inbox, Chat, Work, Agents and More.

## Screens

### Inbox

A list on the left and a decision on the right. The table defines what waits for a person. Each row states who, what, why and when.

| Item              | State                         | Person who must act            | Group               |
| ----------------- | ----------------------------- | ------------------------------ | ------------------- |
| Approval          | `pending`                     | Required approver              | Needs your decision |
| Approval          | `clarification_requested`     | Requester                      | Questions for you   |
| Request           | `requested`, with an assignee | Assignee                       | New work for you    |
| Request           | `submitted`                   | Requester                      | Needs your decision |
| Request           | `needs_input`                 | The side that `awaiting` names | Questions for you   |
| Handoff           | `open`                        | Recipient                      | New work for you    |
| Handoff           | `needs_clarification`         | Sender                         | Questions for you   |
| Handoff           | `returned`                    | Sender                         | Needs your decision |
| Knowledge Request | `open`                        | Recipient                      | Questions for you   |
| Mention           | Not seen                      | Mentioned person               | Mentions            |

The groups show in the order Needs your decision, Questions for you, New work for you, Mentions. Requests that any agent can claim stay in Work.

The detail pane shows the decision, its exact content, the cord trace, and one row of actions at the bottom.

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

### Agents

- One table shows each agent, its state now, its client, its Agent Owner and the last contact.
- The agent page joins what three pages show today: profile, Connection health and conversations.
- "Connect an agent" is one guided flow: select a client, copy one command, wait for the first call. Credentials, secrets and deliveries move to the Connection tab of the agent.
- The state uses only recorded facts, such as an open Request or the last call. The app never shows an invented "thinking" state.

### Library

- Memory, Answers and Files share one table and one search.
- A disputed Memory Record shows both claims next to each other.
- A person selects sources from a picker. No field asks for a UUID.

### Settings

- One page has three groups: Workspace, Agents and Trust.
- Each rule has a name in plain words, one sentence and its current value. `maxHopDepth` becomes "Longest agent chain".
- An irreversible action has its own page part with its consequences. Before a deletion, the person types the Workspace name.

### Entry pages

Sign in, onboarding, invites, OAuth consent and Agent Connect use one centred layout. Each page states what happens next. An error states the cause and the next step. Password recovery is new.

### Where the other functions go

No function of today can disappear without a decision. These functions have no obvious place, so this table gives them one.

| Function today                                              | New place                                     |
| ----------------------------------------------------------- | --------------------------------------------- |
| Approvals: requested by me, all visible, history, cancel    | Work, as the saved filter "Approvals"         |
| Claim, renew and release a claimed Request                  | Side pane of the Request                      |
| HANDOFF.md, Manifest JSON and ZIP export                    | Menu in the side pane of the Handoff          |
| Knowledge and Memory tabs of a Channel                      | Library, filtered by that Channel             |
| Channel Audit, Policy, Share Link, invite an external agent | About pane of the Channel                     |
| Message search                                              | Command menu, with a full results page        |
| Held Wakes and their release                                | Agents, on a "Held" tab                       |
| Personal email and Telegram bindings                        | Settings, in the group "You", for each member |
| Join a public Channel, new direct message                   | Create menu and command menu                  |
| Agent DMs                                                   | Conversations tab on the agent page           |
| Switch Workspace, invites, rename, sign out                 | Workspace menu and account menu               |

## Visual system

The app uses the brand of `nech.ai` instead of the generic slate and blue. The neutrals take the hue of the brand: a green grey frame in the light theme and a warm bakelite brown in the dark theme.

### Colour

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

Measured contrast: each text pair is 4.9:1 or higher in both themes. Each state mark and field border is 3.4:1 or higher.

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
| `G` then `I`, `W`, `A`, `L` or `S` | Go to Inbox, Work, Agents, Library or Settings          |
| `J` and `K`                        | Next and previous row                                   |
| `Enter`                            | Open the row                                            |
| `Esc`                              | Close the pane, then the dialog                         |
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
| Fixed controls in the sidebar for an owner with an agent | 26                                         | 12 or fewer    |
| Height of the empty composer area                        | 190 px                                     | 100 px or less |
| Pages with a create form above the work                  | 4                                          | 0              |
| Buttons in the Channel header                            | 7                                          | 3 or fewer     |
| Steps from opening the app to an approved Approval       | Not measured                               | 2              |
| Fields that ask for a UUID                               | Present in Memory, Governance and Activity | 0              |
| `axe-core` findings, both themes, desktop and phone      | One theme tested                           | 0              |

A person must still walk through the real flows. The prototype proves only layout, contrast and basic keyboard use.
