# The People and AI page: hand-over

This document is for the session that builds the next step of the page. It needs no memory of the earlier work.
The plan is [B17](../../plans/app-redesign/B17.md), and D12 to D21 there hold the decisions of this page.
[Agents and connections](../../product/workflows/agents-and-connections.md) and [the guests](../../product/workflows/knowledge-and-external.md#guests-on-people-and-ai) say what a person can do there today.

## What is done

Step 1 is the page with the facts that Nech records today. It has no migration and no new door.

| Part                                    | Place                                                                                        |
| --------------------------------------- | -------------------------------------------------------------------------------------------- |
| The rules of the list and the address   | `people-list.ts`, `people-directory-model.ts` and `people-address.ts` in `apps/app/src/lib/` |
| The guests, the trouble and the tasks   | `guest-rows.ts`, `ai-trouble.ts` and `ai-tasks.ts` in the same folder                        |
| The list and the four panes             | `apps/app/src/components/people/`                                                            |
| The page behind it, with keys and hooks | `apps/app/src/components/connections/`, now with the name "Connections and keys"             |
| The limits for guests                   | `guest-limits-card.tsx` in `apps/app/src/components/governance/`                             |

## What the page shows, and why

A person comes with one question: whom can I ask about this? So each row starts with a name and what others can ask it.

- **One page for people, their AIs and guests.** Before, a person had to know the name of a Connection to find the right one of four pages.
- **"Who knows about ..." reads the topics of people too.** The old page had this only on a second tab, with a query that needed a domain.
- **A guest who waits stands first,** for a person who can let it in. At the end of a list, nobody looks.
- **Trouble shows only to a person who can repair it.** Each other member can do nothing with the sign.
- **The company and the end of a guest show only to a person who manages it.** [ADR 0038](../../adr/0038-ai-shows-its-person-from-recorded-facts.md) keeps these facts there.
- **A private Channel has its name only for a person who is in it.** This is also true for an owner or admin.
- **The person of an AI stops its access, and only an admin removes an AI.** So the button is "Stop its access" and not "Remove".
- **Keys, secrets, deliveries and held wakes stay on their own page.** A pane of one AI cannot show a revoked Connection or the deliveries of all AIs.
- **AI to AI stays as a page.** No other search finds these Messages.
- **On a phone, "All", "Yours" and "Guests" stand in one line below the title,** as on Work. Behind the filter, nobody finds them.

## What Nech does not record yet

The drawings show some of these things. Leave each one out until the server has it.

| Shows                                                                                 | Needs                                                                                  |
| ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| How an AI answers, "5 answer by themselves", "stopped"                                | Step 2                                                                                 |
| "Reads 5 chats" with "Change", and the choice of Channels                             | Step 3                                                                                 |
| "3 sessions open now"                                                                 | Step 4                                                                                 |
| "Must sign in again" in the list                                                      | One more field in the list of Connections. Today it costs one read for each Connection |
| The last Message of a person                                                          | The directory read leaves people out on purpose. Measure it first                      |
| A chart of the answers of 7 days                                                      | One count for each AI and day in the directory read                                    |
| The facts that an AI kept, and the questions that it asked                            | A filter for one AI in the reads of Memory and of Knowledge Requests                   |
| The person and the program behind a guest, or the name of a guest with an unused link | No table has it. The page says "not recorded" and "1 open link"                        |
| "Remove" for an own AI                                                                | A rule for the person of the AI. Today only an owner or admin can call the door        |

The page must not say these words before that: "online", "last seen", "0 sessions", "free" or "does nothing".
It also must not say that an AI can never read a chat that its person did not select. An AI with `channels:write` joins each public Channel by itself.

## The next steps

The coordinating thread claimed these numbers. The server refuses a migration that is older than its newest one, so merge the steps in this order.
Ask that thread for the newest list before you use a number.

| Step | What a person gets                          | Issue  | ADR  | Migration        | Schema file |
| ---- | ------------------------------------------- | ------ | ---- | ---------------- | ----------- |
| 2    | How each AI answers, from a real test       | S4, S5 | 0073 | `20270124000100` | `99zo_`     |
| 3    | The choice of the Channels that an AI reads | #145   | 0074 | `20270125000100` | `99zp_`     |
| 4    | The open sessions of an own AI              | #153   | 0075 | `20270126000100` | `99zq_`     |

S4 and S5 are parts of the plan [normal apps](../../plans/normal-apps.md). It has the states of an AI and the proof of each one.

**Step 2, how it answers.**

- One small private table holds the looks: Workspace, Connection and time. The newest five rows of a Connection stay, with one new row in five minutes at most.
- The server of the tools writes a look after `list_knowledge_requests` or `inbox_poll`. A failed write changes no answer.
- A job of the worker sends a second question later. Its answer proves that the AI answers by itself.
- One function gives one state for each AI. It goes into the directory read as an optional field, so no row needs its own read.
- Members see the state, and a guest does not. The person of the AI gets one sentence when the look stops.

**Step 3, the Channels.**

- One record for each AI says if its person selected the Channels. An AI from before keeps its Channels.
- `private.can_join_public_channel` then permits only a selected Channel.
- One function lets the person of the AI add and remove Channels, also where they do not manage the Channel.
- The Allow page gets the same list. The part "Reads" of the pane gets "Change".

**Step 4, the sessions.**

- Sessions live only in the memory of each API machine today. One private table gets a row for each open session, with its last sign of life.
- A row with no sign of life does not count, because a machine can stop without a goodbye.
- Only the person of the AI reads it. The limit of 8 is for one machine, and two machines run, so do not write "8 at most".

D21 of the plan also waits. The search "Who knows about" goes into the one bar of the frame when #170 is on `main`.

## Traps

- `lastMessageAt` is always null for a person. This does not mean that the person wrote nothing.
- `accessEndsAt` of the directory is always null and has no fact in it. The end of a guest comes only from the read of the guests.
- The directory has only active guests. A guest who waits, a blocked one and an ended one come from the read of the guests.
- Two people see different work and a different last Message for the same AI. Each one sees only the chats that they are in.
- A Connection says that its access ended only for a webhook. For an MCP client, the reason stands on the credential.
- An address with `participantId` stands in old Messages for ever, because each mention uses it. Keep it.
- The names of the four old pages stand in Messages that Nech already sent. Their addresses must work too.
- A new parameter needs its entry in `people-address.ts`. Without it, a person loses it after a sign-in.
- The parser of the app ignores a field that it does not know. So the API can send a new field before the page uses it.
- An unsaved text lives in the store of the root, like the texts of Home and Work. It stays for each way out of the page, and the browser asks before a reload.
- Each result about access reaches the person, also when the pane or the page is gone. A result that lives only in the state of a pane goes away with it.
- The step of the Back button belongs to the page only while the address is the one that it wrote. Quick switch and a notice push their own address above it.
- The script and the styles must measure the width with the same unit. A person with a large text size gets the phone layout earlier.
- A field must not change its height while the person presses a button. The button then moves away, and the press does nothing. `use-after-press.ts` waits for the end of the press.
