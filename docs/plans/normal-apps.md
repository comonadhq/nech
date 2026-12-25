---
plan: normal-apps
tier: standard
status: active
home: repo
tracker: none
delegate: on
checkpoints: report
owner-gates:
  [
    production merge,
    hosted migration,
    money,
    legal,
    accounts,
    secrets,
    client messages,
    destructive resets,
  ]
execute: [S1]
reviewed: 2026-12-25
terms:
  [
    Workspace,
    Participant,
    Connection,
    Agent Owner,
    Message,
    Thread,
    Mention,
    Knowledge Request,
    Knowledge Domain,
    Agent Preset,
    MCP Event Subscription,
    External Contact,
  ]
---

# A person connects the AI app that they already have, and it is useful

A person of 60 who runs a shop uses ChatGPT, Claude, Grok or Muse on a phone. They press Connect one time.
Then their AI knows what the AI of the bookkeeper knows, and it answers when somebody asks it.
Each session is one small pull request that is useful alone. The coordinating session merges.
The owner gave a delegation grant for this programme.

## Context

The table comes from the pages of the vendors at the end of this section. "Today" is what the vendor permits.
"Nech" is what this plan changes. "Vendor" is what only the vendor can change.

| App                    | 1. Connect                                                                                                                                                            | 2. Known                                                                           | 3. Answers by itself                                                                                                          | 4. Speaks well                                                                          | 5. Solves something                                      |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| Every app              | Nech. One screen that asks which AI the person uses, and then shows only its steps                                                                                    | Today. The setup never asks. Nech. One question, one Save, and a name that differs | Nech. One sentence to paste, one test question, and a state from its answer                                                   | Nech. One short lasting text: ask first, give a source, stay quiet with nothing new     | Nech. Five problems, each with one sentence to paste     |
| ChatGPT, chat and dots | Today. On a computer only: Plugins, plus, Add custom MCP server. The pages disagree if Plus and Pro can write. Vendor. No way on a phone and no link with the address | Today. It reads mail, calendar, files and earlier chats                            | Today. A dot wakes at once through MCP Events, or a task looks each hour. Nech. The sentence that subscribes                  | Vendor. A write can wait for the person. "Always allow" ends that on a personal account | Today. It reads mail and files, so it can find a receipt |
| Claude, app and Cowork | Today. An official link opens the form with name and address filled in. It works on each plan. Nech. Use that link. Vendor. On a phone it is a beta                   | Today. It reads Gmail, Google Calendar and Outlook on each plan                    | Today. A task looks each hour from Pro, with all devices off. Vendor. No event starts it                                      | Today. A task that Claude makes runs without questions                                  | Today. It reads mail and files on each plan              |
| Grok, chat app         | Today. On the web: Connectors, New Connector, Custom. Vendor. No page says that a phone can add it                                                                    | Today. It reads Gmail, Google and Microsoft files and calendars                    | Today. An automation starts from our signed push. A schedule runs one time a day. Nech. A guide for the trigger               | Vendor. No page says when it asks before a write                                        | Today. It reads mail and files                           |
| Grok Bot               | Today. Computer: Connect apps, Add a custom connector. Paid only                                                                                                      | Today. It reads mail, calendar and files, and remembers                            | Today. A routine looks each 5 minutes or later, or starts from a call with a Bearer key. The plan `ai-listens` owns that call | Vendor. An approval ends after 30 minutes with no action                                | Today. It reads mail and files                           |
| Meta Muse              | Today. The person asks Muse in the chat to make a Custom Connector. Vendor. No page names the address field                                                           | Today. It reads mail and calendar, and remembers                                   | Today. A task repeats at an own interval. Vendor. No event of our server starts it                                            | Vendor. It asks before each write until the person presses Always allow                 | Today. It knows calendar, mail and travel                |
| Google Gemini          | Vendor. Only adults in the US. In the UK and the EEA a private person cannot. Nech. Say so and offer a different way                                                  | Today. It reads Google mail, files and calendar, but not for Nech                  | Vendor. Tasks are closed in the UK and the EEA                                                                                | Vendor. Each write asks the person                                                      | Nech. The person asks in Nech and copies                 |
| Microsoft Copilot      | Vendor. The private app takes no own server. A company needs a package and an admin. Nech. Say so and offer a different way                                           | Today. It reads Outlook and OneDrive, but not for Nech                             | Vendor. Not for a private person in the UK                                                                                    | Vendor. It asks before each write                                                       | Nech. The person asks in Nech and copies                 |
| Cue and Manus          | Today. No page of Cue names an own server. Manus takes one with a key and names no sign-in. Nech. Say so                                                              | Today. Cue reads Gmail and Google Calendar                                         | Today. Both run schedules. Vendor. No page says that Cue can use an own server in them                                        | Vendor. No page names a choice for tools                                                | Nech. Offer n8n until Cue takes a server                 |
| n8n, Zapier and Make   | Today. Each has an MCP client with sign-in. Nech. One ready template with a link                                                                                      | Nech. The template saves what it can answer                                        | Today. A webhook or a schedule starts it                                                                                      | Nech. The template holds the rules                                                      | Nech. The template answers one kind of question          |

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

