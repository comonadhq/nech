# Midday and Ramp Glass: patterns for the app redesign

This file records what two reference products do and which patterns fit Nech. The owner names both products as the inspiration for the redesign.

## Read this first

- Midday is in wind-down or already closed. On 2026-05-07 its founders said that Midday joins Ramp and that the product winds down over the next three months ([post][m-joining]). That period ended in August 2026. Inference. The closure itself is Not confirmed. Use Midday as a design reference, not as a live product to follow.
- Ramp Glass is no longer only internal. Ramp opened early access to other companies on 2026-10-13 ([launch post][g-launch]).
- The two references now sit under one company. Inference. Their designs can converge.
- The Midday facts come from its public source at one commit. Nobody ran the app for this research.
- The Glass facts come from the full text of help pages and posts, and from the images and the film on the [product page][g-product]. Nobody used the product. The images are promotional, so this file gives no exact Glass pixel, font or colour value.

### Licence

- The Midday `LICENSE` file is the GNU AGPL version 3 ([licence][m-license]).
- The Midday README limits that grant to non-commercial use and asks commercial users to get a separate licence ([README][m-readme]).
- The two statements conflict for commercial use. A person with legal authority must resolve that conflict before any reuse.
- Do not copy Midday code into this repository, which ships under AGPL with MIT packages. AGPL code cannot go into the MIT packages. Any copy needs a licence review first.
- The values below are observations. They are not values to paste into `packages/design-tokens`.
- Ramp publishes no Glass source that this research found. Treat Glass as proprietary. Not confirmed.

## Midday

### What it is

Midday is a finance workspace for freelancers, contractors, consultants and solo entrepreneurs, with public source ([README][m-readme]). It has transactions, an inbox for receipts, invoices, time tracking, customers, files and an assistant ([main menu][m-menu]). A later post describes agents that run on a schedule, in private beta ([Midday Computer][m-computer]).

### Navigation model

- One fixed left rail holds ten items. It starts with Overview and ends with Settings ([main menu][m-menu]).
- The rail is 70 px wide. It grows to 240 px on hover and covers the content ([sidebar][m-sidebar], [shell][m-shell]).
- Child items show only when the rail is wide and the person opens the parent ([main menu][m-menu]).
- The company switcher sits at the bottom of the rail ([sidebar][m-sidebar]).
- The top bar has search on the left. It has connection status, notifications and the user menu on the right ([header][m-header]).
- Record details open in a right sheet, so the list stays in place. The sheet is at most 520 px wide ([sheet][m-sheet]).

### Layout and density

| Element                                 | Value in source        | Source                                                 |
| --------------------------------------- | ---------------------- | ------------------------------------------------------ |
| Rail, closed and open                   | 70 px and 240 px       | [sidebar][m-sidebar]                                   |
| Top bar height                          | 70 px                  | [header][m-header]                                     |
| Rail item and child item height         | 40 px and 32 px        | [main menu][m-menu]                                    |
| Customer row and invoice row height     | 45 px and 57 px        | [customer row][m-row], [invoice table][m-invoicetable] |
| Inbox row and gap                       | 90 px and 16 px        | [inbox view][m-inbox]                                  |
| Assistant reading column                | 680 px maximum         | [chat view][m-chatview]                                |
| Side canvas beside the assistant        | 650 px                 | [chat view][m-chatview]                                |
| Button height, small, default and large | 32 px, 36 px and 40 px | [button][m-button]                                     |
| Command menu                            | 740 px by 535 px       | [search modal][m-searchmodal]                          |

Work lists are dense, and the start page is open. Inference. This contrast makes the start page calm without a loss of data in the lists.

### Typography and colour

- The app uses Hedvig Letters Sans for text and Hedvig Letters Serif for display, both at weight 400 ([layout][m-layout]).
- The greeting is 38 px serif. It is the largest text on the start page ([welcome section][m-welcome]).
- The status text in the inbox is 10 px, and the assistant trace is 11 px ([inbox status][m-inboxstatus], [tool group][m-tools]).
- The light theme uses a white page with warm grey cards. The dark theme uses a near-black page at 5% lightness with cards at 7% ([tokens][m-tokens]).
- Structure comes from 1 px borders. Most surfaces have square corners, although the radius token is `0.5rem` ([tokens][m-tokens], [button][m-button]).
- Colour is rare. One yellow dot marks an unseen notification and a suggested match ([notifications][m-notify], [inbox status][m-inboxstatus]).
- Dark muted text has the same 38% lightness as light muted text ([tokens][m-tokens]). The computed contrast is 3.1:1 on the dark page and 6.2:1 on the light page. The dark value fails the 4.5:1 minimum for body text.

