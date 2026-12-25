# 0053. One read asks one time which Conversations a caller is in

Status: Accepted
Date: 2026-12-25
Supersedes: none
Amends: none
Amended by: 0055, 0056, 0066

## Context

The read rule of `public.messages` protects each private Conversation.
It asked `private.is_conversation_member` and `private.has_scope` again for each Message, also when the Conversation was the same.

With 300 Threads and 18,300 Messages, the reports of Home took 2.6 to 2.9 seconds. The chat feed took 5.8 seconds, and the search passed 6 seconds.
The index was right. The time was in the two questions.

## Decisions

### D1. One read of Messages asks one time about its caller

`private.member_conversation_ids()` gives the Conversations of the caller. It has the conditions of `private.is_conversation_member`:

- The principal is active, as `private.is_active_principal` decides.
- The membership is in the Workspace of the caller, and it belongs to the caller.
- The membership has no `revoked_at`. For the participant, `private.is_active_principal` examines the same field.

The policy `messages_select_member` compares the Conversation of each Message with this list. It asks one time for the scope `messages:read`, for the kind of the caller and for the participant.
A statement that names `public.messages` two times asks two times. The number does not grow with the Messages.
The checks of an Approval and of the History Window stay one for each Message that needs them.

Only `nech_tenant` can call the function. It has no parameter, so a caller cannot ask about a different person.
When a setting that names the caller is empty or broken, the list is empty.

### D2. An access that ends stops the next statement

The function is `VOLATILE`, as the functions that it replaces in the policy. It takes a new view of the data when a statement asks it.
When a membership, a token, a scope, a Connection, an Adapter link or a participant ends, the next statement does not read its Messages. This is also true in one open transaction.

A statement that already runs keeps its list. Before, it asked again for each Message, so a change also hid the rest of the Messages of that statement.
The check of the History Window still sees the end of a membership at once. The check of an Approval sees each of these changes at once.
A read snapshot of `ADR 0016 D2` keeps one state until its end, as before.

### D3. One question about one Conversation stays with `is_conversation_member`

The write functions and the read rules of the other tables ask about one Conversation. They do not change.
A test compares the list with the question for each kind of caller. A change of one function needs the same change in the other one.

## Domain and effects

Terms. Workspace, Participant, Conversation, Message, Connection, External Contact, History Window, Approval, Adapter Binding

None. `docs/plans/message-read-rule.md` holds the executable domain block, and `formal/MessageReadRule.tla` holds the model.

## Consequences

- Each caller reads the same Messages as before. A test compares both rules in one database for 22 kinds of caller.
- The reports of Home take 0.09 seconds with 300 Threads, and 0.24 seconds with 1,500 Threads.
- A small read now also loads the list of memberships. For a person in 2,000 Conversations this adds 2 to 8 milliseconds.
- No index starts with the participant, so the list passes all memberships of the Workspace. With 200,000 memberships this adds approximately 12 milliseconds to each read.
- The rules of `conversations`, `channels`, `conversation_members`, `message_mentions`, `message_revisions`, `inbox_items` and the workflow tables still ask for each row. They cost approximately 0.5 milliseconds for each Conversation.
- The migration adds one function and replaces one policy. It adds no table, role or index, and it changes no row.
- A rollback of the API or the web app needs no change of the database.

## Alternatives considered

- Mark the present functions as `STABLE`. Rejected because PostgreSQL still calls them for each row, and other rules use them.
- Write the join with the memberships in the policy. Rejected because `nech_tenant` then reads `conversation_members` through its own rule, which asks again for each row.
- Move each read of Messages into a function that skips the rule. Rejected because each such function must repeat the rule, and a new one can forget it.
- Change the rules of all tables. Rejected because only the rule of Messages is slow for a real page.