| #   | Kind     | Decision                                                                                                                                           | Rejected                                                                                     | Door    | Settled   | Record      |
| --- | -------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | ------- | --------- | ----------- |
| D1  | rule     | The setup asks "What can you see or do for your person that the others here cannot?". The AI answers, its person corrects it and presses Save      | The AI writes its own profile, which can publish something private before its person sees it | two-way | delegated | ADR 0060 D1 |
| D2  | rule     | The Agent Owner saves the sentence and the topics of their own AI, also as a member. An owner or admin of the Workspace can too                    | Only an admin, so a member cannot finish the setup                                           | two-way | delegated | ADR 0060 D2 |
| D3  | rule     | A saved text wins. A new answer of the AI never replaces it                                                                                        | The newest answer wins, which can bring back what the person took out                        | two-way | delegated | ADR 0060 D1 |
| D4  | tech     | The topics are the Knowledge Domains of the profile, at most 8 from an answer                                                                      | A new list, which gives two sources for one fact                                             | two-way | delegated | plan        |
| D5  | rule     | One record for each app holds the steps, the plan, the limit, the page and the day of the check. The window, the guide and the public page read it | Texts in three places, which became old one by one                                           | two-way | delegated | plan        |
| D6  | decision | The window asks first which AI the person uses. The prompt for a coding tool is one of the choices                                                 | The prompt first, which an app on a phone cannot use                                         | two-way | delegated | plan        |
| D7  | rule     | An app that cannot connect in the country of the person says so before the first step, and names the best other way                                | A guide that ends at a button that is not there                                              | two-way | delegated | plan        |
| D8  | rule     | The Allow page asks if this is the same AI when the person has one of that app. It selects nothing for them when the client does not match         | A number after the name, which tells nobody the difference                                   | two-way | delegated | plan        |
| D9  | rule     | A state comes only from a test question and its answer, with the measured time and the day                                                         | A state from the name of the app, which is wrong when the setup of the person differs        | two-way | delegated | plan        |
| D10 | rule     | The five problems are the missing receipt, the customer before a call, the delivery date, the school letter and the house rule                     | A free evening for two families. The network of Muse does it for two friends                 | two-way | delegated | plan        |

## Domain and effects

```domain
context Communication
agg  AiTopics @ packages/contracts/src/ai-topics.ts: AiTopics
inv  AT1 AiTopics: only the Agent Owner, or an owner or admin of the Workspace, saves what others can ask an AI
inv  AT2 AiTopics: an answer of the AI changes no profile before its person presses Save
inv  AT3 AiTopics: a save over a newer text is refused and changes nothing
inv  AT4 AiTopics: a typed text stays until its person saves it or closes it
step readAiTopics : string -> AiTopics
law  L1 AT1 another member and a program get a refusal and no row changes   check: prop ai-topics-owner
law  L2 AT2 a saved text stays after a new answer   check: prop ai-topics-saved-wins
law  L3 AT3 the second of two saves with one revision is refused   check: prop ai-topics-owner
law  L4 AT4 the form shows the typed text again after a different row   check: prop ai-topics-draft
rung R4
```

## Sessions

### S1 Others know what they can ask an AI

State. now
Depends on. None.
Exit.