### List and detail patterns

- The inbox is a list and a detail pane side by side. The first item opens by default ([inbox view][m-inbox]).
- Each row has a name, a date, an amount and one status label. The status label explains itself in a tooltip ([inbox item][m-inboxitem], [inbox status][m-inboxstatus]).
- A row that is still in process shows a skeleton in the final row shape ([inbox item][m-inboxitem]).
- Shift-click selects a range. Command-click adds one item ([inbox item][m-inboxitem]).
- A selection opens a floating bar at the bottom with the count, the clear action and a delete action that asks for confirmation ([bulk actions][m-bulk]).
- New rows arrive in place and animate once ([inbox view][m-inbox]).
- The notification panel has two tabs, Inbox and Archive. An open panel marks items as seen, and archive is a separate act ([notifications][m-notify]).

### Command menu and keyboard

- `Cmd+K` opens one dialog for search and commands ([search modal][m-searchmodal]).
- Results are in groups by type. Create actions sit in the same group as the records of that type ([search][m-search]).
- A running timer moves its group to the top ([search][m-search]). Current work changes the order of the menu.
- Row actions, such as copy link, show on hover and on keyboard selection ([search][m-search]).
- A footer shows the arrow and enter keys ([search footer][m-searchfooter]).
- The up and down keys move through the inbox, and the detail pane follows ([inbox view][m-inbox]).

### Agent patterns

- **Delegation:** a person describes an agent in plain language. Four ready agents have set schedules ([Midday Computer][m-computer]).
- **Status:** one line shows the current step as a plain verb phrase, such as `Looking up invoices` ([tool labels][m-labels], [tool group][m-tools]).
- **Activity trace:** after the work, the steps fold into one line such as `Used 4 tools`. A click opens the list. One step shows only its name and does not open ([tool group][m-tools]).
- **Trace defect:** the folded line shows a check mark when each step is complete or failed. A failure looks like a success ([tool group][m-tools]).
- **Run record:** the post says that each run keeps the tools, the returned data and the decisions ([Midday Computer][m-computer]).
- **Human approval:** a scheduled agent proposes an action and stops. The person gets a notice in the app, by email or in iMessage, and then approves or rejects. The post confirms approval in iMessage. Approval by email is Not confirmed ([Midday Computer][m-computer]).
- **Weak gate:** the assistant is told in its prompt to ask before it sends or deletes ([prompt][m-prompt]). A prompt is an instruction, not an enforced control.
- **Review:** a suggested match shows the proposed record, a confidence percentage and two buttons, Decline and Confirm ([suggested match][m-match]).
- **Side canvas:** an invoice opens beside the conversation as the assistant edits it ([chat view][m-chatview]).
- **Not confirmed.** The post says that a screen to manage agents and proposals was still planned ([Midday Computer][m-computer]). The dashboard source at the cited commit has no route for it.

### Empty and onboarding states

- Each empty state has a title, one sentence and at most one action ([table empty states][m-empty]).
- The states differ by cause. No data, no search result and finished work have different text ([table empty states][m-empty]).
- An empty inbox with a live connection says that the app checks again several times each day ([inbox empty states][m-inboxempty]).
- Onboarding has up to seven steps. It skips the name step and the company step when the data exists ([onboarding][m-onboarding]).
- The bank step and the inbox step have a `Skip for now` button. The MCP step has a next button and the chat step has `Finish` ([onboarding][m-onboarding]).
- One step connects AI tools through MCP, and one step connects chat apps ([onboarding][m-onboarding]).

### Motion

- The rail opens in 200 ms ([sidebar][m-sidebar]). A sheet opens in 300 ms and closes in 200 ms ([sheet][m-sheet]).
- A shimmer on the current step shows live work ([tool group][m-tools]).
- The start page changes its summary sentence every 6 seconds and stops on hover ([welcome section][m-welcome]).
- A text search of the dashboard and UI package source found no reduced-motion rule at the cited commit. Not confirmed for library defaults.

### Theme

