# 0016. Thread-first M5 web UI, SQL-pinned mention preview, and MIT `@nech/cli` close M5

Status: Accepted
Date: 2026-12-14
Supersedes: none
Amends: 0001, 0004, 0013, 0014, 0015
Amended by: 0017, 0018, 0019, 0021, 0022, 0023, 0026, 0027

## Context

Blocks `B14` and `B15` added participant profiles, SQL mention parsing, open-pool claims, and `Knowledge Requests` (`ADR 0014`).
They also added versioned `Memory Records`, `MEMORY-CONFLICT-01`, weighted FTS, handoff memories, `InternalAiPort`, and all 14 `PARTICIPANT_SCOPES` (`ADR 0015`).
All 40 `FORCE RLS` tables, 31 Drizzle tables, 18 restricted roles, 14 migrations, and 97 projected doors run on `main`.
Milestone `M5` still needs the thread-first web UI, a `Cmd+K` switcher, an `Agents` directory, and interactive pool-claim controls.
It also needs `Knowledge Request` and `Memory Record` views, handoff memory pins, a SQL-pinned mention scanner (`ADR 0014 D2`), and MIT `@nech/cli` (`ADR 0001 D1`).

Five facts of the repository shape `B16`.
First, `workspaces.shell` omits participant handles and reply previews, and no door returns pages of older channel roots.
Second, the signed webhook reuses `ConversationMessageSchema`, and its SQL payload has no sender handle. So a new required field of a message changes signed bytes or breaks the webhook.
Third, message read doors run each statement at `READ COMMITTED`, so reply counts, previews, text, and mentions can come from different states.

Fourth, `apps/app` cannot import `@nech/domain`, and `private.extract_inline_mention_tokens` returns rows with no source offsets.
Fifth, `packages/contracts` uses the root `AGPL-3.0` license, and workspace tools do not scan the two-level `packages/sdk/*` directories yet.
The web also duplicates headers, realtime hooks, formatters, helpers, and E2E fixtures across the channel view and three workflow views.

## Decisions

### D1. Add a scope-free self access kind for participants.me and keep zero SQL migrations

`apps/api/src/router.ts` adds `SelfProcedureMeta` (`access: "self"`) to `ProcedureMeta`.
`assertAuthorized`, `isProcedureMeta`, `apps/api/src/mcp.ts`, and `apps/api/src/openapi.ts` handle `self` explicitly.
Only `assertAuthorized` and `openapi.ts` end with a `never` check. So a door test asserts that `participants.me` appears on REST, tRPC, and MCP.

`participants.me` (`GET /v1/participants/me`, MCP `whoami`) needs only an active authenticated principal of the workspace.
It returns `{ workspaceId, participant, principalKind, scopes, credentialExpiresAt }`.
`credentialExpiresAt` is the machine credential expiry, the human JWT expiry, or `null` for an external contact.

With an OAuth token, an MCP client reaches `whoami` only on `/mcp`. There the workspace header is optional, and it must match when present.
`listProjectedDoors` rejects a duplicate name of an MCP tool across `participant` and `self` doors together.
MCP dispatch keeps every door, so a call without its scope still gets `FORBIDDEN`.
OpenAPI documents 200, 400, 401, 403, 429, and 503 for the `self` operation.

A revoked human gets 403, an unknown, expired, or revoked credential gets 401, and a header with the wrong workspace gets 403.
`B16` changes no file under `packages/supabase/**`.
So the totals stay at 40 `FORCE RLS` tables, 31 Drizzle tables, 18 roles, and 14 migrations.

### D2. Add messages.list, hydrated message fields, a frozen delivery shape, and one read snapshot

`packages/domain/src/messaging.ts` keeps one field list for the stored core of a message.
`DeliveryMessageSchema` equals the message shape of today field for field.
The signed webhook for `message.appended` keeps `DeliveryMessageSchema`, so its bytes and its SQL stay unchanged.
The hydrated `ConversationMessageSchema` adds `senderHandle` and `latestReply` to the core.
`latestReply` is the live reply with the highest sequence, with a snippet of at most 160 code points.
For a root, `latestReply` is `null` if and only if `replyCount` is 0.

