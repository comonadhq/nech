# 0079. A redaction also empties a saved copy of the removed text

Status: Accepted
Date: 2026-12-27
Supersedes: none
Amends: 0023, 0067

## Context

An admin removes the text of a Request, a Handoff, a Knowledge Request or an Approval for good (`ADR 0023 D1`).
Two copies stayed after this.

- A fact from a different answer can stand on one of the removed Messages. It ended, but a link still opened its text (`ADR 0067 D3`).
- The name of a ZIP file of a Handoff has the title of the Handoff.

## Decisions

### D1. A fact loses all of its text with its last source

A fact ends and becomes empty when no source that counts is left and an admin redacted one of its sources.
The title, the summary, the text, the tags, the domains and the sources of each version go away. The notes of its disputes go too, also in the versions of the other fact.

The order does not matter:

- an admin redacts the last source
- somebody deletes the last source, and a different one was redacted before or is redacted later
- somebody changes the sources of the fact, and no source that counts is left

A fact with a source that stays keeps its text. After a plain deletion with no redaction, the text stays behind its link, as before.
Nobody can write into an empty fact (`ADR 0067 D3`).

The answer itself is a different Message, and it stays in the Thread of its own question. "Redact" at that question removes both.

### D2. The words of a person go too

A fact that a person confirmed or corrected follows the same rule. The words of a person can repeat the removed text, in a different field, in a tag or in a note. A text that must be gone for good needs a rule with no cases.
The question before the redaction says it.

### D3. The ZIP files of the Handoff lose the title

Each ZIP file of the Handoff gets the name "Handoff export", also one that somebody revoked before. The ZIP file of a different Handoff keeps its name.

### D4. The migration does the same for older redactions

It empties each fact and each file name that an earlier redaction left. A second redaction of the same Message changes nothing, so no admin could do it.
The migration locks both tables first. A redaction at this moment waits, and then follows the new rule.

## Domain and effects

Terms. Workspace, Message, Memory Record, Knowledge Request, Handoff, Artefact, Correlated Redaction

None. `docs/plans/ask-and-know/B03.md` holds the executable domain block.

## Consequences

- One function empties a fact, for the redaction of its answer and of its sources.
- A redaction and a deletion also lock each fact that has a dispute with these facts, or a note about them, before the Messages (`ADR 0015 D1`).
- A deletion by a member can empty a fact, when a different source was redacted before. It opens the right for the redaction and closes it in the same transaction.
- A fact can get a different source before an admin redacts the first one. It then keeps its older versions as long as the new source stays.
- A correction of a colleague goes away with the fact. They can write it again as a fact of their own.
- A proposal from "Extract memories" keeps its text. It is no fact from an answer, so this rule does not find it. The question before the redaction names it.
- A page that shows the fact at this moment keeps it until the next load.
- A copy that left the chat stays, such as a sent email, a Workspace export or a ZIP file that somebody loaded.

## Alternatives considered

- The server deletes the row of the fact. Rejected because disputes, Handoffs and the audit name its ID.
- New words of a person stay. Rejected because eight cases showed a removed text beside them, and each repair made a new case.
- A search for the removed text in all facts. Rejected because an answer uses other words than its source.
