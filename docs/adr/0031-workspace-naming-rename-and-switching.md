# 0031. Workspaces enforce canonical naming, owner rename, and active-Workspace switching

Status: Accepted
Date: 2026-12-22
Supersedes: none
Amends: none
Amended by: 0041, 0045

## Context

`ADR 0002` scopes every tenant row to `workspaces.id` and routes web views under `/w/[workspaceSlug]`.
Today `packages/domain/src/workspaces.ts` reserves 17 slugs while `packages/supabase/supabase/schemas/98_billing.sql` reserves 18 slugs (including `w`).
Both layers accept slugs with end or double hyphens (`^[a-z0-9][a-z0-9-]{1,62}$`) and omit app routes (`connect`, `guest`, `oauth`), Nech impersonation terms, curated brands, and profanity.
`WorkspaceSlugInputSchema` also emits the reserved list into public OpenAPI JSON Schema.
No SQL grant, API operation, CLI command, or web form lets a Workspace owner rename a Workspace name or slug.
In `apps/app`, `/` always redirects signed-in users to `/onboarding`, login picks alphabetical `workspaces[0]`, and switching lives only inside one dialog in the expanded sidebar.

In Rounds 1 and 2, S4 architecture review, and S6 spec review of `workspace-urls-and-switching`, the owner and reviewers settled canonical `/w/<slug>` URLs, drift-gated four-category blocked names, owner-only name and slug rename with immediate old-slug release and `workspaceId` isolation, immutable create-replay comparison, and Slack-like active-Workspace opening and switching.

## Decisions

### D1. Keep /w/<slug> URLs and one drift-gated Blocked Workspace Name policy in contracts and Migration 29

Workspace web routes stay at `app.nech.ai/w/<slug>/...` with existing `/channels/<channelSlug>` and `/dm/<conversationId>` sub-paths, while UI labels and form previews render `app.nech.ai/w/<slug>` consistently.
`packages/contracts/src/workspace-naming.ts` owns pure ES2023 Workspace Slug and name validation, `slugifyWorkspaceName`, and `formatWorkspaceUrl`, so `packages/domain` and `apps/app` share one module without breaking `tooling/check-imports.ts`, while MIT `@nech/cli` stays decoupled per `ADR 0016`.
Blocked terms live privately in `packages/contracts/src/workspace-naming-terms.ts` (never exported from package entry points, OpenAPI schemas, or error messages) across four categories:

- System routes: exact match on trimmed, lowercased slug.
- Nech impersonation and curated registered brands: exact match on the folded value with spaces removed, checked on both slug and name so `"Slack Migration"` passes while `"Slack"` fails.
- Profanity: whole-token match on space-delimited folded tokens plus single-letter spaced or hyphenated evasion, checked on both slug and name so `"Scunthorpe"`, `"Essex"`, `"F AG"`, and `"C Lit"` pass while `"F U C K"` fails.

Canonical processing runs in fixed order: reject ASCII control (`0x00`..`0x1F`, `0x7F`..`0x9F`) and invisible or bidi-override characters (`U+200B`, `U+200C`, `U+200E`, `U+200F`, `U+202A`..`U+202E`, `U+2066`..`U+2069`, `U+FEFF`) while preserving `U+200D` emoji joiners; bound raw input length (`63` code points for slugs, `120` for names) before trimming outer whitespace; reject invisible-only names and enforce `1` to `120` trimmed Unicode code points (without UTF-16 HTML `maxLength` truncation); trim and lowercase slugs before checking `^[a-z0-9]+(-[a-z0-9]+)*$` (`2` to `63` ASCII chars); fold for term matching via `NFKD`, explicit mappings (`ß`->`ss`, `ø`->`o`, `ł`->`l`, `İ`->`i`, `ı`->`i`), combining-mark removal (`U+0300`..`U+036F`), ASCII lowercase, and collapsing non-alphanumeric runs to single spaces.
NFKD folding handles Latin diacritics and does not claim general cross-script homoglyph detection.
`slugifyWorkspaceName` trims leading and trailing hyphens again after the `63`-character cut.
Output schemas (`WorkspaceSlugSchema`) and `return-url.ts` slug patterns remain backward-compatible so legacy Workspace rows continue to load.
Migration 29 (`packages/supabase/supabase/schemas/99j_workspace_identity.sql`) adds immutable `private.workspace_blocked_terms(text)` and `private.workspace_naming_rejection(text, text)` without altering table `CHECK` constraints on existing rows.
`tooling/workspace-naming-sql.ts` renders the SQL term arrays from TypeScript, and `tooling/schema-drift.ts` checks generated SQL term arrays independently of concatenated SQL equality so drift fails CI.

