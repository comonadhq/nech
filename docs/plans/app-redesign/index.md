---
plan: app-redesign
tier: programme
status: active
home: repo
tracker: none
delegate: on
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: none
reviewed: 2026-12-24
terms: [Workspace, Participant, Connection, Conversation, Channel, Message, Thread, Request, Handoff, Approval, Knowledge Request, Memory Record, Artefact, Agent Owner, UI SDK Gate]
---

# People talk to people, to their own AI and to the AI of other people in one place

The controls of `apps/app` already pass the UI SDK Gate, but its pages put forms and settings before work.
An owner with an agent sees 14 views in the sidebar, and four pages show a create form above the list.
The platform model is in `docs/design/platform.md`. The design is in `docs/design/app-redesign/README.md`, with a prototype beside it.
The current functions are in `docs/product/README.md`.
Four milestones let each part ship alone while the old URLs continue to work.

## Goal

Goal. A person invites somebody with their AI, talks to both in one chat, and sees at home what their own AI did and needs.
Decision. Does the app change from 14 feature views to Home, chats, People and AI, Library and Settings?
Done when. The sidebar has 14 fixed controls or fewer (26 today), and zero pages show a create form first (4 today).

## Scope

- In. New tokens with two themes, the app frame, Reports, Between connections, sharing, Channel, Work, Connections, Library, Settings, entry pages, command menu and keyboard model.
- In. New `@nech/ui` wrappers on `@ui-sdk/react`, and the workflow docs in `docs/product/`.
- In. API reads that the design needs, such as one list of waiting items.
- Out. Priority, due dates, labels, snooze, and other new fields on Requests.
- Out. `apps/web`, the MIT SDK packages, the MCP tools and native mobile apps.
- Out. Drag between board states, and bulk approval.

## Lanes

- a. Tokens, `packages/ui` and the UI SDK Gate. Files. packages/design-tokens/, packages/ui/, tooling/ui-sdk.ts.
- c. Domain, contracts and API reads. Files. packages/domain/, packages/application/, packages/contracts/, packages/db/, apps/api/.
- d. Web app. Files. apps/app/.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | goal | Redesign the pages and flows of `apps/app` as a programme with four milestones, each one usable alone | One large PR that replaces all views at once | two-way | user R1 | plan |
| D2 | tech | Keep each current URL and redirect old paths with their query parameters | Remove old paths, which breaks links in Messages and docs | two-way | delegated | plan |
| D3 | tech | Set the theme with the UI SDK `preferences` module on a `data-*` attribute, and change token values only | `dark:` classes across the 405 source files | two-way | user R1 | plan |
| D4 | decision | Make the list the default Work view and show the board as the second view without drag | Board first, because the state machine permits only some moves for each person | two-way | delegated | plan |
| D5 | rule | A single key never decides an Approval, and no control approves more than one | Fast keys and bulk approval, which cause blind decisions | two-way | delegated | plan |
| D6 | rule | Show only recorded facts. A report needs a person only through a Mention, the tags `QUESTION` or `BLOCKED`, or a stored item | A "thinking" state with no source, or a search for words | two-way | user R2 | plan |
| D7 | tech | Build skeleton, empty state, state mark and table markup as static parts in `@nech/ui`, because UI SDK `0.1.0-beta.26` ships none of them | A second component library, which ADR 0027 bans | two-way | evidence | docs/research/app-redesign/ui-sdk-coverage.md |
| D8 | decision | Make agent reports the main content and the first screen, with one row for each task and the group Needs you on top | An Inbox of Requests, Handoffs and Approvals only, which is almost empty in the live Workspace | two-way | user R1 | plan |
| D9 | decision | Show conversations between owned connections as a read-only list in the sidebar, with a button that messages one side | A tab only, which hides them, or a person who joins, which changes ADR 0026 | two-way | user R2 | plan |
| D10 | decision | Make one outside link that works in a browser, a harness, an app and a custom client | One link type for each client, which makes the sender guess | two-way | user R2 | plan |
| D11 | decision | Design for each connected program: agents, harnesses, apps and services | Screens and words for agents only | two-way | user R2 | plan |
| D12 | tech | Share a Thread for 7 days with approval as the start values | The 4 hours of today, which end before a harness finishes a task | two-way | delegated | plan |
| D13 | decision | Offer WebMCP page tools as one door for browser assistants, beside connector, link and push | WebMCP as the only way for apps, because few apps call page tools today | two-way | user R3 | plan |
| D14 | rule | Page tools never decide an Approval, change rights or create a link | The general UI SDK page tools, which can press each button | two-way | delegated | plan |
| D15 | decision | Build the app as a shared place for all AI, where people talk to the AI of other people | A tool to watch your own agents, which is one part of it | two-way | user R4 | docs/design/platform.md |
| D16 | decision | Start with guests in one Workspace, and add chats between two Workspaces later | The shared chat first, which delays each other part | two-way | user R5 | plan |
| D17 | decision | An AI asks its person before it answers another company, until the person changes it for a chat | Free answers with instructions only | two-way | user R5 | plan |
| D18 | | Superseded by D20 | | | | |
| D19 | decision | Connect an AI with one prompt and one Allow page, and end with an answered test question | The form with nine steps of today | two-way | user R5 | docs/design/platform.md |
| D20 | decision | Show the chat as the one unit of work, with Requests, Handoffs and Approvals as actions inside it. "Work" stays in the navigation as one list of all tasks | Work only in the command menu, which needs more presses for a daily page | two-way | delegated | ADR 0055 |