The person can choose light, dark or system ([theme switch][m-theme]). Both themes use the same token names ([tokens][m-tokens]).

## Ramp Glass

### What it is

Glass is a shared AI workspace for a full company, not only for engineers. It connects company knowledge, teammates and models from more than one provider ([product page][g-product]). It runs in the browser, in a Mac app and in Slack ([product page][g-product]).

### What is known and what is not known

| Topic                                                                  | State                                                                                                                                                             |
| ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Current behaviour and labels                                           | Known from Ramp help pages and the changelog                                                                                                                      |
| Purpose and principles                                                 | Known from the launch post by Eric Glyman ([launch post][g-launch])                                                                                               |
| The internal version of April 2026                                     | Partly known. The primary article is by Seb Goddijn ([X article][g-goddijn]). X returned no text, so this file uses secondary reports                             |
| General layout, light colours and status style                         | Known from the images and the film on the [product page][g-product]                                                                                               |
| Exact pixel sizes, font names, colour values, radius and motion timing | Not confirmed. No source gives them                                                                                                                               |
| Light and dark themes                                                  | Not confirmed. The Appearance page has a keyboard focus option ([changelog][g-changelog]), but no source names a theme choice. The images show a light theme only |
| Split panes, headless mode, Dojo and Sensei in the public product      | Not confirmed. They come from reports about the internal version                                                                                                  |

### Principles

- Learn a thing once. Work in one chat history is lost to the company, so Glass starts from shared knowledge ([launch post][g-launch]).
- Hide the setup but keep the full capability. This is a secondary restatement of the Goddijn article ([Litman][g-litman]).
- Let the product teach during real work, and let one person's gain help each person. This is also a secondary restatement ([Litman][g-litman]).
- Setup, not model quality, stopped most people. This is a secondary report of a Glyman post ([AIM][g-aim], [X post][g-glyman]).

### Navigation model

- The sidebar has two tabs, Home and Spaces ([changelog][g-changelog], 14 November). The images show them as two rows below a `New chat` button ([product page][g-product]).
- One image shows sidebar groups in this order: `Needs you`, `Folders`, `Recents`. `Needs you` lists prepared actions and a mention, each with its source below ([product page][g-product]).
- Spaces lists the private space and the shared spaces that the person joined ([changelog][g-changelog]).
- A person can pin chats and spaces in a set order. New activity does not move them ([changelog][g-changelog], 2 November).
- A person can group chats by time or by space, and can put chats in folders ([changelog][g-changelog]).
- Each space has a home page with Files, Automations and Chats tabs ([changelog][g-changelog], 4 November). A later image shows Overview, Files, Automations, Chats and Apps ([product page][g-product]).

### Layout and density

- Exact values: Not confirmed.
- The images show a narrow sidebar, one main panel with a breadcrumb and a `Share` control, and a file viewer on the right ([product page][g-product]).
- The film shows Home as one centred column, with the composer above the cards ([product page][g-product]).
- The internal version had split panes, file tabs and a layout that returned in the next session ([Litman][g-litman]). Secondary report.
- The current file viewer has tabs, and an Open file control beside them ([changelog][g-changelog], 20 November).

### Typography and colour

The images show a warm grey sidebar, a near-white main panel, thin borders and one sans-serif type family. Colour is small: status dots, icons and avatars ([product page][g-product]). Font names and colour values are Not confirmed.

### List and detail patterns

- Home has a Feed of cards that suggest next steps ([get started][g-start]).
- A card can hold a draft that the person edits and sends in place ([changelog][g-changelog], 23 November).
- Some cards show the source messages behind the suggestion ([changelog][g-changelog], 23 November).
- `Ask about this` opens the card context in a personal chat before any action ([get started][g-start]).
- The person archives a card and can undo that ([changelog][g-changelog], 17 December).
- `Filter chats` hides automation runs in a shared space ([changelog][g-changelog], 12 November).

### Command menu and keyboard

- `Cmd+K` or `Ctrl+K` searches, or starts a new question ([changelog][g-changelog], 23 to 26 October).
- In a space chat, `/` finds files, and `@` finds people and plugins ([changelog][g-changelog], 17 December).
- Keyboard focus indicators are an option in Appearance ([changelog][g-changelog], 20 November).

### Agent patterns

