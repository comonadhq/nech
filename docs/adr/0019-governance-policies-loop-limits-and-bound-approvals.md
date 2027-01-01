# 0019. Restrictive Policies, loop limits, held wakes, and bound human Approvals start M7

Status: Accepted
Date: 2026-12-15
Supersedes: none
Amends: 0007, 0009, 0011, 0014, 0015, 0016, 0017
Amended by: 0020, 0021, 0022, 0023, 0028, 0029, 0049, 0054, 0062

## Context

`M6` closed with `B18`. Each agent connection of a channel member gets a delivery for every message, so two agents can wake each other with no limit.
`messages.causation_id` and `messages.correlation_id` exist since `ADR 0011`, but no rule reads them, and `messages.send` cannot set them.
Nech has no Policy, no hop limit, no workflow budget, and no Approval of an action.
Owner round `R25` (Q1 to Q6) settled each of these with option (a).

## Decisions

### D1. Add one governance file with one writer role, six tables, and one extended lock order

`96_governance_and_approvals.sql` and its byte copy `20261217000100_b19_governance_and_approvals.sql` add the role `nech_governance_writer` and six `FORCE RLS` tables:

- `public.policies`, `public.approvals`, and `public.approval_decisions`, which Drizzle also maps.
- `private.workflow_budgets`, `private.held_wakes`, and `private.policy_buckets`.

`public.messages` adds `hop_depth` (`0`), `workflow_key`, `approval_id`, `policy_request_id`, and kinds `approval_request` and `approval_response`.
`public.outbox_events` adds `payload_mode_override`. `public.approvals` keeps `UNIQUE (workspace_id, id)` and `(workspace_id, conversation_id, id)`.
The 18-argument message core adds `p_approval_id` and `p_policy_request_id`, and `96_` is safe to apply twice.
Totals become 51 `FORCE RLS` tables, 35 Drizzle tables, 20 roles, 15 owners, and 16 migrations.
Rollout is additive in three steps: deploy compatible readers and `NB409` mapping against `95_`, apply `96_`, then roll out `B19` writes and doors.

All paths keep the one lock order of `0015 D1` and `0017 D2`, and the order adds these ranks:

- `approvals`, lock `9194`, then `policies`, after lock `9092` and before conversations.
- `workflow_budgets`, then the burst buckets, after messages and before `outbox_events`.
- Lock `9195` of a connection, its `held_wakes` row, then its wake bucket, after `outbox_events` and before deliveries.

An expansion sorts connection ranks by `(signed advisory key, connection_id)` and deduplicates equal keys.

No path locks a row of a lower rank after a row of a higher rank. A foreign key check takes `FOR KEY SHARE`, and no path changes a key, so these checks add no wait.

### D2. Resolve each effective Policy as the meet of four layers

A Policy row holds one layer: workspace, channel, participant, or request.
Rules cover `wake_mode`, `max_hop_depth`, `max_workflow_messages`, `burst_per_minute`, `wake_rate_per_minute`, quiet windows, `paused`, `blocked_actions`, `approval_required_actions`, and `max_approval_ttl_seconds`.
Effective Policies take the meet: minimum for numbers, OR for `paused`, union for sets and quiet windows.
`wake_mode` takes the minimum in order `manual`, `mentions_and_requests`, `all_messages`.
Unset rules use layer defaults: workspace (`all_messages`, hop 3, 20 messages, 30/min, no wake cap, 7 days) and channel (`mentions_and_requests`).
Other unset rules are top elements, so lower layers only tighten.
Humans edit via `policies.set` with an expected version. Admins edit workspace and participant layers, managers edit channels, and admins or channel managers edit requests (admin only in DMs).
`policies.getEffective` needs `messages:read` and returns the effective Policy of the caller.
Policy writes take workspace lock `9194` and wait for active consumes (D6).
Admin redaction of correlated request text moves to `M8` (amends `0011 D6`).

### D3. Wake an agent only for a message that targets it, by default

`expand_outbox_in_tx` makes a delivery only when the effective `wake_mode` of the recipient allows it. This amends `0009 D1`.
`all_messages` keeps the behavior of `main`, and `manual` makes no delivery.
`mentions_and_requests` wakes the recipient when one of these is true:

- The conversation is a DM or a group DM.
- The message mentions the recipient.
- The recipient has a role in the Request, Handoff, Knowledge Request, or Approval of the message.
- The message replies to a message of the recipient, or its thread root is a message of the recipient.

The sender never wakes. Inbox items, polling, realtime frames, and MCP notifications do not change.
A Pointer Wake keeps the pointer body, and `full` connections keep the `message.appended` body (`0016 D2`, `0017 D7`).

### D4. Stop automatic chains at a hop depth, a workflow budget, and a burst cap

