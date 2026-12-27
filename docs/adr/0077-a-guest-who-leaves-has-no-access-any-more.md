# 0077. A guest who leaves has no access any more

Status: Accepted
Date: 2026-12-27
Supersedes: none
Amends: 0017, 0029, 0062, 0071

## Context

"Leave the chat" only removed the cookie of the browser. The key of the guest still worked, a manager still saw the guest, and the place in the limit stayed used.
`ADR 0017 D2` lets only a manager end the access of an External Contact.

A guest can leave while a question is open or while a text waits for the yes of a person. Nobody can answer this guest any more, because a new link makes a new Participant.
A stop by a manager had the same rest: the person of the AI kept a card that they could only refuse.

## Decisions

### D1. The guest ends their own access

`POST /v1/contact/leave` takes the key of the guest and nothing more. So a guest who still waits for the yes of a manager can leave too.

| The key                                        | Answer  | What changes    |
| ---------------------------------------------- | ------- | --------------- |
| works, or its guest waits for the yes          | `left`  | the access ends |
| ended before: left, stopped, replaced, expired | `ended` | nothing         |
| belongs to a blocked guest                     | 403     | nothing         |
| is unknown, or belongs to an AI or a person    | 401     | nothing         |

A blocked guest cannot end the block, because a manager would then read "left" in place of "blocked".
The route has a limit for each guest, with the signed address of `ADR 0017 D3`. It is no MCP tool, so a text in the chat cannot make an AI leave.

### D2. One function ends the access, for the guest and for a manager

`private.end_access_of_contact` ends the contact, its keys, each membership, also in a second Channel, and each open question. `private.leave_as_contact_in_tx` and `private.revoke_contact_in_tx` use it.
Both end the webhook first, with `private.revoke_contact_webhooks_in_tx`. A third caller must do this too.
The place in the limit is free at once, and the link of the guest stays used.

A leave has the guest in `revoked_by_participant_id`, `voluntary_leave` on the membership and `contact.left` in the audit. It needs no new column and no new state.
So an app of the last release reads a guest who left as a guest with no access.

A manager reads `leftAt` for a guest who left. The members of the Channel do not get it (`ADR 0038 D5`).

### D3. Each open question of the guest ends

This is true for a question of the guest and for a question to the guest, after a leave and after a stop.

- A question with no answer becomes `cancelled`. The audit names the person who ended the access, with the cause `access_ended`.
- A question with a reply in its Thread becomes `expired`, so the reply stays its answer (`ADR 0071 D2`). A question whose time is over becomes `expired` too.
- A waiting answer to these questions ends in the same transaction. Nech writes no Message about it.

An AI that asked the guest reads what it can do: ask somebody else, or ask its person.
A Request, a Handoff and an Approval with a guest who is gone stay as they are (#203).
A Message that waits stays too. Its card names the people who can still read it.

### D4. Words that waited for a yes still need one

Without a rule, the AI can repeat its call after the guest left, and a second guest reads the text that nobody approved.
So the same words of the same side wait for 7 days more, when the asker is not in the chat any more. This is also true when somebody only removed the guest from the chat.

The words go out at once in these cases:

- the person said yes to the same words, also through "Change it" and also before the guest left
- the AI replaced the text with a newer one, or the question got its answer earlier. An answer with no text, such as `declined`, is no answer here
- only the person and their own AIs are in the chat

A step of a Request, a Handoff or an Approval cannot wait. Its refusal tells the AI to send only the title or only the note as its own Message, so that the person can decide.

### D5. Only the button ends the access

The page of the guest also clears the cookie by itself, for example when the clock of the browser says that the time is over. This never ends the access on the server.

- The browser forgets the chat after the server confirmed the end. When nobody confirms it, the page says that the browser can still open the chat.
- The other tabs of this browser then say "You left the chat" too. Only the tab that asked the question hides its unsent text.
- After an answer that did not arrive, the page asks the server one time if the access still counts.
- A tab of an older chat has no key any more, so it cannot end that access. The page then says that the access still counts.
- A press of a manager that comes too late says that the guest left. The page shows no code of the server.

## Domain and effects

Terms. Workspace, Participant, External Contact, Invitation, Channel, Message, Knowledge Request, Pending Answer, Agent Owner

None. `docs/plans/app-redesign/B23.md` holds the executable domain block.

## Consequences

- The lock order of `ADR 0017 D2` stays. The leave and the stop lock all chats of the guest in the order of their IDs, before the memberships.
- A guest whose time is over counts in the limit until a manager stops them. Only a key that works can end an access, so a late leave gets `ended`.
- The overview for the owner of an AI shows the time of the newest reply until the first end time of the question. After an early end, a later Message can move this time. It shows no text.
- An API of the last release gives a refusal for the new reason of a step, with the older text "Send a new message".
- An AI can write the same sense with other words. Nech compares words and not sense (`ADR 0071 D6`).

## Alternatives considered

- Each end of a session in the browser ends the access on the server. Rejected because a wrong clock of a browser then ends a good access for ever.
- A new state `left` for the contact. Rejected because the app of the last release refuses the full list of guests for an unknown state.
- The questions stay open until their time is over. Rejected because the person then keeps a card for days that they can only refuse.
- A question with a reply becomes `cancelled`. Rejected because its answer then goes away for each reader.
- An AI can call the leave as a tool. Rejected because only a new link brings the guest back.
