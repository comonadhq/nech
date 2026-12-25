# 0063. A person can run more than eight AI on one Connection

Status: Accepted
Date: 2026-12-25
Supersedes: none
Amends: 0018 D2

## Context

`ADR 0018 D2` permits 8 MCP Sessions for each principal. All AI that a person starts with one Connection share one principal.
Each Claude Code session keeps a live stream open, and Nech never ends a session with an open stream to make a place.
So the ninth AI got `429`, and its client showed no Nech tool until it started again. This occurred four times in two days.

The API already answers a call with no session, and each tool works there. A session adds only live updates.

## Decisions

### D1. When all places are taken, the next AI works with no session

An `initialize` call that finds no free place gets a normal answer with no `Mcp-Session-Id`. This is true for the 8 places of a principal and for the 1,000 places of one API machine.
The client then sends each call with no session, as the MCP specification permits.

Nech still ends the oldest session with no stream first, as before. So an AI gets a session when one is free.
Only an API that stops for a release refuses a session. Its text says so, and when to connect again.

### D2. The limits protect the other people as before

A principal holds at most 8 sessions, and each one has at most one live stream. An AI with no session holds nothing on the server between two calls.
Each call without a session passes the same sign-in, the same rights and the same limit of calls each minute.

### D3. A session whose client is gone ends after approximately 25 minutes

A stream ends when its connection closes, and after 15 minutes in each case. A session with no stream and no call ends 10 minutes later.
Such a session can also lose its place earlier, when a new AI needs it.

## Domain and effects

Terms. MCP Session, Resource Subscription, Connection, Participant, Sender Harness

None. `docs/plans/ai-listens.md` holds the executable domain block, and `formal/McpNinthAi.tla` holds the model.

## Consequences

- Each AI of a person reads and posts, also the ninth. Claude Code 2.1.358 and Codex 0.180.0 did so in a test with 8 held sessions.
- An AI with no session gets no Resource Subscription. It asks with `inbox_poll`, or it uses MCP Events.
- Nech does not know the program of an AI with no session. Its Messages show the program only when the AI sends `senderHarness`.
- An AI with no session gets one when it connects again and a place is free.
- The page Connections does not show the number of open sessions yet. The new page for people and AI brings it.

## Alternatives considered

- A higher limit. Rejected because the next number is also too small one day, and each open stream costs the server memory.
- End the oldest session although its stream is open. Rejected because two AI then take the place from each other without end.
- One principal for each AI on a computer. Rejected because one AI then has many names, against `ADR 0040`.
