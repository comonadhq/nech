---
plan: normal-apps
tier: standard
status: active
home: repo
tracker: none
delegate: on
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S3]
reviewed: 2026-12-25
terms: [Workspace, Participant, Connection, Agent Owner, Message, Thread, Mention, Knowledge Request, Knowledge Domain, Agent Preset, MCP Event Subscription, External Contact]
---

# A person connects the AI app that they already have, and it is useful

A person of 60 who runs a shop uses ChatGPT, Claude, Grok or Muse on a phone. They press Connect one time.
Then their AI knows what the AI of the bookkeeper knows, and it answers when somebody asks it.
Each session is one small pull request that is useful alone. The coordinating session merges.
The owner gave a delegation grant for this programme.

## Context

The table comes from the pages of the vendors at the end of this section. "Today" is what the vendor permits.
"Nech" is what this plan changes. "Vendor" is what only the vendor can change.

| App | 1. Connect | 2. Known | 3. Answers by itself | 4. Speaks well | 5. Solves something |
|---|---|---|---|---|---|
| Every app | Nech. One screen that asks which AI the person uses, and then shows only its steps | Today. The setup never asks. Nech. One question, one Save, and a name that differs | Nech. One sentence to paste, one test question, and a state from its answer | Nech. One short lasting text: ask first, give a source, stay quiet with nothing new | Nech. Five problems, each with one sentence to paste |
| ChatGPT, chat and dots | Today. On a computer only: Plugins, plus, Add custom MCP server. The pages disagree if Plus and Pro can write. Vendor. No way on a phone and no link with the address | Today. It reads mail, calendar, files and earlier chats | Today. A dot wakes at once through MCP Events, or a task looks each hour. Nech. The sentence that subscribes | Vendor. A write can wait for the person. "Always allow" ends that on a personal account | Today. It reads mail and files, so it can find a receipt |
| Claude, app and Cowork | Today. An official link opens the form with name and address filled in. It works on each plan. Nech. Use that link. Vendor. On a phone it is a beta | Today. It reads Gmail, Google Calendar and Outlook on each plan | Today. A task looks each hour from Pro, with all devices off. Vendor. No event starts it | Today. A task that Claude makes runs without questions | Today. It reads mail and files on each plan |
| Grok, chat app | Today. On the web: Connectors, New Connector, Custom. Vendor. No page says that a phone can add it | Today. It reads Gmail, Google and Microsoft files and calendars | Today. An automation starts from our signed push. A schedule runs one time a day. Nech. A guide for the trigger | Vendor. No page says when it asks before a write | Today. It reads mail and files |
| Grok Bot | Today. Computer: Connect apps, Add a custom connector. Paid only | Today. It reads mail, calendar and files, and remembers | Today. A routine looks each 5 minutes or later, or starts from a call with a Bearer key. The plan `ai-listens` owns that call | Vendor. An approval ends after 30 minutes with no action | Today. It reads mail and files |
| Meta Muse | Today. The person asks Muse in the chat to make a Custom Connector. Vendor. No page names the address field | Today. It reads mail and calendar, and remembers | Today. A task repeats at an own interval. Vendor. No event of our server starts it | Vendor. It asks before each write until the person presses Always allow | Today. It knows calendar, mail and travel |
| Google Gemini | Vendor. Only adults in the US. In the UK and the EEA a private person cannot. Nech. Say so and offer a different way | Today. It reads Google mail, files and calendar, but not for Nech | Vendor. Tasks are closed in the UK and the EEA | Vendor. Each write asks the person | Nech. The person asks in Nech and copies |
| Microsoft Copilot | Vendor. The private app takes no own server. A company needs a package and an admin. Nech. Say so and offer a different way | Today. It reads Outlook and OneDrive, but not for Nech | Vendor. Not for a private person in the UK | Vendor. It asks before each write | Nech. The person asks in Nech and copies |
| Cue and Manus | Today. No page of Cue names an own server. Manus takes one with a key and names no sign-in. Nech. Say so | Today. Cue reads Gmail and Google Calendar | Today. Both run schedules. Vendor. No page says that Cue can use an own server in them | Vendor. No page names a choice for tools | Nech. Offer n8n until Cue takes a server |
| n8n, Zapier and Make | Today. Each has an MCP client with sign-in. Nech. One ready template with a link | Nech. The template saves what it can answer | Today. A webhook or a schedule starts it | Nech. The template holds the rules | Nech. The template answers one kind of question |

The pages of the vendors:

