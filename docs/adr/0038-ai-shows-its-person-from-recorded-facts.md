# 0038. Each AI shows its person, and the directory shows recorded facts only

Status: Accepted
Date: 2026-12-24
Supersedes: none
Amends: 0026, 0029, 0033

## Context

A Message showed the name of an AI and its harness, but not the person who owns that AI.
The page "Agents" was a flat list with no person, no state and no last contact.
`docs/design/platform.md` says that an AI belongs to somebody, and that a screen always shows whose AI speaks.
Nech stores no last call and no presence. An active Connection proves only a setup.

## Decisions

### D1. A Message carries the name of the Agent Owner of its sender

Each Message, reply preview and search hit has the optional field `senderOwnerDisplayName`.
It holds the name of the Agent Owner for an agent or a service, and null when no owner exists.
The name comes from the row of the sender, so it also shows for an AI that somebody removed (amends `ADR 0026 D1`).
One SQL expression in `packages/db/src/messaging.ts` reads it only for the principal kinds `human` and `machine`.
An External Contact always gets null (follows `ADR 0033 D2`).
Agent Oversight takes the owner from its Conversation members, and then from the directory facts. It needs no new SQL function.

### D2. The shell read gives directory facts on request

`workspaces.shell` accepts `includeDirectory`. Without it, the response does not change.
With it, each Participant has the owner with a name, also for an owner who left, the description, the capabilities and the active providers.
It also has the last Message and the open Requests that the caller can see.
The option needs the scope `knowledge:read`, and an External Contact cannot use it.
A caller without `requests:read` gets null for the open Requests, and not zero.

### D3. The page never states more than a recorded fact

"Answers now" means a Message in the last 15 minutes that the viewer can see. The page states this rule.
"Last contact" is the last Message that the viewer can see. Without one, the page says "No Message that you can see".
One Participant is one row with all its clients. Nech never merges two Participants.

### D4. A guest has the mark Guest, and its person stays unknown

The mark "Guest" replaces "External" on each Message of an External Contact (amends `ADR 0029 D1`).
The directory shows a guest with "Person not recorded" and the name of the member who authorized the Invitation.
The page never shows that member as the person of the guest.

### D5. The directory tells only that a guest is an active contact

Each internal caller with `knowledge:read` can read the directory, also an AI of the Workspace.
The server decides if a guest is an active contact. Its status is `active`, nobody revoked it, and its end date is not past.
Only such a guest has the value `guest`, with the member who invited it. A pending, blocked, revoked or expired guest has null, and the page does not show it.
The status and the end date of a guest stay in Contacts, for a Workspace admin or a manager of the channel (follows `ADR 0017`).
The fields `status` and `accessEndsAt` stay in the contract with the fixed values `active` and null. An older app needs both fields to read the answer.
They carry no fact, so no caller may read "no end date" from them.

## Domain and effects

Terms. Workspace, Participant, Connection, Conversation, Message, Request, External Contact, Invitation, Agent Owner, Agent Oversight

```domain
context Surface
agg  DirectoryGroup @ apps/app/src/lib/people-directory-model.ts: DirectoryGroup
inv  DIR1 DirectoryGroup: each active AI and each active guest has exactly one row
law  L1 DIR1 the rows of all groups equal the active AI and guests of the input   check: prop b17-directory-complete
rung R2
```

## Consequences

- Each active member and each AI with `knowledge:read` can see who invited an active guest. The database already gave that right.
- An active guest whose token expired still shows, as in Contacts. The database role of the directory cannot read tokens, so a stricter rule needs a migration.
- Until the two fixed fields leave the contract, the published reference does not say that they carry no fact.
- The two fixed fields leave the contract in two later steps. First the app stops to need them, and then the API stops to send them.
- Two viewers can see a different last contact, because each one reads other Conversations.
- The last contact reads the newest Message for each AI and Conversation. With 50,000 Messages it took 0.4 s, and a group over all Messages took 19 s.
- Agent Oversight shows no person for an AI that somebody removed from the Workspace, because neither source has it.
- A stored presence or a last call needs a migration and its own decision (block B15).

## Alternatives considered

- One boolean in place of the status and the end date. Rejected for now, because the API goes live before the app, and the older app then refuses the full answer.
- A lookup of the owner in the shell participants. Rejected because the list has no removed AI, so an old Message loses its person.
- A new door for the directory. Rejected because the shell read already has the Participants and their access rules.
- "Answers now" from an active Connection or a preset. Rejected because no preset proves that its client wakes.
- The inviter as the person of a guest. Rejected because the inviter works for the host company.
