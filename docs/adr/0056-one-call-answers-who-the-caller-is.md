# 0056. One call answers which Conversations a caller is in, the scope and the kind of the caller

Status: Accepted
Date: 2026-12-25
Supersedes: none
Amends: 0053

## Context

`ADR 0053 D1` made the read rule of Messages ask one time about its caller. It asks for the Conversations, the scope and the kind of the caller in separate questions.
A read rule is easier to prove when all answers about a caller belong together. The read rules of Requests and Handoffs need the same form.

## Decisions

### D1. One function gives the Conversations that a caller reads with no History Window

`private.member_conversation_ids_without_window(scope)` answers in one call:

- which Conversations the caller is in, from `private.member_conversation_ids()`
- if the caller has the scope
- if the caller is not an External Contact

Only `nech_tenant` can call it. It has no parameter for a person, so a caller cannot ask about a different one.

### D2. A Message shows for one of two reasons

The policy `messages_select_member` shows a Message in two cases:

- It has no Approval, and its Conversation is in the list of D1.
- The complete check of this one Message passes. It has the scope, the Approval, and the membership or the History Window.

For an External Contact, the check of the History Window holds the membership. For each other caller, the check asks for the membership.

The list of `ADR 0053 D1` and the scope stay in front of both cases. They only remove rows, and they keep the read fast.
A statement has one caller, because the API sets the caller before the statement. Each caller reads the same Messages as before.

## Domain and effects

Terms. Workspace, Participant, Conversation, Message, Connection, External Contact, History Window, Approval

None. The decision changes the form of one rule and no domain type.

## Consequences

- The number of questions about the caller does not grow with the Messages. It is two for the Conversations and two for the scope.
- Home, the chat feed, a Thread and the search keep their times. For a person in 2,000 Conversations, a small read takes approximately 10 milliseconds more.
- A Message with an Approval, and each Message for an External Contact, gets the complete check. These reads were one check for each row before, too.
- The migration adds one function and replaces one policy. It adds no table, role or index, and it changes no row.
- A rollback of the API or the web app needs no change of the database.

## Alternatives considered

- One list that also has the History Window of a guest. Rejected because the window depends on each Thread and not on the Conversation.
- The complete check for each Message. Rejected because it brings back the time before `ADR 0053`.