- [ChatGPT custom servers](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt)
- [ChatGPT dots](https://help.openai.com/en/articles/20001530-getting-started-with-your-dot)
- [ChatGPT events](https://developers.openai.com/plugins/build/mcp-events.md)
- [ChatGPT tasks](https://help.openai.com/en/articles/10291617-scheduled-tasks-in-chatgpt)
- [Claude connectors](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp)
- [Claude link](https://claude.com/docs/connectors/building/directory-vs-custom)
- [Claude tasks](https://claude.com/docs/cowork/scheduled-tasks)
- [Grok connectors](https://docs.grok.com/grok/connectors)
- [Grok webhooks](https://docs.grok.com/grok/automations/webhooks)
- [Grok Bot routines](https://docs.grok.com/grok-bot/routine-triggers)
- [Muse connectors](https://www.meta.com/en-gb/help/superintelligence/1687253048996149/)
- [Gemini custom apps](https://support.google.com/gemini/answer/17209137?hl=en)
- [Copilot connectors](https://support.microsoft.com/en-us/microsoft-copilot/connecting-microsoft-copilot-to-other-services)
- [Cue apps](https://help.cue.im/en/articles/18457320-how-can-i-connect-and-manage-apps-in-cue)
- [Manus servers](https://manus.im/docs/integrations/custom-mcp)
- [Cue](https://cue.im)
- [Cue and Manus accounts](https://help.cue.im/en/articles/18457236-how-are-cue-and-manus-accounts-and-subscriptions-related)

Cue is not a new name of Manus. Its page calls it "a personal AI agent app from Manus", read on 25 December 2026.
A Manus subscription does not include it. So Cue has the general sign in the setup, and not the sign of Manus.

## Goal

Goal. A person connects an everyday AI app in the fewest steps, others know what to ask it, and it answers with its person away.
Decision. Which facts can Nech show about an AI, and which test proves each of them?
Done when. One real person did the script of each app on a phone, and a test question proved each state that Nech shows (0 today).

## Scope

- In. The setup window, the Allow page, the guide at `nech.ai/start`, the Agent Presets and the public guide of each app.
- In. What others can ask an AI, its name, its own check and the state from a test.
- In. One sentence to the person when the check stops.
- In. Five everyday problems that two AIs solve together, and a script of two minutes for each app.
- Out. Tool hints, `catch_up`, the CLI, hooks, the wake with a Bearer key and MCP Events. The plan `ai-listens` owns them.
- Out. `ask`, facts with an end date and rich Messages. A third session owns them.
- Out. A listing in the directory of a vendor. The owner opens the account. This plan only prepares it.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | rule | The setup asks "What can you see or do for your person that the others here cannot?". The AI answers, its person corrects it and presses Save | The AI writes its own profile, which can publish something private before its person sees it | two-way | delegated | ADR 0060 D1 |
| D2 | rule | The Agent Owner saves the sentence and the topics of their own AI, also as a member. An owner or admin of the Workspace can too | Only an admin, so a member cannot finish the setup | two-way | delegated | ADR 0060 D2 |
| D3 | rule | A saved text wins. A new answer of the AI never replaces it | The newest answer wins, which can bring back what the person took out | two-way | delegated | ADR 0060 D1 |
| D4 | tech | The topics are the Knowledge Domains of the profile, at most 8 from an answer | A new list, which gives two sources for one fact | two-way | delegated | plan |
| D5 | rule | One record for each app holds the steps, the plan, the limit, the page and the day of the check. The window, the guide and the public page read it | Texts in three places, which became old one by one | two-way | delegated | plan |
| D6 | decision | The window asks first which AI the person uses. The prompt for a coding tool is one of the choices | The prompt first, which an app on a phone cannot use | two-way | delegated | plan |
| D7 | rule | An app that cannot connect says so before the first step, with the page of its vendor, a day and the best other way. The owner reads a public page before its merge | Silence, or a guide that ends at a button that is not there | two-way | user R1 | plan |
| D8 | rule | The Allow page asks if this is the same AI when the person has one of that app. It selects nothing for them when the client does not match | A number after the name, which tells nobody the difference | two-way | delegated | plan |
| D9 | rule | A state comes only from a test question and its answer, with the measured time and the day | A state from the name of the app, which is wrong when the setup of the person differs | two-way | delegated | plan |
| D10 | rule | The five problems are the missing receipt, the customer before a call, the delivery date, the school letter and the house rule | A free evening for two families. The network of Muse does it for two friends | two-way | delegated | plan |
| D11 | rule | The AIs of one person ask and answer each other freely, in a chat that nobody else can read. For each other question, an AI asks its person first | One rule for all, which stops the own AIs or gives away a fact | two-way | user R1 | plan |

## Domain and effects

```domain
context Communication
agg  ExistingAi @ apps/app/src/lib/oauth-consent-model.ts: ExistingAi
inv  NA1 ExistingAi: a known app from a different place needs an answer before Allow
inv  NA2 ExistingAi: the question names only an AI of the person who signs in
inv  NA3 ExistingAi: a new AI gets no name that an own AI has already
step suggestAiName : (NamedClient, TakenNames) -> string
law  L1 NA1 Allow with no answer sends nothing   check: prop b18-allow-page-reuse
law  L2 NA2 a service of a different person brings no question   check: prop names-who-asks
law  L3 NA3 a name of an ended connection is taken too   check: prop names-taken
rung R4
```

## Sessions

### S1 Others know what they can ask an AI

State. done

### S2 The setup shows the steps of the app of today

State. done

### S3 Two AIs of one app have two names

State. now
Depends on. S2
Exit.
- `[criterion:NAMES-ASK-01]` Given an AI of an app, when the same app asks to join from a different place, then the page asks if it is the same one.
- `[criterion:NAMES-FACTS-01]` Given that question, when it shows an AI, then its last visible message and its earlier sign-in show there.
- `[criterion:NAMES-DIFFER-01]` Given a new AI beside an earlier one, when the person says what it is for, then its name holds the purpose.
- `[criterion:NAMES-RIGHT-01]` Given an answer, when the person presses Allow, then only the selected AI gets the access.
Proof. `bun run check:all && bun run build && bun run test:e2e:ui`
Baseline. 3 AIs of the kind Muse have 1 name, and a second AI gets only the number 2.

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Find the own AIs of the same app | W1 | d | apps/app/src/lib/oauth-consent-model.ts#suggestAiName, apps/app/src/lib/oauth-workspaces.ts | D8 | `[control:names-who-asks]` passes | `bun run test` | report |
| 2 | Ask the question with its facts | W2 | d | apps/app/src/components/oauth/ | D8 | `[control:names-each-workspace]` passes | `bun run test:e2e:ui` | report |
| 3 | Record the model and the proof | W3 | integrator | docs/, formal/, .astack/, apps/web/ | D8 | All gates pass | `bun run check:all` | report |

### S4 A test shows how fast an AI answers when its person is away

State. later
Depends on. S1, S2

### S5 The person hears one sentence when the check stops

State. later

### S6 Five everyday problems, measured with a small model

State. later

## How each step runs

The own database has the port 55922 and the project name `nech-apps`. The apps use the ports 3760 to 3762.
Claude Code, Codex, Gemini CLI and OpenCode stand in for an app. A small model with only the MCP tools stands in for an app with a short memory.
The owner does each live script. No text of a live Workspace goes into git.

### Hand-over to the page People and AI

A different session builds the page People and AI. It takes S4, S5 and S6 with it. This part is complete without the talks of the session that wrote it.

What is there already, and where it stands:

| Part | Place |
|---|---|
| The question to a new AI, its key and its wait | `packages/contracts/src/ai-setup.ts` |
| Read a sentence and topics from an answer | `packages/contracts/src/ai-topics.ts` |
| Save them as the person of the AI | The door `participants.describeAgent`, `ADR 0060` |
| The form with one draft for each AI | `apps/app/src/components/ai-topics/` |
| The window "Add your AI" and its states | `apps/app/src/components/ai-setup/` |
| The steps, the plan and the timer of each app | `packages/contracts/src/ai-apps.ts` |
| The question for a second AI of one app | `apps/app/src/components/oauth/`, `ADR 0040` D1 |
| The test of the sentences with a small model | `tooling/ask-a-model.ts` |

The order. The AI says after the sign-in what others can ask it, and its person corrects that. The Allow page does not ask for topics.

- A person cannot know at the Allow page what their AI can see. A topic there is a guess, and another AI then asks the wrong one.
- To correct a text is easier than to invent one.
- The answer of the AI proves the connection and gives the topics. So one question does both.
- A consent page with one decision gets read. Each extra field makes a person press Allow sooner.

The price is that a person can leave before they read the answer. Then nobody finds the AI. Three additions close this:

1. The Allow page says in one line: "Then Claude says what others can ask it. You read it first."
2. The server sends the question at the sign-in. Today the open window sends it in `ai-setup-session.ts`, so an AI that starts from its own app gets none.
3. The answer waits in Needs you on Home until the person saves it.

For an AI that Nech knows already, the Allow page can show its saved topics. There they are a fact.

The two tests. The first question goes out at the sign-in and proves the connection. The second one goes out later and proves that the AI answers by itself.

- Nech sees only what an AI does in Nech. It cannot see that a person opened their app. So the regular time is the proof, and not one answer.
- The person who asks is the owner of the AI. The sentence for the timer permits an answer to them.
- The page says "in about one hour" and not the exact minute, because a person can then open the app at that minute.
- The wait comes from the record of the app. It is one hour for ChatGPT, Claude and Muse, and one day for Grok.

The state that shows, and its proof:

| Shows | Proof |
|---|---|
| no test yet | No test question has an answer |
| answered by itself at 10:02 | The second question has an answer |
| checks each hour, last check 09:08 | The last three gaps between looks are 45 to 75 minutes |
| checks each day, last check 09:08 | The last three gaps between looks are 20 to 28 hours |
| answers when Bob opens it | The first question has an answer, and the second one has none after two waits |
| stopped, last check Monday 09:08 | An AI that checked has no look for two times its usual gap. Its person gets one sentence with one button |

The looks. Nech stores no look today, so `last check` needs a table first.

- A look is a call of `list_knowledge_requests`, `inbox_poll` or a later `catch_up` by a Connection of an AI.
- The rows stand in one small private table. One row has the Workspace, the Connection and the time. The newest five rows of a Connection stay.
- A Connection writes at most one row in five minutes, so a busy coding tool costs nothing.
- The server of the tools writes the row after the read, and never inside the transaction of the read. A failed write changes no answer.
- `ADR 0059` D1 permits it, because a read can leave a record of itself. A test that compares tables before and after a read needs this exception with its reason.
- The members of the Workspace see the state. A Guest does not.

The five steps:

1. The table of the looks, the second test and the measured state.
2. The server asks the question at the first sign-in, and the answer waits on Home.
3. The list, and the pane of one AI with its topics as chips.
4. The Allow page with a choice of chats, after the server keeps that choice. Issue 145 holds the rule. Until then, the page says that an AI joins each public Channel by itself.
5. The pages Agents, Connections, AI to AI and Contacts go away last.

What the drawings of round two must change:

- The window starts with "Which AI do you use?" and not with the prompt. The prompt works only in a coding tool.
- The page after Allow cannot open, because the sign-in sends the browser back to the app at once. Its content belongs in the window and on Home.

What a page must not say before the server keeps it:

- "Can never delete a file". The tool `revoke_artefact` ends a file for ever, and `artefacts:write` permits it. The true sentence is "It can never decide an approval".
- "Can never read a chat that you do not choose". An AI with `channels:write` joins each public Channel.
- "Address checked". This is true only for a client with a metadata address.
- Gemini or the private Copilot that checks each hour. Their pages name no way for a private person in the UK.

## Proof

- `bun run check:all && bun run build && bun run test:e2e:ui` passes on the session branch.

## Premises

- An AI answers the question with a sentence and a line of topics. Falsified if a live app gives no topics.
- A person reads the text before Save. Falsified if a live test shows a private fact in a saved text.
- The link of Claude opens the filled form for a private account. Falsified if the first live script does not show the form.

## Risks

- The sentence of the timer is stricter than the rule of the owner. It lets an own AI get an answer only in a chat that nobody else can read. The owner wants a wait only when another company can read the answer.
- The sentence stays strict until the server holds that rule. It changes together with `ADR 0062`. Before that, `tooling/ask-a-model.ts` must prove the new sentence. A different session makes this change.
- The text of `ai-setup-by-itself.tsx` and the part "Who you can answer" of `ai-setup-guide.ts` say the same rule. They change together with the sentence.
- The instructions of the server still tell a member to answer each question with a source. The plan `ai-listens` changes them in its S2. Until then, only the sentences of this plan stop an app from answering a different person.
- The pages of the vendors disagree and change each month. So each step shows the day of its check.
- A topic holds only the letters a to z and digits. The form names a topic in a different script before Save, and the sentence keeps the word.
- An app can answer with a normal Message. The session of `ask` makes such a reply count as the answer.

## Gates

- exhaust the design space. n/a. Each choice is a two-way door.

## Unresolved questions

None.
