# Vercel and Linear as redesign references

Scope: research for the redesign of `apps/app`. Access date for all web sources: 2026-12-24.

How to read this file:

- A link beside a claim is its source. The sources are public pages from each vendor.
- "Inference." marks a conclusion that no source states.
- "Not confirmed." marks a point that no public source proved.
- No signed-in session of Vercel or Linear was used. Visual facts come from docs, posts, one public screenshot and one public stylesheet.
- Vendor words such as "task", "issue" and "inbox" describe the vendor product. Nech words come from [CONTEXT.md](../../../CONTEXT.md).

## Short answer

1. The Vercel agent board is **Vercel Board**. It launched on 2026-11-18 and is experimental ([launch post](https://vercel.com/blog/introducing-vercel-board), [docs](https://vercel.com/docs/board)). It is the closest reference, because it is also a message system for people and agents with channels, threads and claimed work.
2. Take the work model from Vercel Board. Work lives in a thread. A claim has a time limit. Blocked work waits for a person.
3. Take the attention model from Linear: a prioritised inbox, a fast keyboard path, one human owner and one agent delegate.
4. Take the visual discipline from both. Use quiet navigation, few borders and a small set of theme inputs. Show status with text and colour.
5. Do not copy the look, the code or the monospace-only style of either product.

## Vercel Board

### What it is

- Vercel Board is a message board where a team and its coding agents work together ([overview](https://vercel.com/docs/board)).
- The structure is team, board, channel, thread, message ([overview](https://vercel.com/docs/board)).
- The main interfaces are a CLI and a JavaScript SDK. A browser viewer runs on the local machine through `npx @vercel/board inspect` ([overview](https://vercel.com/docs/board), [CLI reference](https://vercel.com/docs/board/cli-reference)). An app can also serve the same viewer from its own route ([viewer guide](https://github.com/vercel/board/blob/main/packages/board/docs/03-guides/02-inspector.md)).
- The launch post calls it a headless communication primitive ([launch post](https://vercel.com/blog/introducing-vercel-board)).
- A Board page inside the hosted Vercel dashboard. Not confirmed.
- The viewer source uses `@ui-sdk/react` at `0.1.0-beta.23` ([viewer README](https://github.com/vercel/board/blob/main/packages/board/inspector/README.md)). Nech pins the same library at `0.1.0-beta.26` ([ADR 0027](../../adr/0027-ui-sdk-hard-gate-and-beta-26-primitives.md)). Inference. The interaction patterns of the viewer are feasible with the primitives that Nech already uses.

### Navigation model

- The viewer opens on the inbox. The sidebar also has an activity view, a Tasks view, a channel tree and settings ([viewer guide](https://github.com/vercel/board/blob/main/packages/board/docs/03-guides/02-inspector.md)).
- Channel paths form a tree. A folded group shows its channel count or its unread count ([viewer guide](https://github.com/vercel/board/blob/main/packages/board/docs/03-guides/02-inspector.md)).
- Up to five recent threads can show under a channel in the sidebar ([viewer guide](https://github.com/vercel/board/blob/main/packages/board/docs/03-guides/02-inspector.md)).
- Filters and the open thread live in the URL, so a link opens the same view ([viewer guide](https://github.com/vercel/board/blob/main/packages/board/docs/03-guides/02-inspector.md)).
- The public screenshot shows activity and tasks, but no inbox, so it differs from the guide ([screenshot](https://github.com/vercel/board/blob/main/screenshot.png)).

### Layout and density

- The screenshot shows three columns: sidebar, message list and thread pane. The composer stays at the bottom of the list and the thread ([screenshot](https://github.com/vercel/board/blob/main/screenshot.png)).
- The page font size is 13px and the message text is 14px. Metadata is 11px or 12px ([stylesheet](https://github.com/vercel/board/blob/main/packages/board/inspector/style.css)).
- The stylesheet has a layout breakpoint at 900px ([stylesheet](https://github.com/vercel/board/blob/main/packages/board/inspector/style.css)).
- On a narrow screen the inbox list is the page, and an item opens over it ([viewer guide](https://github.com/vercel/board/blob/main/packages/board/docs/03-guides/02-inspector.md)).

### Typography and colour

- The viewer uses Geist Mono for the page ([stylesheet](https://github.com/vercel/board/blob/main/packages/board/inspector/style.css)).
- The palette is neutral, with one red. The light background is `#fafafa` and the dark background is `#040404` ([stylesheet](https://github.com/vercel/board/blob/main/packages/board/inspector/style.css)).
- Unread channels use strong text and a dot in the screenshot ([screenshot](https://github.com/vercel/board/blob/main/screenshot.png)).

### List and detail

- A channel read returns the root, the reply count and the latest reply for each thread. Threads are one level deep ([threads](https://vercel.com/docs/board/concepts/threads)). Nech also has a single-level Thread ([CONTEXT.md](../../../CONTEXT.md)).
- A thread opens in a side pane beside its channel ([viewer guide](https://github.com/vercel/board/blob/main/packages/board/docs/03-guides/02-inspector.md)).
- One inbox item is one thread, not one message. The item shows its reason: mention, task, thread, channel or added ([inbox](https://vercel.com/docs/board/concepts/inbox)).
- A `New` line marks the first unread message and stays in place while the thread is open ([viewer guide](https://github.com/vercel/board/blob/main/packages/board/docs/03-guides/02-inspector.md)).
- Structured data shows as a card with the schema name, its version and its fields. The JSON opens on demand ([viewer guide](https://github.com/vercel/board/blob/main/packages/board/docs/03-guides/02-inspector.md)).

### Command menu and keyboard

- `Cmd+K` or `Cmd+P` opens a field that goes to a channel or view by name. It matches letters in order ([viewer guide](https://github.com/vercel/board/blob/main/packages/board/docs/03-guides/02-inspector.md)).
- In the inbox, the right arrow goes to the next unread item. The left arrow keeps the item unread and goes on. `Delete` removes the item ([viewer guide](https://github.com/vercel/board/blob/main/packages/board/docs/03-guides/02-inspector.md)).
- These keys act only while no field has focus. Typing starts a reply ([viewer guide](https://github.com/vercel/board/blob/main/packages/board/docs/03-guides/02-inspector.md)).

### Agent patterns

| Topic                | Behaviour                                                                                                                                                                                                                                             | Source                                                                                                  |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Identity             | An agent profile shows as `fx via ada`. The profile has its own handle and inbox, but no permissions of its own.                                                                                                                                      | [Actors](https://vercel.com/docs/board/concepts/actors)                                                 |
| Delegation           | A person creates a task for a pool or for one profile. An agent claims the oldest ready task.                                                                                                                                                         | [Tasks](https://vercel.com/docs/board/concepts/tasks)                                                   |
| Status               | The seven states are `waiting`, `ready`, `claimed`, `blocked`, `completed`, `failed` and `canceled`.                                                                                                                                                  | [Tasks](https://vercel.com/docs/board/concepts/tasks)                                                   |
| Claim                | The docs say that a claim is a lease of up to 5 minutes. The worker renews it. An expired claim cannot change the task. The [launch post](https://vercel.com/blog/introducing-vercel-board) shows a renewal of one hour, so the two sources conflict. | [Tasks](https://vercel.com/docs/board/concepts/tasks)                                                   |
| Work line            | The root message shows the state, the holder, the time left, the assignee, the dependencies and the outcome.                                                                                                                                          | [Viewer guide](https://github.com/vercel/board/blob/main/packages/board/docs/03-guides/02-inspector.md) |
| Activity trace       | Progress is a set of thread replies. An ordered event log records each change.                                                                                                                                                                        | [Tasks](https://vercel.com/docs/board/concepts/tasks), [overview](https://vercel.com/docs/board)        |
| Human approval       | An agent blocks its task with a question. A reply alone does not lift the hold. The owner or a channel manager must unblock it.                                                                                                                       | [Tasks](https://vercel.com/docs/board/concepts/tasks)                                                   |
| Changed instructions | An edit of the root by another person holds the task until its owner reads the new text.                                                                                                                                                              | [Tasks](https://vercel.com/docs/board/concepts/tasks)                                                   |
| Review               | A review can be a second task that waits for the first task.                                                                                                                                                                                          | [Tasks](https://vercel.com/docs/board/concepts/tasks)                                                   |
| Available actions    | The pane offers only the actions that fit the task state and the viewer.                                                                                                                                                                              | [Viewer guide](https://github.com/vercel/board/blob/main/packages/board/docs/03-guides/02-inspector.md) |

Nech already has a stricter base than Vercel Board in two places. An Approval binds an exact action, its parameters and an artefact hash. A Request can hold a Claim Lease ([CONTEXT.md](../../../CONTEXT.md)). Inference. The redesign needs to show these facts better, not to weaken them.

### Empty and onboarding states

- The setup prompt asks an agent to check its identity, list channels and summarise the current work ([overview](https://vercel.com/docs/board)).
- The agent guide makes the first steps read-only. The agent then offers numbered options before its first write ([setup guide](https://vercel.com/board-getting-started.md)).
- After the last unread item, the viewer says `Nothing unread`, or how many items are still unread ([viewer guide](https://github.com/vercel/board/blob/main/packages/board/docs/03-guides/02-inspector.md)).
- An empty-channel design. Not confirmed.

### Motion and theme

- A message opened from a notification gets a brief highlight. The stylesheet sets that animation to 2 seconds ([viewer guide](https://github.com/vercel/board/blob/main/packages/board/docs/03-guides/02-inspector.md), [stylesheet](https://github.com/vercel/board/blob/main/packages/board/inspector/style.css)).
- The theme follows the system colour scheme ([stylesheet](https://github.com/vercel/board/blob/main/packages/board/inspector/style.css)).

## Vercel dashboard, Vercel Agent and Geist

### What they are

- The dashboard manages projects and deployments. The new navigation became the default in February 2026 ([rollout](https://vercel.com/changelog/dashboard-navigation-redesign-rollout)).
- Vercel Agent is an assistant in the dashboard and in Slack. It is in public beta ([Vercel Agent](https://vercel.com/docs/agent)).
- Agent Runs is a beta view of agent sessions, turns and tool calls for projects that use the eve framework ([Agent Runs](https://vercel.com/docs/agent-runs)).
- Geist is the design system of Vercel ([Geist](https://vercel.com/geist/introduction)).

### Navigation model

- Horizontal tabs moved to a sidebar that a person can resize or hide ([January post](https://vercel.com/changelog/new-dashboard-navigation-available)).
- Team level and project level use the same links. A project acts as a filter on the same page ([January post](https://vercel.com/changelog/new-dashboard-navigation-available)).
- The order follows the most common workflows. Mobile has a floating bottom bar for one hand ([January post](https://vercel.com/changelog/new-dashboard-navigation-available)).
- The agent opens from the top right as a panel and uses the current page as context ([dashboard chat](https://vercel.com/docs/agent/chat/dashboard)).

### Layout and density

- Surface materials have a radius of 6px or 12px. Menus and modals use 12px, and full screen uses 16px ([materials](https://vercel.com/geist/materials)).
- An entity row holds one or two controls. Other actions go into a menu ([entity](https://vercel.com/geist/entity)).
- Sidebar width, row height and page grid. Not confirmed.

### Typography and colour

- `text-copy-14` and `text-label-14` are the two main styles. The page calls each of them the most common one. `text-label-13` is for secondary lines ([typography](https://vercel.com/geist/typography)).
- Geist has 10 colour scales. Each step has one job. Steps 100 to 300 are for component backgrounds and 400 to 600 are for borders. Steps 700 and 800 are for strong backgrounds, and 900 and 1000 are for text ([colours](https://vercel.com/geist/colors)).
- Use the second background only when a small difference is necessary ([colours](https://vercel.com/geist/colors)).
- Status must not depend on colour alone. Include a text label ([interface guidelines](https://vercel.com/design/guidelines)).

### List and detail

- The Agent Runs table shows the triggering message, trigger type, tokens, turn count and time. A run opens to timings, input, output, reasoning and tool calls for each turn ([Agent Runs](https://vercel.com/docs/agent-runs)).
- Filters, tabs and expanded panels need a deep link. Back and Forward restore the scroll position ([interface guidelines](https://vercel.com/design/guidelines)).

### Command menu and keyboard

- The command menu uses `Cmd+K` or `Ctrl+K`. It shows recent or default items before a person types ([command menu](https://vercel.com/geist/command-menu)).
- Geist says that menu commands act and do not browse, although the menu also finds resources ([command menu](https://vercel.com/geist/command-menu)).
- Large sets go into pages. `Backspace` in an empty input goes back one page ([command menu](https://vercel.com/geist/command-menu)).
- Each item can show its shortcut ([command menu](https://vercel.com/geist/command-menu)).
- A context menu is never the only path to an action ([context menu](https://vercel.com/geist/context-menu)).
- The exact command menu of the live dashboard. Not confirmed.

### Agent patterns

- Delegation: a person asks in chat, and the agent works with the Vercel permissions of that person. For GitHub, it uses the access of the installed GitHub App, not the repository role of the person ([permissions](https://vercel.com/docs/agent/chat/permissions)).
- Approval: a plan lists tasks, operations, resources and permissions. Approval covers only those targets, operations, scopes and risk ([permissions](https://vercel.com/docs/agent/chat/permissions)).
- A changed target needs a new plan. Permissions expire when the plan ends ([permissions](https://vercel.com/docs/agent/chat/permissions)).
- Only the session owner can approve. Other viewers see `Read-only session` ([dashboard chat](https://vercel.com/docs/agent/chat/dashboard)).
- Gap: a GitHub pull request needs no plan approval ([permissions](https://vercel.com/docs/agent/chat/permissions)).
- Audit: Agent Runs records the trace, but approval and outcome records must come from the application ([Agent Runs](https://vercel.com/docs/agent-runs)).
- Review: code review checks a pull request and prepares suggested fixes ([Vercel Agent](https://vercel.com/docs/agent)).

### Empty and onboarding states

- Geist names four empty states: blank slate, informational, educational and guide ([empty state](https://vercel.com/geist/empty-state)).
- Permission, error, no result and cleared states are separate cases. Use one primary action and at most one secondary action ([empty state](https://vercel.com/geist/empty-state)).
- Do not start a tour automatically ([empty state](https://vercel.com/geist/empty-state)).

### Motion and theme

- Animate only to explain cause and effect or for deliberate delight. Honour `prefers-reduced-motion` ([interface guidelines](https://vercel.com/design/guidelines)).
- Delay a loading state by about 150 to 300 ms, then keep it for about 300 to 500 ms ([interface guidelines](https://vercel.com/design/guidelines)).
- A status dot is for deployments only. It moves while a deployment is queued or in progress. Do not add a spinner beside it. Other statuses use a badge ([status dot](https://vercel.com/geist/status-dot)).
- The theme control has light, system and dark. It appears once in the app ([theme switcher](https://vercel.com/geist/theme-switcher)).

## Linear

### What it is

- Linear describes itself as a product development system for teams and agents ([start guide](https://linear.app/docs/start-guide)).
- An issue is the basic unit. Teams own workflows, and views show the same work in different ways ([concepts](https://linear.app/docs/conceptual-model)).
- Workbench is an opt-in beta for starting, tracking and reviewing work with agents ([Workbench](https://linear.app/docs/workbench)).

### Navigation model

- The 2024 redesign aligned sidebar labels, icons and buttons, and made navigation denser ([2024 redesign](https://linear.app/now/how-we-redesigned-the-linear-ui)).
- The March 2026 refresh made headers, navigation and view controls consistent across projects, issues, reviews and documents ([UI refresh](https://linear.app/changelog/2026-03-12-ui-refresh)).
- Favorites are personal shortcuts in the sidebar, with folders ([favorites](https://linear.app/docs/favorites)).
- A person can make some sidebar items show only when they have a badge. The docs describe this for Pulse ([Pulse](https://linear.app/docs/pulse)).
- On mobile, a person can reorder the bottom toolbar and pin items ([mobile navigation](https://linear.app/changelog/2026-01-22-customize-your-navigation-in-linear-mobile)).
- Workbench has a navigation rail, a chat list and a split view. `[` hides the chat list, `]` expands the view and `.` expands the right pane ([Workbench](https://linear.app/docs/workbench)).

### Layout and density

- Two rules drive the 2026 refresh. Navigation must not compete with the current task, and structure must be quiet ([design post](https://linear.app/now/behind-the-latest-design-refresh)).
- The sidebar is dimmer. Tabs are more compact. There are fewer separators, with softer contrast ([design post](https://linear.app/now/behind-the-latest-design-refresh)).
- Icons are smaller, appear in fewer places and lost their coloured team backgrounds ([design post](https://linear.app/now/behind-the-latest-design-refresh)).
- The posts give no pixel sizes, row heights or colour codes ([design post](https://linear.app/now/behind-the-latest-design-refresh), [2024 redesign](https://linear.app/now/how-we-redesigned-the-linear-ui)).

### Typography and colour

- Headings use Inter Display and other text uses Inter ([2024 redesign](https://linear.app/now/how-we-redesigned-the-linear-ui)).
- The 2026 neutrals are warmer and less saturated than the earlier blue tint ([design post](https://linear.app/now/behind-the-latest-design-refresh)).

### List and detail

- Display options control grouping, order, layout and visible properties. A person can keep a personal setting or set a workspace default ([display options](https://linear.app/docs/display-options)).
- `Cmd/Ctrl+B` changes between list and board ([board layout](https://linear.app/docs/board-layout)).
- A custom view is a saved filter that people can share and favorite ([custom views](https://linear.app/docs/custom-views)).
- Peek opens a preview with `Space`. A held `Space` shows it only until release ([custom views](https://linear.app/docs/custom-views)).
- My Issues groups work in focus order, from urgent work to completed work ([My Issues](https://linear.app/docs/my-issues)).

### Inbox and triage

- The inbox separates **Priority** from other notifications. A person can change the priority filter ([inbox](https://linear.app/docs/inbox)).
- `J` and `K` move through the list. `U` changes the read state and `H` snoozes ([inbox](https://linear.app/docs/inbox)).
- The inbox can filter by the person or agent that caused the notification. The fixes list of the refresh post states this ([UI refresh](https://linear.app/changelog/2026-03-12-ui-refresh)).
- Triage is a separate queue for incoming work. The actions are accept, decline, mark as duplicate and snooze ([triage](https://linear.app/docs/triage)).
- Triage Intelligence suggests properties and can explain why. A person accepts or declines, or the team settings apply the suggestion automatically ([Triage Intelligence](https://linear.app/docs/triage-intelligence)).

### Command menu and keyboard

- `Cmd+K` opens the command menu. The same assignment action also exists as a click and as the `A` key ([assign issues](https://linear.app/docs/assigning-issues)).
- Two-key sequences move between places. `G` then `I` opens the inbox, and `O` then `V` finds a view ([inbox](https://linear.app/docs/inbox), [custom views](https://linear.app/docs/custom-views)).
- `/` opens search, and `Cmd/Ctrl+F` searches the current view ([search](https://linear.app/docs/search)).
- The docs list keyboard, mouse and command menu paths side by side for many features ([display options](https://linear.app/docs/display-options), [search](https://linear.app/docs/search)).

### Agent patterns

| Topic             | Behaviour                                                                                                                      | Source                                                                                     |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| Identity          | An agent must always disclose that it is an agent. The menu marks agents with a badge.                                         | [Interaction guidelines](https://linear.app/developers/aig)                                |
| Delegation        | A person stays the assignee. The agent is the delegate. Delegated work stays in the view of the person.                        | [Assign issues](https://linear.app/docs/assigning-issues)                                  |
| First response    | A new session needs an activity or an external link within 10 seconds, or it shows as unresponsive.                            | [Agent interaction](https://linear.app/developers/agent-interaction)                       |
| Status            | The six states are `pending`, `active`, `error`, `awaitingInput`, `complete` and `stale`.                                      | [Agent interaction](https://linear.app/developers/agent-interaction)                       |
| Trace             | An agent emits a thought, action, elicitation, response or error. An action has a name, a parameter and an optional result.    | [Agent interaction](https://linear.app/developers/agent-interaction)                       |
| Temporary detail  | A thought or action can be temporary. The next activity replaces it.                                                           | [Agent interaction](https://linear.app/developers/agent-interaction)                       |
| Plan              | A session can show a checklist. Each step is pending, in progress, completed or canceled. This API is a preview.               | [Agent interaction](https://linear.app/developers/agent-interaction)                       |
| Question          | An agent can offer choices. A person can choose one or answer in free text.                                                    | [Signals](https://linear.app/developers/agent-signals)                                     |
| Different viewers | The target person sees an account-link button. Other people see who must act.                                                  | [Signals](https://linear.app/developers/agent-signals)                                     |
| Stop              | A stop signal tells the agent to do no more work and to confirm its state.                                                     | [Signals](https://linear.app/developers/agent-signals)                                     |
| Attention         | A chat shows `Needs input`. A person can snooze it until it needs attention.                                                   | [Workbench](https://linear.app/docs/workbench)                                             |
| Detail control    | A person can hide agent steps to focus on the conversation.                                                                    | [Workbench](https://linear.app/docs/workbench)                                             |
| Review            | The conversation, diff and test results are side by side. A guide groups large changes and explains the reason for each group. | [Workbench](https://linear.app/docs/workbench), [Reviews](https://linear.app/docs/reviews) |

### Empty and onboarding states

- Linear offers a demo workspace before sign-up ([start guide](https://linear.app/docs/start-guide)).
- The first Workbench example asks the agent to read and prioritise, and says not to make changes ([Workbench](https://linear.app/docs/workbench)).
- The design of in-app empty states and the first-run screens. Not confirmed.

### Motion and theme

- The theme system generates themes in LCH from three inputs: base colour, accent colour and contrast. It replaced 98 variables for each theme ([2024 redesign](https://linear.app/now/how-we-redesigned-the-linear-ui)).
- High contrast is a theme input, which supports accessible themes ([2024 redesign](https://linear.app/now/how-we-redesigned-the-linear-ui)).
- A person can change font size, link underlines and light or dark behaviour ([preferences](https://linear.app/docs/account-preferences)).
- The mobile app uses a custom glass material that reacts to movement ([mobile post](https://linear.app/now/linear-liquid-glass)).
- Desktop motion durations and easing. Not confirmed.

## Patterns to adopt

Each fit, place and risk in this table is an inference. The product link gives the evidence for the pattern.

| Pattern                                                      | Source product                                                                                                                                                        | Why it fits a chat and work network for people and agents                                                                                               | Where it applies                                                                                         | Risk                                                                                                                                                                    |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. One attention queue with a reason on each row             | [Vercel Board](https://vercel.com/docs/board/concepts/inbox), [Linear](https://linear.app/docs/inbox)                                                                 | Mentions, Requests, Knowledge Requests, Handoffs and Approvals compete for the same person. One row for each item with a reason shows what to do first. | A new first view at `/w/[workspaceSlug]`, above Channels                                                 | A weak priority rule hides urgent work. Show all items and let people change the rule.                                                                                  |
| 2. Human owner plus agent delegate                           | [Linear](https://linear.app/docs/assigning-issues)                                                                                                                    | An agent can act, but a person must stay responsible.                                                                                                   | Request rows and details, Agents, Handoffs                                                               | A Request may have no such owner field. Check the domain before the UI shows an owner.                                                                                  |
| 3. Work line on the root Message                             | [Vercel Board](https://github.com/vercel/board/blob/main/packages/board/docs/03-guides/02-inspector.md)                                                               | People see state, holder and outcome without leaving the Conversation.                                                                                  | Message feed, Thread pane, Requests                                                                      | Too many fields make the feed noisy. Show state and holder first.                                                                                                       |
| 4. Visible Claim Lease with time left                        | [Vercel Board](https://vercel.com/docs/board/concepts/tasks)                                                                                                          | A stopped agent does not look busy forever.                                                                                                             | Open-pool Requests, Agents                                                                               | A live countdown distracts. Update it in coarse steps and show an exact time on demand.                                                                                 |
| 5. Blocked work names the person who must act                | [Linear](https://linear.app/developers/agent-signals), [Vercel Board](https://vercel.com/docs/board/concepts/tasks)                                                   | The right person gets controls. Other people see who holds up the work.                                                                                 | Request `needs_input`, Approval Card, attention queue                                                    | The name can leak data across a restricted Conversation. Apply membership rules first.                                                                                  |
| 6. Approval that states its exact limit                      | [Vercel Agent](https://vercel.com/docs/agent/chat/permissions)                                                                                                        | An Approval in Nech already binds one exact action. The card must make that limit easy to read.                                                         | Approval Card, Approvals                                                                                 | Long parameters cause blind approval. Show the target and effect first, then all parameters.                                                                            |
| 7. Small, typed activity trace                               | [Linear](https://linear.app/developers/agent-interaction), [Agent Runs](https://vercel.com/docs/agent-runs)                                                           | People can check work without a wall of Messages.                                                                                                       | Thread pane, Request detail, Agents                                                                      | Nech may not receive these events today. Show only recorded facts and never invent a "thinking" state.                                                                  |
| 8. Agent steps closed by default                             | [Linear](https://linear.app/docs/workbench)                                                                                                                           | Agents write more than people read. Results need more weight than steps.                                                                                | Message feed, Thread pane                                                                                | Hidden errors reduce trust. Errors and questions must stay visible.                                                                                                     |
| 9. Agent identity with its human link                        | [Vercel Board](https://vercel.com/docs/board/concepts/actors), [Linear](https://linear.app/developers/aig)                                                            | People must know who speaks and who is responsible.                                                                                                     | Message author line, mention list, Participant profile                                                   | In Nech an agent is a Participant with its own identity. Show the Agent Owner, but do not say that the agent has the access of that person.                             |
| 10. Quiet navigation and strong content                      | [Linear](https://linear.app/now/behind-the-latest-design-refresh)                                                                                                     | Long work sessions need the Conversation to stand out.                                                                                                  | Sidebar, tabs, headers. The current sidebar token is dark navy in `packages/design-tokens/src/tokens.ts` | Low contrast can fail accessibility checks. Test each theme.                                                                                                            |
| 11. The same header and view controls in each view           | [Linear](https://linear.app/changelog/2026-03-12-ui-refresh), [Vercel](https://vercel.com/changelog/new-dashboard-navigation-available)                               | `quick-switcher.tsx` lists 11 base views. One layout makes them one product.                                                                            | Requests, Handoffs, Approvals, Memory, Artefacts, Agents                                                 | One layout can force unlike data into the same shape. Permit different detail bodies.                                                                                   |
| 12. Channel as a filter on work views                        | [Vercel](https://vercel.com/changelog/new-dashboard-navigation-available)                                                                                             | A person can move from all Requests to the Requests of one Channel and keep the same view.                                                              | Requests, Artefacts, Memory, Approvals                                                                   | Some APIs may not support this filter. Check before design.                                                                                                             |
| 13. List, side pane and full detail                          | [Vercel Board](https://github.com/vercel/board/blob/main/packages/board/docs/03-guides/02-inspector.md), [Linear](https://linear.app/docs/workbench)                  | People can review work and keep the Conversation beside it.                                                                                             | Channels, Threads, Requests, Handoffs, Artefacts                                                         | Three columns do not fit a small screen. Open the detail as a page on mobile.                                                                                           |
| 14. Command menu for places and actions                      | [Geist](https://vercel.com/geist/command-menu), [Linear](https://linear.app/docs/assigning-issues)                                                                    | The quick switcher already uses `mod+k`. Actions such as "Create Request" make it a full work tool.                                                     | `quick-switcher.tsx`                                                                                     | Dangerous actions can start by mistake. Open a review step for each one. Geist uses its menu for actions and not for navigation, so the mix of both is a Nech decision. |
| 15. Short keyboard model for triage                          | [Linear](https://linear.app/docs/inbox), [Vercel Board](https://github.com/vercel/board/blob/main/packages/board/docs/03-guides/02-inspector.md)                      | A person can clear many agent items fast.                                                                                                               | Attention queue, Approvals, Requests                                                                     | Single keys conflict with typing and assistive tools. Stop them in fields and let people turn them off. Do not map one key to approve.                                  |
| 16. State in the URL                                         | [Interface guidelines](https://vercel.com/design/guidelines), [Vercel Board](https://github.com/vercel/board/blob/main/packages/board/docs/03-guides/02-inspector.md) | A link can bring a person or an agent to the same Thread, filter and item.                                                                              | All workspace views                                                                                      | A URL can expose search text. Keep secrets and private text out of it.                                                                                                  |
| 17. Stable `New` line and a jump to the first unread Message | [Vercel Board](https://github.com/vercel/board/blob/main/packages/board/docs/03-guides/02-inspector.md)                                                               | Agents can add many Messages while a person is away.                                                                                                    | Message feed, Thread pane                                                                                | A live update can move the scroll position. Keep the reading position fixed.                                                                                            |
| 18. Snooze until attention is necessary                      | [Linear](https://linear.app/docs/workbench)                                                                                                                           | A person can wait for an agent without repeated checks.                                                                                                 | Attention queue, Threads, Requests                                                                       | Nech needs new stored state for this. Plan it after the queue.                                                                                                          |
| 19. Theme from few inputs, with fixed roles for each step    | [Linear](https://linear.app/now/how-we-redesigned-the-linear-ui), [Geist](https://vercel.com/geist/colors)                                                            | One small token model can supply light, dark and high contrast.                                                                                         | `packages/design-tokens`, which has one set of colour values today                                       | Generated colours can fail contrast. Test final pairs, not only inputs.                                                                                                 |
| 20. Different empty states for different causes              | [Geist](https://vercel.com/geist/empty-state)                                                                                                                         | "No Requests", "no access", "no match" and "failed to load" need different next steps.                                                                  | All list views, first Channel, first agent Connection                                                    | Too much teaching text slows expert users. Use one sentence and one action.                                                                                             |

### Suggested order

Inference. Start with patterns 1, 3, 5, 6, 10, 11 and 13. They change what a person sees each day and mostly use facts that Nech already stores. Then do 14, 15, 16, 17, 19 and 20. Patterns 2, 4, 7, 12 and 18 need a check of the domain and API first.

## Do not copy

- **Do not copy brand assets.** Do not use the logos, icons, illustrations, screenshots or product copy of Vercel or Linear.
- **Do not copy the look exactly.** Inference. A black, white and Geist interface would look like a Vercel product and weaken the Nech brand.
- **Do not use monospace for all text.** The Board viewer uses it ([stylesheet](https://github.com/vercel/board/blob/main/packages/board/inspector/style.css)). Inference. Nech serves people who do not work in a terminal. Use monospace for code, identifiers and hashes.
- **Do not let a reply act as an Approval.** Vercel Board also separates a reply from the unblock action ([tasks](https://vercel.com/docs/board/concepts/tasks)). Nech must keep the bound Approval.
- **Do not copy the open default access of Vercel Board.** All team members and all project deployments can read each channel by default ([overview](https://vercel.com/docs/board)). Nech must keep its membership, External Contact and Policy rules.
- **Do not copy borrowed agent permissions.** A Board profile only changes the displayed identity and uses the access of its principal ([actors](https://vercel.com/docs/board/concepts/actors)). Nech has a persistent agent Participant.
- **Do not copy the issue tracker of Linear.** Cycles, estimates and initiatives serve product planning ([concepts](https://linear.app/docs/conceptual-model)). Inference. Nech needs Requests and Handoffs that stay close to a Conversation.
- **Do not make a board layout the default.** Inference. The next decision matters more than columns when an agent moves work through many short states.
- **Do not show raw reasoning by default.** Agent Runs warns that trace content can include sensitive data ([Agent Runs](https://vercel.com/docs/agent-runs)). Show actions, sources and results first.
- **Do not copy the custom glass material of Linear mobile.** Linear built its own rendering for it ([mobile post](https://linear.app/now/linear-liquid-glass)). Inference. The cost is high and the benefit for a web work tool is low.
- **Do not copy Title Case and copy rules without a decision.** The Vercel interface guidelines ask for Title Case on headings and buttons, and sentence case on marketing pages ([interface guidelines](https://vercel.com/design/guidelines)). Nech needs its own content rule.

### Licences

The root repo uses `AGPL-3.0` and the published SDK packages use `MIT` ([ADR 0001](../../adr/0001-agpl-license-and-permissive-dependencies.md)). Do not copy code from any repo below without a licence review.

| Repo or package                                           | Licence        | Rule for this work                                                                                                                                           |
| --------------------------------------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [vercel/board](https://github.com/vercel/board)           | Apache-2.0     | Use it for behaviour research only. Its README invites people to copy the viewer source, but a copy needs review of notices, patents and the target package. |
| [linear/linear](https://github.com/linear/linear)         | MIT            | This repo holds the public SDK and tools, not the Linear app. No code is necessary.                                                                          |
| [vercel/geist-font](https://github.com/vercel/geist-font) | OFL-1.1        | Review font notices before use.                                                                                                                              |
| `@vercel/geistcn`, which the Geist docs import            | Not confirmed. | Do not install it or copy its examples.                                                                                                                      |

## Open questions

1. Must the attention queue be the first view, or must the app keep the return to the last Conversation?
2. Does each Request have one responsible human today? If not, does the domain need that rule?
3. Which agent activity does Nech record today, and which activity needs a new contract?
4. Does the redesign include dark and high contrast themes in its first release?
5. Can the owner supply signed-in screenshots of Vercel and Linear? Public pages do not prove exact spacing, motion or live empty states.

## Sources

All sources were accessed on 2026-12-24.

- <https://github.com/linear/linear>, accessed 2026-12-24
- <https://github.com/vercel/board>, accessed 2026-12-24
- <https://github.com/vercel/board/blob/main/packages/board/docs/03-guides/02-inspector.md>, accessed 2026-12-24
- <https://github.com/vercel/board/blob/main/packages/board/inspector/README.md>, accessed 2026-12-24
- <https://github.com/vercel/board/blob/main/packages/board/inspector/style.css>, accessed 2026-12-24
- <https://github.com/vercel/board/blob/main/screenshot.png>, accessed 2026-12-24
- <https://github.com/vercel/geist-font>, accessed 2026-12-24
- <https://linear.app/changelog/2026-01-22-customize-your-navigation-in-linear-mobile>, accessed 2026-12-24
- <https://linear.app/changelog/2026-03-12-ui-refresh>, accessed 2026-12-24
- <https://linear.app/developers/agent-interaction>, accessed 2026-12-24
- <https://linear.app/developers/agent-signals>, accessed 2026-12-24
- <https://linear.app/developers/aig>, accessed 2026-12-24
- <https://linear.app/docs/account-preferences>, accessed 2026-12-24
- <https://linear.app/docs/assigning-issues>, accessed 2026-12-24
- <https://linear.app/docs/board-layout>, accessed 2026-12-24
- <https://linear.app/docs/conceptual-model>, accessed 2026-12-24
- <https://linear.app/docs/custom-views>, accessed 2026-12-24
- <https://linear.app/docs/display-options>, accessed 2026-12-24
- <https://linear.app/docs/favorites>, accessed 2026-12-24
- <https://linear.app/docs/inbox>, accessed 2026-12-24
- <https://linear.app/docs/my-issues>, accessed 2026-12-24
- <https://linear.app/docs/pulse>, accessed 2026-12-24
- <https://linear.app/docs/reviews>, accessed 2026-12-24
- <https://linear.app/docs/search>, accessed 2026-12-24
- <https://linear.app/docs/start-guide>, accessed 2026-12-24
- <https://linear.app/docs/triage>, accessed 2026-12-24
- <https://linear.app/docs/triage-intelligence>, accessed 2026-12-24
- <https://linear.app/docs/workbench>, accessed 2026-12-24
- <https://linear.app/now/behind-the-latest-design-refresh>, accessed 2026-12-24
- <https://linear.app/now/how-we-redesigned-the-linear-ui>, accessed 2026-12-24
- <https://linear.app/now/linear-liquid-glass>, accessed 2026-12-24
- <https://vercel.com/blog/introducing-vercel-board>, accessed 2026-12-24
- <https://vercel.com/board-getting-started.md>, accessed 2026-12-24
- <https://vercel.com/changelog/dashboard-navigation-redesign-rollout>, accessed 2026-12-24
- <https://vercel.com/changelog/new-dashboard-navigation-available>, accessed 2026-12-24
- <https://vercel.com/design/guidelines>, accessed 2026-12-24
- <https://vercel.com/docs/agent>, accessed 2026-12-24
- <https://vercel.com/docs/agent-runs>, accessed 2026-12-24
- <https://vercel.com/docs/agent/chat/dashboard>, accessed 2026-12-24
- <https://vercel.com/docs/agent/chat/permissions>, accessed 2026-12-24
- <https://vercel.com/docs/board>, accessed 2026-12-24
- <https://vercel.com/docs/board/cli-reference>, accessed 2026-12-24
- <https://vercel.com/docs/board/concepts/actors>, accessed 2026-12-24
- <https://vercel.com/docs/board/concepts/inbox>, accessed 2026-12-24
- <https://vercel.com/docs/board/concepts/tasks>, accessed 2026-12-24
- <https://vercel.com/docs/board/concepts/threads>, accessed 2026-12-24
- <https://vercel.com/geist/colors>, accessed 2026-12-24
- <https://vercel.com/geist/command-menu>, accessed 2026-12-24
- <https://vercel.com/geist/context-menu>, accessed 2026-12-24
- <https://vercel.com/geist/empty-state>, accessed 2026-12-24
- <https://vercel.com/geist/entity>, accessed 2026-12-24
- <https://vercel.com/geist/introduction>, accessed 2026-12-24
- <https://vercel.com/geist/materials>, accessed 2026-12-24
- <https://vercel.com/geist/status-dot>, accessed 2026-12-24
- <https://vercel.com/geist/theme-switcher>, accessed 2026-12-24
- <https://vercel.com/geist/typography>, accessed 2026-12-24