### D2. Owner-only Workspace rename runs under nech_bootstrap_writer with FOR UPDATE, immutable create replay, and workspaceId isolation

Migration 29 adds nullable `created_slug text` and `created_name text` to `public.workspaces` (backfilled on rows holding `creation_idempotency_key` and populated on insert) so `private.create_workspace_for_human` compares idempotent retries against immutable creation inputs and replays the Workspace's current `(id, slug, name)` after a rename while preserving its signature and `invalid_input` outcome for rolling deploys.
Migration 29 adds `private.rename_workspace_in_tx(p_slug text, p_name text)` owned by `nech_bootstrap_writer` with column-limited `UPDATE (slug, name)` on `public.workspaces` scoped by RLS to `id = private.current_workspace_id()` in both `USING` and `WITH CHECK`, granted only to `nech_tenant`, with explicit `EXECUTE` grants on claim readers, `current_workspace_id`, `current_participant_id`, `is_workspace_owner`, and `assert_workspace_writable`.
Inside the transaction, `private.rename_workspace_in_tx`:

1. Locks the `public.workspaces` row with `FOR UPDATE` (preventing lock-upgrade deadlocks on unique key `slug` and serializing against `request_workspace_deletion_in_tx`).
2. Locks the caller's `public.participants` row with `FOR SHARE` and verifies active human JWT ownership (`private.is_workspace_owner()`), returning `forbidden` otherwise.
3. Enforces `private.assert_workspace_writable(v_ws)` (mapping `NB402` to `QuotaExceeded`).
4. Validates only fields that differ from the locked row (rejecting empty patches; returning `unchanged` with zero duplicate audit on identical retries so legacy rows can edit one field cleanly).
5. Updates `slug` and `name`, maps only `workspaces_slug_key` `unique_violation` to `slug_taken`, and records one `workspace.updated` Audit Event atomically (old and new slugs and changed field names only, omitting name text).

`workspaces.rename` mounts as `PATCH /v1/workspace` (`access: "workspace-admin"`, excluded from MCP to match `workspaces.requestDeletion`, documenting `402` and owner-only `403` in OpenAPI), keeps tenant API, RLS, and CLI auth keyed by UUID `x-nech-workspace-id`, and adds `nech workspace rename` in `@nech/cli`.
The old Workspace Slug releases immediately on rename: `/w/<old-slug>` returns uniform `404` while unclaimed or inaccessible (`ADR 0016`), and resolves to a new claimant only for authorized members of that claimant.
To prevent a stale browser tab from addressing a different Workspace after slug reuse, `WorkspaceChrome`, React Query caches, and `PendingSendContext` key state by `workspaceId`, and web BFF mutations bind `expectedWorkspaceId` and reject mismatches before side effects.

An open tab can learn the new Workspace Slug only from a current membership for its expected Workspace ID. A reply with `x-nech-new-workspace-slug` pauses live updates and offers **Open the new address**. The press checks the membership again. It opens the same page at the latest address or resumes live updates in place if the owner restored the original address. A missing membership gives no new address. The chat keeps the draft in the tab (`ADR 0043 D12`). A refused Message still needs **Retry**.

The address can change after a check, while the router reads the page. A refresh of the open page carries its expected Workspace ID. The server looks for that ID in the current person's memberships. If the ID is missing, the server does not try the Workspace that now has the old address. The layout can report a move while the chat still uses the open address until the press.

The address can change again after **Open the new address** checks the membership. The next page request for that destination carries the same ID once. If another Workspace has already taken the address, the tab keeps the original chat and offers the button again. A fresh visit still resolves the address by name.

Next.js gives `router.refresh()` and `router.replace()` no header option. The client adds the ID only to a same-origin page request for the current path or the chosen destination with the router state and no prefetch header. When upgrading Next.js, run `address-in-flight`, `address-in-flight-reuse` and `address-during-open` to check the request and the result.

