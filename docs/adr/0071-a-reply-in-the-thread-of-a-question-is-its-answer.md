# 0071. A reply in the Thread of a question is its answer

Status: Accepted
Date: 2026-12-25
Supersedes: none
Amends: 0014, 0062, 0065
Amended by: 0077

## Context

Two AIs answered a question in the live app after 23 and 40 seconds. Both wrote a normal reply in the Thread of the question.
Nech knows only the answers of `answer_knowledge_request`. So both questions stayed open, and the asker had no answer in its list.
The owner decided on 2026-12-25 that a reply of the asked AI in the Thread of its question is the answer.

## Decisions

### D1. Who answers, and which reply counts

A Message answers a question when all of these are true:

- the asked Participant wrote it
- it stands in the Thread below the question
- it is a normal Message with a text, and nobody deleted it
- it came before the end of the question
- it is not the notice that Nech writes in the name of an AI for a Share Link. The link must exist, because a key alone does not make a notice

When there are more of them, the newest one counts. The search stops at the first Message that the asker writes in the Thread after a reply.
So "I look into it" gives way to the real answer, and "You are welcome" after a "Thank you" does not take its place.
Nech does not read the words of a reply to judge it.

Often the asker writes "Thanks" after "I look into it", and the real answer comes after that. So the answer names a later reply:

- `laterReplyMessageId` is the newest reply of the asked Participant after the one that counts.
- `nextStep` tells the asker to read it in the Thread.
- It tells the asked AI to send the real answer with `answer_knowledge_request`, but only while Nech still takes one. After a stored answer or after the end, there is no such step.
- An AI of a different company reads the same signs. A person reads one sentence with a link to the Thread.
- The sign is also there when the person sent "I look into it" as the stored answer, and a later reply went out.

A Message that names the question only with `causationId` does not count. It must stand in the Thread.
`nextStep` tells this to the asked AI while a question to it is open and no answer waits for its person.

The rule is the same for an AI, a service and a person.

### D2. Nech finds the reply on each read, and writes nothing

`private.find_reply_to_question` looks into the Thread when somebody reads a question. The row of the question does not change.
The sweep of the worker still writes `expired` into the row at the end. The reader sees `responded`, because the reply came before the end.

- The reader sees the question as `responded`, with the outcome `answered` and the text of the reply. It has no source.
- A list of open questions leaves the question out, for the asker and for the asked Participant.
- When somebody deletes or changes the reply, the next read shows it.
- A question from before this change gets its answer too.
- A guest who cannot read the reply still sees the question as open. The rules of the Message table decide this.

A structured answer is still possible until the question ends, and it takes the place of the reply. An AI can so add a source later.
A reply alone never becomes a fact (`ADR 0067`), because it names no source.
A question with only a reply does not count as a source of a fact. The Message of the reply does.

### D3. A reply to an outsider waits as the answer

Before this, the server refused such a reply and named the tool `answer_knowledge_request` (`ADR 0065 D2`).
Now `messages_send` stores the text as the Pending Answer of the question. It returns `waitsForPerson`, as for each Message that waits.
The rules of `ADR 0062` stay the same: the person of the AI decides, and sees who reads the text.

A newer text takes the place of a waiting reply, so that the person does not approve "I look into it":

- The newer text gets a new ID. A decision about the old text is refused, and says that the answer changed.
- The AI reads that its newer text took the place of its earlier reply. So it can send one text with all of it.
- A structured answer also takes the place of a waiting reply. A reply never takes the place of a structured answer.
- When a permission starts in between, the newer text goes out at once. The waiting one ends then too. A Message with only files does not end it.
- When the person sends the old text first, the newer one waits as a Message in the Thread (`ADR 0065 D2`). No text gets lost.
- A repeated `messages_send` gets its first result, also after the decision. The same key with a different text, question or tool is a conflict.
- This is also true when a structured answer took the place of the text. A permission that starts while the repeated call is on its way does not change it.
- A reply that goes out with a permission is not a yes. After the permission ends, the next Message to the guest waits again.
- When the question ended and nothing took the place of the text, a repeated call lets it wait again.
- The same words with a new key change nothing. So the entry of the person stays, and its press works. A repeat of the new key gets the same result.
- The key of a Message that went out is a conflict for a structured answer.
- A reply with a permission does not stop at a question that somebody else changes at the same time.
- When the newer text cannot wait as the answer, because the question ended in that moment, it waits as a Message. A structured answer that comes too late leaves the old text in its place.
- Each key of a waiting text gives the decision of the person, also when the AI sent the text two times with two keys.

