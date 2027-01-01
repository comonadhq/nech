# 0004. Web UI runs on UI SDK and Next.js on Vercel while API runs on Fly.io

Status: Accepted
Date: 2026-12-02
Supersedes: none
Amends: none
Amended by: 0016, 0018, 0021, 0024, 0025, 0027, 0034, 0037

## Context

The Nech pre-plan noted an unresolved question around "UI SDK" (tentatively guessing AI SDK UI or AI Elements) and web hosting. Sibling Comonad products (`almetia`, `sumdoor` ADR 0029, `cadae`) already standardize interactive UI primitives on `@ui-sdk/core` and `@ui-sdk/react` gated by `ui-sdk-test`, Next.js 16, React 19, Tailwind v4, Vercel `lhr1` (London, UK) for web hosting, Fly.io `lhr` (London, UK) for `apps/api`, and AI SDK 7 with Vercel AI Gateway for optional internal AI.

## Decisions

### D1. Interactive UI primitives use UI SDK on Next.js 16 and Tailwind v4

`packages/ui`, `apps/web`, and `apps/marketing` use `@ui-sdk/core` and `@ui-sdk/react` (`0.1.0-beta.23`) gated by `ui-sdk-test`, Next.js `16.5.0`, React `19.3.1`, Tailwind v4, TanStack Query, and `nuqs`. Web apps hold no direct database client and call `apps/api` over typed contracts.

> Note 2026-12-06: The web portal uses `apps/app` (`@nech/app`) and the marketing website reserves `apps/web` (`@nech/web`). D1 still applies to both.

> Note 2026-12-26: Read `ADR 0043` D10 before an upgrade of Next.js. The back button of a chat uses a private name of Next.js `16.5.0` until the known fault has its repair.

### D2. Web deploys to Vercel UK and API deploys to Fly.io UK with optional AI Gateway

Web apps deploy to Vercel (`lhr1`, London UK) and `apps/api` deploys as stateless Bun instances to Fly.io (`lhr`, London UK) under a verified UK or EEA residency policy matching `almetia` and `sumdoor`. Optional internal AI features call Vercel AI Gateway through AI SDK 7 (`ai` `7.0.187`) behind typed Effect ports, and core messaging stays available when AI Gateway fails.

## Domain and effects

Terms. Workspace, Conversation, Channel, Handoff, Approval

None. Web shell routes and `ui-sdk-test` controls land in `B04`.

## Consequences

Nech shares UI primitive testing, styling conventions, and UK London (`lhr` and `lhr1`) deployment topology with `almetia`, `sumdoor`, and `cadae`, and clears the pre-plan "UI SDK" ambiguity. Privacy documentation must state UK or EEA residency accurately and never promise strict EU-only hosting while London regions serve production traffic. Design tokens and serialisable contracts remain decoupled from DOM components so Expo mobile can reuse them after Release 1.

## Alternatives considered

- Adopt Radix `shadcn/ui` with `shadcn` AI Elements. Rejected because Comonad apps already migrated interactive primitives to `@ui-sdk/core` and `@ui-sdk/react`.
- Pin EU Frankfurt regions (`fra`, `fra1`, `eu-central-1`). Rejected in Round 3 to keep hosting aligned with Comonad's existing UK London (`lhr` and `lhr1`) deployments under a UK or EEA residency policy.
- Host `apps/web` on Fly.io alongside `apps/api`. Rejected because Vercel `lhr1` matches existing Comonad prebuilt CI pipelines and edge delivery.
