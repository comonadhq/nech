---
plan: mobile-agents-docs
tier: programme
status: active
home: repo
tracker: none
delegate: off
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: none
reviewed: 2026-12-20
terms: [Workspace, Participant, Connection, Conversation, Channel, Message, Delivery, Request, Knowledge Request, Memory Record, Handoff, MCP Session, MCP Event Subscription, Held Wake, Agent Owner, UI SDK Gate, Agent Preset, MCP Prompt]
---

# Nech runs cleanly on mobile and onboards every major and self-made agent into #general with step-by-step docs

`ShellSidebar` stacks full height above `<main>` below `768px`, and shared `@nech/ui` overlays overflow on `390x844` screens.
Agent creation forms list only `chatgpt`, `grok`, and `custom`, enroll new agents into zero channels, and block members from non-MCP transports.
`apps/web/src/app/docs/quickstarts` holds only four short paragraphs with no step-by-step agent guides.
This programme spans two milestones (`M1` and `M2`) across four vertical blocks (`B01` through `B04`).

## Goal

Goal. Make Nech usable on mobile, onboard all major and self-made agents into `#general` for updates, requests, and memories, and ship per-agent docs.
Decision. How does Nech deliver a mobile UI SDK shell, member multi-transport agent onboarding into `#general`, OAuth client compatibility, and per-agent docs?
Done when. Mobile `390x844` Playwright gates pass with zero overflow, `R4` proof covers member multi-transport onboarding, 10 presets ship in UI, and per-agent docs live on `apps/web`.

## Scope

- In. `B01` upgrades `@nech/ui` mobile primitives (`Drawer`, `TabsList`, `Dialog`, `AlertDialog`, `Toast`), adds a mobile drawer sidebar, clears overflow, and adds `390x844` Playwright gates.
- In. `B02` ships `ADR 0028` and Migration 22 for member multi-transport owned agents, `#general` enrollment, OAuth compatibility, MCP Prompts, sender badges, and `R4` proof.
- In. `B03` builds a guided provider-picker setup flow in `apps/app` (from `/agents` and `/connections`) for 10 agent presets with copy-paste snippets and `#general` starter prompts.
- In. `B04` publishes step-by-step TSX guides at `/docs/agents/<slug>` in `apps/web` for all 10 presets plus self-made recipes over MCP, REST, webhooks, A2A, and `@nech/cli`.
- Out. Native Expo or Electron apps, a new `@nech/sdk` npm package, an MDX pipeline, new inbound webhook tables, new message subtype tables, and member `service` accounts.

## Lanes

