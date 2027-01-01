# 0017. External contacts join through single-use Invitations and see only a status-gated history window

Status: Accepted
Date: 2026-12-14
Supersedes: none
Amends: 0005, 0007, 0008, 0009, 0011, 0012, 0013, 0014, 0016
Amended by: 0018, 0019, 0022, 0029, 0039, 0050, 0076, 0077

## Context

Milestone `M6` lets an HTTP-only external agent join a workspace through Agent Connect (spec Section 14, `INVITATION-REDEEM-01`, `CONTACT-SCOPE-01`).
Before `B17`, no code creates contacts or Invitations.
An `external-contact` principal reads every workspace contact and connection, and a guest member reads the full history of its channel.
Eight `SECURITY DEFINER` paths read `public.messages` directly, so a policy floor alone does not hold.
`lookup_credential` turns every inactive contact into a 401, and every signed webhook carries the full message body.
Owner round `R22` settled the `M6` split, single use, approval, domain checks, caps, rate limits, and pointer-only wakes, each with option (a).

## Decisions

### D1. Add `95_external_agent_connect.sql`, `public.invitations`, four private tables, and `nech_connect_writer`

One declarative file sorts after `94_memory.sql`, and its migration `20261216000100_b17_external_agent_connect.sql` is a byte copy.
It adds the private tables `contact_history_selections`, `message_artefact_refs`, `contact_rate_limits`, and `workspace_connect_limits`.
The role `nech_connect_writer` owns the Invitation, contact, domain, limit, and rate functions. It reads no message body and no connection secret.
`nech_connection_writer` keeps its four tables (this amends `0009 D1`), and contact checks reach it only through functions that it executes.
Each function that `95_` recreates keeps its exact `main` owner and grants.
The totals become 45 `FORCE RLS` tables, 32 Drizzle tables, 19 roles, and 15 migrations.

### D2. Gate every contact path on `contacts.status = 'active'` and keep revoke terminal

`contacts.status` is `pending_approval`, `active`, `blocked`, or `revoked`. A trigger allows only the 8 moves of the `B17` transition table.
Revoke is terminal and also revokes the credentials, the contact webhook, and the membership.
Every function that tested `ct.revoked_at is null` now also tests `ct.status = 'active'`. Only `lookup_credential` returns the status instead, for the 403 answer.

Roles:

- A human who manages the bound channel (`private.can_manage_channel`) creates, lists, and revokes its Invitations, approves its contacts, and rotates their credentials.
- A workspace owner or admin blocks, unblocks, and revokes contacts, and sets the connect limits.

Authentication of a `nech_ext_` credential:

- An unknown, revoked, expired, or wrong-workspace credential gets 401 before any workspace data.
- Only a valid credential of the right workspace gets 403 `CONTACT_PENDING_APPROVAL` or `CONTACT_BLOCKED`.
- Machine credentials keep their current answers.
- `ExternalContactPrincipal` carries `credentialExpiresAt`, and `participants.me` reports it (this amends `0016 D1`).

All `B17` paths lock in one order: Invitation, lock `9170`, credentials, contact, webhook connection, participants, lock `9092`, conversation, members, messages.
This extends `0005 D1`. No `B17` path locks a `channels` row.

### D3. Serve a read-only manifest and redeem each Invitation once on `POST`

`GET /connect/:token` and `GET /v1/connect/:token/manifest` never change the Invitation and never echo the token.
Every answer sets `Cache-Control: no-store`, `Pragma: no-cache`, `Referrer-Policy: no-referrer`, and `X-Robots-Tag: noindex`.
Every unusable token gets the same 404 `INVITE_UNAVAILABLE`. Per-IP limits allow 60 reads and 10 redemptions each minute, and bodies over 16 KiB get 413.
The web server signs the address of each client with `NECH_INTERNAL_CLIENT_IP_SECRET`, and the API counts this address. A call with no valid signature counts for the address that sends it.

`POST /v1/connect/:token/redeem` runs `private.redeem_invitation_in_tx` in one transaction:

- It locks the Invitation row, sets the workspace context, and takes lock `9170`.
- It then reads the row and the clock once. Replay, revoke, and expiry are decided at that instant.
- A retry with the same key and body gets `already_redeemed` with the contact status only, also after expiry.
- A revoked or expired Invitation, a stored issuer that lost its role, or an archived channel gets `unavailable`, also when the workspace is full.
- A full workspace gets `quota_exceeded` for a usable Invitation, and the Invitation stays live.
- Every check runs before the first write, so a failure or a cancel leaves no row.

Only a rotation or a fresh Invitation recovers a lost response. SQL stores only SHA-256 hashes of Invitation and contact tokens. A taken handle falls back to the next free handle under lock `9092`.

### D4. Keep one thread-level history window on each guest membership

`conversation_members.history_mode` (`none`, `selected`, or `authorised`) and `history_floor_sequence` hold the window, and `private.contact_history_selections` holds the selected roots.
A message is visible if its thread root sequence is above the floor or the inviter selected its root.
Activation sets the floor under the conversation row lock, and the window never changes after that.

