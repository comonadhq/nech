---
plan: workspace-urls-and-switching
tier: standard
status: active
home: repo
tracker: none
delegate: off
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S1]
reviewed: 2026-12-22
terms: [Workspace, Workspace Slug, Blocked Workspace Name, Conversation, Channel, Audit Event, Read-Only Lock]
---

# Workspace owners get clean URLs, blocked-name guards, Slack-like switching, and rename

Nech routes Workspaces under `/w/<slug>` and redirects `/` to `/onboarding`.
Reserved slugs drift between 17 domain words and 18 SQL words, and no Workspace rename path exists.
This plan enforces one drift-gated blocked-name policy, adds owner rename, and moves switching closer to Slack so `"make test"` becomes `"alex"`.

## Goal

Goal. Give Nech clean Workspace URLs and names, one blocked-name policy, Slack-like Workspace switching, and owner rename for `"make test"` to `"alex"`.
Decision. What Workspace URL contract, blocked-name policy, Slack-like switching flow, and rename lifecycle must Nech enforce across SQL, API, CLI, and web?
Done when. `bun run check`, `bun run test:rls`, `bun run test:e2e:ui`, `astack check spec-drift`, and `astack check proof --base origin/main` pass.

## Scope

- In. Pure ES2023 `packages/contracts/src/workspace-naming.ts` and private `workspace-naming-terms.ts` with canonical slug syntax, clean names, accent folding, and `app.nech.ai/w/<slug>` formatting.
- In. Migration 29 (`99j_workspace_identity.sql`), `tooling/workspace-naming-sql.ts`, `schema:drift` term-array parity, and immutable `created_slug`/`created_name` columns for create replay.
- In. Owner-only `workspaces.rename` (`PATCH /v1/workspace`, excluded from MCP) across SQL, `packages/db`, `packages/domain`, `packages/application`, `packages/runtime`, `apps/api`, `@nech/cli`, and `apps/app`.
- In. Active-Workspace UUID cookie (`apps/app/src/lib/active-workspace.ts`), sole `/` entry resolver, `workspaceId`-keyed chrome and mutation binding, `WorkspaceMenu`, `SidebarRail` menu, and `QuickSwitcher` group.
- In. Deletion of legacy `RESERVED_WORKSPACE_SLUGS`, OpenAPI `not.pattern` leakage, duplicate login Workspace lookups, and `WorkspaceSwitcherDialog`.
- In. `ADR 0031`, `formal/WorkspaceIdentity.{tla,cfg}`, `.astack/proof/workspace-urls-and-switching.json`, and `.astack/workspace-urls-and-switching-links.json`.
- Out. Root-level `/<slug>` paths, `<slug>.nech.ai` subdomains, and `workspace_slug_aliases` redirect tables.
- Out. Manual direct writes to the production database for `"make test"`.
- Out. Retroactive table `CHECK` constraints or locks on legacy Workspace rows that predate the expanded blocked list.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | goal | Use standard tier in `docs/plans/workspace-urls-and-switching.md` shipped in one PR | Programme tier split across multiple PRs | two-way | user R1 | plan |
| D2 | tech | Keep canonical `app.nech.ai/w/<slug>/...` Workspace URLs, tighten input slug rules, and align UI URL previews | Root-level `/<slug>` routes or `<slug>.nech.ai` subdomains | one-way | user R1 | ADR 0031 D1 |
| D3 | rule | Block system routes, Nech terms, curated registered brands, and profanity on slugs, plus profanity and exact folded brand or Nech terms on names | Blocking slugs only or omitting curated brands | two-way | user R1 | ADR 0031 D1 |
| D4 | decision | Store last Workspace in a server-readable cookie for `/` and login, restore last Conversation per Workspace, add header Workspace menu, rail switches, and Quick Switch entries | Keeping `/` pointed at `/onboarding` or adding a second desktop rail | two-way | user R1 | ADR 0031 D3 |
| D5 | decision | Add owner-only rename for both Workspace name and slug under the new policy across SQL, API, CLI, and UI (excluded from MCP) | Display-name-only rename or manual one-off rename only | one-way | user R1 | ADR 0031 D2 |
| D6 | decision | Rename production `"make test"` to `"alex"` in the new UI after deploy with zero manual production writes | Running a manual production SQL write before UI deploy | two-way | user R1 | plan |
| D7 | tech | Own canonical naming in `packages/contracts/src/workspace-naming.ts`, keep terms private (omitted from OpenAPI), render SQL terms via `tooling/workspace-naming-sql.ts`, and gate parity in `schema:drift` | Putting shared code in `@nech/domain` (blocked by `check-imports.ts`) or a seeded SQL table | two-way | user R1 | ADR 0031 D1 |
| D8 | rule | Keep `2` to `63` char input slugs (`^[a-z0-9]+(-[a-z0-9]+)*$`), strip control and bidi chars on names (keep Unicode and `U+200D`), keep output and `return-url.ts` slug patterns loose, and fold accents including `ß`, `ø`, `ł`, `İ`, `ı` | Tightening output schemas or keeping UTF-16 `maxLength` and loose input regex | two-way | user R1 | ADR 0031 D1 |
| D9 | tech | Keep tenant API, RLS, and CLI auth keyed by UUID `x-nech-workspace-id` instead of mutable slugs; MIT `@nech/cli` posts raw values | Keying tenant API auth by mutable slug or importing AGPL `@nech/contracts` in MIT CLI | one-way | user R1 | ADR 0002 D1 |
| D10 | rule | Key `WorkspaceChrome`, React Query caches, and `PendingSendContext` by `workspaceId`, bind `expectedWorkspaceId` on web BFF mutations, keep uniform 404 privacy, and point 404 recovery to `/` | Keying chrome or caches only by mutable `workspaceSlug` | two-way | user R1 | ADR 0031 D2 |
| D11 | rule | Enforce new naming and blocked-name policy only on create and changed rename fields with no retroactive table `CHECK` constraint | Failing migration or locking legacy rows from editing their name | two-way | user R1 | ADR 0031 D1 |
| D12 | decision | Release an old Workspace Slug immediately on rename so `/w/<old-slug>` returns 404 while unclaimed or inaccessible and resolves to a new claimant only for its authorized members | Adding a `workspace_slug_aliases` redirect table | one-way | user R2 | ADR 0031 D2 |
| D13 | decision | Keep `/w/<slug>/channels/<channelSlug>` and `/w/<slug>/dm/<conversationId>` sub-paths and show `app.nech.ai/w/<slug>` in UI previews | Shortening `/channels/<slug>` to `/c/<slug>` with redirects | two-way | user R2 | ADR 0031 D1 |
| D14 | decision | Record Workspace URL, blocked-name, rename, and active-Workspace cookie choices in `ADR 0031` | Keeping one-way decisions only in the plan | two-way | user R2 | ADR 0031 D1 |
| D15 | tech | Store up to 10 `{ workspaceId, conversationId }` UUID pairs in one `SameSite=Lax` cookie (`<= 1024` bytes, `__Host-` on HTTPS) written from mounted route state, with `/` as sole entry resolver | Storing slug paths, writing in `proxy.ts` on prefetch, or adding an HTTP POST per click | two-way | user R3 | ADR 0031 D3 |
| D16 | rule | Run `private.rename_workspace_in_tx` under `nech_bootstrap_writer` with `FOR UPDATE`, `FOR SHARE` owner re-check, `assert_workspace_writable`, `workspace.updated` audit, and owner-only rename dialog | Direct `nech_tenant` table updates, pre-lock auth checks, or a separate `/settings` route | two-way | user R2 | ADR 0031 D2 |
| D17 | tech | Add immutable `created_slug` and `created_name` on `public.workspaces` so idempotent create retries replay the Workspace's current slug and name even after rename | Comparing create retries against mutable `slug` and `name` | two-way | user R3 | ADR 0031 D2 |