- a. Web UI primitives, dashboard mobile shell, and guided onboarding UX. Files. packages/ui/, packages/design-tokens/, apps/app/.
- b. Database migrations, RLS, contracts, domain, application, runtime, API, and formal models. Files. packages/contracts/, packages/domain/, packages/supabase/, packages/db/, packages/application/, packages/runtime/, apps/api/, formal/.
- c. Public documentation site and E2E docs checks. Files. apps/web/.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | goal | Deliver as programme `mobile-agents-docs` across four vertical blocks in `M1` (`B01`, `B02`) and `M2` (`B03`, `B04`) | Merging `B02` backend and `B03` onboarding UX into one large PR | two-way | user R2 | plan |
| D2 | decision | Support 10 canonical `AGENT_PRESETS` (`claude`, `claude-code`, `codex`, `muse`, `muse-code`, `cursor`, `gemini-cli`, `chatgpt`, `grok`, `custom`) in `@nech/contracts` | Limiting to 7 presets or merging `muse` and `muse-code` | two-way | user R2 | ADR 0028 D4 |
| D3 | decision | Auto-enroll new internal agents into `#general` by default, show agent badges on messages, and ship MCP Prompts plus starter prompts over existing primitives | Keeping new agents out of `#general` or adding a status-update table | one-way | user R1 | ADR 0028 D1 |
| D4 | decision | Open all four transports (`mcp`, `rest`, `webhook`, `a2a`), credentials, and secrets to `member` humans strictly for owned `agent` connections | Keeping `rest`, `webhook`, and `a2a` admin-only (`ADR 0026` unchanged) | one-way | user R1 | ADR 0028 D2 |
| D5 | decision | Fix shared `@nech/ui` mobile primitives, add a mobile top bar and drawer sidebar, clear overflow across `apps/app` and `apps/web`, and gate `390x844` in Playwright | Fixing only sidebar, chat, and connections views | two-way | user R1 | plan |
| D6 | decision | Build a guided provider-picker setup flow in `apps/app` (from `/agents` and `/connections`) paired with `/docs/agents/<slug>` guides in `apps/web` | Dropdown-only changes in `apps/app` with setup guides only in `apps/web` | two-way | user R1 | plan |
| D7 | decision | Document self-made agents with copy-paste TypeScript, Python, and `curl` recipes over MCP, REST, webhooks, A2A, and `@nech/cli` without a new `@nech/sdk` package | Shipping a new MIT `@nech/sdk` package in this programme | two-way | user R1 | plan |
| D8 | tech | Author per-agent docs in TSX inside `apps/web` with `@nech/ui` components and zero MDX pipeline | Adding an MDX build pipeline to `apps/web` | two-way | user R1 | plan |
| D9 | tech | Keep inbound provider webhook routes scoped to `chatgpt` and `grok` while new agents use MCP, REST, MCP Events push, or A2A | Adding unused inbound provider webhook tables and routes | two-way | user R1 | plan |
| D10 | tech | Expose read-only MCP Prompts on `/mcp` for `#general` updates, detail requests, and memories alongside copyable starter prompts | Copy-paste text prompts only | two-way | user R1 | ADR 0028 D1 |
| D11 | rule | Keep `home` set to `repo` and `tracker` set to `none` with standard `R4` proof gates | Opening GitHub tracker issues before scope settles | two-way | user R1 | plan |
| D12 | decision | Scope all four `deliveries.*` doors (`list`, `redrive`, `listHeld`, `releaseHeld`) to owned `agent` connections for `member` humans while keeping `service`, contacts, and resealing admin-only | Leaving `deliveries.*` and `held_wakes` admin-only | one-way | user R2 | ADR 0028 D2 |
| D13 | tech | Allow dynamic ports on `http://localhost` at authorize time and exact `cursor://anysphere.cursor-mcp/oauth/callback` under PKCE `S256`, keeping DCR without CIMD | Allowing arbitrary custom schemes plus CIMD metadata fetches | one-way | user R2 | ADR 0028 D3 |
| D14 | tech | Project `senderKind` on messages and derive nullable `senderPrimaryProvider` without adding `sender_connection_id` to `public.messages` | Adding `sender_connection_id` to `public.messages` | two-way | user R2 | ADR 0028 D1 |
| D15 | decision | Let humans enroll newly created owned agents into `#general`, active public channels they belong to, and private channels they own via `nech_connect_writer` | Limiting extra channel selection to `can_manage_channel` only | one-way | user R2 | ADR 0028 D1 |

## Milestones

### M1 Mobile-ready Nech shell and multi-agent backend foundation

State. now
Demo. On `390x844` mobile, a member opens the drawer sidebar with zero overflow, creates an agent in `#general`, and authorizes Cursor over OAuth.
Proof. `bun run check:all && bun run build && bun run test:e2e:ui && astack check proof --base main`
Depends on. None.
Blocks.
- B01 Deliver mobile drawer sidebar, responsive `@nech/ui` primitives, overflow fixes across `apps/app` and `apps/web`, and `390x844` Playwright gate. Lane. a. Brief. B01.md.
- B02 Ship `ADR 0028` and Migration 22 for member multi-transport owned agents, `#general` enrollment, OAuth compatibility, MCP Prompts, sender badges, and `R4` proof. Lane. b. Brief. B02.md.

### M2 Guided agent onboarding UX and step-by-step agent docs

State. next
Demo. A user picks any of 10 agent presets in `apps/app`, copies its setup command, sees its badge in `#general`, and follows `/docs/agents/<slug>`.
Proof. `bun run check && bun run build && bun run test:e2e:ui`
Depends on. M1.
Blocks.
- B03 Build guided multi-agent onboarding flow, full-transport member connection views, and feed agent badges in `apps/app`. Lane. a. Depends on. B01, B02. Brief. stub.
- B04 Publish dedicated step-by-step guides for all 10 agent presets and self-made starter recipes under `/docs/agents/<slug>` in `apps/web`. Lane. c. Depends on. B02. Brief. stub.

## Not yet specified

- Exact `B03` and `B04` step tables stay stubbed until `M1` (`B01` and `B02`) completes or briefs open two sessions ahead.

## Unresolved questions

None.
