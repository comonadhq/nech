# 0048. Each access of an AI comes from its present Agent Owner

Status: Accepted
Date: 2026-12-24
Supersedes: none
Amends: 0026 D1, 0044 D4
Amended by: 0051

## Context

`ADR 0044` lets only the Agent Owner give access to an agent. It decides at the moment when a person makes the access.
An agent can get a new Agent Owner later. The new person then answers for access that they did not make and do not know.
`ADR 0044 D4` also sends no Message about such a change, so the persons in it learn it late or never.

## Decisions

### D1. One function ends each access that the present Agent Owner did not make

`private.end_agent_access` holds the rule. It ends these kinds of access of one agent:

- A sign-in of a client, with all its access and refresh tokens, and a code that waits for its exchange.
- A token.
- A signing secret. An inbound binding ends with its last live secret.
- A webhook address.
- The event subscriptions of each Connection on which an access ended. A subscription names its Connection and not its maker, so a client of the Agent Owner subscribes again.

The maker of a sign-in is the person who allowed it, also after a refresh. The maker of a token or a secret is the person who made or replaced it.
The maker of a webhook address is the person in the last Audit Event that set the present address.

Each end writes an Audit Event with its reason, and the Connection stays active.
An ended token keeps the reason. A webhook that lost its address or a secret has it in `revoke_reason`, until it has an address and an outbound secret again.
The function changes only live rows. A client leaves two used rows for each hour of refreshes, and they give no access.
A service has no access of this kind, because `ADR 0044 D1` gives it to owners and admins.

### D2. A change of the Agent Owner calls the function in the same transaction

A trigger on `participants.owner_participant_id` calls it, so each path to a new Agent Owner has the rule.
An access with no record of its maker ends too, because the new Agent Owner cannot know it. This includes all event subscriptions of the agent.
An access that the new Agent Owner made stays. This occurs when an agent with no Agent Owner goes to the person who connected it.
With "Unassigned", all access of the agent ends, because no person can answer for it.

The API locks the access, then the agent, then the direct Messages. It sends the Messages and changes the agent last.
A refresh and a Message take their locks in the same order.
A subscribe call for events now locks its credential and its Connection first. It cannot finish for an earlier Agent Owner after the change.
When a lock is not free in 2 seconds, the API answers `503` and changes nothing.

### D3. The migration calls the function one time for each owned agent

It ends only an access whose record names a different person than the Agent Owner.
It keeps an access with no record, each access of an agent with no Agent Owner, and each service. A second run changes nothing.
It makes its triggers after this step, so it holds no lock on a table while it waits for an access. Then it looks one more time.
A lock that is not free in 5 seconds stops the migration before the API deploys, and the next deploy completes it.

### D4. The persons in the change get a direct Message

The earlier Agent Owner learns who the new one is, that their access ended, and that the new Agent Owner can read the Conversations.
The new Agent Owner learns what they can read, which access ended, and where they connect the agent again.
The person who makes the change gets no Message about it.

The Message comes from the person who makes the change, and its first words say that Nech sends it.
`describeOwnerChange` in `packages/contracts` makes the text for the Message, the dialog and the API answer.
The dialog shows the effect, the text and the receivers before the change. In the app, a name cannot add a link, a mention or a format to the text. One exception is `#` with a number, such as `Codex #2`. It is a link when a Channel has this number as its name.

### D5. A Message that is not permitted does not stop the change

This occurs when the message limit of the Workspace is full, when the direct Message is closed, or when the receiver is gone.
The change and the end of the access continue, no empty direct Message stays, and `participant.owner_message_not_sent` records the receiver and the reason. The API answer says it too.
An error of the database stops the change, the end of the access and the Messages together.

A Policy does not limit a Message of a person. The Read-Only Lock refuses the change of the Agent Owner itself, as before.

## Domain and effects

Terms. Workspace, Participant, Connection, Conversation, Message, Agent Owner, Agent Oversight, Audit Event, Read-Only Lock

None. `docs/plans/agent-owner-change.md` holds the executable domain block, and `formal/AgentOwnerChange.tla` holds the model.

## Consequences

- An agent that goes to a new Agent Owner and back loses its access two times. The first Agent Owner must connect it again.
- The new Agent Owner starts with no access from a different person, and connects each client, token and webhook that the agent needs.
- An agent stops for the time between the change and the new connection. Its Inbox keeps each item.
- An agent that worked with access from a different person stops one time after the deploy. The page Connections tells its Agent Owner why.
- The API of the last release changes the agent before it reaches the access. When a client calls at the same moment, PostgreSQL can stop one of the two. Nothing is half saved.
- The web app of the last release refuses the new part of the API answer. It shows an error for a change that Nech saved. This lasts for some minutes in a deploy, and longer after a rollback of the web app alone.
- The migration adds thirteen functions and three triggers, and it replaces the function that prepares an event subscription. It adds no table and no role.
- A rollback of the API keeps the trigger, so a change of the Agent Owner still ends the access. It then sends no Message.

## Alternatives considered

- Ask the new Agent Owner which access they want to keep. Rejected because they cannot know who holds a token.
- Revoke the whole Connection. Rejected because the Agent Owner then loses the Connection, its address and its history.
- Call the function only from the API. Rejected because an operator, or the API of the last release, can change the Agent Owner without it.
- Send the Message from Nech. Rejected because Nech is not a Participant of the Workspace and cannot open a direct Message.
- Stop the change when a Message cannot go out. Rejected because a full message limit then keeps an agent with a person who left.