- **Delegation:** a person gives a task in a chat. After it works, the person saves it as a workflow or a scheduled automation ([workflows][g-workflows], [automations][g-auto]).
- **Many people in one chat:** the film shows each sender with an avatar and a name, and a line when a person joins ([product page][g-product]).
- **Shared work:** a teammate can join a session, see all of it and continue the work ([launch post][g-launch]).
- **Status:** in Slack, Glass reacts to the request and shows `Working` ([changelog][g-changelog], 28 October).
- **Activity trace:** the promotional films show one live line, such as `Updating deck`, with a moving dot icon. After the work, the line becomes `Worked for 5s` with an arrow ([product page][g-product]). The content behind the arrow is Not confirmed. Automations have a Run history ([automations][g-auto]).
- **Human approval:** some actions show a card with `Approve` and `Deny` ([access][g-access]).
- **Approval limit:** Ramp says that a prompt does not come before every change or send ([access][g-access], [plugins][g-plugins]).
- **Access requests:** a person chooses `Allow` or `Skip` ([plugins][g-plugins]). A time-based request shows its duration before the person accepts it ([access][g-access]).
- **Access levels:** Off, Read only and Allow all ([plugins][g-plugins]).
- **Review:** the help page asks for a test in a chat first ([automations][g-auto]). The person then examines the instructions, the account, the recipients and the time zone.
- **Real runs:** `Run now` is a real run, not a test ([automations][g-auto]).
- **Audience:** each person who can read a space can read its chats. A linked Slack thread can show replies to people outside the space ([access][g-access]).
- **Company guidance:** one admin-managed file goes into each chat. Each space can also have one guide ([how Glass works][g-how]).
- **Headless work:** in the internal version, a person could answer permission requests by phone ([Litman][g-litman]). Secondary report.
- **Cost:** the launch post describes project meters and limits ([launch post][g-launch]). Their design is not confirmed.

### Empty and onboarding states

- The first step is a real task, not a tour ([get started][g-start]).
- The first prompt asks for a draft that stays in the chat for review ([get started][g-start]).
- Home can suggest apps to connect when no app is connected or when no card is left ([changelog][g-changelog], 6 December).
- `Look again` checks for new cards at once ([changelog][g-changelog], 7 December).
- An import prompt moves preferences from another AI tool ([move to Glass][g-move]).

### Motion and theme

The film shows a moving dot icon while Glass works ([product page][g-product]). Durations, easing and a dark theme are Not confirmed.

## Patterns to adopt

The "Where it applies" column names routes under `apps/app/src/app/w/[workspaceSlug]/`. Each fit is an Inference from the product evidence and the terms in `CONTEXT.md`.

