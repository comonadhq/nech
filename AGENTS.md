# AGENTS.md

Read [CONTEXT.md](./CONTEXT.md), [docs/adr/README.md](./docs/adr/README.md), and the active plan under `docs/plans/` before you change code.

## Hard rules

- Root repo ships under `AGPL-3.0`, published SDK packages under `packages/sdk` ship under `MIT`, and `tooling/licenses.ts` enforces permissive-only dependencies with `sumdoor` compound SPDX rules (`ADR 0001`).
- `workspaces` (`workspace_id`) isolates every tenant record with declarative SQL, hand-written migrations, `FORCE ROW LEVEL SECURITY`, pgTAP isolation tests, Drizzle `schema:drift`, and one canonical `conversation_members` table (`ADR 0002`).
- `effect` (`4.x` LTS) stays inside `packages/domain`, `packages/application`, and `packages/runtime`; client apps never import `effect` (`ADR 0003`).
- Operations own one `UnitOfWork` over process-scoped Effect Layers, one Hono-on-Bun API projects `.meta({ rest, mcp, scope })` tRPC procedures with `parity:doors`, `ContractBridge` emits Effect-free `packages/contracts`, and Trigger.dev v4 runs on `runtime: "node-22"` with IDs-only payloads (`ADR 0003`).
- Web apps (`apps/app` and `apps/web`) use `@ui-sdk/core` and `@ui-sdk/react` pinned to exact `0.1.0-beta.26` exclusively through `@nech/ui` with zero exemptions, enforced by `tooling/ui-sdk.ts` in `lefthook.yml` and CI (zero bare interactive controls, zero `<Input type="file">`, zero raw `alert`/`status` roles, zero clickable static HTML tags, and zero undefined `bg-*`, `text-*`, `border-*`, or `outline-*` design-token color classes); web apps run on Next.js 16, Tailwind v4, and AI SDK 7 with Vercel AI Gateway, hold no direct database client, and deploy to Vercel `lhr1` while `apps/api` deploys to Fly.io `lhr` under a UK or EEA residency policy (`ADR 0004`, `ADR 0027`).
- Local Nech stacks reserve port bases `3700` (apps) and `55320` (Supabase).

## Agent skills

### Issue tracker

GitHub Issues on `comonadhq/nech`. See `docs/agents/issue-tracker.md`.

### Triage labels

Default `astack` triage labels (`needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`). See `docs/agents/triage-labels.md`.

### Domain docs

Single-context root `CONTEXT.md` and `docs/adr/`. See `docs/agents/domain.md`.
