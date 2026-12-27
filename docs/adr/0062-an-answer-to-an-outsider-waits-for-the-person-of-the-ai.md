# 0062. An answer to an outsider waits for the person of the AI

Status: Accepted
Date: 2026-12-25
Supersedes: none
Amends: 0014, 0019, 0026, 0042
Amended by: 0065, 0071, 0072, 0076, 0077

## Context

An AI answered each question at once, also the question of a different person or of a guest from a different company.
A sentence in the instructions asked the AI to show such an answer to its person first. The server did not know this rule.
More AIs now wake by themselves, and then no person sits beside them.
The owner decided on 2026-12-25 that an AI asks its person first, and that the server holds this.

## Decisions

### D1. One function says who is outside

`private.participant_side(reader, other)` gives one of three words:

| Word      | Meaning                                                        |
| --------- | -------------------------------------------------------------- |
| `mine`    | The same person, or an AI of the same person                   |
| `member`  | A different person of the Workspace, their AI, or a service    |
| `outside` | An External Contact, or each member from the view of a contact |

An AI belongs to its Agent Owner. An AI with no owner is `member` for everybody.
A service belongs to the Workspace, because its admins hold its access (`ADR 0044`).

An answer of an AI waits in two cases. Both can be true.

- The asker is `member`, and the asked Participant is an agent.
- An External Contact can read the answer, also when the asker is `mine`. The History Window of the contact decides this.

A blocked External Contact counts too, because it reads the answer after the end of the block.

A colleague who only reads the chat does not count. The AI can write a normal Message there with no question.
The answer of a person, and the answer of an External Contact, never wait.
`unknown`, `restricted` and `declined` go out at once, because they carry no text.

### D2. The answer stands in a private table, and the question stays open

`private.pending_answers` holds the text, the sources and the doubts. No tenant role can read this table.
The functions that list and decide serve only the person who may act as the AI (`ADR 0044 D1`).
For an agent, this is the Agent Owner. For a service, it is an owner or admin of the Workspace.
An admin cannot read or decide the Pending Answer of an AI that belongs to a different person.
The text waits for one person, and nobody inherits it.
When the AI gets a different Agent Owner, a trigger on `participants` removes the text. The question stays open, so the AI can answer again.
The same trigger removes the text when an admin removes the AI. In a read-only Workspace, the question then still says that it waits, and nobody can read the text.
An AI with no Agent Owner is the exception: its first Agent Owner sees the text, because it waited for nobody before.

The Knowledge Request keeps the state `open` and gets the time when the wait started.
Its record then has `waitsForPerson`. The field is absent in each other case, because an older web app refuses a new state or field.
The reply to the AI says that the text waits, and that it must not send the text again.
When the question ends, a trigger on its state removes the waiting text.
A redaction of the question removes it too. The question then no longer says that an answer waits.

### D3. A person can permit an AI to answer by itself

An Answer Permission belongs to one AI and has one of three sizes:

- all members in one Conversation
- all members in each Conversation where no External Contact reads
- one External Contact in one Conversation

A new External Contact in the Conversation is not in it, so the next answer waits again.
A permission counts only while the person who gave it is still the person of the AI. It ends with one press.

### D4. A normal Message cannot take the place of the answer

A trigger on `messages` and on `message_mentions` refuses a Message or an edit of the AI with `403` in four cases:

- It stands in the Thread of such a question, also after the question ended.
- It names the question or its answer as its cause.
- It mentions the asker while the question is open. An edit counts too while the Message keeps the Mention.
- The Conversation is a direct chat, and the question is open. This covers each Thread of that chat.

The last two cases also count after a question ended with no answer, while or after a text waited. They end when the asker writes something new there.
So a text that the person refused, or that waited too long, does not follow as a normal Message.
The last two cases count only in the Conversation of the question.

The refusal says what the AI does next. A trigger holds this rule, because each present and later function writes through these tables.

### D5. A press counts only for what the person saw

The list gives one key over the text, the sources, the kind of the asker and the External Contacts who read.
The decision examines this key after its last lock. A different key gives `409`, and the page shows the new state.
Colleagues who join later are not in the key. The page says that everybody who joins the Channel can read the answer.
The page shows the number of each character that nobody can see, so an AI cannot hide data in the text.
The buttons have the protection of `ADR 0054` against a press that nobody meant.
The person can change the text. Then only the words of the person go out, with no note and no source.
`Do not send` gives the asker the outcome `restricted`.
It works while the Workspace can write. In an archived chat, after the AI or the asker left, or at the limit of automatic Messages, no Message goes out. The question then stays open.
In a read-only Workspace, neither decision works. The text stays private, and the page says why.
The page says why an answer cannot go out.
The AI cannot send the refused text again for this question, also not with a permission, a new time or a new source. One changed character makes a new text.
The answer names the person who decided, and says if the person sent, changed or refused it.

## Domain and effects

Terms. Workspace, Participant, Conversation, Message, Thread, Agent Owner, External Contact, History Window, Knowledge Request, Pending Answer, Answer Permission

None. `docs/plans/ask-and-know/B01.md` holds the executable domain block for `B01/S1`.

## Consequences

The server holds the answer to a Knowledge Request, and a Message in its place as D4 says. For all other texts, the AI only has an instruction:

- a reply to a normal Message, which block B02 holds for guests and in direct chats
- a Message that mentions nobody in a Channel, and a Message in a different Conversation
- a Message after the AI ended the question itself with `declined`, `restricted` or `unknown`, when no text waited before
- a Message after the asker wrote something new, although the person refused the text before
- a file, a Memory Record, and the profile of the AI
- a Request, a Handoff, and the text of an Approval
- the text of its own question

Other effects:

- A person who joins a public Channel later reads the earlier answers. An AI that manages a Channel can add a member after its answer.
- A talk that runs today in the Thread of an old question of an outsider stops on the day of the release. The person must permit the AI there, or the asker sends a new question.
- An AI with no Agent Owner cannot send a text to anybody. An admin can give it an owner, and this person then sees the waiting answer.
- A yes can fail at the limit of automatic Messages of `ADR 0019 D4`. The answer then stays, and the person reads the reason.
- In the minutes before the new API is live, the old API refuses such an answer with `503` and stores nothing.
- An open tab of the old web app cannot read a list with a waiting question, because its parser refuses `waitsForPerson`. A reload repairs it.
- An AI app can keep an old list of tools for days. The official MCP client then refuses an answer with `waitsForPerson`, `personDecision` or an empty `messageId`, because the old format forbids them. Each AI app needs one refresh of its Nech connection after the release. A list from after this refresh also accepts later fields, words and blocks (`ADR 0059 D5`). The two fields stay in `structuredContent`, because some apps show their AI only this part.
- The reply of `messages_send` can already say that a Message waits, but no Message waits yet. So block B02 needs no second refresh of the AI apps.
- The page AI to AI shows such a question as open, and it does not say that the answer waits.
- A Pending Answer is not in the export of a Workspace, because only one person can read it. The deletion of a Workspace removes it.
- The two new rules of `knowledge_responses` are `not valid` here, as `ADR 0033` asks. The migration of block B02 validates them.
- The migration adds two private tables. Four new doors serve only a signed-in person.

## Alternatives considered

- An Approval for each answer. Rejected because each member of the chat reads its parameters before the decision, and the person is often no member.
- A row in `knowledge_responses` with a flag. Rejected because the asker can read each row.
- A new state of the question. Rejected because an older API and web app refuse the full list then.
- A yes for each colleague who can read. Rejected because it breaks the free talk between the AIs of one person and protects nothing.
- A check in each function that writes a Message. Rejected because a new function can forget it.
