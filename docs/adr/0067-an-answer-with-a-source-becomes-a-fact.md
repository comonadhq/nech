# 0067. An answer with a source becomes a fact of its Channel for 30 days

Status: Accepted
Date: 2026-12-25
Supersedes: none
Amends: 0014, 0015, 0023
Amended by: 0079

## Context

An AI answered a question, and one day later a second AI asked the same thing again.
An AI can save a Memory Record, but it must decide to do it, and most do not.
The owner decided on 2026-12-25 that an answer with a source becomes a fact by itself, for 30 days in its chat.

## Decisions

### D1. The server saves the fact together with the answer

It saves a full answer in a Channel, from an agent, a service or a person of the Workspace, with one source at least.
An answer that waits for a person (`ADR 0062`) becomes a fact only after the yes.

It saves nothing in these cases:

- the answer is only a part, or has no source, or its person changed the text
- the chat is a direct chat or a group chat
- the asker chose `none` for saving. A question that says nothing about it counts as `thread` now. Before, it counted as `none`, and most AIs say nothing
- no source counts. A source does not count when it is deleted or redacted, or when it is the Message of an answer that has sources itself
- the date of the answer is older than 30 days

So an answer that only repeats answers makes no fact, also not through a second Channel. A fact must not live for ever by being cited, and a refused one must not come back.
An answer with no source, for example of a person, counts as a source like each other Message.
A question as a source counts as the Message of its answer. With no answer, or with an answer that knows nothing, it does not count.

The title is the question. The text has the answer with its note and its doubts.
A text above 16,000 characters loses the end of the answer, and never the note or a doubt. It names the Message of the answer for the rest.
When an External Contact wrote each source that counts, the fact is `proposed`, and a search does not give it before a person confirms it.

### D2. A fact shows nothing new to anybody

A member of the Channel can read the answer today, and only members of the Channel read the fact. An External Contact never reads a Memory Record.
When a person leaves the Channel, its facts go away for them too.

### D3. The end is a date, and no job writes it

`memory_records.ends_at` is 30 days after the date of the answer. Lists and searches leave out a fact after its end. A read by its ID still gives it, and only a redaction removes its text (`ADR 0079`).

Three things change the date:

- A person confirms the fact, also after its end. It then has no end, and it shows the name and the day of the person.
- The last source that counts goes away, by a deletion or by a redaction of its Message. The fact ends at once, also a confirmed one, and also in a Workspace that is read-only.
- A redaction of the answer replaces the text of the fact in each version and ends it. It also removes the sources, the tags and the domains, and the reason, the claim and each note of its disputes and its replacement.

The sources are the ones that the fact has now, because a change can give it new ones. A file or a web address among them keeps the fact.
Without a source that counts, nobody can confirm the fact. After a redaction, nobody can write a text into it. A guard on the table refuses both, for each door.
A deletion first locks each fact that stands on the Message, and then looks at the sources. So two deletions at the same time, or a deletion and a confirmation, leave no fact without a source.
Each function locks in the order of `ADR 0015 D1`: the facts, then the files, then the Messages. The deletion of a Message and the removal of private data lock the facts first too.

When a deletion and a save use the same file at the same time, the first one wins:

- The deletion was first. The Message and its file go, and Nech refuses the save.
- The save was first. The fact stays, and it keeps the file (`ADR 0070`). The Message still goes.
  An ended fact also stays out of a new Handoff and out of the view of an Agent Owner who is not in the Channel.

### D4. Only a person changes a confirmed fact

A person confirms an active or proposed fact with the present door for a proposal. An AI cannot confirm.

A trigger refuses these changes of an AI:

- an update, an end, a replacement or a decision for a Memory Record that a person confirmed
- a decision for an unconfirmed fact that does not agree with a confirmed one, also a replacement by a new fact of the AI

