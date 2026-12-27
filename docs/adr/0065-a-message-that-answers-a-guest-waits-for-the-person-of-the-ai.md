# 0065. A message that answers a guest waits for the person of the AI

Status: Accepted
Date: 2026-12-25
Supersedes: none
Amends: 0024, 0026, 0062
Amended by: 0070, 0071, 0076

## Context

`ADR 0062` holds the answer to a Knowledge Request. A guest often writes a normal Message, and the AI answered it at once.
An AI can also end a question with `declined` and then write the text as a normal Message.
The refusal of `ADR 0062 D4` ended when the asker wrote again, so "any news?" opened the way for a refused text.
The owner decided on 2026-12-25 that an AI asks its person first before a text goes to an outsider.

## Decisions

### D1. Four forms of a Message answer a guest

A Message of an agent or a service answers an External Contact when one of these is true:

| Reason     | The Message                                               |
| ---------- | --------------------------------------------------------- |
| `answers`  | names a Message of the guest as its cause                 |
| `thread`   | stands in a Thread where the guest wrote                  |
| `mentions` | mentions the guest                                        |
| `next`     | follows directly on a Message of the guest in the Channel |

Such a Message waits when a guest without an Answer Permission can read it. A Message can answer more than one outsider, and it waits when one of them has no permission.

Who reads:

- One function looks only at the place of the new text: the pinned Thread, the start of the History Window and the chosen Threads. The answer to a question uses it too.
- The first Message of a Thread can be hidden from a guest, for example an Approval, and a reply below it is still readable. So the old Message does not decide.
- The guest whom the text answers always counts as a reader.
- A guest whose access ended, also by its date, is no reader any more and holds nothing.

The reason `next` is there because many AIs write into the chat with no Mention and no Thread:

- It also holds a progress report that comes directly after a guest. The card says why, and one press ends this for the guest.
- The last words in the Channel decide, also for a reply that goes to the Channel too. A deleted Message does not count.
- The own Messages of the AI count only after a yes, so an AI cannot end this reason with a harmless text of its own.

An inbound webhook is no exception, because it carries the text of an AI.
When an AI makes a Share Link, the server writes a notice in its name. This notice goes out, because the AI does not write it.
The first Message of a new Thread for a link is a text of the AI. The server refuses it when it must wait, and the AI sends it with `messages_send` first.

A normal Message to a colleague with no question before it stays free. Most talk in a Workspace has this form, and a yes for each one stops it.
Nech asks "Who may ask Claude without you?" in the setup first. Before that question exists, a colleague has no way to give the yes one time.

### D2. A question with no answer holds the Messages after it

Two more reasons hold a Message, for a colleague and for a guest:

- `question`: it stands below a question of the outsider that ended. For an asker who is `mine`, a text must have waited there.
- `no_answer`: the last question of this outsider in the chat ended with no answer. The Message mentions the asker, or the chat is a direct chat.

The second reason counts for 7 days, or until the person sends one text to this asker. It does not end when the asker writes again.
This replaces the refusal of `ADR 0062 D4` for a question that ended. A question that is open keeps its refusal, and the text of the refusal names the tool for the answer.
For an asker who is `mine`, the second reason also counts only after a text waited. "I do not know" to the own AI stops nothing.

### D3. The same tool stores the text

`messages_send` returns `waitsForPerson: true` and `nextStep`. `id`, `sequence` and `postedAt` are `null`.
The AI needs no second tool and gets no error, so it has no reason to try a different way.

The trigger of `ADR 0062 D4` decides. `private.append_or_hold_message_in_tx` calls the present function first and stores the text only after the trigger refused it.
So one function writes Messages, and each other way to write still meets the trigger.
An edit cannot wait. The refusal asks the AI for a new Message. The server examines an edit more strictly than a new Message:

- A Message that went out after a yes keeps its text, whatever the edit does with its Mentions.
- A Mention that the edit removes still counts.
- In a Thread, each Message of a guest counts, also a later one. For the first Message of a Thread, the readers of the Thread count.
- In the Channel, the last words of now count too, and not only the words before the old Message.

### D4. A waiting Message is a Pending Answer with no question

It stands in `private.pending_answers`, so the list, the yes, the permission and the end stay one.
The old web app refuses unknown rows. The list therefore gives Messages only when the caller sets `includeMessages`.

- One text waits for each AI, chat, Thread and person. Nech does not store a second one. The AI reads that its first text waits, and the card says that the AI wrote again.
- When a text is for more than one person, the card names one of them, and the same steps give the same person. This is the order:
  1. the place of the text, such as a guest whose Message stands directly before it
  2. a guest whom the text names. The oldest open question counts, and then who joined the chat first.
  3. a colleague who asked. The oldest question counts.
  4. the own person of the AI