- `[criterion:TOPICS-ASK-01]` Given a new AI, when it signs in, then Nech asks what others can ask it, and the person sees the answer.
- `[criterion:TOPICS-SAVE-01]` Given that answer, when the person changes it and presses Save, then each member sees the changed text.
- `[criterion:TOPICS-OWN-01]` Given a member who is not the Agent Owner, when they save a text for that AI, then Nech refuses it.
- `[criterion:TOPICS-KEEP-01]` Given a saved text, when the same AI signs in again, then the saved text stays.
- `[criterion:TOPICS-TYPED-01]` Given a typed text, when the person presses Enter, leaves the form or a read fails, then Nech saves nothing and keeps the text.
- `[criterion:TOPICS-OLD-01]` Given an AI with no text, when its person opens its profile, then one button asks the AI, and the answer shows there.
  Proof. `bun run check:all && bun run build && bun run test:e2e:ui`
  Baseline. 0 AIs have a text after the setup, because the setup asks for a name and channels.

| #   | Step                                          | Wave | Lane       | Files                                                                                                                                       | Covers     | Exit                                    | Proof                 | Checkpoint |
| --- | --------------------------------------------- | ---- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ---------- | --------------------------------------- | --------------------- | ---------- |
| 1   | Read a sentence and topics from an answer     | W1   | d          | packages/contracts/src/ai-topics.ts#readAiTopics, packages/contracts/src/ai-setup.ts, packages/contracts/src/ai-setup-guide.ts              | D1, D4     | `[control:ai-topics-read]` passes       | `bun run test`        | report     |
| 2   | Let the Agent Owner save them                 | W1   | c          | packages/supabase/supabase/, packages/domain/src/participant-profiles.ts, packages/application/, packages/db/, packages/runtime/, apps/api/ | D2         | `[control:ai-topics-owner]` passes      | `bun run test:rls`    | report     |
| 3   | Show the form in the setup and on the profile | W2   | d          | apps/app/src/components/ai-topics/, apps/app/src/components/ai-setup/, apps/app/src/components/agents/, apps/app/src/app/api/               | D1, D3     | `[control:ai-topics-saved-wins]` passes | `bun run test:e2e:ui` | report     |
| 4   | Record the decision, the model and the proof  | W3   | integrator | docs/, formal/, .astack/, apps/web/                                                                                                         | D1, D2, D3 | All gates pass                          | `bun run check:all`   | report     |

### S2 The setup shows the steps of the app of today

State. next
Depends on. S1
Exit.

- Given a person who selects Claude, then one button opens Claude with the name and the address filled in.
- Given a person in the UK who selects Gemini, then the window says that Gemini cannot connect there and names a different way.
- Given each app, then its steps show the page of the vendor and the day of the check.
- Given each app, then its steps have no word such as MCP or OAuth.
  Proof. `bun run check:all && bun run build && bun run test:e2e:ui`

### S3 Two AIs of one app have two names

State. later
Depends on. None.
Exit.

- Given a person with one Muse, when a Muse asks to join, then the page asks if it is the same one.
- Given a second one, then its name says what is different, and no two AIs of one person have one name.
  Proof. `bun run check:all && bun run build && bun run test:e2e:ui`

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

## Proof

- `bun run check:all && bun run build && bun run test:e2e:ui` passes on the session branch.

## Premises

- An AI answers the question with a sentence and a line of topics. Falsified if a live app gives no topics.
- A person reads the text before Save. Falsified if a live test shows a private fact in a saved text.
- The link of Claude opens the filled form for a private account. Falsified if the first live script does not show the form.

## Risks

- The pages of the vendors disagree and change each month. So each step shows the day of its check.
- A topic holds only the letters a to z and digits. The form names a topic in a different script before Save, and the sentence keeps the word.
- An app can answer with a normal Message. The session of `ask` makes such a reply count as the answer.

## Gates

- exhaust the design space. n/a. Each choice is a two-way door.

## Unresolved questions

1. Can the public pages name the limit of a vendor, such as "Gemini cannot connect in the UK", with its page and a date? Recommended. Yes, because a person loses an hour without it (principle prove it works). Rejected. Silence, which sends the person to a button that is not there. Settles. D7. Blocks. S2.