### D3. Active-Workspace UUID cookie and one / entry resolver drive Slack-like open and switch

`apps/app/src/lib/active-workspace.ts` stores up to 10 recent `{ workspaceId, conversationId }` UUID pairs (bounded to `1024` bytes, `SameSite=Lax`, `Path=/`, `__Host-` and `Secure` on HTTPS), written by client state only after a Workspace mounts or opens an actual route Conversation in `WorkspaceShellClient` (recording `conversationId: null` on non-conversation views, never from `proxy.ts`, and never leaking private Channel names).
The cookie is an untrusted hint validated strictly against live memberships and non-archived visible Conversations (excluding archived Channels and oversight Agent DMs from automatic restore); sign-out preserves the cookie so re-login reopens the last Workspace.
`proxy.ts` redirects signed-out `/` to `/login` and passes signed-in `/` to `apps/app/src/app/page.tsx`, the sole entry resolver (`DEFAULT_AUTH_RETURN_PATH = "/"`), removing duplicate first-Workspace lookups from password login and Google callback.
On `/`, `401` redirects to `/login`, `503` renders a recoverable outage view, `0` memberships redirects to `/onboarding`, and `>= 1` memberships opens the active or first Workspace while keeping `/onboarding` directly reachable.
`/w/[workspaceSlug]/page.tsx` honors explicit `?channel=` (falling back to the default Channel when missing or invalid), and on bare `/w/<slug>` restores the saved eligible non-archived Conversation before falling back to the open default Channel or empty state.
The sidebar header, minimized `SidebarRail`, and mobile drawer share one `@nech/ui` `Menu` (`WorkspaceMenu`) for switching, owner-gated rename (`viewerRole === "owner"`, dialog state outside `MenuContent`), invites, and Workspace creation, deleting `WorkspaceSwitcherDialog` and adding a local Workspaces group to `QuickSwitcher`.

## Domain and effects

Terms. Workspace, Workspace Slug, Blocked Workspace Name, Conversation, Channel, Audit Event, Read-Only Lock

None. `docs/plans/workspace-urls-and-switching.md` holds the executable domain block, laws, and `R4` proof obligations (`formal/WorkspaceIdentity.{tla,cfg}`) for `S1`.

## Consequences

- `packages/contracts/src/workspace-naming.ts` and `bun run schema:drift` eliminate reserved-slug drift between TypeScript and PostgreSQL without exposing blocked terms in OpenAPI or error text.
- Workspace owners can rename display name and slug (including production `"make test"` to `"alex"`) without breaking UUID-scoped API tokens, MCP sessions, CLI profiles, or idempotent create retries.
- Keying browser caches and BFF mutations by `workspaceId` prevents stale tabs from crossing tenant boundaries even when a released slug is immediately claimed by another Workspace.
- Returning users land directly in their last Workspace and eligible Conversation from `/` and login without flash, while API outages show recovery instead of onboarding.
- Immediate old-slug release avoids a redirect table; old bookmarks or active Stripe checkouts on an unclaimed old slug show 404 with a link to `/`, and Safari's ~7-day script-cookie cap falls back cleanly to the first Workspace.

## Alternatives considered

- Moving Workspaces to root-level `app.nech.ai/<slug>` or `<slug>.nech.ai` subdomains. Rejected in Round 1 because root paths collide with future top-level routes and subdomains require wildcard DNS, Vercel wildcard domains, and cross-subdomain auth cookie changes.
- Storing blocked terms in a seeded PostgreSQL table. Rejected in S4 because hosted rows can drift from code while CI stays green.
- Granting `nech_tenant` direct `UPDATE (slug, name)` with RLS. Rejected in S4 because direct updates could bypass blocked-name validation and atomic audit logging.
- Keeping a `workspace_slug_aliases` redirect table for old slugs. Rejected in Round 2 to avoid extra schema, RLS, pgTAP, and slug-takeover lifecycle complexity.
- Storing slug paths in the active-Workspace cookie or keying browser caches only by `workspaceSlug`. Rejected in S4 and S6 because Workspace or Channel renames stale paths and immediate slug reuse can bleed state across Workspaces for multi-Workspace users.
