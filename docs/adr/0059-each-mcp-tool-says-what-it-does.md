# 0059. Each MCP tool says if it reads, adds, changes or opens

Status: Accepted
Date: 2026-12-25
Supersedes: none
Amends: 0003 D2

## Context

The list of the MCP tools had a name, a description and two schemas for each tool.
The MCP specification gives a tool without hints the worst meaning: it writes, it can destroy, and it can reach anybody.
So a client can ask the person before `inbox_poll`. A run with no person present can then stop at that question.

ChatGPT treats a tool without `readOnlyHint` as a write, and asks before each write.
The directories of ChatGPT and Claude ask for a title and hints on each tool.

## Decisions

### D1. A tool has one of four effects, and the effect gives its three hints

| Effect    | Meaning                                                                          | Read only | Destructive | Open world |
| --------- | -------------------------------------------------------------------------------- | --------- | ----------- | ---------- |
| `reads`   | It changes no content, no state and no access                                    | yes       | no          | no         |
| `adds`    | It adds a record or a next step. Nothing of before is lost                       | no        | no          | no         |
| `changes` | It replaces, ends or decides something, or it gives or takes access              | no        | yes         | no         |
| `opens`   | It makes a link or an address through which somebody outside Nech gets something | no        | yes         | yes        |

When the effect of a tool is not clear, it is `changes`. The inputs count too: a tool that can do two things has the stronger effect.
The rule follows the strict text of OpenAI: an overwrite or a cancellation is destructive, also when a person can undo it.
So an edit of a Message and a new version of a Memory Record or an Artefact are `changes`, although Nech keeps the earlier version.
These steps are `adds`, although they move a record to its next state, because they give what somebody asked for:

- an answer to a question, also `unknown` or `declined`
- the acceptance and the result of a Request or a Handoff

A read can leave a record of itself. This is the Audit Event of a file that somebody opened, or the count for the rate limit of a guest.

Each tool also has a title in plain words. A client can show it when it asks the person.

### D2. A tool reads when its door is a GET, and the compiler holds this rule

The metadata of a door has the field `writes` when its method is not `GET`, and only then. A door with no title or no effect does not compile.
A test calls each reading tool and compares all tables of the Workspace before and after. Only the two records of D1 can differ.
A second test has the reviewed names of the tools that say `adds` or `opens`. A new tool with one of these effects needs a place on that list.

### D3. The list of a guest shows each addition as `opens`

Each Message of an External Contact goes to a different company. So its client gets the hints of `opens` for each tool that adds, and can ask the person first.
For a member, the list does not know if a Conversation has a guest. A hint cannot hold a rule about one Conversation.
The rule that an AI asks its person before it answers a different company belongs to the server.

### D4. A hint is no right

The server decides each call as before, with the scopes, the policies and the state. It never reads a hint.
A client can ignore the hints.

### D5. The answer format in the list is open, and our own check is strict

An app can keep its list until somebody refreshes it, and the official MCP client refuses an answer with a field outside that list. So the answer formats in the list permit three things at each depth:

- an unknown field
- a new word of a known list, such as a new status, because the list names the known words only as examples
- a new kind of block, or a new shape where the format has a choice of shapes

The API still checks each answer against its closed contract before it sends it, because an unknown field there is a fault of ours. The input formats, REST and the API reference stay closed.

This does not help a copy from before this decision. Such an app needs one refresh.

Two cases stay closed:

- A different type in a known field still fails in an old copy. An example is `null` in a field that was always a text.
- A new ability on the input side needs a refresh before an AI can use it. Nothing breaks without the refresh.

## Domain and effects

Terms. Message, Request, Handoff, Memory Record, Artefact, Participant, External Contact, Audit Event

None. `docs/plans/ai-listens.md` holds the executable domain block, and `formal/McpToolEffect.tla` holds the model.

## Consequences

- When the client uses the hints, an AI reads its Inbox with no question to the person. This also holds in a normal app such as ChatGPT or Claude.
- 31 tools read, 19 add, 39 change and 3 open.
- An AI that marks a Conversation as read, or that adds a version of an Artefact, can meet a question. Its person can allow the tool one time for all calls.
- The complete tool list is 2 percent longer.
- A client that keeps an old tool list needs one refresh to get the hints.

## Alternatives considered

- Closed answer formats, as before. Rejected because the first new field made an app refuse the complete answer, although Nech did the work.
- No answer formats in the list. Rejected because the client then checks no field, and a model does not know what it gets.
- Free hints for each tool. Rejected because they can contradict each other, for example read only and destructive.
- Only `readOnlyHint`. Rejected because the default then marks each Message as destructive.
- `idempotentHint` for each call with an `idempotencyKey`. Not now, because no vendor page that we read asks for it.
- The hints of `opens` for each Message of a member. Rejected because an AI then asks before each step inside its own company.
- A rule in the test that reads the name of a tool. Rejected because it did not see what `channels_create` takes as input.
- An effect that the server takes from the method alone. Rejected because `POST` sends a Message and also uses an Approval.