| Pattern                                                                        | Source product                                                                                                                                   | Why it fits a chat and work network for people and agents                                                                                                          | Where it applies                                                  | Risk                                                                                                    |
| ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| 1. A Home that lists what needs this person, with the next action on each card | Both: Glass Feed ([get started][g-start]), Glass `Needs you` group ([product page][g-product]) and Midday summary ([welcome section][m-welcome]) | Agents make more work than a person can read by channel. One short list shows Approvals, Requests and Knowledge Requests that wait                                 | The workspace index, which now redirects to the last conversation | A long or noisy list becomes a second inbox. Rank by obligation and show a limit                        |
| 2. Two sidebar modes, one for personal attention and one for shared places     | Glass ([changelog][g-changelog])                                                                                                                 | It separates "what waits for me" from "where work happens". It also shortens a menu that now lists up to 14 views                                                  | Workspace sidebar and mobile navigation                           | People can lose a page they know. Keep each current URL                                                 |
| 3. Approval as a stop, with the exact action on the card                       | Midday proposal ([Midday Computer][m-computer]) and Glass card ([access][g-access])                                                              | An Approval already binds an action, its parameters and an Artefact hash. The card must show that binding in full                                                  | `approvals`, and the Approval Card in a conversation              | A bulk approve control would cause blind approval. Do not add one                                       |
| 4. One status line for live work, then a folded trace                          | Midday ([tool group][m-tools]) and the Glass films ([product page][g-product])                                                                   | People see progress, but tool steps do not fill the conversation                                                                                                   | Agent Messages, Requests                                          | Do not fold a failure behind a check mark. Show only steps that an agent reports                        |
| 5. Plain verb labels for steps                                                 | Midday ([tool labels][m-labels])                                                                                                                 | A person without technical knowledge can read `Checking the invoice`. A raw tool name does not help them                                                           | The trace, Requests timeline                                      | Labels from an external agent are untrusted text. Provide a safe default                                |
| 6. Show the audience before a person or agent posts                            | Glass ([access][g-access], [Slack][g-slack])                                                                                                     | A channel can include an External Contact or feed an Adapter. The sender must see who can read                                                                     | Conversation header, composer, Share Link dialog                  | A permanent warning becomes invisible. Show a change in audience strongly and the normal state quietly  |
| 7. A home page for each shared place                                           | Glass ([changelog][g-changelog])                                                                                                                 | A Channel has purpose, Channel Instructions, participants, Artefacts and open Requests. A new member needs these before the history                                | `channels/[channelSlug]`                                          | An extra step before the conversation. Open the conversation first and put the overview one action away |
| 8. Hide automatic work with one filter                                         | Glass ([changelog][g-changelog])                                                                                                                 | Agent traffic can bury human Messages                                                                                                                              | Message list, `communications`                                    | A hidden Message can hold a question. Always show Mentions and Approvals                                |
| 9. List and detail with arrow keys, range selection and a bottom action bar    | Midday ([inbox view][m-inbox], [bulk actions][m-bulk])                                                                                           | Review of many Requests or Memory Records needs speed and a stable place                                                                                           | `requests`, `approvals`, `memory`, `knowledge`                    | Bulk actions suit archive and assign. They do not suit Approval decisions                               |
| 10. One command menu for search, navigation and create                         | Both ([search][m-search], [changelog][g-changelog])                                                                                              | The app has a quick switcher that finds places and messages. Create actions let a person start work from any page                                                  | Quick switcher                                                    | Too many results. Keep groups by type and put current work first                                        |
| 11. One meaning for each composer key                                          | Glass ([changelog][g-changelog])                                                                                                                 | In Glass, `/` finds files and `@` finds people and plugins. Nech can be stricter: `@` selects a Participant and `/` selects an Artefact. This keeps Mentions clear | Message composer, which now has `@` only                          | People can expect commands after `/`. State the meaning in the menu                                     |
| 12. A calm base with one attention colour                                      | Midday ([tokens][m-tokens], [inbox status][m-inboxstatus])                                                                                       | Many senders and states compete in a chat. A quiet base makes "needs you" clear                                                                                    | All pages, through `packages/design-tokens`                       | One colour cannot show each state. Add text or an icon, and meet 4.5:1 contrast                         |
| 13. The Artefact opens beside the conversation                                 | Midday canvas ([chat view][m-chatview]) and Glass file viewer ([changelog][g-changelog])                                                         | People can discuss an output and see it at the same time                                                                                                           | Conversation pages, `artefacts`                                   | The thread drawer uses the same side. Define which panel wins on small screens                          |
| 14. Empty states by cause                                                      | Midday ([table empty states][m-empty], [inbox empty states][m-inboxempty])                                                                       | "No Requests", "no result" and "all done" need different next actions                                                                                              | Each list page                                                    | Do not promise a check or a schedule that the system does not run                                       |
| 15. First value from one real task                                             | Glass ([get started][g-start])                                                                                                                   | A person learns the network when an agent answers in a conversation, not from a tour                                                                               | `onboarding`, first Channel                                       | A new workspace has no agent. Connect one agent first and give a manual path                            |
| 16. A time limit in the access decision                                        | Glass ([access][g-access])                                                                                                                       | Share Links and Invitations already expire. The duration must be part of the decision, not a detail                                                                | Share Link dialog, `contacts`, `connections`                      | Expiry in the middle of work. Warn the owner and give a renew action                                    |

## Do not copy