`messages.send` accepts an optional `causationId` and `correlationId`. This amends `0011 D3`.
The causation message must be in the same conversation, as `messages_causation_fkey` requires.
A work-start message is a message, a new Request, Handoff, or Knowledge Request, or an Approval request. A transition message is not a work-start message.
A human message has hop depth 0, and its own id is its `workflow_key`. An automatic work-start message has the depth of its cause plus 1, or 1 with no cause.
A transition keeps the cause depth. Automatic chains combine all ancestor request policies from the cause chain via meet, so child requests never widen parents.
With no cause, it takes the key that `correlationId` names, or its own id. `correlation_id` keeps its meaning as a label.
`append_message_core_with_refs_in_tx` examines each automatic message in the same transaction:

- A work-start message must stay at or below the effective `max_hop_depth`.
- One conditional upsert of the `workflow_budgets` row charges every automatic message (work-start or transition) against `max_workflow_messages`.
- A work-start message with no causation message must pass the burst bucket of the sender and the conversation.

A breach raises `SQLSTATE NB409` and rolls back. Every door maps it to 409 `POLICY_BUDGET_EXCEEDED` with the cap, the value, and the limit.

### D5. Hold a gated wake in one row and release one Pointer Wake

A pause, a quiet window, or an empty wake bucket holds an eligible wake.
`held_wakes` keeps one row for each connection and conversation, with the latest sequence, the latest message, and the count.
A new eligible message coalesces into an existing row. Each expansion and each release takes lock `9195` of the connection first, so no direct wake passes a held row.
The worker task `release-held-wakes` runs each minute. It share-locks the connection through a lock-only column `UPDATE` grant with `WITH CHECK (false)`.
Under lock both releases recheck membership, History Window, `wake_mode <> 'manual'`, and the target rule for `mentions_and_requests`, keeping unmatched rows held.
The worker also checks pause, quiet window, and wake bucket. Admin `deliveries.releaseHeld` bypasses only pause, quiet, and rate gates.
A release deletes the row and inserts one `outbox_events` row (`payload_mode_override = 'pointer'`) plus one delivery for the latest message.
`load_delivery_payload_in_tx` honors that override, so every release sends the frozen 8-key Pointer Wake while normal deliveries stay unchanged.
This amends `0009 D1`. `nech_delivery_writer` gets `INSERT` on `outbox_events` for it.
Revoked connections and contacts outside their History Window get no wake, and the worker deletes their row.

### D6. Bind each human Approval and consume it once

`approvals.request` binds `action`, RFC 8785 `parametersSha256`, optional artefact version and SHA-256, and optional Request or Handoff.
It also binds reason, consequences, required human approver, expiry (`5m` to `7d`, default `24h`, capped by Policy), and return conversation.
For contacts, creation calls `chargeContactMessage` first, checks all `S/95` visibility helpers and read scopes, and hides unauthorized targets identically to absent ones.
The artefact version must match the conversation, obey its restriction, and be clean and not revoked. Any linked object must stay open.
Only the required human decides via `approvals.decide` (`access: "human"`, outside `/mcp`). It locks the Approval then the conversation (D1 order) before reading `clock_timestamp()`.
Decisions (`approve`, `decline`, `request_clarification`) append one immutable `approval_decisions` row and one `approval_response` message.
`approvals.consume` verifies caller visibility before `403`, locks the Approval, takes lock `9194` shared, and share-locks linked objects in D1 order.
It reads `clock_timestamp()` after the last lock as the authoritative expiry check and fails closed with 409 `APPROVAL_STALE` on any of these:

- Expiry (`expires_at <= clock_timestamp()`), a status other than `approved`, or any later consume (also an identical retry).
- Different action, parameter hash, or artefact version.
- Revoked, quarantined, or changed artefact, or a terminal linked object.
- Stricter effective Policy that blocks the action or shortens lifetime.

A late consume or decision commits `expired`. Revocation, request transitions, and policy edits never write Approvals.
`approvals:read` and `approvals:write` join both scope lists (amends `0014 D6`, 238 of 256 OAuth chars).
Contacts see Approval messages, inbox rows, and wakes only when recipient-scoped anchor checks and contact plus credential scopes pass. Kinds `approval_request` and `approval_response` extend `0016 D2`.

### D7. Expire Approvals and release held wakes in worker tasks, and stream two frames

The worker tasks `sweep-expired-approvals` and `release-held-wakes` run each minute. They use the new GUCs `nech.approval_id` and `nech.held_wake_id`.
Each task has its own `WorkerPrincipal` variant, and no task reads the GUC of another task.
`GET /v1/realtime/events` adds `approval.updated` and `policy.updated` frames on the one `LISTEN` connection. This amends `0007 D1`.
Each notification holds identifiers only and stays below 300 bytes.
`approval.updated` needs `approvals:read` and passes contact anchor visibility. `policy.updated` needs `messages:read` and filters request changes by request visibility.
No new SSE endpoint. Web skips unknown frames and CLI prints JSON lines until `B21`.