The shell, `messages.list`, `messages.listThread`, `inbox.poll`, and `messages.search` read through a new `UnitOfWork.readSnapshot`.
That method opens one `REPEATABLE READ READ ONLY` transaction, as `searchMemories` does.
So the counts, previews, text, and mentions of one response describe one database state.
`messages.list` (`GET /v1/messages`, MCP `messages_list`, `messages:read`) pages the channel feed by `beforeSequence` with the shell predicate.

`workspaces.shell` adds `handle` to every participant projection and adds `nextBeforeSequence`.
It adds `description`, `capabilities`, `knowledgeDomains`, and `profileRevision` on `viewer` only.
So a `messages:read` token cannot bypass the `knowledge:read` rule of discovery.
The totals become 99 projected doors (78 `participant`, 1 `self`, 18 `workspace-admin`, 2 `human`), 79 MCP tools, and 96 parity cases.

### D3. Pin a pure contracts mention scanner to SQL and link only through stored mentions

This decision amends `ADR 0014 D2`.
`packages/contracts/src/mentions.ts` exports the pure scanner `scanInlineMentions` and the helper `inlineMentionTokens`.
Both `apps/app` and `packages/db/tests` import them under `tooling/check-imports.ts`.
The scanner matches `private.extract_inline_mention_tokens`, and `93_knowledge.sql` stays byte-identical.

The scanner follows three SQL rules exactly.

- It counts the code point budget on the raw text before CRLF normalization.
- Its URL classes use the 29 space code points that the Nech database reports for `\s`, with the `i` flag and without the `u` flag.
- It keeps `]` when it removes a link destination.

SQL replaces each removed span with one space. The scanner replaces it with spaces of equal length, which gives the same matches and keeps offsets.
It maps each offset back to the raw UTF-16 text through prefixes, tabs, and line breaks.

A vector file with at least 80 cases and a live SQL differential on 2,000 seeded strings pin the scanner.

`apps/app/src/lib/mention-render.ts` links a handle span only to a stored mention whose current handle equals the span.
It links an id span only when that participant is in the stored mentions of the message and has a visible handle.
An id span of a hidden former member shows the plain label `@Former Member` and no link.
It never reads the workspace directory or a cache, so a link never targets a participant outside the stored mentions.
The table `message_mentions` keeps the ids of participants, not the handles that the author typed.
So when two stored participants swap handles, a typed handle links to its current holder, as `ADR 0014 D2` allows.

### D4. Consolidate workspace chrome and realtime into one persistent layout and deliver M5 web views

This decision amends `ADR 0004 D1`, `ADR 0013 D5`, `ADR 0014 D4`, and `ADR 0015`.
`packages/ui` wraps five installed `@ui-sdk/react` (`0.1.0-beta.23`) modules: `command`, `shortcuts`, `trigger-menu`, `alert-dialog`, and `combobox`.
The wrappers add zero bare controls, zero `asChild` props, and zero banned ARIA roles.

A persistent `apps/app/src/app/w/[workspaceSlug]/layout.tsx` renders `WorkspaceChrome`.
The layout and every child page share one cached `loadWorkspaceChrome` lookup through React `cache()`.
The layout always renders a provider, and its value is `ready` or `unavailable`.
Next.js keeps a shared layout across client navigation, so a consumer under an `unavailable` value shows a reload banner and never crashes.

A channel page selects its conversation by `channelSlug`, and a DM page selects it by `conversationId`.
Both pages pass `allowFallback: false` and keep the check of the conversation kind.
So an unknown or wrong-kind route gives 404, and a DM never opens the default channel.
`WorkspaceChrome` owns the sidebar, the only realtime stream of the tab, and the pure `planRefresh` dispatch.
`planRefresh` covers requests, artefacts, handoffs, Knowledge Requests, Memory Records, and their detail panes.

