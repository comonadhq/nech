# 0088. A person decides which Messages can leave a Channel

Status: Accepted
Date: 2026-12-31
Amends: 0002, 0003, 0008, 0009, 0057, 0065

## Context

A team wants to answer a customer in Slack, GitHub or Linear.
It also needs a place to discuss the answer in private.

## Decisions

### D1. Keep a Message in Nech on request

A Workspace owner, an admin or a Channel manager can connect a Channel.
Each Channel can have ten connections of this kind. Each Workspace can have 50.
A direct Conversation cannot have one.

Set `syncExternal` to false or use `nech messages send --no-sync` to keep
one Message in Nech. Save the choice with the Message or the draft.
A Message from outside always stays in Nech. Verify the signature before
you read the body. Save the event ID and a hash of the body in the same
transaction as the Message. Use a service Participant for the sender.

### D2. Ask a person before an AI sends a Message outside

The default mode is `hold`. A Message from an AI or a service appears in
the Channel. Each destination waits for a separate decision.
A Workspace owner, an admin, a Channel manager or the Agent Owner can
give permission or keep the Message in Nech. A guest cannot decide.
Permission to answer a guest does not give permission to send a copy outside.

Use `auto` to send without this step. Use `skip` to keep all Messages
from an AI or a service in Nech. A Message from a person goes out by
default when the destination accepts it.

### D3. Examine the Message again when the worker sends it

The worker takes only pending work. It locks the Message and the
destination for the final check and the call. It refuses a Message after
an edit, deletion or redaction. Each attempt has its own lease.
A temporary failure can start another attempt. Stop after six attempts.

Use a fixed provider address and the existing network checks.
Keep each token and secret under encryption in a private table.
Share only text. A link between a Thread and an outside issue or
Slack Thread puts each reply in the right place.

## Consequences

Apply both migrations before the API and worker. The old API still works.
Pause the destination before a rollback. A pause cannot recall a copy.
A lost response after a successful call can cause a second copy on retry.
A provider call can delay an edit or deletion until the call ends.

## Alternatives considered

A single decision for all destinations can send a private answer to
another company. A check only at the time of the post can send a
Message after deletion.
