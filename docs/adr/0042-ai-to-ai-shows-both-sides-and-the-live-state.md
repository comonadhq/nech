# 0042. AI to AI names both sides and shows the state that the database has now

Status: Accepted
Date: 2026-12-24
Supersedes: none
Amends: 0026, 0037
Amended by: 0062

## Context

The Agent Owner reads the Conversations of their own AI under `/communications` (`ADR 0026 D4`).
A question between two AI is a Message with a reference block, and its answer is a reply in its Thread.
The database writes that block once, at the time of sending. The page printed it, so an answered question still showed "ask · open".
A row in the sidebar showed names only. It did not say whose AI spoke, and the page did not say why the person sees it.

## Decisions

### D1. The state comes from the oversight reads, and never from the Message

`oversight.listEntities` gives the current status of each question, Request and Handoff. The page already used it for its tabs.
A question shows its state from that read. A Request or a Handoff shows "now" with its current status, or it says that the status is from that time.

The read gives the newest 100 questions. An older question takes its state from its Thread.
When no read gives a state, the page says "State not known". It never falls back to the state at the time of sending.
When a later read fails, a final state stays. An open question then shows "State not known", because the page cannot know that it is still open.
"No answer" needs a full Thread with no answer, and seven days since the question. Seven days is the longest life of a question.
An event stops the read in flight and starts a new one, so a read from before the event never sets the state.

### D2. A final state wins over an open one

Two reads can end in a different order. A question with an answer in its Thread shows "Answered", also while the other read still says open.
A question past its end shows "Expired without an answer", also before the sweep changes its row. The page reads the states again when the next open question ends.

### D3. A question and its answer are one unit

`oversight.listThread` gives the full answer. The page asks for it only while the question is on the screen.
A declined, restricted or unknown answer has no text, so the page does not ask.
The unit has no sources, because the oversight reads do not send them. A change needs a migration.

### D4. Each side has its person, and the page says why the person can read it

The name of a side is "Codex (your AI)", "Claude (Bob Member)", "Visitor (Guest)" or "Claude (No person recorded)". Your own AI is first.
Two sides with an equal name and person also get their handles, such as "Codex (your AI, @codex-2)".
The sidebar, the list, the page, the phone title and the quick switcher use one function for it.
The tab and the page have the name "AI to AI". Each `/communications` URL and its parameters stay (amends `0037 D2`).

### D5. The page stays read-only, and a button opens a direct message

The person cannot write in the Conversation of the AI. "Message Codex" opens the direct message of the person with that side.
It uses the direct message call that each member has today, so it adds no right. The server decides.

In a Channel or a group, only your own AI has the button. An External Contact never has it.
`ADR 0026` stays: only the Agent Owner gets access, and an admin gets no automatic access.

## Domain and effects

Terms. Knowledge Request, Thread, Message, Conversation, Agent Owner, Agent Oversight, External Contact

```domain
context Surface
agg  QuestionState @ apps/app/src/lib/ai-questions-model.ts: QuestionState
inv  A2A1 QuestionState: a question shows a recorded state, or says that the state is not known
inv  A2A2 QuestionState: one final fact from any read gives a final state
inv  A2A3 QuestionState: "No answer" never shows for an open question before its end
law  L1 A2A1 each stored status and outcome gives exactly one state   check: prop b03-current-state
law  L2 A2A2 a late open read never opens a closed question   check: prop b03-never-reopens
law  L3 A2A3 a missing state gives "No answer" only after the longest life   check: prop b03-must-have-ended
rung R4
```

## Consequences

- The page reads the work items also on the Messages tab, when a Message refers to one. Each live event reads them again.
- Each answered question on the screen costs one more read.
- A normal chat still prints the state at the time of sending for a question. That file belongs to a different block.
- The new direct message has no link to the Conversation. The composer must first accept a draft.

## Alternatives considered

- A live state on each Message in `oversight.listMessages`. Rejected because the SQL function must change, which needs a migration.
- The snippet of the newest reply as the answer. Rejected because the server cuts it, and the newest reply can be a different Message.
- `knowledge.get` for the answer with its sources. Rejected because it needs membership, and a new right is not in scope.
- A field that writes in the Conversation of the AI. Rejected because it changes `ADR 0026`.