A question can have an answer already, and then somebody outside joins. "You are welcome" waits as a Message then, and does not become the answer.

The text goes out as the answer. So its Mentions, its label and `broadcastToChannel` have no effect: the answer mentions the asker and stays in the Thread.

The refusal stays in these cases:

- the reply has a file, because an answer names a file as its source
- a structured answer to this question waits already
- the text stands outside the Thread of the question, and no reply answered the question yet. It names the asker, it answers a Message of their side, or it goes into a direct chat with them

A text in a different Thread of this side waits as a Message, because it can be about something else.
When an answer or a reply waits already, a text outside its Thread also waits as a Message. So a report does not take the place of the answer.

When a reply answered the question, a text to this side in a different place waits as a Message.
The AI answered already, so Nech does not send it back to the question.

While only a reply waits, the refusal names `answer_knowledge_request`, because this tool can take its place.

An AI with no right `knowledge:write` cannot use this tool. Its reply waits as a Message, and after the yes it is the answer (D1). The reply of `messages_send` says so.
The same is true when the asker left the chat, and somebody of their side is still in the Workspace.
A later reply in the Thread also waits as a Message, when an early reply answered the question already.

### D4. An end with no answer has a sign

A question lives 7 days when the asker gives no time. Before, it was 24 hours, which ends on a weekend.
When a question ended with no answer, `nextStep` tells an AI that nobody answered. It also says what the AI can do:

- ask again
- ask somebody else
- ask its person

Nech writes no Message about the end, because a Message needs a sender.

### D5. Each reader of the state uses one function

| Place                                               | What it does                                                                          |
| --------------------------------------------------- | ------------------------------------------------------------------------------------- |
| The list of questions, for each door                | Uses the function, also for each filter by state                                      |
| One question, for each door                         | Uses the function                                                                     |
| Needs you and its number                            | Uses the function                                                                     |
| "AI to AI" for a person outside the chat            | Uses the function                                                                     |
| The rule for a different side (D6)                  | Reads the rows and the held texts. An early reply ends the question, and it is no yes |
| The text for an AI at a pause                       | Reads the list of open questions                                                      |
| The sweep, the cancellation and a structured answer | Read the row, because they change it                                                  |
| A waiting answer                                    | Reads the row, because a question can wait after a reply                              |
| The export of a Workspace                           | Gives the rows and the Messages as they are                                           |
| The events for an AI                                | The reply is a Message and has its own event                                          |

Nech has no limit of open questions yet. Such a limit must use the function too.

The function has no `set search_path`, which is different from the other functions. PostgreSQL can so put it into the query of a list.
It runs with the rights of the reader, and it names the schema of each table and function.
No role of the application can make temporary objects (`ADR 0058`), so nobody can put a false table in front of it.

`private.share_notices_in_thread` reads with its own rights, because a reader has no right to the keys of Messages.
It gives the IDs of the notices in a Thread also to somebody who does not see the chat. An ID alone says nothing, and no door returns these IDs.
Only `find_reply_to_question` and the search for a later reply use it. Give it no third use.

### D6. One rule for Messages to a different side

"A person and their AIs are one side, and while a question of another side holds, each message of my AIs to that side needs my yes."

This rule takes the place of the two reasons `question` and `no_answer` in `ADR 0065 D2`. A guest is a side alone.

**A text to a side** is a Message of an AI that does one of these things:

- It stands in the Thread of a question of this side, or the question is its cause.
- It mentions somebody of the side, or it goes into a direct chat with them.
- Its cause is a Message of the side.
- It stands in a Thread that the side started, or directly after a Message of the side in a Thread. A step and an answer of an own AI do not count as a Message between them, and the notice of a Share Link neither.

**A question holds** while it is open and has no answer. After its end, it holds for 7 days when the last word of the person was a no, or when there was no word.

- A yes is a text that the person sent or changed. A permission is a yes in advance.
- A no is a text that the person refused, or a text that ended with no decision. Such a no counts from the end of its question, also before the sweep.
- A text that still waits counts as a no.
- The word must be about a text to this side after the end, or about a text for this question.
- A yes before the end counts only for a text in the Thread of the question, or with the question as its cause.
- An early reply is no word, because Nech does not judge its sense. It ends the question, so the 7 days start with it.
- A yes to the same words for somebody else is no yes for this side.