## Domain and effects

```domain
context Communication
agg  WorkspaceIdentity @ packages/domain/src/workspaces.ts: RenamedWorkspaceSnapshot, RenameWorkspaceCommand -> WorkspaceRenamed
inv  WN1 WorkspaceIdentity: create and rename admit only canonical, unblocked values, and check only the fields that change
inv  WN2 WorkspaceIdentity: only an active human owner changes a writable Workspace, with one Audit Event for each change
inv  AW1 WorkspaceIdentity: entry opens only a listed membership and a visible non-archived Conversation
cap  WorkspaceStore [network] @ packages/db/src/workspaces.ts: createWorkspaceWithGeneral(write), renameWorkspaceInTx(write)
step parseRenameWorkspaceCommand : RenameWorkspaceInput -> Eff<never, InvalidInput, RenameWorkspaceCommand>
step renameWorkspaceInTx : RenameWorkspaceCommand -> Eff<WorkspaceStore.renameWorkspaceInTx, InvalidInput | Forbidden | Conflict | QuotaExceeded | StorageUnavailable, RenamedWorkspaceSnapshot>
flow renameWorkspace = parseRenameWorkspaceCommand >=> renameWorkspaceInTx
law  L1 WN1 TypeScript and SQL match on all blocked categories, folding, legacy rows, and OpenAPI omission   check: prop workspace-naming-parity
law  L2 WN2 model preserves unique slugs, atomic audits, lock order, and create replay across races   check: tla WorkspaceIdentity.WorkspaceIdentitySafety
law  L3 AW1 cookies, 401/503/0-membership entry, and slug reuse never select an unlisted or stale tenant   check: prop active-workspace-entry
law  L4 WorkspaceStore forbidden, locked, blocked, taken, canceled, and audit-failed writes leave zero rows   check: prop workspace-rename-auth
abs  packages/contracts/src/workspace-naming.ts: hides term lists, folding, and match rules, callers packages/domain/src/workspaces.ts, deletion spreads 4, alt a seeded SQL table
rung R4
```