`B16` deletes `use-workspace-realtime.ts` and the 4 per-page realtime hooks of the channel view and the 3 workflow views.
It also deletes duplicated headers and helpers, `MentionPicker`, unused `@trpc/*` dependencies, and duplicated E2E helpers.
`ApiCallResult` keeps `code` and `message` and adds an optional `details`.
`jsonError` keeps `extraHeaders` and adds an optional `details` parameter.
So every existing caller stays valid, and the details of `409 MEMORY_VERSION_CONFLICT` reach the browser.

All lists, searches, and detail panes of `B16` share `apps/app/src/lib/list-sync.ts`.
A channel page shows tabs with threads first, previews of the latest reply, a right pane for the thread, and a `TriggerMenu` composer.
Only the focused composer handles `Mod+Enter`.
`Mod+K` opens `QuickSwitcher`, which keys each message hit by its conversation, thread, and message id.
Routes `/agents`, `/knowledge`, and `/memory` add directory filters, profile edits, withheld-answer forms, recovery by `details.memoryId`, AI extract, and handoff memory pins.

A memory `update` or an `updated` resolve sends `sources` only after the user edits the source list.
Without `sources`, the server keeps every current source, also the sources that the user cannot see.
When the latest detail hides any source, on open or after conflict recovery, the form locks the source editor and omits `sources`.

A withheld Knowledge answer sends only the request id, the outcome, and the idempotency key.
Each open-pool action form keeps the lease token that the user saw, and only an explicit reload changes it.
22 Playwright tests with 0 `axe-core` issues must pass before `B16` merges.

### D5. Isolate MIT `@nech/cli` under packages/sdk/cli with AST and license gates and receipt-only leases

This decision amends `ADR 0001 D1`.
`packages/sdk/cli` ships `@nech/cli` with `"license": "MIT"`, the full text of the MIT `LICENSE`, and `engines.node >= 22.22.0`.
It has zero dependencies and zero imports from any AGPL workspace package.
Its build emits exactly `dist/nech.js`, `dist/operations.js`, and `dist/operations.d.ts`.
Its `bin` and `exports` point only into `dist`.

`tooling/check-imports.ts` adds `scanSdkMitBoundaryAst`.
It scans every source file and every `tsconfig*.json` under `packages/sdk/*` and follows relative imports through the full local closure.
`tooling/licenses.ts` adds `checkSdkPackages`, which compares the full MIT text and rejects every class of dependency.
A pack smoke (`bun run test:pack`) must install the tarball on Node 22.22, run `nech`, and import `@nech/cli/operations` under Node and Bun.

`@nech/cli` resolves each setting from a flag, then the environment, then the XDG config profile.
A profile token goes only to the origin of its profile `apiUrl`.
The CLI forbids `--token` in argv and follows no redirect.
It refuses to read any field of a config file with group or other permission bits or another owner.
No override exists for that refusal.
It redacts the active token on every output path, and it redacts secret patterns in every diagnostic and error envelope.

Before the CLI stores or sends a write, it searches the idempotency key and the serialized body for the active token.
A match stops the write with exit 2, with no replay file, zero write requests, and no token byte in the output.

The CLI keeps one idempotency key for all retries of a write.
Before the first attempt, it writes the key and the exact body to a replay file for `nech replay`.
The file name is the SHA-256 of the API origin, the workspace, the credential fingerprint, and the key.
A per-path lock file serializes creation, replay reads, `replay drop`, and own-record deletion with `O_CREAT | O_EXCL`.
On a first unambiguous attempt, a 2xx, 400, 404, or 409 deletes the own record.
After an ambiguous attempt or during `nech replay`, only 2xx, `409 IDEMPOTENCY_CONFLICT`, or `nech replay drop` deletes the record.

