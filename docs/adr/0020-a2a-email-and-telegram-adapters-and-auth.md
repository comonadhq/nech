# 0020. A2A, email, and Telegram adapters reach Nech only through canonical commands with a database auth mode

Status: Accepted
Date: 2026-12-16
Supersedes: none
Amends: 0003, 0005, 0006, 0008, 0009, 0011, 0019
Amended by: 0021, 0022, 0052

## Context

`B19` closed loops and bound human Approvals. Agents and humans still reach Nech only through REST, tRPC, MCP, and two provider webhooks.
`public.connections` already allows transport `a2a`, but no route speaks A2A, and no adapter carries email or Telegram.
`nech.auth_mode` is set for each transaction, but no SQL reads it, so a human principal always has admin authority and every scope.
Owner round `R26` (Q1 to Q6 and four defaults) settled each item with option (a).

## Decisions

### D1. Add one adapter file with one writer role, seven tables, and six lock ranks

`97_adapters.sql` and its byte copy `20261218000100_b20_adapters.sql` add the role `nech_adapter_writer` and seven `FORCE RLS` tables:

- `public.adapters`, `public.adapter_bindings`, and `public.adapter_deliveries`, which Drizzle also maps.
- `private.adapter_credentials`, `private.adapter_link_codes`, `private.adapter_replays`, and `private.adapter_delivery_attempts`.

A workspace has at most one active adapter of each kind (`email`, `telegram`). `public.connections` keeps agent, service, and contact endpoints, so the 4-table pin of `nech_connection_writer` (`0008`) stays.
Totals become 58 `FORCE RLS` tables, 38 Drizzle tables, 21 roles, 16 owners, and 17 migrations. `97_` is safe to apply twice.
The lock order of `0019 D1` adds six ranks between deliveries and lock `9090`, in this order:

- `adapter_deliveries`, `adapter_link_codes`, `adapters`, and `adapter_bindings`.
- Then `delivery_attempts`, `adapter_delivery_attempts`, and `adapter_replays`.

An intake locks its adapter and binding at its end, after the command. Fan-out locks no binding, and each claim checks the binding again under lock.

### D2. Give each human principal an auth mode that SQL enforces

`HumanPrincipal` adds `authMode: "jwt" | "adapter"`. The JWT and stream ticket paths set `jwt` and keep the GUC value `supabase-jwt`.
Only adapter intake makes an `adapter` principal, with the scopes `messages:read`, `messages:send`, `approvals:read`, and `approvals:write`. It sets `nech.auth_mode = 'adapter'`.
`private.current_auth_mode()` reads the GUC. `97_` redefines four helpers:

- `is_active_principal()` passes an adapter human only while an active binding on an active adapter exists. It takes no lock, so reads work in read-only transactions.
- `has_scope()` gives an adapter human only the four scopes.
- `is_workspace_admin()` and `is_workspace_owner()` return false for an adapter human.

So `set_policy_in_tx`, `create_connection_in_tx`, the contact, invitation, and adapter admin functions, and `can_manage_channel` refuse adapter mode in the database.
`current_auth_mode()` returns `jwt` for an unset value, `supabase-jwt`, and `human-jwt`, and it denies any other value except `adapter`.
`append_message_in_tx` and `decide_approval_in_tx` accept adapter mode only for a bound, active human. `assertAuthorized` also refuses it for `workspace-admin` and `human` doors (amends `0003`).
`claim_adapter_replay_in_tx` is the last statement of each intake. It locks the adapter and the binding of that adapter `FOR SHARE`, so a revoke commits first or waits (amends `0005`).

### D3. Serve a tenant-free Agent Card and A2A JSON-RPC over Requests

`GET /.well-known/agent-card.json` returns a public card with `protocolVersion` `0.3.0`, the URL of `POST /a2a`, two skills, and a Bearer scheme. It holds no workspace, participant, or channel data.
`POST /a2a` takes JSON-RPC 2.0 with Bearer and `X-Nech-Workspace-Id`, and it reuses each verified principal under `nech_tenant` RLS and the `B19` Policies.

- `message/send` with a target creates one Request, whose id is the task id. Without a target it posts a message and returns a Message. With `taskId` it posts a correlated message.
- `tasks/get` maps the Request status to the A2A state, and `tasks/cancel` cancels only an open Request of the requester. Others get `-32002`.
- `agent/getAuthenticatedExtendedCard` adds the workspace skills. No parallel task table exists (amends `0011`).