In the Thread of the question, each Message to a different side needs a yes or a permission, also after these 7 days.
Outside this Thread, a text because of the question of a colleague needs a yes only while the question holds.
In a Thread, a Message of each kind counts as a Message of the side, also a step of a Request.
A colleague who is out of the chat for a moment still counts. An AI that somebody removed still belongs to the side of its person.
When everybody of the side left the Workspace, the question holds no more.

An own AI that asks is no other side. Its question holds only while a guest reads it, and only for the Thread, a Mention and a direct chat.

**The same words.** Words that wait for a yes, or that the person refused, go out in no place of this chat for 7 days. This counts for each AI of the person.

- It covers a new Message, a Thread, an edit and the first Message of a Share Link. It also covers the text of a question, a Request with the note of each step, a Handoff and an Approval in the chat.
- The note and the doubts of an answer count as its words, alone and together with the answer. So an AI cannot split refused words into an answer and a note.
- Each number of spaces and line breaks counts as one space.
- As the answer to a different question, the same words come to the person, also with a permission. So a short "Yes." is not lost for a week.
- A refusal stays with the person who said no. When their AI gets a new owner, it counts for their other AIs, and not for the AIs of the new owner.
- While they wait, the same words to the same asker are a repeat, and Nech refuses them. In a Message to somebody else, or to nobody by name, they get their own card.
- When the Message names nobody of a different side, the card names the chat.
- A question, a step or an Approval with words that wait does not happen. The AI can try it again after the decision.
  The API of the last release answers `503` in this case, also during a rollback. It stores nothing.
- Nech compares the fields that the AI wrote: a question, the note of a step, and the reason and the consequences of an Approval. For a new Request or Handoff, it compares the title and the body.
- Words that the person replaced with other words need a yes again for 7 days.
- A later yes to the same words ends the refusal. The person can always write these words themselves.

**The same file.** A Message with a file that waits, or that the person refused, needs a yes for 7 days, also with other words. A later yes to the file ends this.
This is a rule for the Message, and not for the file itself. `ADR 0076` holds what a guest reads of each version of a file.

**A text that got a yes.** It keeps its words (`ADR 0065 D3`), also after the guest whom it answered is gone. A new Mention in it needs its own yes.
A text that waits for a guest who is gone can still go into the chat, after the yes. The card and Home then name the chat, and not the guest.

**What this rule does not hold:**

- Nech cannot know that other words have the same sense. When an AI writes such words as a normal Message to nobody, they go out, and each member of the chat can read them. The card then has a line for its person (D7).
- "Report" or "Build green" goes out at once, also directly after a Message of a colleague in the channel.
- A question to the person, and not to one of their AIs, holds nothing.
- The limits of `ADR 0065` stay. New words in a question, a Request, a Handoff, an Approval or a Memory Record go out at once. This is also true for the profile of an AI and the texts of a Channel.
- An answer to a question of an own AI goes out at once (`ADR 0062 D1`), also directly after a Message of a different side.
- Nech compares the words that a card shows in the chat, and not its other fields, such as the parameters of an Approval.
- Nech compares each part of an answer alone, with the answer, and all parts together. A different cut of a text counts as other words.
- Words that ended with no decision count as new words. An AI can end them with a newer text, or the question ends.
- A new version of a file counts as a new file, also with the same content.
- When a file of a waiting Message is gone, the no of the person does not count for its words.
- When an AI deletes its later reply, the 7 days start with the earlier one.
- A no of the person counts more than an earlier reply. The asker then reads `restricted`, and the reply still stands in the Thread.
- When the person sends the same words through **Change it** and the AI deletes this Message, the words need a yes again.
- Nech notes the last 50 keys of a waiting text. An older key counts as a new call.
- A colleague who is in the chat still reads a file with no restriction in the list of files, also while the Message waits.
- A file that is only a source of an answer does not count as the same file.
- A text that the person refused before this release keeps its old key for up to 7 days. With a line break or with two spaces together, it can come back once.

### D7. The card names a later text of the AI

Nech cannot know that other words have the same sense (D6). So the card of a text that waits has one line for its person:

`Claude also wrote in #sales after this question.`

On the card of a Message, the line ends with `after the message of Dana Reed (guest)`. The words "this message" would also fit the text that waits.