- **A rail that opens on hover** ([sidebar][m-sidebar]). It covers content, and touch and keyboard users cannot use it in the same way. Use an explicit control.
- **Low contrast and 10 px status text** ([tokens][m-tokens], [inbox status][m-inboxstatus]). Approval and failure states need text that all people can read.
- **A check mark on failed work** ([tool group][m-tools]).
- **A zoom lock on mobile.** Midday sets the maximum scale to 1 ([layout][m-layout]).
- **Buttons with no base focus style** ([button][m-button]). Also do not make focus indicators optional, as Glass does ([changelog][g-changelog]).
- **A summary sentence that changes every 6 seconds** ([welcome section][m-welcome]). A person must not wait to see an obligation.
- **Approval by prompt text only** ([prompt][m-prompt]). The server must enforce an Approval.
- **Approval as an uncertain promise.** Glass cannot say that each send has a prompt ([access][g-access]). Nech must state which actions a Policy holds.
- **Finance widgets and big number cards** ([widget cards][m-cards]). Nech has obligations and conversations, not money totals.
- **A single-assistant chat layout.** Midday puts the person on the right and one assistant on the left ([messages][m-messages]). Nech has many people and agents, so each Message needs a visible sender.
- **A hidden model choice.** Glass Auto does not show which model answered ([models][g-models]). Nech must keep the sender and the Sender Harness visible.
- **Glass terms.** Do not import Space, Workflow or Feed as Nech terms. Use Channel, Channel Instruction, Request and Approval from `CONTEXT.md`.
- **Brand assets and code.** Do not copy names, logos, illustrations, fonts as a brand signal, exact palettes or source.

## Open questions

1. Can the owner provide an early access account for Glass? The public images show the general design, but not exact values, dark theme or error states.
2. Can the owner supply the text of the Goddijn article? It is the primary source for the internal version.
3. Which Midday quality does the owner want most: the calm look, the dense lists or the start page?
4. Does the redesign add a Home, or does the workspace index continue to open the last conversation?

## Sources

Access date for each source: 2026-12-24. The Midday source links point to commit `51587319`, dated 2026-06-13.

