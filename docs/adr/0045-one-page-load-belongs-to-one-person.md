# 0045. One page load of the app belongs to one person, and the server refuses a write of another

Status: Accepted
Date: 2026-12-24
Supersedes: none
Amends: 0031

## Context

All tabs of a browser share one session cookie. When a second person signs in, a tab of the first person stays open and keeps its text.
The server takes the person from the cookie. It therefore stored the text of the first person as a Message of the second person.
`ADR 0031` makes each write name its Workspace, but not its person.
The guest pages already compare the contact of the tab with the guest cookie.

## Decisions

### D1. The proxy compares the person of the tab with the person of the session

Each call of the app that needs a session sends the user ID of the page in `x-nech-expected-person-id`. The ID is never in an address, a log or an error text.
The proxy compares it with the user of the session before the route runs, for each path that needs a session.
A different person gets 409 with the code `SESSION_REPLACED`. This is also true for a read.
A new route below `/api/workspaces` gets this check with no code of its own.

The user ID is the same in each Workspace. A Participant ID is not, so it cannot find a new person in a tab that moved to a second Workspace.

### D2. A write that does not name its person gets 428

The answer tells the person to copy the text and to load the page again. A tab from before this change gets it for each write until it loads again.
Some dialogs of the old client show their own fixed text and not this answer. The server still stores nothing.

Only the ticket for live data can stay without a person. It writes nothing for the person, and a refusal stops the live data of an old tab with no message.
A test reads the route files. It fails when a new write has no check.
Its list of exceptions has the routes that start or end a session, that use no person, or that a guest uses.

A read with no person passes, because a download link cannot name one. Thus a download from an old tab uses the session, and its audit row names the person who is signed in.

### D3. A tab never changes its person without a new page load

The page gets its person from the server and keeps it until the page closes.
When the server or a new layout names a different person, the tab loads again. No draft, unsent text or cached read stays.
After the load, one notice says that the tab was open for a different account.
When the server refuses a call of the new page too, the tab stays and shows the answer. It loads again only after the server accepted a call.
A browser with no session storage shows the answer and does not load the tab again.

## Consequences

- Client code calls the server of the app through `fetchWorkspaceApi`. A write with plain `fetch` gets 428 in each test.
- The API of agents, MCP and tokens does not change.
- A link in an old tab can show a page of the second person inside the frame of the first person until the next call.

## Alternatives rejected

- A comparison in each route helper. It does not see "Create workspace" and the Workspace Invite, and it does not know the method.
- A cleanup of each draft, query and queue. It misses the next one that somebody adds.
- A message between the tabs of the browser. A tab without a network, or one that sleeps, does not get it in time.