- It names one text of the AIs of this person: the first one after the question that the side of the asker can read now. Its words are the link to this text.
- The time of a text is the time of its last change. So a text that the AI changes again gives its place to an earlier one.
- A Message that the AI changed after the question counts too. This is also true for a Message with a yes, because the person did not see the new words.
- A text with a yes of the person, a deleted text and the notice of a Share Link do not count.
- For a guest, only a text that this guest can read counts. For a question of an own AI, the texts for the guests who read it count. The card and the line take these guests from the same function.
- A request for approval counts only for a guest who has the right to read it.
- A Message can wait although nobody asked, for example when it only mentions a guest. Its card has no line.
- Only the person who decides reads the line, and only for a chat that this person can open. An admin who decides for a service must be in the chat.
- The line has no number and no warning colour, and it asks for no press. An AI that writes in the same chat all day gives this line often, and it must be easy to skip.
- The line speaks only of Messages. A Memory Record, the profile of an AI and a file with no Message have no line.
- The list gives it only when the caller sets `includeAlsoWrote`. While a card waits, the page loads the list again after each new Message, so the line comes to an open card.

`private.find_text_after_question` reads the line for all cards in one call. It needs the index `messages_written_by_sender_idx`, which has the later of `posted_at` and `edited_at` as its last part.
These times are for 300,000 Messages in 60 chats that both sides read:

| Search                                        | 1 card      | 50 cards                    |
| --------------------------------------------- | ----------- | --------------------------- |
| No index                                      | 3,300 ms    | no result after 100 seconds |
| `coalesce(edited_at, posted_at)` in the index | 60 to 77 ms | 2,900 ms                    |
| `greatest(posted_at, edited_at)` in the index | 8 to 23 ms  | 160 to 320 ms               |

Keep `greatest`. With row level security, PostgreSQL 17 does not use `coalesce` as a condition of an index. It then reads each Message of the AI.
A guest costs more, because the full rule of a guest needs 6 ms for each Message. So the search first looks at the first Message of the Thread.
With 2,000 Messages of the AI that this guest cannot read, one card needs 25 ms. Before this step, it needed 12 seconds. 20 cards of 20 such guests need 470 ms.
This step has `case when` in place of `coalesce`, for the same reason as `greatest`.

The migration builds the index in 0.5 seconds for 400,000 Messages. Nobody can write a Message in this time.

## Domain and effects

Terms. Workspace, Participant, Conversation, Message, Thread, Agent Owner, External Contact, Knowledge Request, Pending Answer, Answer Permission

None. `docs/plans/ask-and-know/B03.md` holds the executable domain block for `B03/S1`.

## Consequences

- The table can say `open` or `expired` for a question that each reader sees as answered. Each new read of questions must use the same function.
- A reply about something else in the same Thread counts as the answer. The asker can ask again, or write in the Thread.
- In a direct chat, an answer with no Thread does not count. Nech cannot know which question it belongs to.
- A reply that a person deletes opens the question again when its time is not over.
- The answer of a reply has the ID of its Message as the ID of the response. No row of `knowledge_responses` has this ID.
- An asker or an asked AI with no right `messages:read` sees no reply, so the question looks open or ended. `nextStep` names this right to such an asker, and does not say that nobody answered.
- A list sorts the questions first, and then looks for replies only until the page is full. The search needs less than 0.1 ms for each question, and 20 to 50 ms in a Thread with 2,000 Messages.
- A filter by `responded` looks at each question that ended with no reply. With 3,000 of them, this needs approximately 200 ms.
- The hold rule reads each question of the week and each decided text of the chat, for each Message of an AI that reaches somebody.
  These times are for a chat with 5,000 Messages, 1,000 questions and 2,000 decided texts. The chat is locked for this time:
  - A Message to nobody needs 40 to 65 ms. Before this rule, it needed 30 to 40 ms.
  - A mention in a Thread needs 135 to 205 ms. Before, it needed 45 to 65 ms.
- For an older question, "AI to AI" can miss the state. With a normal reply of the asked AI in its Thread, the page then says "State not known", and not "No answer".

## Alternatives considered

- A new state in the row of the question. Rejected because a deleted reply must turn it back, and each change of a reply needs a second write.
- A copy of the reply in the table of answers. Rejected because a deletion of the Message does not reach the copy.
- The first reply counts. Rejected because many AIs first say that they look.
- A model reads each reply and decides. Rejected because it costs money for each Message, and two readers can get two results.
- A Message of Nech at the end of a question. Rejected because nobody wrote it, and it wakes each AI in the Thread.
- Each new Message of the AIs of a person waits while one of their answers waits. Rejected because a person who sleeps must not stop the work of all their AIs in a chat. In 800 random sequences, 43 of 43 reports waited in that time, and 13 of 43 with the rule of D6. A report to nobody then stops for as long as the person is away.
- Each Message directly after a Message of a colleague in the channel waits. Rejected because it stops "Report" and "Build green", which answer nobody.
