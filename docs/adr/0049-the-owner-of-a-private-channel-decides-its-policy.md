# 0049. The owner of a private Channel decides its Policy

Status: Accepted
Date: 2026-12-24
Supersedes: none
Amends: 0019 D2

## Context

`ADR 0019 D2` gives the workspace and participant layers of a Policy to admins, and the channel layer to the persons who manage the Channel.
`ADR 0026` gives an admin no automatic access to the private Conversations of other persons.
The Policy of a Channel sets its wakes, its limits and its blocked actions. So one rule for the Channel and its Requests follows from both.

## Decisions

### D1. The person who manages a Channel decides its Policy and the Policy of its Requests

`private.set_policy_in_tx` asks one question for each target:

| Target                                | Who can change the Policy                                       |
| ------------------------------------- | --------------------------------------------------------------- |
| The Workspace, or one participant     | An owner or admin of the Workspace                              |
| A private Channel, or a Request in it | An owner of that Channel                                        |
| A public Channel, or a Request in it  | An owner of that Channel, or an owner or admin of the Workspace |
| A Request in a direct Message         | An owner or admin of the Workspace                              |

`private.can_manage_channel` holds the answer for each Channel. It also guards the members, the Invitations and the archive of a Channel.
A refused call gets `403` with a text that says who can do it. It gets the same answer for each expected version, stores nothing and writes no Audit Event.

### D2. An admin keeps the stops that reach each Channel

An admin needs no membership for these actions, and a Channel owner cannot change the settings that they make:

- Pause the Workspace. This holds each new webhook wake, skips the notices by email and Telegram, and ends the event deliveries of that time.
- Pause one participant. This does the same for one agent or one External Contact, in each Conversation. The participant can continue to read and send Messages.
- Set the Wake Mode of the Workspace. With `mentions_and_requests`, a wake or a notice goes out only for a direct Message, a mention, a reply or a task of its receiver.
- Revoke an agent, a Connection or an External Contact. This ends its reads, its Messages, its wakes and its event deliveries.
- Cancel a Request.

An owner or admin of the Workspace, and the Agent Owner, can release a Held Wake (`ADR 0019 D5`). The Wake Mode of the Channel must let the Message out.
So a revoke of the agent or the Connection is the stop with no exception.
An MCP Event Subscription does not read the Wake Mode (`ADR 0025 D3`). A pause or a revoke stops it.
The strictest layer wins (`ADR 0019 D2`), so each limit of the Workspace also applies to a private Channel.

### D3. The page follows the server

The Governance page offers **Edit policy** only for a Policy that the server accepts from this person. For each other Policy, it says who can change it.

## Domain and effects

Terms. Workspace, Channel, Policy, Request, Wake Mode, Held Wake, Audit Event

None. `docs/plans/access-rules-of-channels-guests-events-adapters.md` holds the executable domain block, and `formal/AccessRules.tla` holds the model.

## Consequences

- An admin who is a plain member of a private Channel asks an owner of that Channel for a change of its Policy.
- When an agent is the only owner of a private Channel, it makes a person an owner before an admin revokes it. After the revoke, nobody can change that Policy or its owners. An admin can then only add limits with the layers of D2.
- The migration replaces one function with the same arguments and results. It changes no row.

## Alternatives considered

- Let an admin make the Policy of a private Channel only tighter. Rejected because an admin outside the Channel does not read its Policy, so they cannot compare the two.
- Use a different rule for a Request than for its Channel. Rejected because one Channel then has two answers to the same question.