| Source                                                                                            | URL                                                                                                                                                           | Accessed   |
| ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------- |
| Midday repository                                                                                 | <https://github.com/midday-ai/midday>                                                                                                                         | 2026-12-24 |
| Midday licence file                                                                               | <https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/LICENSE>                                                                   | 2026-12-24 |
| Midday README, licence section                                                                    | <https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/README.md>                                                                 | 2026-12-24 |
| Midday update post                                                                                | <https://midday.ai/updates/joining-ramp>                                                                                                                      | 2026-12-24 |
| Midday update post                                                                                | <https://midday.ai/updates/midday-computer/>                                                                                                                  | 2026-12-24 |
| Midday source, `globals.css`                                                                      | <https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/packages/ui/src/globals.css>                                               | 2026-12-24 |
| Midday source, `layout.tsx`                                                                       | <https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/dashboard/src/app/%5Blocale%5D/layout.tsx>                            | 2026-12-24 |
| Midday source, `layout.tsx`                                                                       | <https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/dashboard/src/app/%5Blocale%5D/(app)/(sidebar)/layout.tsx>            | 2026-12-24 |
| Midday source, `sidebar.tsx`                                                                      | <https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/dashboard/src/components/sidebar.tsx>                                 | 2026-12-24 |
| Midday source, `main-menu.tsx`                                                                    | <https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/dashboard/src/components/main-menu.tsx>                               | 2026-12-24 |
| Midday source, `header.tsx`                                                                       | <https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/dashboard/src/components/header.tsx>                                  | 2026-12-24 |
| Midday source, `welcome-section.tsx`                                                              | <https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/dashboard/src/components/widgets/welcome-section.tsx>                 | 2026-12-24 |
| Midday source, `widget-cards.tsx`                                                                 | <https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/dashboard/src/components/widgets/widget-cards.tsx>                    | 2026-12-24 |
| Midday source, `chat-view.tsx`                                                                    | <https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/dashboard/src/components/chat/chat-view.tsx>                          | 2026-12-24 |
| Midday source, `chat-messages.tsx`                                                                | <https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/dashboard/src/components/chat/chat-messages.tsx>                      | 2026-12-24 |
| Midday source, `tool-call-group.tsx`                                                              | <https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/dashboard/src/components/chat/tool-call-group.tsx>                    | 2026-12-24 |
| Midday source, `chat-utils.ts`                                                                    | <https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/dashboard/src/components/chat/chat-utils.ts>                          | 2026-12-24 |
| Midday source, `search.tsx`                                                                       | <https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/dashboard/src/components/search/search.tsx>                           | 2026-12-24 |
| Midday source, `search-modal.tsx`                                                                 | <https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/dashboard/src/components/search/search-modal.tsx>                     | 2026-12-24 |
| Midday source, `search-footer.tsx`                                                                | <https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/dashboard/src/components/search/search-footer.tsx>                    | 2026-12-24 |
| Midday source, `inbox-view.tsx`                                                                   | <https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/dashboard/src/components/inbox/inbox-view.tsx>                        | 2026-12-24 |
| Midday source, `inbox-item.tsx`                                                                   | <https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/dashboard/src/components/inbox/inbox-item.tsx>                        | 2026-12-24 |
| Midday source, `inbox-status.tsx`                                                                 | <https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/dashboard/src/components/inbox/inbox-status.tsx>                      | 2026-12-24 |
| Midday source, `suggested-match.tsx`                                                              | <https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/dashboard/src/components/inbox/suggested-match.tsx>                   | 2026-12-24 |
| Midday source, `inbox-empty.tsx`                                                                  | <https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/dashboard/src/components/inbox/inbox-empty.tsx>                       | 2026-12-24 |
| Midday source, `inbox-bulk-actions.tsx`                                                           | <https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/dashboard/src/components/inbox/inbox-bulk-actions.tsx>                | 2026-12-24 |
| Midday source, `notification-center.tsx`                                                          | <https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/dashboard/src/components/notification-center/notification-center.tsx> | 2026-12-24 |
| Midday source, `row.tsx`                                                                          | <https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/dashboard/src/components/tables/customers/row.tsx>                    | 2026-12-24 |
| Midday source, `data-table.tsx`                                                                   | <https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/dashboard/src/components/tables/invoices/data-table.tsx>              | 2026-12-24 |
| Midday source, `empty-states.tsx`                                                                 | <https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/dashboard/src/components/tables/transactions/empty-states.tsx>        | 2026-12-24 |
| Midday source, `onboarding-page.tsx`                                                              | <https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/dashboard/src/components/onboarding/onboarding-page.tsx>              | 2026-12-24 |
| Midday source, `theme-switch.tsx`                                                                 | <https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/dashboard/src/components/theme-switch.tsx>                            | 2026-12-24 |
| Midday source, `button.tsx`                                                                       | <https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/packages/ui/src/components/button.tsx>                                     | 2026-12-24 |
| Midday source, `sheet.tsx`                                                                        | <https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/packages/ui/src/components/sheet.tsx>                                      | 2026-12-24 |
| Midday source, `prompt.ts`                                                                        | <https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/api/src/chat/prompt.ts>                                               | 2026-12-24 |
| Eric Glyman, Ramp blog, 2026-10-13, primary                                                       | <https://ramp.com/blog/introducing-glass>                                                                                                                     | 2026-12-24 |
| Ramp Glass product page, primary                                                                  | <https://ramp.com/glass>                                                                                                                                      | 2026-12-24 |
| Ramp Help Center                                                                                  | <https://support.ramp.com/get-started-with-glass/>                                                                                                            | 2026-12-24 |
| Ramp Help Center                                                                                  | <https://support.ramp.com/how-glass-works/>                                                                                                                   | 2026-12-24 |
| Ramp Help Center                                                                                  | <https://support.ramp.com/what-glass-can-access/>                                                                                                             | 2026-12-24 |
| Ramp Help Center                                                                                  | <https://support.ramp.com/create-and-manage-glass-automations/>                                                                                               | 2026-12-24 |
| Ramp Help Center                                                                                  | <https://support.ramp.com/save-and-reuse-glass-workflows/>                                                                                                    | 2026-12-24 |
| Ramp Help Center                                                                                  | <https://support.ramp.com/use-glass-in-slack/>                                                                                                                | 2026-12-24 |
| Ramp Help Center                                                                                  | <https://support.ramp.com/how-glass-chooses-models/>                                                                                                          | 2026-12-24 |
| Ramp Help Center                                                                                  | <https://support.ramp.com/manage-glass-plugins/>                                                                                                              | 2026-12-24 |
| Ramp Help Center                                                                                  | <https://support.ramp.com/glass-changelog/>                                                                                                                   | 2026-12-24 |
| Ramp Help Center                                                                                  | <https://support.ramp.com/move-to-glass/>                                                                                                                     | 2026-12-24 |
| Seb Goddijn, X article, April 2026. Not read, the server returns no article text without a script | <https://x.com/sebgoddijn/status/2042285915435937816>                                                                                                         | 2026-12-24 |
| Eric Glyman, X post, April 2026. Not read, the server returns no post text without a script       | <https://x.com/eglyman/status/2043362828178841860>                                                                                                            | 2026-12-24 |
| Analytics India Magazine, 2026-04-13, secondary                                                   | <https://analyticsindiamag.com/ai-news/ramps-ai-coworker-turns-employee-workflows-into-reusable-skills>                                                       | 2026-12-24 |
| Mike Litman, April 2026, secondary                                                                | <https://mikelitman.me/blog/ramp-ai-native>                                                                                                                   | 2026-12-24 |