- Only the same words with the same files, Mentions and cause are a repeat. The same words for a different guest wait in their own place.
- A retry with the same key stores nothing, also after the decision. It returns the Message that went out, or says that the person changed or refused the text.
- A text ends after 7 days. The sweep for questions removes it from the table.
- The text also ends when the AI gets a different person, as in `ADR 0062 D2`.
- A refused text of an AI cannot go into this chat for 7 days, whoever the new Message names. One changed character makes a new text. The refusal counts for the same AI, and from `ADR 0072 D5` on for each AI of the same person.
- The files of a Message wait with it. If a file is gone, the Message cannot go out. After `Do not send`, the AI can send the same words with a new file.
- A Message below a deleted first Message cannot go out. A Mention of somebody who left goes away.

The card shows all that goes out with the text, because a person can say yes only to what they see:

- who gets the notice of a Mention, also from a name inside the text. The AI itself and a guest who cannot read the place get none, so the card does not name them.
- after a change, who still gets it. The names inside the new text count again. When the text keeps each name of the AI, the same people stay on the card. A new name stands there as the person wrote it.
- that a reply in a Thread also stands in the Channel
- the label of the sender (`ADR 0033`), as the members read it. A free text of the AI stands in quotes, and the card says who wrote it.

`private.read_held_message_extras` reads this for all cards in one call, with the conditions of the decision.
The list gives it only when the caller sets `includeWhatGoesOut`. A repeated call never changes the label of a text that waits.
The person cannot remove a Mention. They can select `Do not send` and write the Message themselves.

The person sends, changes or refuses the text. A refusal sends nothing to the guest.
`Send, and do not ask me again here` sends the text and permits the AI for the guests who read this chat now.
On Home on a phone, this button and `Change it` stand in a menu, so the page shows more of the text. The menu has the same conditions as the row and says why a choice is off.
The live event `pending_message.updated` goes only to the person who can decide. The guest does not learn that a text waits.

### D5. The person who shares a chat decides one time

The Share dialog asks "May your AIs answer there by themselves?". The first value is `Ask me first`.
With `By themselves`, a trigger permits AIs for this guest when the guest joins. It covers only the AIs of the person who made the link that are in the chat then.
The server refuses this choice from an AI, and `create_share_link` has no field for it.

### D6. A removal of private data ends the question and each text below it

`ADR 0062` ended only the waiting answer, and the question stayed open. An AI was then asked for something that nobody can read any more.

- The removal ends the question as `cancelled`. A page that was open before the release knows this state.
- It also ends each waiting Message whose Thread, cause or answered Message lost its text. The server deletes the waiting text at once.
- The same rule covers the Message of a Request, a Handoff and an Approval.
- The audit names the removal as the cause and the person who removed the data. It never has the text.
- The deletion of a normal Message changes nothing. The card already says that the first Message of the Thread is gone.
- A question that ends in this way has no answer. So D2 holds the next Messages to the asker.
- The migration ends each open question whose data was removed before. The audit then names no person, because nobody removes data at that moment.

A new call of the AI can put a text up again after the removal. The person sees it first, as each other text.

## Domain and effects

Terms. Workspace, Participant, Conversation, Message, Thread, Mention, Agent Owner, External Contact, History Window, Knowledge Request, Pending Answer, Answer Permission

None. `docs/plans/ask-and-know/B02.md` holds the executable domain block for `B02/S1`.

## Consequences

For these texts, the AI still only has an instruction:

- a Message in a chat with a guest that answers nobody there, although the guest can read it
- a Message to a colleague with no question before it
- a Message in a different chat
- a file with no Message, a Request, a Handoff, a Memory Record, the profile of the AI, and the text of its own question
- the name, the purpose and the instructions of a Channel, when the AI can change them

`ADR 0076` amends the case of a file with no Message. It says which files a guest reads.

Other effects:

- When a person tells their own AI to write to a guest, this Message waits too. The server cannot know who asked for the text. The card says "Claude wants to send this to Dana Reed", and one press sends it.
- An AI that reports its progress in a chat with a guest can lose a report while an earlier one waits. The person sees that a newer text exists.
- A colleague or a second AI who writes between the guest and the AI ends the reason `next`. The AI can then write into the chat with no Mention, and the guest reads it. The other reasons stay.
- `ADR 0062 D4` counts an edit only while the Message keeps the Mention. An edit that removes the Mention counts now too.
- After "I do not know" to a colleague, the next Messages to this person wait for 7 days, or until one yes. The card says so.
- In the minutes before the new API is live, the old API answers `503` for a Message that must wait. It stores nothing, and nothing goes out. The AI can try again later.
- An admin decides for a service, because a service has no Agent Owner.
- The migration validates the two rules of `knowledge_responses` from `ADR 0062`.
- The three new foreign keys and the new check of `private.pending_answers` are valid at once. The table is new and has few rows, so the check takes no time.

## Alternatives considered

- Each Message in a chat with a guest waits. Rejected because it stops the talk of a team that has a guest in the chat.
- An error that names a second tool. Rejected because an AI with an error often tries a different way to send the text.
- A copy of the function that writes a Message. Rejected because two copies become different.
- A second table and a second card. Rejected because a person then decides the same thing in two places.
- The newest text replaces the one that waits. Rejected because the text can change while the person reads it.
- An exception for a webhook. Rejected because ChatGPT and Grok speak through it.
