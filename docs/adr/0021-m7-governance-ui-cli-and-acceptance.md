# 0021. Governance web views, MIT CLI governance and adapter commands, and acceptance close M7

Status: Accepted
Date: 2026-12-16
Supersedes: none
Amends: 0004, 0007, 0010, 0016, 0018, 0019, 0020
Amended by: 0037, 0054

## Context

`B19` added Policies, Held Wakes, bound Approvals, and two SSE frames. `B20` added A2A, email, and Telegram adapters with nine adapter doors.
No web view or CLI command uses these 21 doors. The web parses `approval_request` and `approval_response` as `unknown` and skips both governance frames.

`private.adapter_credentials` is closed to `nech_tenant`, so no tenant read can show a secret. `public.adapter_bindings` already gives its rows to the bound human and to admins.
Owner round `R27` (Q1 and Q3 to Q6, plus four defaults) settled each item with option (a).

## Decisions

### D1. Add one human adapter read door and binding fields with zero SQL migrations

`adapters.listAvailable` (`GET /v1/me/adapters`, `access: "human"`, no MCP tool) returns the active adapters of the workspace as `{ adapterId, kind, displayName, emailReplyDomain, telegramBotUsername }`.
`assertAuthorized` refuses it in adapter mode, as for every `human` door (`0020 D2`).
`adapters.listBindings` and `adapters.listMine` add `emailAddress`, `telegramUserId`, `verifiedAt`, and `revokedAt`. These columns already pass the `adapter_bindings_select_member` policy.

`adapters.list` keeps its read of `public.adapters`. No door reads `private.adapter_credentials` or `private.lookup_adapter_intake`.
So `/adapters` shows a set or rotate form for each credential purpose and shows the result of each write once. It never shows a stored secret.

`packages/supabase/` stays unchanged: 58 `FORCE RLS` tables, 38 Drizzle tables, 21 roles, 16 owners, and 17 migrations (amends `0020 D1`).
Doors become 136, MCP tools stay 89, and parity cases become 144.

### D2. Flag secret responses on human doors and test the CLI against the served document

`buildOpenApiDocument` emits `"x-nech-secret-response": true` for a `human` door with `meta.secretResponse === true`, as it does for `workspace-admin` and `contact` doors. `adapters.createLinkCode` is the first such door.

The path parameter rewrite of `createApiApp` moves into one exported function, `withPathParameters`. The app and `cli-openapi-conformance.test.ts` both use it.
It removes only the parameters and body keys of the names that it moves, and it keeps each other parameter with its `required` flag.
The served document changes from `main` only by the new door and this one flag.
The conformance test reads `in: "path"`, `in: "query"`, and `requestBody` fields.

### D3. Give MIT `@nech/cli` all 21 M7 doors with no new dependency

The MIT package `@nech/cli` keeps its license and its 6-file tarball, and it has no dependency. It passes `tooling/check-imports.ts` and `tests/licenses.test.ts` on Node 22.22 and Bun (amends `0016 D5`).

- Tokens. `nech auth login --token-stdin` and the config accept a 3-segment human JWT (strict base64url, at most 8,192 bytes) next to `nech_pat_`, `nech_mcp_`, and `nech_ext_` tokens.
- Watch. With a JWT, `nech watch` sends `POST /v1/realtime/tickets` with Bearer and `x-nech-workspace-id`. Then it opens `GET /v1/realtime/events` with the ticket as Bearer, as the web does (amends `0007 D1`).
- Reconnect. `nech watch` gets a new ticket for each connection, and the stream URL holds only `conversationId`, because the API refuses other query parameters.
- Paths. Each `{param}` segment of `operations.ts` gets its value from one field. `http.ts` refuses an empty value, `.`, and `..`.
- Encoding. `http.ts` encodes each path value with `encodeURIComponent` and removes that field from the body and the query.
- Objects. `--parameters-json`, `--rules-json`, and `--settings-json` read one JSON object from a file for `approvals request`, `approvals consume`, `policies set`, and `adapters set`.
- Commands. `approvals request|get|list|consume|cancel|decide`, `policies list|set|effective`, `deliveries held|release-held`, and `adapters list|available|set|set-credential|bindings|revoke-binding|mine|bind-email|link-code|revoke-mine`.
- Replay. `request`, `consume`, and `decide` write replay files under their idempotency key. `cancel` and every other write send once and never retry.
- Secrets. `adapters set-credential` reads its secret only from `--secret-stdin` or `NECH_ADAPTER_SECRET`, never from argv (amends `0018 D7`). `adapters link-code` prints `{ code, expiresAt }` exactly once for each receipt, in text or JSON, also as the first command of a process. It writes the code to no file.
- Redaction. Diagnostics and JSON errors also hide JWTs, Resend keys, Telegram bot tokens, and each Link Code that the process saw.

### D4. Add three workspace routes, a Held wakes tab, and Policy links

