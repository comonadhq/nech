# 0066. One read of Conversations, Channels and members asks one time about its caller

Status: Accepted
Date: 2026-12-25
Supersedes: none
Amends: 0053

## Context

Each page of the app reads one frame first. It has the chats of the person, their members and the unread numbers.
On the live server a frame took 776 milliseconds, and its 26 statements in the database took 645 of them (issue 119).

The read rules of `conversations`, `channels` and `conversation_members` asked `private.is_conversation_member` again for each row.
`conversation_members` had a second rule, for the own row and for managers. PostgreSQL asked this rule first, so each row also asked `private.can_manage_channel`.
`ADR 0053 D3` left these rules as they were, because no page had this problem then.

A new Workspace has no statistics in PostgreSQL. The read of Home then compares each chat of the person with each other one, and the old rules asked again for each comparison.
With 80 chats this read took 4.7 seconds. With 300 chats it was not complete after 45, and the limit of a statement is 5. So a new Workspace that gets many chats fast could lose its Home.

## Decisions

### D1. The three read rules compare each row with the list of ADR 0053

The policies `conversations_select_member`, `channels_select_member` and `conversation_members_select_member` use `private.member_conversation_ids()`.
A statement asks for the list one time for each of the three tables that it names. For the chats that the caller is in, the number does not grow with the rows.
This replaces `ADR 0053 D3` for these tables. The write functions and the rules for a write still ask about one Conversation.

### D2. One rule for members, with the list in front

`conversation_members_select_self_or_manager` goes away, and its two cases move into `conversation_members_select_member`. A caller reads the row of a member in three cases:

- The Conversation is in the list of the caller.
- The row is the own row of the caller, also after the membership ended.
- The caller can manage the Channel, as `private.can_manage_channel` decides.

PostgreSQL examines the cases in this order and stops at the first one that fits. So it asks about a manager only for a row outside the list.
Two policies cannot give this order, because PostgreSQL decides their order.

### D3. An access that ends stops the next statement

This is `ADR 0053 D2` for three more tables. A statement that already runs keeps its list. The next statement gets a new one, also in one open transaction.

A write uses the same list for its `returning` and for the rows that it finds. This gives two rare differences, and both are safe:

- One statement that adds the caller and a second person to a new direct chat cannot use `returning` or `on conflict do update`. Its list is older than the row of the caller, so PostgreSQL refuses the second row. The API adds each member with a statement of its own, and a test keeps both results.
- An admin locks two public Channels in one statement, and the own membership ends while the statement waits. The lock then gives one row more, and an update fails and changes nothing. The API locks and changes one chat for each statement.

### D4. Each table has a migration of its own

A page reads the members first and the chats later, in one transaction. A migration that locks the three tables in one transaction takes them in the other order.
Each side then waits for the other one, and PostgreSQL stops one of them. In a test, 4 readers and one such migration gave 24 failed page reads.
Another order in one transaction does not help, because writers use the other order. With one table for each migration, no read and no migration failed.
Each rule is correct alone, so the state between two migrations is safe.

### D5. One index finds the live memberships of a person

`conversation_members_live_participant_idx` starts with the Workspace and the participant, and it holds the Conversation. It has only rows with no `revoked_at`.
Without it, the list of the caller passes all memberships of the Workspace. A read of one chat then took 15 milliseconds with 200,000 memberships.
The migration makes the index after the rule, because the rule already holds the only lock that it needs. In the other order, a writer could wait for the index and the migration for the writer.
The place of the last read is not in the index. To mark a chat as read takes 7 milliseconds with the index and without it.

### D6. Memory Records, questions and their answers ask one time too

Decided on 27 December 2026. Nech keeps an answer with a source as a Memory Record (`ADR 0067`), so this table grows by itself.
Its rule asked `private.has_scope` and `private.is_conversation_member` again for each row. With 4,000 records, the list took 3.8 seconds, and the limit of a statement is 5.

- **Questions and answers.** `knowledge_requests_select_member` and `knowledge_responses_select_member` get the form of `ADR 0055 D1`. An External Contact still gets the complete check of each row.
- **Memory.** `memory_records_select_reader` shows a row of the Workspace, of the caller or of a Conversation of the caller. PostgreSQL finds the Workspace, the caller and the list of Conversations one time each. Each of these three steps also asks if the caller may read Memory. So no step can take the right of one caller and the name of a different one.
- An External Contact reads no Memory Record, as before.

