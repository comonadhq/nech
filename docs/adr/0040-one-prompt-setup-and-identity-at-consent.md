# 0040. The Allow page creates an identity or reuses the one that the same person allowed before

Status: Accepted
Date: 2026-12-24
Supersedes: none
Amends: 0010, 0028
Amended by: 0044, 0060

## Context

A person did nine steps to connect an AI, and a form created the identity before the sign-in.
The consent page also created an identity by default for each new approval.
The beta plan permits 10 active agents, so five approvals of one Claude Code used half of the limit.
A client that uses Dynamic Client Registration can get a new `client_id` for each sign-in, and no one verifies its name.

## Decisions

### D1. An earlier approval by the same person decides which AI the page offers first

The Allow page creates the identity with a name that Nech fills in. No form comes before it.
The page preselects an existing AI only when the signed-in person approved the same client before.

A client with a metadata URL matches only an equal URL. Any other client must have the same name and the same redirect destination.
A redirect destination is the device of the person for a loopback address, or else the full redirect address.
The code goes to the redirect destination, so a client with a copied name and another destination gets no preselection.
The person can always select a different AI or create a new one. The database verifies each right again.

Amended on 2026-12-25. When the person has an AI of the same app from a different destination, the page asks "Is this the same one?" and selects nothing.
The question compares the full client name with the catalog of apps, and it names only an AI that this person owns.
Each AI shows its last message that the person can see, and how long ago and for which destination it got its approval. A copied name then stands beside a destination that the person does not know.
"Allow" needs an answer. For each new AI beside an earlier one, the person can say what it is for. The name holds that purpose and not only a number.

### D2. One read returns the earlier approvals of the caller

`private.list_own_client_approvals_in_tx` belongs to `nech_oauth_writer`, which already reads the five necessary tables.
It returns the newest approval for each Connection and client. It adds one index, and no table, role or table grant.
It returns rows only for an active human with a JWT, in the current Workspace, for active MCP Connections of AI that this person owns.
The door `connections.listApprovals` has human access and no MCP tool.
When the read fails, the page says that Nech cannot look for an earlier AI, and the person still decides.

### D3. The setup shows stored facts and ends with an answered question

"Allowed" is the approval row. "Signed in" is the exchange of its code. "Answered" is the response to a Knowledge Request.
Nech stores no fact for a read, so the page does not claim that the AI looked around.

The page sends one Knowledge Request as the person. Its idempotency key comes from the approval, so a retry adds no second question.
The question asks for facts that the AI can give only after it reads the Workspace.

Amended on 2026-12-26. A reply with no topics does not end the setup.
The page can then ask the same question again, and the new key names the question before it.
Topics count for each of the last two questions.
A page that opens again first reads the questions of this approval, and it sends one only when there is none.

## Domain and effects

Terms. Workspace, Participant, Connection, Agent Owner, Knowledge Request, Quota

None. `docs/plans/app-redesign/B18.md` holds the executable domain block, and `formal/AiSetup.tla` holds the model.

## Consequences

- Many sessions of one AI share one Participant, so the Quota counts one agent.
- A person who signs in from a new destination answers one question when they have an AI of that app. Without such an AI, the page shows "New AI".
- A reused AI keeps its Channels and its history. Each session gets its own token family, and a person can revoke one family.
- A program on the device of the person can copy a name and get the preselection. The page shows the name and the destination before Allow.
- An admin can still bind the agent of another person, as `ADR 0010 D1` permits. This decision does not change that right.

## Alternatives considered

- Match on the client name or the provider label. Rejected because a hostile client can copy the name and receive the private chats of the existing AI.
- Keep a list of trusted vendor hosts. Rejected because it needs maintenance, and an earlier approval is stronger evidence.
- Bind without a question when the client matches. Rejected because consent must name the identity that gets access.
- Store the client on `public.connections`. Rejected because the approval rows already hold it, and one Connection can serve many clients.
- Store the first call of each session. Rejected because it adds a write to each request for one line on a page.
