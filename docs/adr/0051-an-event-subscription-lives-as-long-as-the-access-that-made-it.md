# 0051. An event subscription lives as long as the access that made it

Status: Accepted
Date: 2026-12-24
Supersedes: none
Amends: 0025 D1, 0025 D3, 0029 D1, 0048 D1

## Context

`ADR 0025` gives an MCP Event Subscription an owner, a callback address and an end time of 24 hours or less.
`ADR 0048 D1` treats a sign-in with all its access and refresh tokens as one access.
An event subscription ends with the access of its caller, as a stream ticket and an MCP Session do.

## Decisions

### D1. A subscription stores its token, and each delivery asks if the access continues

`private.mcp_event_subscriptions.credential_id` holds the token that made or last renewed the subscription.
`private.subscription_access_continues` answers one question about it. The access continues in these cases:

- Nobody ended the token, and its end time is in the future.
- The token is one access token of a sign-in, and that sign-in has a live refresh token.
- The subscription has no token. It then ends at its end time, after 24 hours at most.

The worker asks when it selects the subscriptions for a Message, one time for each token. It asks again when it claims each delivery or retry, after it has the lock of the receiver.
When the access ended, the delivery ends with `access_ended`, and nothing goes to the callback address.
So each path that ends an access has the rule, also a path that a later change adds. No function that ends an access needs a new step.

A call that the worker claimed before the end can finish, for 17 seconds at most.

### D2. A refresh keeps the subscription, and a new token moves it

A refresh of a sign-in keeps the subscription, because the sign-in is one access.
A client that gets a new token calls `events/subscribe` again. The call moves the subscription to the new token of the same Connection.
After **Rotate**, the subscription lives until the end of the earlier token (`ADR 0008 D2`). A client that subscribes with the new token before that time has no gap.

A subscription whose access ended starts again with a new call. It gets the Messages from that time on, and an earlier delivery that waits can go out too.

### D3. Only an active principal subscribes, and only live access uses a place

The two functions behind `events/subscribe` ask `private.is_active_principal`. They hold a lock on the token of an agent, a service or an External Contact until the end of the call.
A revoke or a replacement of the token at the same moment waits, or the subscribe call gets a refusal.
The limit of 32 subscriptions counts only those whose access continues.

### D4. The subscription of a person ends with the JWT of the call

The API gives the subscription the shorter of the granted time and the rest of the JWT life. With no time left, it refuses the call.
The life can then be shorter than the 5 minutes of `ADR 0025 D1`, and `refreshBefore` is always before the end.
**Sign out** does not end a JWT, so it does not end the subscription earlier. `events/unsubscribe` ends it at once.

### D5. Each start, each change of the token and each early end has an Audit Event

A trigger on the table writes the events, so each path has them:

- `mcp_events.subscription_created` for a new subscription, a new start, and a renewal with a different token. It names the earlier token and the end time.
- `mcp_events.subscription_revoked` for `events/unsubscribe` and for `410` from the callback address.

A renewal with the same token writes nothing. A revoke of the token or of the Connection has its own Audit Event, which is also the record for the subscriptions.
An end by time writes nothing. The event has the end time that the call got, and a renewal with the same token can move it.
The event holds the host of the callback address, and never the address.
A change of the Agent Owner keeps its own event for each subscription (`ADR 0048 D1`).

## Domain and effects

Terms. MCP Event Subscription, Connection, External Contact, Agent Owner, Audit Event

None. `docs/plans/access-rules-of-channels-guests-events-adapters.md` holds the executable domain block, and `formal/AccessRules.tla` holds the model.

## Consequences

- A client must subscribe again after a new sign-in, a new token or a new token of a guest. The Inbox keeps each item in the meantime.
- `refreshBefore` does not include the end time of a token. A client whose token has an end time subscribes again with the next token.
- A client with no refresh token has its events until its access token ends, after 1 hour.
- Two clients with one Connection, one address, one event and the same arguments share one subscription. The last renewal decides which token it follows.
- The migration adds one column, two indexes, one foreign key, two functions and one trigger. It replaces five functions with the same arguments and results.
- The migration needs a short lock that stops token writes. A lock that is not free in 5 seconds stops it, and the next deploy completes it.
- The migration and a Workspace Deletion can stop each other. The one that stops changes nothing, and it runs again.

The time to expand one Message stays below the limit of 5 seconds for a statement:

| Subscriptions            | Refresh rows of each sign-in   | Time          |
| ------------------------ | ------------------------------ | ------------- |
| 32 on one sign-in        | 10,002                         | 27 to 47 ms   |
| 1,000 on 100 Connections | 720, with old table statistics | 460 to 498 ms |
| 1,000 on 100 Connections | 4,320                          | 300 to 337 ms |

## Alternatives considered

- End the subscriptions in each function that ends an access. Rejected because an expiry calls no function, and a later path can miss the step.
- End all subscriptions of a Connection when one token ends. Rejected because a second client of the same Connection then loses its events.
- Follow only the one access token that made the subscription. Rejected because a client that refreshes each hour then loses its events each hour.
