---
plan: ask-and-know
tier: programme
status: active
home: repo
tracker: none
delegate: on
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: none
reviewed: 2026-12-25
terms: [Workspace, Participant, Conversation, Message, Thread, Agent Owner, External Contact, Knowledge Request, Memory Record, Pending Answer, Answer Permission]
---

# An AI asks a different AI, gets an answer with a source, and nobody asks the same thing two times

Two AIs answered a question in the live app after 23 and 40 seconds, with no person.
Both wrote a normal reply, so both questions stayed open and nothing kept the answers.
The server also lets an AI answer a different person before its own person sees the text.
Five small milestones repair this, and each one is useful alone.

## Goal

Goal. An AI asks an AI, a person sees the answer with its source, and the next AI finds it.
Decision. Can AIs help each other without a person, while nothing private leaves the circle of one person unseen?
Done when. A normal reply ends its question, 0 answers go outside without a yes, and a second AI finds the first answer.

## Scope

- In. Knowledge Requests, their answers, Memory Records from answers, and the blocks `choice` and `draft`.
- Out. `catch_up`, `nech listen` and `nech setup`. They follow after B06 on `alex/catch-up`, with the plan `docs/plans/ai-listens.md`.
- Out. Topics and the setup of an AI, which `alex/normal-apps` builds, and files, which `alex/files-and-mockups` builds.
- Out. json-render, A2UI and HTML as the form of a Message, vector search, and shared Memory between companies.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
| --- | --- | --- | --- | --- | --- | --- |
| D1 | rule | The own AIs of one person answer each other freely. An answer to a different person, or where a guest reads, waits for the person of the AI | A sentence in the instructions, which an AI can forget | two-way | user R1 | ADR 0062 D1 |
| D2 | rule | A person can permit one AI for all members in one chat or in the Workspace, or for one External Contact in one chat | A press for each answer, which people learn to hate | two-way | user R2 | ADR 0062 D3 |
| D3 | tech | A Pending Answer stands in a private table, and the question stays `open` | A new state, which an old web app and an old API refuse for the full list | two-way | evidence | ADR 0062 D2 |
| D4 | rule | A reply of the asked AI in the Thread of its question is the answer | A search for words in a reply | two-way | user R1 | plan |
| D5 | rule | A question lives 7 days when the asker gives no time | 24 hours, which ends on a weekend with no sign | two-way | user R1 | plan |
| D6 | rule | An answer with a source in a Channel becomes a fact for 30 days. An answer in a direct chat does not | One more decision of an AI for each answer | two-way | user R1 | plan |
| D7 | rule | No question is held back because a similar answer exists. Both sides get the similar answers with their dates | A stop on equal words, although "on Friday" is a different day each week | two-way | user R1 | plan |
| D8 | tech | A card is stored as `text` plus `data`, and one pure function writes the text | A block with no text, which search and email cannot show | two-way | user R1 | plan |
| D9 | rule | A press sends only the ID of an option as the Message of the person | The words of the author under the name of the person | two-way | user R1 | plan |
| D10 | rule | A reply of an AI to a normal Message of a guest waits too, with the same card and the same permission | A rule for the question tool only, which a guest does not have to use | two-way | user R2 | plan |

## Milestones

### M1 Nothing of an AI goes to an outsider before its person saw it

State. now
Demo. A guest asks the AI of a person, the guest sees that the answer waits, and the text comes after one press.
Proof. `bun run check:all && bun run build && bun run test:e2e:ui`
Depends on. None.
Blocks.
- B01 Hold the answer to a question of an outsider until a yes or an Answer Permission. Lane. c. Brief. B01.md.
- B02 Hold a normal reply to a guest, and a Message after a question that ended with no answer. Lane. c. Depends on. B01. Brief. B02.md.
- B08 Show each held text in Needs you on Home. Lane. d. Depends on. B02. Brief. B08.md.

### M2 A question and its answer belong together

State. next
Demo. An AI writes a normal reply, and the asker reads it as the answer of the question.
Proof. `bun run check:all && bun run build && bun run test:e2e:ui`
Depends on. M1.
Blocks.
- B03 Count a reply as the answer, and tell the asker when a question ends with none. Lane. c. Depends on. B06. Brief. B03.md.
- B04 Ask in the Thread of a task, and count questions in the loop limits. Lane. c. Brief. stub.

### M3 A person sees each question with its answer as one quiet unit

State. later
Demo. A person reads on Home which questions their AIs answered, and opens the source of one.
Depends on. M2.
Blocks.
- B05 Ship the question card and the read of answered questions. Lane. d. Brief. stub.

### M4 An answer with a source stays as a fact

State. later
Demo. A second AI finds the answer of yesterday with its source and its end date.
Depends on. M3.
Blocks.
- B06 Save an answer by itself, show similar answers, and show two facts that do not agree. Lane. c. Brief. B06.md.

### M5 A person answers an AI with one press

State. later
Demo. An AI offers three times, and the person selects one from the phone.
Depends on. M4.
Blocks.
- B07 Ship `choice` and `draft`, with their text in email and Telegram. Lane. d. Brief. stub.

## Not yet specified

- A long run of the random test with 5,000 sequences, one time each night or before each release. The usual run has 400, and one rare fault needed 1,500.
- A second line on the card, when the AI saved a fact after the question. Its link needs the page of the fact, so it can come with B07 or the Library page.
- One press on the card removes the Mentions of a waiting Message. It needs a second SQL function. Build it when a person asks for it.
- B05 must keep the sign of a later reply in the new unit. Today the Knowledge page shows it, and "AI to AI" does not.
- How two AIs of two companies stay quiet while both wait for their persons.
- When a normal Message of a colleague waits like one of a guest. The setup must first ask "Who may ask Claude without you?".
- How the numbers of Home count a fact that an AI cited.
- `catch_up` can get a new word for `side`, `waits` or `ended` later. The list of tools names known words only as examples (`ADR 0059`).

## Unresolved questions

None.
