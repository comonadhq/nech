---
plan: app-redesign
tier: programme
status: draft
home: repo
tracker: none
delegate: off
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: none
reviewed: 2026-12-24
terms: [Workspace, Participant, Connection, Conversation, Channel, Message, Thread, Request, Handoff, Approval, Knowledge Request, Memory Record, Artefact, Agent Owner, UI SDK Gate]
---

# People open Nech on the work that waits for them and decide it in two steps

The controls of `apps/app` already pass the UI SDK Gate, but its pages put forms and settings before work.
An owner with an agent sees 14 views in the sidebar, and four pages show a create form above the list.
The design is in `docs/design/app-redesign/README.md`, with a prototype beside it.
The current functions are in `docs/product/README.md`.
Four milestones let each part ship alone while the old URLs continue to work.

## Goal

Goal. A person opens Nech, sees what waits for them, and decides it beside the conversation, in a light or dark theme.
Decision. Does the app change from 14 feature views to Inbox, Work, Agents, Library and Settings?
Done when. The sidebar has 12 fixed controls or fewer (26 today for an owner with an agent), and zero pages show a create form first (4 today).

## Scope

- In. New tokens with two themes, the app frame, Inbox, Channel, Work, Agents, Library, Settings, entry pages, command menu and keyboard model.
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
| D1 | goal | Redesign the pages and flows of `apps/app` as a programme with four milestones, each one usable alone | One large PR that replaces all views at once | two-way | default | plan |
| D2 | tech | Keep each current URL and redirect old paths with their query parameters | Remove old paths, which breaks links in Messages and docs | two-way | default | plan |
| D3 | tech | Set the theme with the UI SDK `preferences` module on a `data-*` attribute, and change token values only | `dark:` classes across the 405 source files | two-way | default | plan |
| D4 | decision | Make the list the default Work view and show the board as the second view without drag | Board first, because the state machine permits only some moves for each person | two-way | default | plan |
| D5 | rule | A single key never decides an Approval, and no control approves more than one | Fast keys and bulk approval, which cause blind decisions | two-way | default | plan |
| D6 | rule | Show only recorded agent facts | A "thinking" state with no source | two-way | default | plan |
| D7 | tech | Build skeleton, empty state, state mark and table markup as static parts in `@nech/ui`, because UI SDK `0.1.0-beta.26` ships none of them | A second component library, which ADR 0027 bans | two-way | evidence | docs/research/app-redesign/ui-sdk-coverage.md |

## Milestones

### M1 The app has a calm frame, two themes, a working feed and an Inbox

State. now
Demo. A person opens the app in the dark theme, sees four waiting items in the Inbox, and answers one without leaving the page.
Proof. `bun run check && bun run build && bun run test:e2e:ui`
Depends on. None.
Blocks.
- B01 Ship two themes, the shared page parts and the short navigation over the current pages. Lane. a. Brief. B01.md.
- B02 Open feeds at the first unread Message, with a read position that never passes an unseen Mention, and a small composer. Lane. d. Depends on. B01. Brief. stub.
- B03 Add one read of waiting items for the ten rows of the design table, and the Inbox with safe retry. Lane. c. Depends on. B01. Brief. stub.

### M2 People run Requests, Handoffs and Approvals from one place

State. next
Demo. A person reads the exact parameters of a deploy, approves it, and finds the Request that caused it in Work.
Proof. `bun run check && bun run build && bun run test:e2e:ui`
Depends on. M1.
Blocks.
- B04 Show the bound parameters that the API already returns, with redacted, long and stale states. Lane. d. Brief. stub.
- B05 Join Requests and Handoffs in Work, with list, board, side pane and create dialog. Lane. d. Brief. stub.
- B06 Add actions to the command menu, the `/` menu and the keyboard model. Lane. d. Depends on. B05. Brief. stub.

### M3 Agents and Library each have one home

State. later
Demo. A new owner connects an agent with one command and sees its first call on the agent page.
Depends on. M2.
Blocks.
- B07 Join profile, Connection and Communications on the agent page, with one guided connect flow. Lane. d. Brief. stub.
- B08 Join Memory, Answers and Files in Library, with source pickers in place of UUID fields. Lane. d. Brief. stub.

### M4 Settings and entry pages use plain words, and the old views are gone

State. later
Demo. An admin changes the longest agent chain from a sentence, and a new person recovers a password.
Depends on. M3.
Blocks.
- B09 Move Governance, Adapters, Contacts, Billing and Activity into Settings, with plain names and safe confirmations. Lane. d. Brief. stub.
- B10 Redesign sign-in, onboarding, invites, consent, Agent Connect and the Guest Web View, and add password recovery. Lane. d. Brief. stub.
- B11 Close the known gaps of the UI SDK Gate, and delete old views after each function in the design table has its new place. Lane. a. Depends on. B09, B10. Brief. stub.

## Not yet specified

- How each new path enters the allowlist in `return-url.ts`, so that a link survives a sign-in.
- How much agent activity the trace can show from the events that Nech records today.
- Which filters the Request, Handoff and Artefact reads need for one Channel.
- How the Inbox ranks items inside one group when a Workspace has hundreds of agents.

## Unresolved questions

1. Do five destinations replace the 14 views, and does the app open on Inbox? Recommended. Yes, because an owner has no view of waiting work today (principle outcome-oriented execution). Rejected. The current list with better styles, which keeps the main problem. Settles. D1. Blocks. B01.
2. Does the app use the cobalt and bakelite brand of `nech.ai` in a light and a dark theme? Recommended. Yes, because the site and the app look like two products today (principle foundational thinking). Rejected. The current slate and blue, or a black and white look that copies Vercel. Settles. D3. Blocks. B01.
3. Does access to Approval parameters stay as it is, while the web app starts to show them? Recommended. Yes, because the API already returns them to each reader of the Approval, also to agents (principle prove it works). The request text then warns agents not to send secrets. Rejected. Access for only the approver and the requester, which is a contract change. Settles. D5. Blocks. B04.
4. Does the read position move when a person sees the Messages, with no "Mark as unread"? Recommended. Yes, because the database lets that position only increase (principle outcome-oriented execution). Rejected. A separate unread mark, which needs a hosted migration. Settles. D1. Blocks. B02.
5. Does `Enter` send a Message, with a setting for `Mod+Enter`? Recommended. Yes, because chat products use it (principle outcome-oriented execution). Rejected. `Mod+Enter` as the only key. Settles. D1. Blocks. B02.
6. Does the server give the Inbox one list of waiting items? Recommended. Yes, as a new read for people with no new table (principle foundational thinking). Rejected. A merge of five lists in the browser, which gives wrong counts and pages. Settles. D1. Blocks. B03.
7. Do the other defaults stay as they are? They cover old URLs, list before board, and recorded agent facts only. Recommended. Yes, because each one is cheap to reverse (principle never block on the human). Rejected. A separate decision for each one now. Settles. D2, D4, D6. Blocks. B05.
8. Do proposed Memory Records and pending External Contacts also belong in the Inbox? Recommended. Not in the first version, because only some people can decide them (principle subtract before you add). Rejected. Both from the start. Settles. D1. Blocks. B03.