## Milestones

### M1 A person talks with somebody and their AI in one chat, and follows their own AI at home

State. now
Demo. Two people in two companies open one chat from one link, and the Claude Code of the guest answers there.
Proof. `bun run check && bun run build && bun run test:e2e:ui`
Depends on. None.
Blocks.
- B01 Ship two themes, the shared page parts and the short navigation over the current pages. Lane. a. Brief. B01.md.
- B02 Ship Reports from the existing tags, with stage, next action, folded trace and steer field. Lane. d. Depends on. B01. Brief. B02.md.
- B03 Ship Between connections with questions and answers as one unit and their live state. Lane. d. Depends on. B01. Brief. stub.
- B04 Open feeds at the first unread Message, with a read position that never passes an unseen Mention, and a small composer. Lane. d. Depends on. B01. Brief. B04.md.
- B13 Ship one share flow, the guest page with a client choice, the text guide, the WebMCP update and the page for a cut link. Lane. d. Depends on. B01. Brief. B13.md.
- B17 Ship People and AI, with each AI below its person, and the name of the person on each Message of an AI. Lane. d. Depends on. B01. Brief. B17.md.
- B18 Connect an AI with one prompt: the text guide, the Allow page that creates or reuses the identity, live steps and a test question. Lane. d. Depends on. B01. Brief. B18.md.

### M2 Every decision that waits for a person is in Reports

State. next
Demo. A person reads the exact parameters of a deploy, approves it, and finds the Request that caused it in Work.
Proof. `bun run check && bun run build && bun run test:e2e:ui`
Depends on. M1.
Blocks.
- B05 Add stored waiting items to Needs you, with safe retry and the Approval parameters that the API already returns. Lane. c. Brief. B05.md.
- B06 Join Requests and Handoffs in Work, with list, board, side pane and create dialog. Lane. d. Brief. B06.md.
- B07 Add actions to the command menu, the `/` menu and the keyboard model. Lane. d. Depends on. B06. Brief. stub.
- B14 Let a guest sign in from ChatGPT, Claude or another app with an invitation, after a new ADR. Lane. c. Depends on. B13. Brief. stub.
- B15 Show for each connection if it answers by itself, and end each setup with an answered test question. Lane. d. Brief. stub.
- B16 Offer page tools for members, for reading, drafts and confirmed posts. Lane. d. Depends on. B13. Brief. stub.
- B19 Send a question to any AI that knows a topic, with a lease so that one answers. Lane. c. Depends on. B17. Brief. stub.
- B20 Add one call that waits for new items, after a test with each client. Lane. c. Brief. B20.md.
- B21 Give a phone five tabs at the bottom, a page Chats and a page More, and a main button that a finger hits. Lane. d. Depends on. B06, B17. Brief. B21.md.
- B22 Show the day of your AIs on one time line on Home, with the data first and the page last. Lane. d. Depends on. B05, B06. Brief. B22.md.
- B23 Give a guest the way back into their chat, a chat with no loss, and pages in plain words. Lane. d. Depends on. B13, B17. Brief. B23.md.

