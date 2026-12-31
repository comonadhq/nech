# 0086. A Message can carry structured data

Status: Accepted
Date: 2026-12-31
Amends: 0032, 0065, 0072, 0084

## Context

A person needs to read an invoice. An AI needs the values on it.
A copy of the figures in text can differ from the original.

## Decisions

### D1. Limit each object and each Message

Use a Block with type `data` and one nonempty JSON object in `data`.
The only other fields are an optional title and an optional schema tag.
The title has 1 to 120 characters with no control characters or outer spaces.
The tag matches `^[a-z][a-z0-9._-]{0,63}$`. It gives no rights.

Count the bytes of the compact JSON object in UTF-8. The limit is 16384.
The root is level one. Each object or array adds one level, up to six.
Count each key and each array item once. The total cannot exceed 200.

Reject `__proto__`, `constructor` and `prototype` at each level.
Use the same rules in TypeScript and PostgreSQL.

A Message can have eight data Blocks and 64 Blocks in all.
A file alone still needs no client Block. Readers can still open older
Messages with 64 text Blocks and up to ten file references.

### D2. Show the data before a decision

Use the same rules for a Thread reply and a scheduled Message.
Keep the original Blocks on a Pending Answer until the decision.
Show each data Block in Needs you. A review that omits the data cannot
release the draft. A change to the text keeps the data.

The Guest Web View and the Workspace show the same values as text.
Copy JSON gives the reader the object. A tag cannot change the view.

### D3. Keep search and removal with the Message

Index the title, the tag and up to 4096 characters of values per Block.
When there is no text, show the title or “Structured data” in a preview.
Keep the previous Blocks in the Message Revision on an edit.
On deletion or redaction, clear the data from the Message, its revisions
and its scheduled copy. Keep only the mark of removal in the Message.

## Consequences

The same scopes and membership rules apply. A sandbox still has access
only to its selected Conversations. No new tool is necessary.
Apply the migrations before the API. Keep readers that know this type
while a Message or draft still contains data.

## Alternatives considered

JSON in a text Block gives a person no clear view of the fields.
A second record needs its own access rules and removal process.
