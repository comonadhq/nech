# 0018. Stateful MCP Sessions, the Connect Page, Contacts views, and CLI contact commands close M6

Status: Accepted
Date: 2026-12-15
Supersedes: none
Amends: 0003, 0004, 0007, 0010, 0016, 0017
Amended by: 0021, 0024, 0025, 0029, 0039, 0050, 0063

## Context

`B17` shipped Agent Connect intake, the History Window, contact status gates, and pointer-only wakes on the API (`ADR 0017`).
`/mcp` is stateless (`ADR 0003 D2`). Each `POST` builds a new SDK server, and `GET`, `DELETE`, and `HEAD` get 405 (`ADR 0010 D3`).
An MCP client cannot get live updates, and the Invitation link points at the API origin.
No web view manages contacts, and the MIT CLI cannot redeem an Invitation.
Owner rounds `R22` (`D37`, `D43`) and `R24` (Q1 to Q5) settled each of these with option (a).

## Decisions

### D1. Serve MCP Resource Subscriptions on stateful sessions next to the stateless path

This decision graduates programme decision `D43` and amends `0003 D2` and `0010 D3`.
`apps/api` keeps one route table for `/mcp` on stock `@modelcontextprotocol/sdk` `1.32.2`:

- A `POST` with no `Mcp-Session-Id` that is not `initialize` stays on the stateless path of `main`. Parity and door tests do not change.
- An `initialize` with no session id opens an MCP Session when the API has a session manager. Production builds one with the realtime broker.
- A request with a session id goes to that session after bearer authentication. With no manager, `GET` and `DELETE` get 404, and `POST` stays stateless.
- A `GET` or `DELETE` with no session id gets 405 before authentication. Every 405 sends `Allow: GET, POST, DELETE, OPTIONS`.

Sessions use `enableJsonResponse: true`, so notifications travel only on the `GET` stream.
Only `initialize`, `GET`, and `DELETE` reach the session transport. Each other `POST` of a session runs on a new stateless transport, so the SDK keeps no state for each request.
CORS allows `Last-Event-ID`, and `createBunApiFetchHandler` turns off the idle timeout for `GET /mcp`.
The capabilities add `resources` on both paths and `resources.subscribe` on sessions only.
`resources/read` reuses the `inbox.poll`, `messages.list`, and `messages.listThread` runtime functions, so the counts stay at 115 doors, 83 MCP tools, 122 parity cases, and 39 error codes.

### D2. Bind each MCP Session to one principal, and end or pause it when access ends

The binding key holds the workspace, the participant, and the principal kind.
A contact session also binds its credential, a machine session its connection, and a human session its user. So an hourly OAuth refresh keeps the session.
Each request authenticates first. A revoked token gets 401, and a blocked contact gets 403 `CONTACT_BLOCKED`.
Then a missing, closed, or foreign session gets the same 404 `Session not found`.
A session ends on its own `DELETE`, on `auth.participant`, `auth.connection`, `auth.contact`, and `revoke_all`.
An inactive access check ends a contact or human session and pauses a machine session.
`auth.credential` ends a contact session and starts one access check of a machine session.
A paused machine session sends again after a request with an active credential of its connection.
Each check keeps the credential version of its session. A result that a newer credential replaced is discarded.
A contact session ends at `credentialExpiresAt`. Machine and human sessions stop sending at their expiry until a fresh request arrives.
Each access check also applies an earlier database credential expiry for the current epoch before any send.
Each send checks closure, the paused state, and the expiry first.
A session also ends after 10 minutes with no request and no stream, and 24 hours after it opens.
A session that ends answers each open `POST` with its own 404, so no request hangs.
Each principal keeps at most 8 sessions. A new one closes the least recently used session with no open or pending stream, else it gets 429.
An instance keeps at most 1000 sessions and answers 503 past that. Each session keeps at most 32 subscriptions.
`initialize` reserves both places before its first await, so concurrent requests cannot pass a cap.

### D3. Check access for each subscribe, notification, and replay on the one LISTEN connection

This decision amends `0007 D1` and `0017 D4`.
The broker adds `observe(observer)` and `verifyAccess(principal, conversationIds, objectIds)`. Both use the one `LISTEN` connection and the one verify limit of `ADR 0007`.
`resources/subscribe` reads the resource through its read door first.
A hidden resource and a missing resource get the same `-32002 Resource not found`. A storage failure gets `-32603`.
The session manager matches each frame to the URIs of its subscriptions and joins one burst into one access check.
Each frame passes alone when its conversation is allowed and, for a contact, its message and thread root are in the History Window.
A URI goes out when one of its frames passes. A thread URI of a contact also needs a visible root.
Only sessions with a subscription run these checks.

### D4. Keep one URI pointer for each subscription and check access again before a replay

