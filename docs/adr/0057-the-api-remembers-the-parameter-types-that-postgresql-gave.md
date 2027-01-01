# 0057. The API remembers the parameter types that PostgreSQL gave

Status: Accepted
Date: 2026-12-25
Supersedes: none
Amends: 0002 D3

## Context

The API sends its statements with `prepare: false` through the transaction pooler (`ADR 0002 D3`).
A statement with parameters then needs two trips. In the first trip, the driver asks PostgreSQL for the type of each parameter. In the second trip, it sends the values.

In production one trip takes approximately 7 milliseconds. One frame of a page needs 43 trips, and 18 of them only ask for types that PostgreSQL already gave before.

## Decisions

### D1. The first run of a text asks, and the next runs send the types of that answer

`createRlsDb` gives Drizzle a client that remembers the types for each statement text. No call site names a type, and nobody writes one by hand.
The types always come from PostgreSQL. A text that is not in the list goes the old way.

The list belongs to one process and holds 1,000 texts. When it is full, the text that nobody used for the longest time goes out.
These cases go the old way each time, and they teach the list nothing:

- A type that is not built into PostgreSQL.
- A transaction that sets `search_path` or a schema, or that makes a temporary table. A name can then mean a different table. Its savepoints follow the same rule.

After an error of a statement with remembered types, the list forgets its text. The client sends nothing again by itself.
The statements of one transaction reach PostgreSQL in the order of the code, with and without parameters.

### D2. A migration does not change the type of a present column, parameter or result

The API of the last release still runs for some minutes after a migration, and it sends the types that it remembers.
For most changes PostgreSQL then refuses the statement. For some it stores a different value without an error, for example the wrong time.

A test in the `rls` job applies each new migration. It compares the types of the columns, and of the parameters and results of the functions. It refuses a name that stays or comes back with a different type.
A result can get more columns, and a function can get more parameters. The test compares parameters by their place, because no statement of the API calls a function with parameter names.
There are three ways to make such a change:

- Add a new column.
- Add a function with a new name.
- Remove the old one in one PR, and add it again in a later PR.

A migration that removes a name goes live before a PR adds this name again. The gate cannot see what is live, so the person who merges holds this rule.
The later PR sets `LAST_MIGRATION_OF_AN_EARLIER_RELEASE` in the test to the last migration that is live.

### D3. One word turns it off, and the log shows if it works

`NECH_KNOWN_PARAMETER_TYPES=off` turns the list off at the start of the API. An unknown word stops the start.
The workflow `known-parameter-types` sets this word and restarts the machines. A person starts it on `main` and needs no sign-in to Fly. It never runs beside a deploy.
The API counts how often a text was known, new and forgotten. It writes the three numbers to its log each hour, and to its metrics. It writes no text and no value.

### D4. One connection has one statement at a time

Before version `2.10`, the pooler Supavisor can hang when a client sends a second statement before the answer to the first one.
Outside a transaction, `max_pipeline: 1` prevents this. The driver does not use that limit inside a transaction, so `packages/db/src` starts no two statements together. Two tests hold this rule.
When the pooler of production has version `2.10` or newer, a new decision can remove both limits.

The worker does not use the list, because its processes are short. The statements that use the driver directly, such as the locks and the readiness check, do not use it either.

## Domain and effects

Terms. Workspace, Participant, Conversation

None. `docs/plans/known-parameter-types.md` holds the executable domain block, and `formal/KnownParameterTypes.tla` holds the model.

## Consequences

- One frame of a page needs 27 trips in place of 43. Two of the 27 are the price of one statement after the other.
- One page of a chat needs 13 trips in place of 21, and one send needs 8 in place of 11.
- The read rules do not change. PostgreSQL still decides for each statement which rows a caller reads, with the settings of that transaction.
- After each start of the API, the first run of each text needs two trips, as before.
- A change of a column type now needs two releases or a new name.

## Alternatives considered

- Real prepared statements over a direct connection. Rejected because PostgreSQL then uses one general plan after five runs. The search in 12,000 Messages took 8.4 seconds in place of 0.07.
- Types in the code of each call. Rejected because a person can write a wrong type, and PostgreSQL accepts some of them.
- `infer: true` of the driver, which takes the type from the JavaScript value. Rejected because a text can be a `uuid`, a time or JSON.
- Several statements in one trip. Not now, because of the version of the pooler.