Outbound A2A uses `public.deliveries` for connections with transport `a2a`. `load_delivery_payload_in_tx` returns `transport` and `provider`, and the sender wraps the frozen body as one data part of `message/send` (amends `0009 D1`).
Other transports keep `message.appended` and the 8-key Pointer Wake unchanged.

### D4. Accept only thread replies and Approval decisions from email and Telegram

Email intake at `POST /adapters/email/:adapterId` does these steps in order:

1. It verifies the Svix HMAC of the raw body, with a 300 s window.
2. It reads the body from `GET https://api.resend.com/emails/receiving/{id}`, because the webhook holds only metadata. It requires DMARC `pass`.
3. It matches the sender to an active email binding, and it checks the Reply Token in the `To` address.
4. It removes quoted text and runs `messages.send`, or `approvals.decide` when the first line is `APPROVE`, `DECLINE`, or `CLARIFY`.

Telegram intake at `POST /adapters/telegram/:adapterId` compares `X-Telegram-Bot-Api-Secret-Token` in constant time. Then it does one of these:

- `/start <code>` consumes a single-use 10-minute Link Code and binds the Telegram user and chat.
- An inline callback with a signed `callback_data` of at most 64 bytes runs `approvals.decide`, and the route answers it.
- A reply to a notice, or `/reply`, `/approve`, `/decline`, or `/clarify`, finds its target from the stored chat and message id.

The replay row (`svix-id` or `update_id`) commits as the last write of the transaction of the command (amends `0006`). A refused command rolls it back.
A Reply Token is `reply+<id>.<mac>`, a 49-character base32 local part. A callback is `<d>.<id>.<mac>` (45 bytes). Each MAC is HMAC-SHA256 under a key of each adapter.
Admin mutations stay in web and CLI JWT sessions.

### D5. Notify humans through leased adapter deliveries

`deliver-message` runs `expand_adapter_outbox_in_tx` before `expand_outbox_in_tx`, in its own transaction, so an expanded outbox always has its adapter rows.
It adds one row for each binding and message when all of these are true:

- The human is a member of the conversation and not the sender.
- The `B19` wake rule targets the human.
- The binding has notices on.

It skips a paused human and defers a quiet window to its end. It returns the new row ids, and it adds nothing when the outbox is no longer pending.
It writes no `public.deliveries` or `held_wakes` row.
`deliver-adapter` and `sweep-adapter-deliveries` claim with a 90 s lease and a fence token, retry 8 times with 15 s to 900 s jitter, and dead-letter after 24 h. They use the GUC `nech.adapter_delivery_id` (16 GUCs).
A sent row records the Resend email id or the Telegram chat and message id.
Egress goes to fixed origins `https://api.resend.com` and `https://api.telegram.org` through `egress.ts`. Loopback is allowed only under `NODE_ENV=test`.
`SecretCipher` seals adapter secrets with the AAD `nech/adapter-secret/v1` (amends `0008`).

### D6. Bound every adapter route and add no dependency

Intake routes cap the UTF-8 body at 65,536 bytes and send `Cache-Control: no-store`.
They give one uniform error for a missing adapter, a disabled adapter, and a bad signature.
`POST /a2a` allows 60 requests a minute for each IP, and each adapter route allows 120.
Pure modules `packages/protocols/src/{a2a,email,telegram}.ts` hold no Effect and no network, and they reuse the Svix HMAC of `webhook.ts`.
Redaction adds patterns for Telegram bot tokens and Resend keys. The probes show zero sentinel leaks for A2A, email, and Telegram. `package.json` and `NOTICE.md` keep their dependencies.

### D7. Prove adapter authentication, the lease, and the A2A map in formal/B20Adapters.tla at R4

One model with three modes checks intake, the delivery lease, and the A2A task map. In wave W5, the PR retires the `B19` records.

#### Formal claim

The model checks `TypeOK`, 34 safety invariants, and 22 reachability witnesses in every order of steps within its bounds:

- Intake: no write without a valid signature, a first replay claim, and an active binding of the event channel. A revoke between resolve and write stops the write. No admin action in adapter mode, single-use Link Codes, and callbacks that keep their signed decision.
- Lease: one row for each binding and message, only for eligible bindings and never after the outbox is done. Fenced completes, a stale complete with no effect, one provider id, bounded attempts, and final terminal states.
- Completion: a sent row holds its provider id. An accepted terminal verdict gives `dead` with reason `terminal`. An accepted retry at the last attempt gives `dead` with reason `max`. An earlier retry stays `pending` and not due. Each lease adds one attempt.
- A2A: each task is one Request, and its state is the map of the Request status. A new Request starts `requested`, and each step follows the Request lifecycle. A requester follow-up moves `needs_input` back to `accepted`. Only the requester cancels an open task, in the reply and in the state.