[m-repo]: https://github.com/midday-ai/midday
[m-license]: https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/LICENSE
[m-readme]: https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/README.md
[m-joining]: https://midday.ai/updates/joining-ramp
[m-computer]: https://midday.ai/updates/midday-computer/
[m-tokens]: https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/packages/ui/src/globals.css
[m-layout]: https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/dashboard/src/app/%5Blocale%5D/layout.tsx
[m-shell]: https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/dashboard/src/app/%5Blocale%5D/(app)/(sidebar)/layout.tsx
[m-sidebar]: https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/dashboard/src/components/sidebar.tsx
[m-menu]: https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/dashboard/src/components/main-menu.tsx
[m-header]: https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/dashboard/src/components/header.tsx
[m-welcome]: https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/dashboard/src/components/widgets/welcome-section.tsx
[m-cards]: https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/dashboard/src/components/widgets/widget-cards.tsx
[m-chatview]: https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/dashboard/src/components/chat/chat-view.tsx
[m-messages]: https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/dashboard/src/components/chat/chat-messages.tsx
[m-tools]: https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/dashboard/src/components/chat/tool-call-group.tsx
[m-labels]: https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/dashboard/src/components/chat/chat-utils.ts
[m-search]: https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/dashboard/src/components/search/search.tsx
[m-searchmodal]: https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/dashboard/src/components/search/search-modal.tsx
[m-searchfooter]: https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/dashboard/src/components/search/search-footer.tsx
[m-inbox]: https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/dashboard/src/components/inbox/inbox-view.tsx
[m-inboxitem]: https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/dashboard/src/components/inbox/inbox-item.tsx
[m-inboxstatus]: https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/dashboard/src/components/inbox/inbox-status.tsx
[m-match]: https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/dashboard/src/components/inbox/suggested-match.tsx
[m-inboxempty]: https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/dashboard/src/components/inbox/inbox-empty.tsx
[m-bulk]: https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/dashboard/src/components/inbox/inbox-bulk-actions.tsx
[m-notify]: https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/dashboard/src/components/notification-center/notification-center.tsx
[m-row]: https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/dashboard/src/components/tables/customers/row.tsx
[m-invoicetable]: https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/dashboard/src/components/tables/invoices/data-table.tsx
[m-empty]: https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/dashboard/src/components/tables/transactions/empty-states.tsx
[m-onboarding]: https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/dashboard/src/components/onboarding/onboarding-page.tsx
[m-theme]: https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/dashboard/src/components/theme-switch.tsx
[m-button]: https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/packages/ui/src/components/button.tsx
[m-sheet]: https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/packages/ui/src/components/sheet.tsx
[m-prompt]: https://github.com/midday-ai/midday/blob/51587319f26a0ffaa9dfccab1920373cb65689b7/apps/api/src/chat/prompt.ts
[g-launch]: https://ramp.com/blog/introducing-glass
[g-product]: https://ramp.com/glass
[g-start]: https://support.ramp.com/get-started-with-glass/
[g-how]: https://support.ramp.com/how-glass-works/
[g-access]: https://support.ramp.com/what-glass-can-access/
[g-auto]: https://support.ramp.com/create-and-manage-glass-automations/
[g-workflows]: https://support.ramp.com/save-and-reuse-glass-workflows/
[g-slack]: https://support.ramp.com/use-glass-in-slack/
[g-models]: https://support.ramp.com/how-glass-chooses-models/
[g-plugins]: https://support.ramp.com/manage-glass-plugins/
[g-changelog]: https://support.ramp.com/glass-changelog/
[g-move]: https://support.ramp.com/move-to-glass/
[g-goddijn]: https://x.com/sebgoddijn/status/2042285915435937816
[g-glyman]: https://x.com/eglyman/status/2043362828178841860
[g-aim]: https://analyticsindiamag.com/ai-news/ramps-ai-coworker-turns-employee-workflows-into-reusable-skills
[g-litman]: https://mikelitman.me/blog/ramp-ai-native