A `SECURITY INVOKER` insert trigger reads `current_user`. Only activation (`nech_connect_writer`) and `postgres` fixtures keep an explicit window.
Every other guest row gets `none` and the head, read under the conversation lock, so a second-channel join serializes with posts.

`private.is_message_visible_to_principal` is the canonical helper for policies, sender profiles, and every probe.
Requests, artefacts, handoffs, and Knowledge Requests follow the window of their anchor message (this amends `0011 D6`, `0012 D1`, `0013 D2`, and `0014 D5`).
`ADR 0076 D1` amends this decision. A version of an AI also needs a Message, an answer, a Handoff or a Request that the contact reads.
The message insert records each attached artefact in `private.message_artefact_refs`, and a soft delete removes the rows.
Exports give a hidden item `access_lost` and keep `revoked`, `deleted`, and `quarantined` apart.
A contact with `knowledge:read` or `knowledge:write` takes part in Knowledge Requests of its conversation. Its answers cite only visible artefacts of the request conversation.
Response sources and Memory Records stay closed to contacts.

Realtime checks the object ids of fresh and queued frames in the same SQL call as its status check (this amends `0007 D1`). It fires on status changes and clamps streams to the credential expiry.
Each Invitation binds one public or private channel, and a two-member private channel serves the DM case (`B17 D10`).

### D5. Check a declared domain through a fenced fetch of `/.well-known/nech-agent.json`

`DomainVerificationPort` fetches `https://<domain>/.well-known/nech-agent.json` with `GET` through `deliverToStoredDestination` (this amends `0008 D3`).
The fetch uses port 443, one pinned IP, no redirect, a 16 KiB cap, and JSON only.
Only an entry with an equal `contactId`, `challenge`, and `domain` verifies.

Begin and complete run in two transactions:

- Begin gives `busy` while a pending attempt is younger than 30 s. Otherwise it gives `throttled` when the last begin is younger than 10 s.
- Else begin increments `domain_attempt`, sets `pending`, and clears `domain_verified_at`.
- Complete writes only if `domain_epoch`, `domain_attempt`, and `pending` all still match. A current match then verifies, and a current mismatch fails.
- A domain change mints a new challenge, increments the epoch, and resets the state to `unverified`.

### D6. Cap contacts and Invitations under one lock and limit each contact with SQL GCRA

A workspace holds at most 25 contacts that are not revoked and 50 live Invitations.
An admin can lower each cap through `connectLimits.set`, and only an operator raises the ceiling.
A lower cap revokes nothing. Every later create or redeem gets `QUOTA_EXCEEDED` until the count is below the cap, under the advisory lock `9170`.

Each contact has GCRA buckets of 60 requests and 30 messages a minute in `private.contact_rate_limits`:

- The API passes its injected clock, so tests need no sleep.
- Each charge commits in its own transaction before the command, so a failed command keeps its charge.
- The message bucket covers the 8 posting commands that a contact can call. A contact call to the human-only `requests.adminCancel` spends one request charge and gets 403, or 429.
- A denial keeps the old state and gets 429 `RATE_LIMITED` with `Retry-After` on REST, tRPC, and MCP.

### D7. Send contact webhooks pointer wakes only and keep full webhook bytes frozen

`connections.contact_id` marks the one optional webhook of a contact, and `connections.delivery_payload_mode` is `full` or `pointer`.
A check constraint keeps each contact webhook at `pointer`. Internal connections default to `full` (this amends `0008 D2`).
An admin update of a contact webhook destination gets `CONFLICT`, and an admin create with no URL gets `INVALID_INPUT`. Only revoke removes that webhook.

The five delivery RPCs target a contact only while it is active, holds `messages:read`, has a live credential, and sees the message (this amends `0009 D1`).
Claim and load are the last authorization check. An inactive target ends in `TARGET_REVOKED` with no send. A pointer that a load returned before a block or revoke can still finish its send.
For `pointer`, the delivery writer resolves the delivery and its outbox event. It passes only those keys to a `nech_connect_writer` helper that cannot read `messages.blocks`.
`PointerWakeWebhookSchema` has exactly 8 keys, and both payload modes keep the same destination and signature metadata (this amends `0009 D2`).
`DeliveryMessageSchema` and the `full` bytes stay unchanged (`0016 D2`).

### D8. Prove the External Contact invariants in `formal/B17ExternalConnect.tla` at `R4`

One model with five modes checks redemption, lifecycle, window, wakes, and domain verification.
In wave W5, the PR retires the `B16` records.

#### Formal claim

The model checks `TypeOK`, 28 safety invariants, and 13 reachability witnesses in every order of steps within its bounds:

- Redemption: one contact and one token for each Invitation, the cap, and no redeem after revoke or expiry.
- Redemption replies: status only to the key holder, the status for every matching replay, `unavailable` before `quota`, and the quota answer.
- Lifecycle: no access while inactive, terminal revoke, no credential or membership after revoke, no membership while pending, and the transition table.
- Window: no hidden observation, no probe oracle, and an inbox that is exact for the window.
- Wakes: pointer only for contacts, load only while active with a live credential, and internal modes unchanged.
- Domains: ownership, publication, a verified result for a current match, and no change from a stale or superseded completion.

Assumptions:

- SQL row locks and advisory locks serialize as the model shows.
- Only the owner of a domain publishes its file.
- A send after a load can run after a block or revoke, but it carries a pointer only.

Bounds: 2 redeemers, 2 Invitations, a cap of 1 or 2, 3 messages, and 2 each of tokens, contacts, domains, epochs, and attempts.

#### Category composition

The carrier is `pure`, with ordinary composition `o` and no effects.
Arrows: `toPointerDeliveryRecord`, `toPointerWakeWebhookPayload`, `encodePointerBody`, `parseWellKnownFetch`, `matchWellKnown`, `decideContactTransition`, and `gcraDecide`.
Composites: `encodePointerBody o toPointerWakeWebhookPayload o toPointerDeliveryRecord` and `matchWellKnown o parseWellKnownFetch`.
Laws: left identity, right identity, and associativity, checked in `tests/b17-category.test.ts`, with the typed witness `tests/b17-category.test-d.ts`.
The SQL functions and the `DomainVerificationPort` fetch stay outside the category.

#### Implementation correspondence

- `redeem_invitation_in_tx` maps to `LockRow`, `LockWs`, `ReadInv`, and `WriteInv`, and `revoke_invitation_in_tx` to `RevokeInv`.
- The lifecycle functions map to `Activate`, `Approve`, `Block`, `Unblock`, `Revoke`, and `Rotate`.
- The window policy, the definer readers, `filterVisibleIdsInTx`, the export loader, and the inbox policy map to the seven `Read` actions.
- The status gates map to `LRead`, `LWrite`, `LFrame`, and `LExport`.
- The delivery functions and `buildPointerWakeWebhookBody` map to `WExpand`, `WClaim`, and `WSend`.
- The domain functions map to `DSetDomain`, `DBegin`, and `DComplete`.

#### Verification

- Model: `formal/B17ExternalConnect.tla` (SHA-256 `032521783325ce4f2a541e3e0198e560d704fa8afdd04780d946fa66d9c26650`) and `formal/B17ExternalConnect.cfg` (SHA-256 `cbe1a63005a4392ad5c0d4b615df51fb1b24eea87d63651be82c4ab295ac0028`).
- Receipt: TLC2 2.19 gives 1,044,236 generated states, 199,374 distinct states, depth 23, and 0 states left, twice with identical counts.
- Proof matrix: `.astack/proof/b17-s1.json` with 60 negative controls, and the links matrix `.astack/b17-s1-links.json` with 21 criteria.
- Controls: `b17-redeem-atomic`, `b17-lifecycle-sql`, `b17-window-messages`, `b17-pointer-golden`, `b17-domain-fence`, and `b17-domain-live-loopback`.

## Domain and effects

Terms. Workspace, Participant, Connection, Conversation, Channel, Message, Message Revision, Delivery, Request, Knowledge Request, Memory Record, Handoff, Artefact, External Contact, Invitation, Agent Connect, History Window, Contact Approval, Pointer Wake, Domain Verification

None. `B17.md` holds the domain block, and this record makes no domain claim of its own.

## Consequences

- External agents join with HTTP alone. They wait for approval by default, and they see only the threads that their grant allows.
- Block, revoke, and expiry stop every later read, write, frame, export, claim, load, redrive, and fetch.
- Rollout deploys the realtime reader for `s` first, then the migration, then the worker, then the API. A rollback keeps the `B17` readers while any `B17` contact or `pointer` row exists.
- The `95_` file redefines 38 functions in full, as `93_` and `94_` did.
- A contact can count hidden messages through `last_sequence`. A visible row can hold the id of a hidden object, and every probe of that id gets the unknown-id answer.
- `B18` adds live MCP subscriptions, the web pages, CLI commands, and `M6` acceptance on these rules.
- `M8` changes only the ceilings in `private.workspace_connect_limits`.

## Alternatives considered

- Timestamps with no status column. Rejected because every gate must repeat a three-term predicate.
- A floor on each message instead of each thread. Rejected because a contact can then see replies whose root it cannot open.
- Filters in TypeScript only. Rejected because MCP, REST, tRPC, search, and SSE then each need the filter.
- A definer window trigger. Rejected because a definer sees its owner as `current_user`.
- A cached encrypted token for lost responses, or DNS TXT or manual domain proofs (R22 Q2 b, Q4 b and c). Rejected by the owner.
- In-memory rate limits. Rejected because each Fly.io instance then allows the full limit.
- A separate webhook pipeline for contacts. Rejected because it duplicates leases, signatures, dead letters, and redrive.