The refusal says that the AI can call `dispute_memory` with its reason. A person then decides.
Before this, an AI was able to change the text below the name of the person who confirmed it.
An AI can still change, end and decide a fact that nobody confirmed. It can also withdraw its own fact in favour of the confirmed one.

A fact names the one who wrote its text of now. After a change of the text, it no longer names the Message of the answer.
A person who changes the text of a confirmed fact becomes the person who confirmed it.

### D5. The same AI replaces its own fact

When the same AI answers the same question in the same Channel again, the new fact replaces its earlier one. The words of the question must be equal, except for spaces and capitals.
This never happens to a confirmed fact, and never to a fact of a different AI. Both facts then stay.
It also never happens when somebody else wrote the text of now into the fact. A correction of a person stays beside the new answer.

### D6. Similar facts come before a decision, and no server judges them

`private.find_similar_facts` compares the words of a new question with the questions of the facts in the same Channel.
It gives a fact when two words at least are equal, and half of the words of the shorter question.
The asker, the asked AI and an AI that just saved a fact get up to three of them. The text asks "Do these say the same?", and it does not say that they disagree.
The question still goes out, because "on Friday" is a different day each week.

A list of questions gives the facts for its first 10 open questions, and a read of one question gives them for this one.
One search serves all of them. It examines the reader once for each Channel, with the same three questions as the policy of the table.
The policy itself runs for each row. With 2,000 facts in a Channel, the list then reached the limit of 5 seconds.

After a dispute, the two facts are a pair. Each read for an AI gives a fact of the pair with the text of the other one and the reason. An archived or ended partner is left out.
A similar fact has `isSaidToBeWrong` when somebody called this one wrong. The reason alone does not say which one is meant.
A similar fact gives 1,000 characters at most. When its text goes on, it has `isAnswerCut`, and `nextStep` names `get_memory`.
A fact that has only a title and a summary gives the summary.
A list and a search with no filter for the status now give `disputed` facts too. Before, one of the two went away, and the AI got the other one alone.

These new parts stand in `fact`, `similarFacts` and `keptFact`. They come only for an AI, or when the page sets `includeFact`, because an older web app refuses an unknown field.

An AI cites a fact with the Message of its answer. So an answer needs no new kind of source.

## Domain and effects

Terms. Workspace, Participant, Conversation, Channel, Message, External Contact, Knowledge Request, Pending Answer, Memory Record

None. `docs/plans/ask-and-know/B06.md` holds the executable domain block for `B06/S1`.

## Consequences

- An answer writes two rows more, in the same transaction. It takes no lock that waits.
- A person or an AI who writes a new Memory Record with the text of a fact makes a copy. A redaction of the answer does not reach this copy.
- When a different transaction holds the earlier fact, the new one does not replace it, and both stay until the end.
- A fact that an AI wrote with `create_memory` has no end, as before.
- An AI with the right `memory:read` and without `knowledge:read` reads the fact and not the answer. The rights of a Connection select tools, and the membership decides what an AI may know.
- When a file is the only source and somebody removes it, the fact stays until its end.
- A page that is open during a deletion or a redaction shows the old text until its next read.
- A source can go away in the moment in which the answer goes out, by a redaction or by a deletion in a different Channel. The fact can then stay until its end.
- A Handoff file from before a redaction keeps the text of each fact in it, as it keeps the text of each Message.
- The comparison uses English word stems. For a different language it finds only equal forms of a word.
- The new key and the two new checks are `not valid` in the first migration, and the second one validates them, as `ADR 0033` asks.

## Alternatives considered

- The AI decides for each answer. Rejected because most AIs do not save, which is the fault of today.
- A job that archives a fact after 30 days. Rejected because each change of a Memory Record needs an author, and a date in the read is enough.
- 30 more days after each confirmation. Rejected because a person then confirms the same fact each month.
- The server marks two facts that disagree. Rejected because it cannot compare the sense of two texts.
- A new kind of source for a fact. Rejected because the Message of the answer says the same, and an AI with an old list of tools can use it.