Assumptions:

- A claim checks the binding after its lock, so the model removes a revoked binding from claims at once.
- Each intake runs in one transaction, so the replay claim and the write are one step.

Bounds: 2 log entries, 2 event ids, 2 channels, and 3 senders. 4 bindings (eligible, notices off, paused, and a new binding), 2 workers, 4 attempts, and the 9 Request states. The modes run apart, so the model does not mix intake, lease, and A2A steps in one behavior.

#### Category composition

The carrier is `pure`, with ordinary composition `o` and no effects.
Arrows: `stripQuotedReply`, `parseEmailCommand`, `toA2aTaskState`, and `toA2aTaskStatus`.
Composites: `parseEmailCommand o stripQuotedReply` and `toA2aTaskStatus o toA2aTaskState`.
Laws: left identity, right identity, and associativity, checked in `tests/b20-category.test.ts`, with the typed witness `tests/b20-category.test-d.ts`.

#### Implementation correspondence

- `consume_adapter_link_code` maps to `Start`, `revoke_adapter_binding_in_tx` maps to `RevokeBinding` and `RevokeTarget`, and `set_adapter_in_tx` (disable) maps to `RevokeTarget`.
- The email and Telegram handlers map to `Resolve`, and the command with `claim_adapter_replay_in_tx` maps to `Write`.
- `expand_adapter_outbox_in_tx` maps to `ExpandAdapters`, and `expand_outbox_in_tx` maps to `ExpandOutbox`.
- `claim_adapter_delivery_in_tx` maps to `Claim`, the provider call to `Send`, and `complete_adapter_delivery_in_tx` to `Complete`.
- The `/a2a` handlers map to `Create`, `FollowUp`, `Get`, and `Cancel`, and the Request transitions map to `Move` and `Sweep`.

#### Verification

- Model: `formal/B20Adapters.tla` (SHA-256 `cdaffde7e251ad01dc3a6d52179627df7df00ef63dbe0481670b489641bd901b`) and `formal/B20Adapters.cfg` (SHA-256 `f6a316bbc962a3c3068aef988021a7e00ac01e0534828b352964d1ec73d2b114`).
- Receipt: TLC2 2.19 gives 510,232 generated states, 76,417 distinct states, depth 23, and 0 states left, twice with identical counts.
- Proof matrix: `.astack/proof/b20-s1.json` with 63 negative controls, and the links matrix `.astack/b20-s1-links.json` with 19 criteria.
- Controls: `b20-adapter-auth`, `b20-replay-once`, `b20-link-code`, `b20-reply-token`, `b20-adapter-lease`, `b20-adapter-fanout`, and `b20-a2a-task-map`.

## Domain and effects

Terms. Workspace, Participant, Connection, Conversation, Channel, Message, Mention, Delivery, Request, Approval, Policy, Pointer Wake, Adapter, Adapter Binding, Link Code, Adapter Delivery, Reply Token, Agent Card

None. `B20.md` holds the domain block, and this record makes no domain claim of its own.

## Consequences

- Humans answer threads and Approvals from email and Telegram, and admin work stays on the web and the CLI.
- A stolen Reply Token, callback, or Link Code cannot act after its binding is revoked, and it never reaches an admin function.
- A revoke that commits after a claim can let that one notice go out.
- A2A agents use Requests, and Request history stays the single task record.
- Doors become 135 (9 adapter doors), MCP tools stay 89, parity cases become 143, and error codes become 43.

## Alternatives considered

- Adapters as rows of `public.connections`: rejected because it breaks the 4-table pin of `0008` and mixes human and agent endpoints.
- An API-only auth mode check: rejected because one missed door would give admin authority.
- An A2A task table: rejected because it duplicates Request state and history.
- Human notices in `public.deliveries`: rejected because that changes the frozen bodies and the `held_wakes` rules.
- A full email address token: rejected because RFC 5321 limits the local part to 64 characters.
- Trust in the `from` header: rejected because email senders are easy to forge without DMARC.
- A2A `1.0` wire: rejected for now because the owner chose the `0.3` method names, and an empty `A2A-Version` means `0.3`.
