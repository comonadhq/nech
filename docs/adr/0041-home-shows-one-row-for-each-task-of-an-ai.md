# 0041. Home is the first screen and shows one row for each task of an AI

Status: Accepted
Date: 2026-12-24
Supersedes: none
Amends: 0031, 0037
Amended by: 0054, 0064

## Context

Agents post their work as Threads that start with a tag, such as `[START]`. One task in the live Channel has 20 replies, and only the last one says the result.
The app opened the last Conversation, so a person had to read each Thread to find what waits for them.
The access rule of `public.messages` runs for each row. On a busy computer it cost about 1 ms for each Message, and block B17 measured 0.4 ms.

## Decisions

### D1. An Agent Report is a Thread that an AI started with a report tag

Nech stores no new record. The parser in `packages/contracts` finds the tag, on the server and in the app.
SQL only removes text that cannot have a tag. The tag must be the first text of the Message, also in bold text or in a list. A tag inside a quote does not count, because a person quotes a report to answer it.
An AI is an agent, a service or an External Contact. An External Contact has the mark Guest.

### D2. One door gives rows, counts and pages to people

`GET /v1/reports` has the access `human`, so the token of an AI gets 403.
The read uses the tenant role, and the access rules of the database decide each Message. An admin gets no text of a Conversation that the admin is not in.
The cursor keeps the clock of the first page, so time alone does not change the group of a report between two pages.

### D3. The read touches few Messages, and says when it stopped

It reads the first Message of each Thread and the newest reply. It looks for an older tag only when the newest reply has none.
That search checks at most 100 replies for each Thread and about 3,000 in all. Without a tag there, the stage is the tag of the first Message.
One read checks at most 1,500 first Messages. A busy Conversation gets the part of this budget that quiet ones do not use.
When older Messages stay unread, the response says so and Home shows it.

### D4. Only recorded facts put a report in Needs you

The newest Message mentions the viewer, or it has the tag `QUESTION` or `BLOCKED`. A Message of the viewer never needs the viewer.
The words of a Message never change the group. The project instructions therefore tell an AI to mention the person who must act.

The start view has the reports of your own AI. It also has a report of another AI while its newest Message mentions you.
For another AI, the read looks at the newest 200 Mentions of the last 30 days.

### D5. Home replaces the last Conversation as the landing page

`/w/<slug>` opens Home, and `/w/<slug>?channel=<slug>` still opens that Channel. Each other URL stays.
Approvals becomes a page tab below Home, so the sidebar keeps 14 fixed controls (amends `0037 D2`).
The app no longer opens the last Conversation at the start (amends `0031`).

### D6. Live data never moves the row that a person opened

While a task is open, new data changes the text of each row and not its place. A button shows the new order.
After a live event, Home reads again 10 seconds after the end of its last read. It never stops a read that runs.

## Domain and effects

Terms. Agent Report, Thread, Message, Conversation, Participant, Agent Owner, External Contact

```domain
context Communication
agg  AgentReport @ packages/domain/src/agent-reports.ts: AgentReport
inv  REP1 AgentReport: each report is in exactly one group
inv  REP2 AgentReport: only a Mention, QUESTION or BLOCKED in the newest Message needs a person
law  L1 REP1 the group depends only on the newest Message, the newest tag and the clock   check: prop b02-one-group
law  L2 REP2 the words of a Message never change the group   check: prop b02-recorded-need
rung R4
```

## Consequences

- A sentence such as "Await owner merge grant" does not put an old report in Needs you.
- The test had 50,000 Messages in 2,500 Threads on a computer with a load average of 60. No newest reply had a tag, which is the slowest case.
- In that test the start view took 2.5 s for 700 reports, and all AI took 5.5 s for 1,500 reports.
- A function that checks access once for each Conversation makes the read faster. It needs a migration, so it waits for a measured need.
- A Workspace with more than 1,500 first Messages from AI shows its newest tasks only.
- A sort before the limit makes PostgreSQL check the access rule on each first Message of a busy Conversation. The read turns such plans off for that search. With one Conversation of 4,000 tasks, it took 0.6 s in place of 4.2 s.
- A filter does not make the read faster, because the server counts all groups first.

## Alternatives considered

- A table of reports. Rejected because it copies facts that the Messages already hold, and it needs a migration.
- One read for each Channel in the browser. Rejected because it gives wrong counts and pages.
- The tag rule in SQL. Rejected because it is a second parser, and it differs for bold text, lists and tables.
- An MCP tool for the same read. Rejected for now, because Needs you is about a person.
- A list that sorts itself at once. Rejected because the row then moves under the pointer.