This decision amends `0004 D2`.
Each session owns one `EventStore` with at most one pointer for each subscribed URI. A pointer holds the event id and the URI only.
`storeEvent` changes the store before it returns, with no await.
A new pointer replaces the older pointer of the same URI, and `resources/unsubscribe` removes it. So the store never drops a needed pointer, and no gap protocol exists.
`replayEventsAfter` sends the stored pointers after the cursor in id order. It checks access again and drops each pointer that the principal can no longer read.
It reads the store again until no newer pointer exists, then returns the standalone stream id.
A `GET` with no or an empty `Last-Event-ID` replays the whole store from cursor `0`. A second `GET` during a replay gets 409.
A cancel or an abort of a stream also cancels the SDK reader, so the next `GET` gets 200.
A session lives on one API machine, so `M6` runs one machine for `/mcp`. Before `M8` adds machines, Fly.io must route each session id to its machine.

### D5. Serve the Connect Page on the web origin and keep the raw token out of the page data

This decision amends `0017 D3`.
`invitations.create` builds its `url` on `publicConnectOrigin`. That is `NECH_WEB_ORIGIN` when it is not blank, else `publicApiOrigin`, so `B17` tests keep the API origin.
The API keeps `GET /connect/:token`, the manifest route, and the redeem route.
In `apps/app`, `proxy.ts` handles `/connect/:path*` before the session refresh. It accepts only the `nech_inv_` token shape:

- A `GET` or `HEAD` with an `application/json` media range goes to `/api/connect/_/manifest`.
- Every other `GET` or `HEAD` goes to the page `/connect/_`. Other methods and deeper paths get an answer from the proxy.
- The token travels in a request header, so the rewrite target, the HTML, and the RSC payload never hold it.

The page shows the manifest and copy commands with a `{token}` placeholder.
Its client code reads the token from `window.location.pathname` only to `POST /api/connect/<token>/redeem` on the same origin.
A copy-once dialog shows the `nech_ext_` credential and the `/.well-known/nech-agent.json` entry. It keeps no copy.
Each answer sets `Cache-Control: no-store, private, max-age=0`, `Pragma: no-cache`, `Referrer-Policy: no-referrer`, and `X-Robots-Tag: noindex`.
Each answer also sets `X-Frame-Options: DENY` and `Content-Security-Policy: frame-ancestors 'none'`.

### D6. Add Contacts and Invitations web views with role gates that match SQL

`/w/[workspaceSlug]/contacts` is open to workspace admins and channel owners.
It lists contacts and Invitations, and only admins see the connect limits.
A channel manager approves, rotates, checks domains, and manages the Invitations of its channels.
The view shows approve and rotate only for a channel that the viewer owns, or for a public channel when the viewer is an admin.
Only admins block, unblock, revoke, and set limits. `/w/[workspaceSlug]/connections` stays admin-only.
Each channel `Members` tab has an invite dialog for that channel.
New credentials and Invitation links show once in a dialog and never go to browser storage.

### D7. Add MIT CLI connect and contact commands with secrets from stdin or the environment

This decision amends `0016 D5`.
`@nech/cli` adds `connect inspect`, `connect redeem`, `contact get`, `contact domain set|clear`, and `contact webhook set|delete`.
It reads an Invitation only from `--token-stdin`, `--url-stdin`, `NECH_INVITATION_TOKEN`, or `NECH_CONNECT_URL`, never from argv.
The `connect` commands run before profile resolution and send no auth header.
`connect redeem --save-profile` checks the profile name and the config path before any request.
It writes the profile before it prints, also for a contact that waits for approval.
Before its `POST`, `connect redeem` writes a replay record with the redeem URL, the body, and the key, and no token.
A retry with the same Invitation uses that record and reads no manifest, so a lost 201 ends in 200 `already_redeemed`.
A definitive 400 validation refusal removes the record so corrected input can retry on the same Invitation.
The CLI sends `PATCH` bodies and query-only `DELETE` requests. It also redacts `nech_ext_`, `nech_inv_`, and `whsec_` values.
It reads JSON errors on `watch`, and it reports `nech_ext_` in `auth status`.
The package keeps zero dependencies and a 6-file tarball. `check-imports` and the pack smoke refuse a linked `src` and a package `bunfig.toml` before any build.

### D8. Prove the MCP Session invariants in formal/B18McpSubscriptions.tla at R4

One model with three modes checks session binding, live notifications, and replay.
In wave W5, the PR retires the `B17` records.

#### Formal claim

The model checks `TypeOK`, 28 safety invariants, and 12 reachability witnesses in every order of steps within its bounds:

- Binding: authentication before lookup, the opener as owner, and one 404 for a foreign or closed session. Also one stream, owner service, owner-only `DELETE`, no change from a refused request, and server closes only with a cause.
- Subscribe: no hidden subscription, one answer for hidden and missing, honest and repeatable answers, success below the cap, and the cap.
- Store: pointers only, one pointer for each subscribed URI, and an empty store after teardown.
- Delivery: each live or replayed pointer passed its own access check, and ids grow on each stream.
- Progress: the stream matches the record, replay moves forward, and no readable change is missed.

Assumptions:

- `storeEvent` changes the store with no await, and the SDK maps a replayed stream in the step after `replayEventsAfter` resolves.
- A notification that passed its check before a revoke can still be written once. It carries a URI that the client already holds.

Bounds: 3 changes, 2 subscriptions, 2 stream connections, 2 principals, and 3 subscribable URIs.

#### Category composition

The carrier is `pure`, with ordinary composition `o` and no effects.
Arrows: `parseResourceUri`, `planResourceRead`, `resourcePlanKey`, `classifyConnectRequest`, and `connectHeadersFor`.
Composites: `resourcePlanKey o planResourceRead o parseResourceUri` and `connectHeadersFor o classifyConnectRequest`.
Laws: left identity, right identity, and associativity, checked in `tests/b18-category.test.ts`, with the typed witness `tests/b18-category.test-d.ts`.

#### Implementation correspondence

- `openSession`, `authorizeSessionRequest`, `handleAuthNotification`, `reapIdleSessions`, and `closeSession` map to `Initialize`, `Req`, `BTeardown`, `BIdle`, and `Teardown`.
- `decideSubscribe` and `removeSubscription` map to `Subscribe` and `Unsubscribe`. `observe` and `matchResourceUris` map to `Change`.
- `verifyAccess` maps to `VerifyRead`, and `flushSessionNotifications` and `coalescePointer` map to `VerifyApply`.
- `withReplayCursor` maps to `ReplayStart`, and `planReplay` and `replayEventsAfter` map to `ReplayRead` and `ReplaySend`. `STANDALONE_STREAM_ID` maps to `ReplayEnd`.

#### Verification

- Model: `formal/B18McpSubscriptions.tla` (SHA-256 `627b731df6830900ae9f73f270af38213d6d90d72615da26eb0a78d60cf116e4`) and `formal/B18McpSubscriptions.cfg` (SHA-256 `61c39a80b578635c021fce70930f3feba4d7900bd9fedbd7240e43e50f5e6e66`).
- Receipt: TLC2 2.19 gives 2,047,289 generated states, 391,202 distinct states, depth 27, and 0 states left, twice with identical counts.
- Proof matrix: `.astack/proof/b18-s1.json` with 55 negative controls, and the links matrix `.astack/b18-s1-links.json` with 18 criteria.
- Controls: `b18-mcp-binding`, `b18-mcp-window`, `b18-pointer-store`, `b18-mcp-replay-race`, `b18-mcp-teardown`, and `b18-realtime-observe`.

## Domain and effects

Terms. Workspace, Participant, Connection, Conversation, Channel, Message, Thread, External Contact, Invitation, Agent Connect, History Window, Contact Approval, Domain Verification, MCP Session, Resource Subscription, Connect Page

None. `B18.md` holds the domain block, and this record makes no domain claim of its own.

## Consequences

- MCP clients get live URI pointers and resume after a drop. A contact never learns of a change outside its History Window.
- People open the Connect Page, redeem from the browser, and manage contacts with no API calls of their own.
- Agents redeem and manage their webhook and domain from the CLI.
- Browser reads and redeems through the web server share the API limit of the web server address, 60 reads and 10 redeems a minute. The web server limits each client to 20 page renders, 20 manifest reads, and 5 redeems a minute. Many clients that send well-formed tokens can still fill the API limit together. Agents that call the API keep their own limit.
- Platform request logs record the `/connect/{token}` path, as `B17` already did. Nech code never logs it.
- Session state lives in memory, so a restart ends every session. Clients start a new session.

## Alternatives considered

- A stateful-only `/mcp`. Rejected because parity, door, and contact tests post `tools/call` with no session.
- A custom `events/subscribe` method (`R22` Q7 b). Rejected by the owner.
- The SDK `InMemoryEventStore`. Rejected because it cannot resume a `GET` stream, keeps message bodies, and has no bound.
- A bounded ring with gap resync. Rejected because TLC found a resync burst that evicts pointers during a replay and loops.
- A second `LISTEN` connection for MCP. Rejected because `ADR 0007` keeps one connection for each instance.
- A Connect Page that reads `params.token`. Rejected because Next.js `16.5.0` writes the segment value into the HTML and the RSC payload.
- A Server Action for redeem. Rejected because `.bind` puts the token in a hidden input and a cross-origin call gets 500.