## Sessions

### S1 Canonical Workspace naming, Migration 29 rename, Slack-like switching, and R4 proof

State. now
Depends on. None.
Exit.
- [criterion:WS-NAME-01] `parseWorkspaceNaming` and SQL `private.workspace_naming_rejection` match on all four categories, NFKD + `ß/ø/ł/İ/ı` folding, `Alex`/`alex`, `"Slack Migration"`, `"Scunthorpe"`, and `schema:drift`.
- [criterion:WS-NAME-02] Legacy slugs load via loose output and `return-url.ts` rules, code-point checks replace UTF-16 `maxLength`, and OpenAPI omits blocked terms.
- [criterion:WS-RENAME-01] `PATCH /v1/workspace` and `nech workspace rename` enforce owner-only `FOR UPDATE` + `FOR SHARE` checks, writability, changed-fields-only rules, and atomic `workspace.updated` audits.
- [criterion:WS-RACE-01] Competing renames, rename vs create, deletion, billing lock, demotion, rollback, and immutable `created_slug`/`created_name` create retries hold with 0 leaked writes.
- [criterion:WS-REUSE-01] Immediate slug reuse binds caches, streams, and BFF mutations to `workspaceId` (`expectedWorkspaceId`), blocking stale-tab cross-tenant writes with 0 effects.
- [criterion:WS-ENTRY-01] Signed-in `/` resolves active, first, or 0-membership `/onboarding`, handles 401/503 safely, restores non-archived eligible Conversations, and replaces `WorkspaceSwitcherDialog` with `WorkspaceMenu`.
- [criterion:WS-DOORS-01] Migration 29 rollout/resume, 160 doors, 31 `workspace-admin` doors, 92 MCP tools, 89 CLI ops, and R4 `WorkspaceIdentity.tla` pass all gates.