### D7. The facts of a page stand in one statement

Decided on 27 December 2026. `private.describe_facts`, `private.author_of_text` and `private.open_disagreement` have no `set search_path`. PostgreSQL can so put them into the query that calls them.
With this setting, each of them was a statement of its own for each fact, and each statement found the Conversations of the reader again.

A function can have this form under two conditions:

- It runs with the rights of the reader, and never with the rights of its owner.
- Each table and each function in it has its schema. PostgreSQL finds its own operators before all others, and no role of the application can make an object (`ADR 0058`).

A test finds each function with no search path and holds both conditions. `private.find_reply_to_question` has the same form (`ADR 0071`).

## Domain and effects

Terms. Workspace, Participant, Conversation, Channel, Connection, External Contact

None. `docs/plans/conversation-read-rules.md` holds the executable domain block, and `formal/ConversationReadRules.tla` holds the model.

## Consequences

- Each caller reads the same rows as before. A test compares both rules in one database for 26 kinds of caller, and it names each row.
- 14,080 writes of 20 callers had the same result with both rules. An independent reader compared 9,031 random writes and 1,941 random reads, and found only the two differences of D3.
- On one development machine, a frame with 12 Channels goes from 108 to 67 milliseconds. With 40 Channels it goes from 138 to 71.
- A small read now also loads the list. The new index on the Workspace and the participant keeps this cheap (D5).
- In a new Workspace with no statistics, the read of Home asks 3 times and not 3,810 times for 60 chats. It takes 9 milliseconds with 80 chats, 0.2 seconds with 300 and 0.7 with 1,000. PostgreSQL still compares each chat with each other one, and each comparison is cheap now. A test counts the questions.
- The list of Work with 1,000 open items in 200 chats goes from 1.5 to 0.12 seconds.
- With 200,000 memberships, a read of one chat goes from 1 to 3 milliseconds. A read of all chats of a person goes from 287 to 5.
- With 10 records, the list of Memory goes from 280 to 50 milliseconds. With 4,000 it goes from 3.8 to 0.2 seconds. The time still grows a little with the records, but the number of questions about the caller stays the same (D6). All questions to one AI go from 4.0 to 0.3 seconds with 3,000 of them. A read of one row now loads the list of the caller too.
- 30 kinds of caller read the same Memory Records, questions and answers with both rules, and a test names each row (D6). One of them is a guest who may read Messages and no questions.
- In a test with 50 facts and no disagreements, the page found the Conversations of the reader 3 times, down from 101 (D7). For a reader in 1,000 Conversations, this part went from 316 to 45 milliseconds. The facts behind 50 answers went from 472 to 26 milliseconds with 100 Conversations.
- The count depends on which rows PostgreSQL checks for disagreements. With one disagreement on each test page, the list needs 5 lookups and the facts behind answers need 6, both with 10 facts and with 50.
- Each row of a member outside the list still asks one time about a manager, for each kind of caller. The list of open work has one such statement. The number is never higher than before.
- When the live number shows that the managers cost too much, one more step is possible. A manager outside the list is always an owner or an admin of the Workspace, and the Channel is public. The rule can then ask `private.is_workspace_admin()` one time for each statement, with no new function. This change does not do it, because the frame has no such row.
- The check of each live event also loads the list. Without the index, it went from 0.9 to 2.4 milliseconds with 40,000 memberships, and to 6.3 for a person in 2,000 chats.
- The three migrations of D1 and D2 replace three policies and remove one. They add one index. The three migrations of D6 replace one policy each and add no index. None of the six adds a table, a role or a function, and none changes a row. The migration of D7 changes only the setting of three functions.
- A rollback of the API or the web app needs no change of the database.

## Alternatives considered

- Three new rules beside the second rule for members. Rejected because the frame with 40 Channels then needs 107 milliseconds and not 71.
- A new function that gives the Channels that a caller manages. Rejected because the frame is not faster with it than with the list in front.
- Read the frame in one function that skips the rules. Rejected because such a function must repeat each rule, and a new one can forget it.