It never retries `requests renew`, `knowledge cancel`, or `profile update`.
`memories update` reads the record, compares the expected version, and changes only the fields that the caller passes.
`--replace-all` is the explicit full replacement.

`memories update` takes `--change-reason`, and `memories resolve` takes `--note`, as the two input schemas require.
Each source kind needs a read scope: `messages:read` for `msg:`, `artefacts:read` for `art:`, and `knowledge:read` for `kr:`.
When the token does not have that scope, the CLI exits 3.
`nech watch` honors `Retry-After` and stops at once on `revoked`, 401, or 403, before `--once` can apply.
`resolveLeaseToken` reads only the `--lease-token` flag and never reads a lease token from `requests get`.

### D6. Prove surface and CLI client invariants in formal/B16SurfaceCli.tla at R4

`formal/B16SurfaceCli.tla` and `formal/B16SurfaceCli.cfg` model five modes (`mention`, `list`, `write`, `stream`, `lease`) at `R4`.
The model checks 35 invariants against 45 manifest negatives (35 defect controls and 10 reachability witnesses).
TLC explores 6,089 distinct states and 24,405 generated states at depth 12.
The model records independent observations of five kinds.

- The request that filled a pane, and each response that changed a pane or a cursor.
- Every key that a write sent.
- Each terminal signal, and each actual delivery of a frame with its scope state.
- Each response and release, with the submitted token, the active epoch, and the claim state.
- Each claim receipt.

In wave W5, `B16` retires three `B15` records at once: `B15.md`, `.astack/proof/b15-s1.json`, and `.astack/b15-s1-links.json`.
The same wave adds `.astack/proof/b16-s1.json`, `.astack/b16-s1-links.json`, and the `tests/gates.test.ts` assertions for 24 criteria.

## Domain and effects

Terms. Workspace, Participant, Conversation, Channel, Message, Thread, Mention, Handle, Capability, Knowledge Domain, Claim Lease, Request, Knowledge Request, Memory Record, Memory Version, Handoff, External Contact

None. `B16.md` holds the domain block, and this record makes no domain claim of its own.

## Consequences

- `B16` will close Milestone `M5` across human web views and MIT `@nech/cli` with zero SQL migrations.
- Receivers of the webhook will see no change, because the signed shape of a message stays frozen.
- `B16` will add zero new third-party dependencies to `bun.lock`, and the removal of unused `@trpc/*` packages will shrink `apps/app`.
- `packages/sdk/*` will give future client SDKs an automated MIT boundary without AGPL contagion (`ADR 0001`).
- Each workspace will use one realtime stream in a browser tab, and the 4 per-page realtime hooks will go away.
- Publishing `@nech/cli` to npm stays outside `B16` as an accounts owner gate. `B16` will prove a clean tarball on Node 22.22.

## Alternatives considered

- Split `B16` into two sessions (`S1` web, `S2` CLI). Rejected because `astack` splits a PR only on an owner order, and two manifests split one `M5` acceptance.
- Add the new fields to the signed webhook and to `load_delivery_payload_in_tx`. Rejected because it needs a migration and changes bytes that receivers verify.
- Expose `capabilities` and `knowledgeDomains` on every participant in `workspaces.shell`. Rejected because a `messages:read` token can then bypass the `knowledge:read` rule of discovery.
- Add a `threads.list` door, not `messages.list` and `latestReply`. Rejected because it duplicates the predicate of the channel feed and creates divergent message shapes.
- Import `@nech/contracts` types into `packages/sdk/cli`. Rejected because `packages/contracts` is private `AGPL-3.0`, which breaks `ADR 0001 D1` and tarball resolution.
- Fill a missing `--lease-token` from `requests get`. Rejected because a stale process under the same credential can then adopt a newer epoch.
- Send only the passed fields on `memories update`. Rejected because the server replaces every head field and erases each omitted field.
- Use a client mention regex or a directory lookup for `@handle` links. Rejected because regexes diverge from SQL, and directory lookups link renamed or reused handles to the wrong participant.