Proof. `bun run check && bun run test:rls && bun run test:e2e:ui && astack check spec-drift .astack/workspace-urls-and-switching-links.json && astack check proof --base origin/main`

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Add naming module, remove legacy reserved list, and add rename command | W1 | integrator | packages/contracts/src/workspace-naming.ts, packages/contracts/src/workspace-naming-terms.ts, packages/contracts/src/index.ts, packages/domain/src/workspaces.ts#parseRenameWorkspaceCommand, packages/domain/src/index.ts | D2, D3, D7, D8, D11 | Naming, folding, legacy output, OpenAPI omission, and rename command tests pass | `bun test packages/contracts/tests packages/domain/tests` | report |
| 2 | Add Migration 29, SQL generator, drift gate, DB rename, pgTAP, and migration pins | W1 | integrator | packages/supabase/supabase/schemas/99j_workspace_identity.sql, packages/supabase/supabase/migrations/20261228000100_workspace_identity.sql, tooling/workspace-naming-sql.ts, tooling/schema-drift.ts, packages/db/src/workspaces.ts#renameWorkspaceInTx, packages/supabase/supabase/tests/rls_isolation.test.sql, packages/db/tests/b17-schema-counts.test.ts, packages/db/tests/b20-migration-resume.test.ts, packages/db/tests/b24-rollout.test.ts | D3, D5, D7, D11, D12, D16, D17 | `schema:drift`, pgTAP, rollout/resume, create-replay, race, and DB rename tests pass | `bun run schema:drift && bun run test:pgtap && bun run test:db` | report |
| 3 | Wire application, runtime, door, parity, CLI, generated artifacts, and door pins | W2 | api | packages/application/src/workspaces.ts, packages/runtime/src/contracts.ts, packages/runtime/src/rls.ts, packages/runtime/src/runtime.ts, apps/api/src/router.ts, apps/api/src/parity.ts, apps/api/src/openapi.ts, tooling/parity-doors.ts, packages/sdk/cli/src/operations.ts, packages/sdk/cli/src/cli.ts, packages/contracts/src/contracts.generated.ts, apps/web/src/lib/reference.generated.ts, apps/app/src/lib/api-client.ts, apps/api/tests/b16-doors.test.ts, apps/api/tests/b22-doors.test.ts, apps/api/tests/cli-wire-golden.test.ts, apps/api/tests/cli-openapi-conformance.test.ts, tooling/sdk-pack-smoke.ts | D5, D9, D12, D16 | 160-door parity, 89-op CLI golden/pack, OpenAPI 402/403, and API tests pass | `bun run parity:doors && bun test ./apps/api/tests ./packages/sdk/cli/tests && bun run test:pack` | report |
| 4 | Add active-Workspace cookie, `/` resolver, `expectedWorkspaceId` binding, and auth cleanup | W2 | web-entry | apps/app/src/lib/active-workspace.ts, apps/app/src/lib/route-helpers.ts, apps/app/src/proxy.ts, apps/app/src/app/page.tsx, apps/app/src/app/w/[workspaceSlug]/page.tsx, apps/app/src/app/w/[workspaceSlug]/not-found.tsx, apps/app/src/lib/return-url.ts, apps/app/src/app/api/auth/login/route.ts, apps/app/src/lib/google-auth.ts | D4, D10, D12, D15 | Cookie bounds, 401/503 entry, non-archived restore, slug-reuse guard, and auth tests pass | `bun test ./apps/app/tests` | report |
| 5 | Build `WorkspaceMenu`, rail/Quick Switch, rename dialog, `workspaceId` chrome, and delete switcher dialog | W3 | web-chrome | apps/app/src/app/api/workspaces/[workspaceSlug]/route.ts, apps/app/src/components/chrome/workspace-menu.tsx, apps/app/src/components/chrome/workspace-sidebar.tsx, apps/app/src/components/chrome/sidebar-rail.tsx, apps/app/src/components/chrome/mobile-shell-bar.tsx, apps/app/src/components/workspace-chrome.tsx, apps/app/src/components/workspace-shell-client.tsx, apps/app/src/components/providers.tsx, apps/app/src/components/quick-switcher.tsx, apps/app/src/components/auth/create-workspace-form.tsx, apps/app/src/components/auth/onboarding-view.tsx, apps/app/src/components/auth/auth-view-model.ts, apps/app/src/components/workspace-dialogs.tsx | D2, D4, D5, D6, D10, D13, D15, D16 | `check:ui-sdk`, mounted tests, 390x844 mobile drawer, rename race, and Playwright E2E pass | `bun run check:ui-sdk && bun run test:e2e:ui` | approve ui |
| 6 | Add formal R4 TLA+ model, proof record, spec links, and gate pins | W3 | integrator | formal/WorkspaceIdentity.tla, formal/WorkspaceIdentity.cfg, .astack/proof/workspace-urls-and-switching.json, .astack/workspace-urls-and-switching-links.json, .astack/archive/oauth-cimd.json, tests/gates.test.ts | D1, D5, D12, D14, D17 | `bun run check`, `spec-drift`, and R4 ChangeProof pass | `bun run check && astack check spec-drift .astack/workspace-urls-and-switching-links.json && astack check proof --base origin/main` | report |

## Proof

- Pure tests in `packages/contracts/tests/workspace-naming.test.ts` and `packages/domain/tests/messaging.test.ts` cover grammar, folding, blocked terms, code-point counts, and OpenAPI omission.
- SQL migration, `schema:drift`, `rls_isolation.test.sql`, `workspace-lifecycle.test.ts`, `doors.test.ts`, `parity:doors`, and CLI golden tests cover parity, races, replay, rollback, and grants.
- Web unit tests (`apps/app/tests/`) and Playwright E2E (`apps/app/e2e/web-shell.spec.ts`) cover entry, cookie bounds, slug-reuse isolation, `WorkspaceMenu`, rename, and previews, alongside `formal/WorkspaceIdentity.tla`.

## Premises

- PostgreSQL 17 `normalize(..., NFKD)` with explicit `ß/ø/ł/İ/ı` mapping matches Bun JS across Unicode, emoji joins, and control chars. Falsifier is a failing TS-vs-SQL live parity test.
- Loose output schemas and `return-url.ts` slug patterns keep legacy rows readable while input validation enforces tight rules. Falsifier is a legacy slug fixture failing discovery or navigation.
- Locking `public.workspaces` (`FOR UPDATE`) then caller `participants` (`FOR SHARE`) before ownership and writability checks serializes renames against deletion, demotion, and competing claims. Falsifier is a race test or TLC counterexample.
- Immutable `created_slug` and `created_name` columns keep idempotent create retries working after a Workspace rename or old-slug reuse. Falsifier is a create-rename-retry test returning `idempotency_conflict`.
- Keying browser caches and BFF mutations by `workspaceId` prevents cross-tenant writes or cache bleed after immediate slug reuse. Falsifier is a two-tab slug-reuse E2E writing to the wrong Workspace.

## Risks

- A rename during an active Stripe checkout or portal flow returns to `/w/<old-slug>/billing` (404). The Workspace 404 recovery button links to `/`.
- Other members on an unclaimed `/w/<old-slug>` receive 404 on next navigation until they click `/`.
- Curated brand terms can block a legitimate tenant name. Terms live in code and adjust through a follow-up migration.

## Unresolved questions

None.
