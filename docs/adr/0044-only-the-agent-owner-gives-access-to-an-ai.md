# 0044. Only the Agent Owner gives access to an AI

Status: Accepted
Date: 2026-12-24
Supersedes: none
Amends: 0008 D2, 0009 D1, 0010 D1, 0026 D2, 0028 D2, 0040 D2
Amended by: 0048

## Context

A client or a token acts as the AI, and it reads what the AI reads.
`ADR 0010 D1` let an owner or admin of a Workspace allow a client on the AI of each person.
`ADR 0028 D2` gave them the tokens, webhooks and signing secrets of these AI too.
`ADR 0026` says that an admin gets no automatic access to the private Conversations of other people.
These rules did not agree. The database examined the Agent Owner only for a caller with the role `member`.

## Decisions

### D1. One rule decides who gives access to a Participant

`private.may_act_as_participant` holds the rule, and it is the same for each role.
Only the Agent Owner gives access to an agent. An owner or admin of the Workspace gives access to a service, and manages the webhook of an External Contact.

These functions call the rule after they lock the rows:

- `issue_oauth_authorization_code_in_tx` allows a client.
- `create_connection_in_tx` adds a Connection to an existing agent.
- `issue_credential_in_tx` and `rotate_credential_in_tx` make a token.
- `update_connection_destination_in_tx`, `set_connection_payload_mode_in_tx`, `set_connection_secret_in_tx` and `update_connection_provider_in_tx` change a Connection.
- `redrive_deliveries_in_tx` sends failed deliveries again.

A refusal has the outcome `forbidden`, gives `403` and stores nothing. Its text says who can do it.
The checks before a DNS lookup call the same rule, so a refused person starts no lookup.
A test compares the rule with `canActAsParticipant` in `packages/contracts`, which the pages use.
A second test finds each function that writes access rows and does not call the rule.

### D2. An agent with no Agent Owner gets no new access

Nobody can give access to it, until an owner or admin of the Workspace sets an Agent Owner.
`create_connection_in_tx` always records the caller as the Agent Owner, so no function makes such an agent.
An agent has no Agent Owner in two cases. An owner or admin cleared it, or the backfill of Migration 21 found no person.

### D3. An owner or admin keeps each action that removes access

They can revoke a token, a signing secret, a Connection and the agent itself, for each person.
They still see the lists of Connections, tokens and deliveries, because they need them to revoke. The lists have no Message text.
They cannot clear the webhook address of the agent of a different person. They revoke the Connection instead.

They also still release a Held Wake (`ADR 0019 D5`). It has identifiers and no Message text, and it goes to the address that the Agent Owner set.
A new seal of a stored secret stays an operator tool. It has no door and does not show the secret.

### D4. A change of the Agent Owner stays a right of an owner or admin, and Nech records it

`ADR 0026 D1` does not change. An owner or admin can set each person of the Workspace as the Agent Owner, also themselves, and the present Agent Owner does not have to agree.
The new Agent Owner can give access to the agent. They also read its active Conversations through Agent Oversight, with the Messages from before the change.

`participant.owner_updated` names the person who made the change, the earlier Agent Owner and the new one. Nech sends no Message to the earlier Agent Owner.
Access that an admin had without a record now needs a recorded step.

### D5. The Audit Event of a token names the agent and its Agent Owner

`credential.issued` and `credential.rotated` get `participantId` and `ownerParticipantId`.

### D6. The pages offer only what the server permits

The Allow page lists the AI of the person, and each service for an owner or admin.
The Connections page shows the AI of a different person without the controls that give access, and says who can use them.

## Domain and effects

Terms. Workspace, Participant, Connection, Conversation, Delivery, Held Wake, Agent Owner, Agent Oversight, External Contact, Audit Event

None. `docs/plans/agent-owner-access.md` holds the executable domain block, and `formal/AgentOwnerAccess.tla` holds the model.

## Consequences

- An owner or admin who managed the token or webhook of the agent of a colleague asks the colleague, or changes the Agent Owner.
- When a person leaves, an owner or admin sets a new Agent Owner. No function removes a person today.
- Sign-ins, tokens and webhooks that exist already continue. The migration changes functions and no rows.
- The migration adds one function and replaces nine. It adds no table, role or table grant.
- The API of this change needs the migration. A rollback of the API keeps the migration.

## Alternatives considered

- Change only the consent. Rejected because a token gives the same access.
- Refuse a change of the Agent Owner while the present one is active. Rejected because nobody can then manage the agent of a person who left.
- Keep the right, with a Message to the Agent Owner about each use. Rejected because `ADR 0026` gives no automatic access.
- Put the rule in a trigger on each table. Rejected because a trigger raises an error, and the callers need a typed refusal.
