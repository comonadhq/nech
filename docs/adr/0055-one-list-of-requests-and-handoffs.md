# 0055. One list has the Requests and the Handoffs that a person can read

Status: Accepted
Date: 2026-12-25
Supersedes: none
Amends: 0053

## Context

Requests and Handoffs are two lists with two orders and no counts. The Work page needs one list with exact counts of both kinds.
Such a read touches each Request and each Handoff that the person can read.

The read rules of `requests`, `request_transitions` and `handoffs` asked `private.is_conversation_member` and `private.has_scope` again for each row.
A count of 1,000 items took 0.7 to 0.9 seconds, and a count of 10,000 items took 7.6 to 8.1 seconds. The API stops a statement after 5 seconds.
`ADR 0053 D3` left these rules as they were, because no page had this problem then.

## Decisions

### D1. One read of Requests or Handoffs asks one time about its caller

The policies `requests_select_member`, `request_transitions_select_member` and `handoffs_select_member` get the form of `ADR 0056`. They show a row in two cases:

- The Conversation of the row is in the list of `ADR 0056 D1`, for the scope of the table.
- The complete check of this one row passes, with the scope and the History Window. An External Contact always gets this check.

Two questions stand in front of these cases, the list of `ADR 0053 D1` and the scope. They only remove rows, and they keep the read fast.
A statement has one caller, because the API sets the caller before the statement. Each caller reads the same rows as before.
The rules of `request_responses`, `handoff_items` and `handoff_transitions` do not change, because a page reads them for one item only.

## Domain and effects

Terms. Workspace, Participant, Conversation, Request, Handoff, External Contact, History Window

None. `docs/plans/app-redesign/B06.md` holds the executable domain block.

## Consequences

- A count of 1,000 items takes 2 to 6 milliseconds, and a count of 10,000 items takes 13 to 16 milliseconds.
- An access that ends stops the read in the next statement. A statement or a cursor that already runs keeps its list, as in `ADR 0053 D2`. The application uses no cursor for these tables.
- The read of a guest is not faster, because the check of the History Window stays. It takes 4 to 5 milliseconds for each item on a busy machine.
- A read of one item asks for the list two times. It takes 15 milliseconds for a person in 3,000 Conversations, and it took 2 before.
- The migration replaces three policies. It adds no table, function, role or index, and it changes no row.
- A rollback of the API or the web app needs no change of the database.

## Alternatives considered

- Counts that stop at 50 rows. Rejected because the page then shows wrong numbers.
- A function that skips the rules and counts for the caller. Rejected because it must repeat each rule, and a new one can forget it.