`/w/[workspaceSlug]/approvals`, `/w/[workspaceSlug]/governance`, and `/w/[workspaceSlug]/adapters` are new routes. `/connections` adds `tab=held` next to `connections` and `deliveries` (amends `0010 D1`).
Channel headers link to `/governance?scope=channel&conversationId=...`. The Request detail panel links to `/governance?scope=request&requestId=...`.

`return-url.ts`, the sidebar, and `Mod+K` list each new route and query parameter. Every control uses the UI SDK primitives of `0004 D1`, so the gate in `tooling/ui-sdk.ts` reports no bare control.
The web adds 17 BFF routes on the same origin for these doors. The two secret routes add `Referrer-Policy: no-referrer` and `Cache-Control: no-store`.

### D5. Render Approval Cards in feeds and add an Approvals queue

`workspace-shell-model.ts` parses `approval_request` and `approval_response` and hydrates each one through `correlationId`, which holds `approval_id` (amends `0016 D2`).
An Approval Card shows the action, the hash of the parameters, and the linked artefact, Request, or Handoff. It also shows the consequences, the reason, the expiry time, and a status badge.
Only the `requiredApproverParticipantId` sees `Approve`, `Decline`, and `Request clarification` with an optional note. `Request clarification` shows only while `pending`, as `nextApprovalState` allows.

`/approvals` has the client tabs `Awaiting my decision`, `Requested by me`, and `All visible`, server `status` and `conversationId` filters, a detail drawer, and `Cancel` for the requester. It has no form that creates an Approval.
A decision keeps one idempotency key for each payload in a ledger for that card. An ambiguous result (network, 408, 429, 5xx) keeps the key, and a changed payload uses its own key.

A 409 `APPROVAL_STALE` shows a stale banner and reloads the card. A live `approval.updated` frame refreshes the card and the queue, and an older response never replaces a newer one.
Successful and failed reads share one load sequence. A newer 403 or 404 read replaces the card or the drawer with an unavailable notice and removes its controls. A late response of an older read never restores them.

### D6. Edit all four Policy scopes with role gates, UTC quiet windows, and conflict reloads

`/governance` edits the `workspace`, `channel`, `participant`, and `request` scopes with the role gates of `0019 D2`. Every member sees the Effective Policy from `policies.getEffective`.
The editor shows each quiet window in UTC as `HH:MM`, and it converts that text to and from 0 to 1439 minutes. Equal start and end values show a field error and send nothing. A window can cross midnight: `22:00` to `06:00` UTC saves as 1320 and 360.

The editor uses the target in the address. A Channel or Participant needs an explicit selection. Both the picker and the heading show each Participant’s handle. Only the Request scope reads a Request ID. Changing that ID hides the previous editor until the person loads the new Request.

Each save sends all the rules for one target with the version the person edited. A successful save supplies both the rules and the version for the next edit, even before the page refreshes. A live refresh preserves an open draft and its base version.

On a 409 `CONFLICT`, the page compares the original rules, the draft and the saved version it shows. Rules that the person left alone follow that saved version, including removals. A change that both people made identically needs no choice. The two ends of a quiet window count as one rule.

When the changes agree or concern different rules, **Reload** adds the person’s changes to the displayed version. Otherwise, the page shows both values for each disagreement in a fixed list. The person chooses **Keep** for the saved value or **Use** for their own. Each row stays in place. **Apply choices** requires an answer for every row. Both paths update only the draft. **Save** is a separate action. A later write leaves the displayed choices intact and causes a fresh comparison on the next save. `formal/RuleMerge.tla` models these decisions.

An unavailable target leaves the tabs usable. If access ends during an edit, the form keeps the draft, explains who can edit and offers **Discard**. A refused save disables editing until the page reads the rights again. A failed read offers **Try again** and preserves the draft. Retrying the read after a conflict sends no write.

`realtime-client.ts` parses `approval.updated` and `policy.updated`, and `realtime-refresh.ts` maps them to the `approvals`, `governance`, and `effective-policy` intents. This ends the skip rule of `0019 D7`.

### D7. Prove the surface rules in formal/B21GovernanceSurface.tla at R4 and exit M7

Each 250 ms, the E2E runner in `tooling/run-web-e2e.ts` runs these worker steps:

- The `sweep-expired-approvals` sweep.
- The `release-held-wakes` sweep.
- The expansion of the outbox for each released wake.

Four Playwright specs test `/approvals`, Approval Cards in feeds, both live frames, `/governance`, the Held wakes tab, and `/adapters`. Each page has zero `@axe-core/playwright` violations for WCAG 2 A and AA.
`b21-cli-acceptance.test.ts` runs `runCli` against an in-process `createApiApp` on RLS PostgreSQL. `b21-m7-exit-acceptance.test.ts` runs the `M7` exit flows.
In wave W5, the PR retires the `B20` records and marks `M7` exited.

#### Formal claim

TLC examines `TypeOK`, 40 safety invariants, and 21 reachability witnesses in every order of steps within the bounds:

- Approvals: only the required approver decides, and only from `pending` or `clarification_requested`. One payload keeps one key, success means the server holds the decision, and a retry of an applied key never shows stale.
- Approval reads: the cards and the queue show only server versions, and an older response never replaces a newer one. After a newer failed read, the card shows no controls, sends no decision, and a late older response never restores it.
- Approval ends: a terminal Approval stays final, and only the requester cancels, once.
- Policies: only an editor drafts or saves, each save is on the current version, and no saved quiet window is empty. A conflict or a live refresh keeps the base version, rules, and quiet window of the draft. A reload rebases on the banner version, and each stale save shows the newer version.
- CLI: a JWT stream uses a new Stream Ticket for each connection, and each ticket opens one stream only. A PAT uses no ticket.
- CLI secrets: the CLI sends no secret from argv, and no file or diagnostic holds a secret or a Link Code. Each Link Code receipt prints exactly one output in the selected format. Each sent path segment is safe.
- Lists: a list shows only its latest response for the current filter, and a released Held Wake never shows again.

Assumptions:

- The server tests the approver, the version, and the ticket in one transaction, so the model joins each test and its write in one step.
- A copied ticket, for example from a log or a proxy, can try one replay. The model shows this as `Leak`.

Bounds: 2 viewers, 3 decisions, 3 keys, and 3 Approval and Policy versions. 3 roles, 4 scopes, 2 targets, 3 tickets, 4 path values, 2 filters, 2 Held Wakes, and 3 list generations. 2 rule values, 4 quiet window values, and 2 output formats. The five modes run apart.

#### Category composition

The carrier is `pure`, with ordinary composition `o` and no effects.
Arrows: `minutesToClock`, `clockToMinutes`, `toApprovalCard`, and `approvalControls`.
Composites: `clockToMinutes o minutesToClock` and `approvalControls o toApprovalCard`.
Laws: left identity, right identity, and associativity, in `tests/b21-category.test.ts`, with the typed witness `tests/b21-category.test-d.ts`.

#### Implementation correspondence

- `ApprovalCard`, `resolveDecisionKey`, and `decideApproval` map to `Pick` and `Submit`. The CLI decide command maps to `CliDecide`.
- `cancelApproval` maps to `Cancel`, `sweep-expired-approvals` maps to `Sweep`, and `applyApprovalSnapshot` maps to `Refetch` and `Arrive`, and `applyApprovalReadFailure` maps to `FailArrive`.
- The `governance-model.ts` draft functions map to `Author`, `Edit`, `EditRules`, `Save`, `Refresh`, `Reload`, and `Discard`. The CLI policy command maps to `CliSet`.
- `watchEvents` maps to `Mint` and `Open`, and the single-use ticket test of the API maps to `Leak`.
- `readAdapterSecret`, `diagnostic`, the link-code printer, and `writeReplayFile` map to `SetCredential`, `Fail`, `LinkCode`, and `Persist`. `interpolatePath` maps to `Path`.
- `applyHeldWakesPage`, `appendHeldWakesPage`, and `releaseHeldWake` map to the list actions.

#### Verification

- Model: `formal/B21GovernanceSurface.tla` (SHA-256 `d2e9270893d1a987cf1dd9d63e3de94c42320fcf2df3be285f0dcd0fa6eb9754`) and `formal/B21GovernanceSurface.cfg` (SHA-256 `245add9a4862855cddf1ce481cb09ed116ccfe6fa84077442478cb5f54fcc747`).
- Receipt: TLC2 2.19 gives 1,339,300 generated states, 233,907 distinct states, depth 18, and 0 states left, twice with identical counts.
- Proof matrix: `.astack/proof/b21-s1.json` with 70 negative controls, and the links matrix `.astack/b21-s1-links.json` with 22 criteria.
- Controls: `b21-web-decision-key`, `b21-web-policy-model`, `b21-cli-secret-input`, and `b21-web-bff-governance`.

## Domain and effects

Terms. Workspace, Participant, Conversation, Channel, Message, Delivery, Request, Approval, Policy, Wake Mode, Held Wake, Adapter, Adapter Binding, Link Code, Approval Card, Effective Policy, Stream Ticket

None. `B21.md` holds the domain block, and this record makes no domain claim of its own.

## Consequences

- Humans decide, cancel, and track Approvals, edit Policies, release Held Wakes, and bind adapters from the web and the CLI.
- No page, BFF response, header, or CLI file holds an adapter secret or a Link Code after its single display.
- An admin cannot read a stored adapter credential. A wrong value needs a new set, because no door shows it.
- `M7` exits with the `B19`, `B20`, and `B21` proofs. Production work moves to `M8`.

## Alternatives considered

- A SQL view or function that shows credential metadata: rejected because the owner chose no SQL migration, and the forms show each result.
- An Approval creation form for humans: rejected because agents request Approvals and humans decide them.
- One shared write key for each form: rejected because a return to an earlier payload needs its first key. Without it, an applied decision shows stale.
- A JWT on the stream request: rejected because the API refuses JWTs on SSE streams, and a ticket is single-use and short-lived.
- A `?ticket=` query on the stream URL: rejected because the API refuses that query, and URLs reach logs.
- Local time for quiet windows: rejected because the stored minutes are UTC. A converted value can move when the clocks change in summer or winter.
