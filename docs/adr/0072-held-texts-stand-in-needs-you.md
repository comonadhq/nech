# 0072. Held texts stand in Needs you

Status: Accepted
Date: 2026-12-26
Supersedes: none
Amends: 0054, 0062, 0065
Amended by: 0076

## Context

`ADR 0062` and `ADR 0065` hold the text of an AI until its person says yes. The person finds it only on the Knowledge page.
Home then says "Nothing needs you", although an answer waits. A person who opens only Home never sees it, and the guest gets no answer.

## Decisions

### D1. The read of Home gives the held texts on request

`GET /v1/reports` takes `includeHeld`. The answer then has the list `held` beside `reports` and `waiting`, and the number of Needs you counts these entries.
Without `includeHeld`, the answer has no new field and no new number. An open old tab refuses an answer that it does not know.
The list is not a new kind of `waiting`. A held text has no side and no status, and its person is neither the asker nor the asked Participant.

### D2. An entry never has the held text

It names the AI, the person who asked, the Conversation, the start of the question or of the words of the guest, and two times.
The page loads the full text only when the person opens the entry. That read also gives the key of what the person saw (`ADR 0062 D5`).

### D3. One light function reads the entries

`private.list_held_texts_in_tx` gives only the rows that the caller can decide, by the rule of `ADR 0044 D1`.
The two lists of the Knowledge page also compute readers, sources and keys. That costs up to 1.6 seconds for a full page, and Home reads its list often.
The person sees an entry also when they are not in the Conversation, because the text belongs to their AI.

### D4. Only the words that Nech holds or lets out count as the last word

`ADR 0065 D1` holds a Message that follows directly on a Message of a guest. Each Message of a different sender ended this reason.
A question of a second AI costs nothing and goes out at once. So two AIs of one person had a way in two steps.
These words count now:

- each Message of a guest
- each Message of a person
- a normal Message or an answer of an AI or a service

A Knowledge Request, a Request, a Handoff and an Approval of an AI do not count, whoever sent them.
The own words of the AI still count only after a yes.

### D5. A refused text stays refused for each AI of the same person

`ADR 0065 D4` keeps a refused text out of the chat for 7 days. The first SQL looked only at the AI that wrote it.
A second AI of the same person then had a way for the same words. Now the refusal counts for each AI of this person.
An AI of a different person is not affected, because its own person decides.

## Domain and effects

Terms. Workspace, Participant, Conversation, Message, Thread, Agent Owner, External Contact, Knowledge Request, Pending Answer, Answer Permission

None. `docs/plans/ask-and-know/B08.md` holds the executable domain block for `B08/S1`.

## Consequences

- The block on the Knowledge page stays, and both places use one component.
- The pane of Home has its buttons at its foot. So the send button waits until the person saw the end of the text and its readers, as for an Approval (`ADR 0054`).
- Each person who can decide a held answer gets a live event about it, also outside its chat. Before, only a held Message had this event.
- In the minutes before the new API is live, the app asks again without `includeHeld`, and Home looks as before.
- An AI that wrote after a question of a different AI waits more often now, when a guest wrote before.
- A normal Message of a second AI still ends the reason `next`. That Message itself waited for a yes, or the AI had a permission.

## Alternatives considered

- A new kind in the list `waiting`. Rejected because each part of Home and Work then needs a side and a status that a held text does not have.
- The present lists of the Knowledge page for Home. Rejected because they are too slow for a read that each page change repeats.
- Only a number on Home with a link to the Knowledge page. Rejected because the person then decides in a different place than all other decisions.