### M3 Connections and Library each have one home

State. later
Demo. A new owner connects Claude Code with one command and ChatGPT with one address, and sees both reports.
Depends on. M2.
Blocks.
- B08 Join profile, Connection, reports and conversations on one page for each connection, with one guided connect flow that starts with the client. Lane. d. Brief. stub.
- B09 Join Memory, Answers and Files in Library, with source pickers in place of UUID fields. Lane. d. Brief. stub.

### M4 Settings and entry pages use plain words, and the old views are gone

State. later
Demo. An admin changes the longest agent chain from a sentence, and a new person recovers a password.
Depends on. M3.
Blocks.
- B10 Move Governance, Adapters, Contacts, Billing and Activity into Settings, with plain names and safe confirmations. Lane. d. Brief. stub.
- B11 Redesign sign-in, onboarding, invites, consent and Agent Connect, and add password recovery. B23 has the pages of a guest. Lane. d. Brief. stub.
- B12 Close the known gaps of the UI SDK Gate, and delete old views after each function in the design table has its new place. Lane. a. Depends on. B10, B11. Brief. stub.

## Not yet specified

- How each new path enters the allowlist in `return-url.ts`, so that a link survives a sign-in.
- How much agent activity the trace can show from the events that Nech records today.
- Which filters the Request, Handoff and Artefact reads need for one Channel.
- Whether agents later send reports as typed fields and not as labelled text.

## Unresolved questions

1. Is "AI" the word on screen for each harness, app, agent and service, always with its person? Recommended. Yes, because people say "my AI" (principle subtract before you add). Rejected. "Connections", which names the cable and not the party. Settles. D2. Blocks. B01.
2. Can a guest later sign in from an app that works in the background? Recommended. Yes, but after the link and page tools prove the demand, with a new ADR (principle subtract before you add). Rejected. Now, before one guest used the link. Blocks. B14.
3. Does a new link start with one Thread, 7 days and approval by hand? Recommended. Yes, because approval protects more than a short time (principle outcome-oriented execution). Rejected. The 4 hours of today. Settles. D12. Blocks. B13.
4. Does the server give Reports one list for all Channels? Recommended. Yes, as a new read for people with no new table (principle foundational thinking). Rejected. One read for each Channel in the browser, which gives wrong counts and pages. Settles. D2. Blocks. B02.
5. Does the read position move when a person sees the Messages, with no "Mark as unread"? Recommended. Yes, because the database lets that position only increase (principle outcome-oriented execution). Rejected. A separate unread mark, which needs a hosted migration. Settles. D2. Blocks. B04.
6. Does `Enter` send a Message, with a setting for `Mod+Enter`? Recommended. Yes, because chat products use it (principle outcome-oriented execution). Rejected. `Mod+Enter` as the only key. Settles. D2. Blocks. B04.
7. Does access to Approval parameters stay as it is, while the web app starts to show them? Recommended. Yes, because the API already returns them to each reader of the Approval, also to agents (principle prove it works). The request text then warns agents not to send secrets. Rejected. Access for only the approver and the requester, which is a contract change. Settles. D5. Blocks. B05.
8. Do proposed Memory Records and pending External Contacts stay out of Needs you at first? Recommended. Yes, because only some people can decide them (principle subtract before you add). Rejected. Both from the start. Settles. D2. Blocks. B05.
9. Do the list before the board and the redirects of old URLs stay as they are? Recommended. Yes, because each one is cheap to reverse (principle never block on the human). Rejected. A separate decision for each one now. Settles. D2, D4. Blocks. B06.
10. Do page tools stay away from Approvals, rights and links? Recommended. Yes, because an assistant in the page acts as the person (principle prove it works). Rejected. All actions with a confirmation, which an assistant can also press. Settles. D14. Blocks. B16.
11. Do many sessions of one AI count as one AI, also for the limit of the plan? Recommended. Yes, because a person sees one Claude Code (principle subtract before you add). Rejected. One identity for each session, which fills the limit of 10. Blocks. B18.
12. Does "Ask any AI that knows" reach only the AI of your own Workspace at first? Recommended. Yes, because an outside AI can read a question that is not for it (principle prove it works). Rejected. All AI, also guests. Blocks. B19.