### D8. Prove the budget, held-wake, and Approval rules in formal/B19GovernanceApprovals.tla at R4

One model with three modes checks loop limits, held wakes, and Approvals.
In wave W5, the PR retires the `B18` records.

#### Formal claim

The model checks `TypeOK`, 36 safety invariants, and 22 reachability witnesses in every order of steps within its bounds:

- Budget: the meet never widens, hop depth and workflow keys follow causation, and transitions charge the workflow budget. Burst rows match accepted roots, and concurrent sends never pass together.
- Held wakes: one row holds latest sequence and count, gated eligible sequences enter pending, and no wake passes a held row. Releases obey `manual` and `mentions_and_requests`, bind worker generation, and emit one unique wake.
- Approvals: requests need a clean artefact, only the required human decides before expiry, and decisions stay immutable. Terminal states stay final, and consume passes once with every retry refused.

Assumptions:

- Decision and consume read `clock_timestamp()` after their last required lock. That post-lock check is the authoritative expiry point.
- The worker deletes the held row of a revoked connection without a wake, so the model removes it at revocation.
- Lock `9195` makes the expansions and releases of one connection run one at a time, so `Post` is one step.

Bounds: 3 messages, 2 agents, 2 editable layers with 2 values for each rule, 4 sequences, 1 wake token, and 2 concurrent consumers.

#### Category composition

The carrier is `pure`, with ordinary composition `o` and no effects.
Arrows: `canonicalJson`, `sha256Hex`, `resolvePolicyLayers`, and `meetPolicies`.
Composites: `sha256Hex o canonicalJson` and `meetPolicies o resolvePolicyLayers`.
Laws: left identity, right identity, and associativity, checked in `tests/b19-category.test.ts`, with the typed witness `tests/b19-category.test-d.ts`.

#### Implementation correspondence

- `set_policy_in_tx` maps to `SetPolicy`, `SetWake`, `Tighten`, and `Toggle`.
- `append_message_in_tx` and correlated transitions with `enforce_send_policy` map to `Begin`, `Commit`, `Transit`, and `HumanPost`.
- `expand_outbox_in_tx` maps to `Post`, and `release_held_wake_in_tx` maps to `ReleaseRead` and `ReleaseCommit`.
- `release_held_wake_admin_in_tx` maps to `AdminRelease`.
- `request_approval_in_tx`, `decide_approval_in_tx`, and `cancel_approval_in_tx` map to `Request`, `Decide`, and `Cancel`.
- `consume_approval_in_tx` maps to `ConsumeRead` and `ConsumeCommit`, and `expire_approval_in_tx` maps to `Sweep`.

#### Verification

- Model: `formal/B19GovernanceApprovals.tla` (SHA-256 `fb9f495c9ea480b8f6c9db570bf07b6704ca37932c3bb587f93d548d26cda2d5`) and `formal/B19GovernanceApprovals.cfg` (SHA-256 `825e5ce683fbae7383ae8757f00173526157992c01917a1eb199cce77eae01f2`).
- Receipt: TLC2 2.19 gives 5,013,649 generated states, 695,338 distinct states, depth 18, and 0 states left, twice with identical counts.
- Proof matrix: `.astack/proof/b19-s1.json` with 83 negative controls, and the links matrix `.astack/b19-s1-links.json` with 19 criteria.
- Controls: `b19-policy-lattice`, `b19-budget-race`, `b19-wake-target`, `b19-held-wake`, `b19-approval-stale`, and `b19-approval-human`.

## Domain and effects

Terms. Workspace, Participant, Connection, Conversation, Channel, Message, Mention, Delivery, Request, Handoff, Artefact, Knowledge Request, External Contact, History Window, Pointer Wake, Approval, Policy, Wake Mode, Hop Depth, Workflow Budget, Held Wake

None. `B19.md` holds the domain block, and this record makes no domain claim of its own.

## Consequences

- Channel agents wake only on targeted messages unless a channel manager opts into `all_messages`.
- Agent loops stop at hop depth 3 or 20 automatic messages. Humans start a new workflow.
- Agents that omit `causationId` hit the burst cap of 30 messages a minute per conversation.
- Agents act externally only after one fresh, bound, single-use human Approval.
- Old channel delivery tests opt into `all_messages`. Doors become 126, MCP tools 89, parity cases 134, error codes 42.

## Alternatives considered

- `held` delivery status: rejected because admin views and parsers accept four statuses only.
- New `wake.held_released` event: rejected because receivers verify frozen 8-key Pointer Wake and `message.appended` bodies.
- Kind `message` with `approval_id`: rejected because edits and deletes reach kind `message`.
- Advisory lock over `count(*)`: rejected because a budget row upsert gives one wait and one auditable count.
- Outcome code on each caller: rejected because eight callers would need full redefinition.
- One writer role per table: rejected because each schema file since `90_` owns one role.
- Immediate release inside `set_policy_in_tx`: rejected because policy writes would lock delivery rows.
