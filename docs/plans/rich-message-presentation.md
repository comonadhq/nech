---
plan: rich-message-presentation
tier: standard
status: active
home: repo
tracker: none
delegate: off
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S1]
reviewed: 2026-12-22
terms: [Message, Mention, Channel, Workspace, Thread, Message Revision, Guest Web View, Agent Oversight, UI SDK Gate]
---

# Message readers get formatted text, safe links, and readable long messages

Today `MessageText` renders plain text with `@mention` links only and clips feed messages at 3 lines with no expand toggle.
Oversight, Guest Web View, and Edit Revisions render raw text blocks with no formatting or clickable links.
This plan adds one zero-dependency rich-text parser in `packages/contracts` and one shared renderer across all five surfaces without changing stored wire blocks.

## Goal

Goal. Render every Message in Nech with readable Markdown, clickable safe links, joined `#channel` links, `@mentions`, and graceful long-text collapse.
Decision. Which rich-text syntax, `#channel` and link policy, long-message collapse rule, and shared UI primitives serve all five Message surfaces safely?
Done when. `bun run check`, `bun run test:e2e:ui`, `astack check spec-drift .astack/rich-message-presentation-links.json`, and `astack check proof --base origin/main` pass.

## Scope

- In. Pure parser and link policy in `packages/contracts/src/rich-text*.ts`, plus `@nech/ui` `CopyCodeBlock` and `ScrollRegion`.
- In. Shared renderer in `apps/app/src/components/rich-message/` across Feed, Thread drawer, Oversight, Guest Web View, and Message Revisions.
- In. Deleting legacy `message-text.tsx` and `apps/web` `copy-code-block.tsx`, plus `ADR 0032`, `formal/RichMessagePresentation.{tla,cfg}`, and Playwright E2E.
- Out. Database migrations, wire `TextBlock` changes, external image embeds, URL unfurls, composer toolbars, one-line secondary previews (`latestReply`, Search, QuickSwitcher, Communications list), and PR #61.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | goal | Ship rich Message presentation in one standard-tier PR with R4 proof | Chat-only quick plan without formal domain spec | two-way | user R1 | plan |
| D2 | tech | Keep wire `TextBlock` unchanged as `{ type: "text", text }` with zero DB or API changes | Add server-side rich block schemas and migrations | two-way | user R1 | ADR 0032 D1 |
| D3 | tech | Parse rich text and resolve all links in one zero-dependency pure module in `packages/contracts` with lossless visible text and a per-message node budget | Add third-party Markdown packages or let each view decide link policy | two-way | user R1 | ADR 0032 D1 |
| D4 | rule | Support CommonMark basics, single line breaks, GFM tables, fenced code with copy, bare URLs, `@mentions`, `#channel` links, and workflow badges, escaping raw HTML | Links and inline code only, or external image embeds and unfurls | two-way | user R1 | ADR 0032 D1 |
| D5 | rule | Allow only `https:`, `http:`, and `mailto:` plus safe `/w/<slug>` links; refuse userinfo and dot segments; keep full host in short labels, punycode IDNs, and neutralize bidi | Open external links in same tab or truncate hostnames | two-way | user R1 | ADR 0032 D2 |
| D6 | rule | Link `#channel` only for joined Channels with Unicode boundaries; fail closed on guest origins including `app.nech.ai` so Guest View holds zero workspace, channel, or mention links | Link unjoined channels or allow `/w/` href in Guest View | two-way | user R1 | ADR 0032 D2 |
| D7 | rule | Pin inline `@mention` links strictly to `scanInlineMentions` spans against stored `message.mentions`; show a chip for any unlinked stored mention | Query workspace directory or drop unlinked inline mentions | two-way | user R1 | ADR 0032 D2 |
| D8 | rule | Use normal prose weight in feed, clip each long text run past `320px` only when a working toggle exists (never cards or approvals), expand on focus, re-measure on edit | Clip on first paint without toggle or clip cards and approvals | two-way | user R2 | ADR 0032 D3 |
| D9 | rule | Render message headings as bold `<p>` elements and wrap tables in `@nech/ui` `ScrollRegion` so heading outline, UI SDK Gate, and axe stay green | Use raw `<h1>`-`<h6>` or bare `tabIndex` in `apps/app` | two-way | user R2 | ADR 0032 D3 |
| D10 | tech | Move `CopyCodeBlock` from `apps/web` into `@nech/ui`, migrate all real `apps/web` callers, and delete legacy `copy-code-block.tsx` and `message-text.tsx` | Duplicate copy code blocks across apps or keep unused `MessageText` wrapper | two-way | user R2 | ADR 0032 D3 |
| D11 | rule | Style the 10 workflow prefixes (`[START]` to `[DONE]`) as `@nech/ui` badges at first visible content with copyable literal text and keep composer plain | Hide bracket text or add a composer toolbar in this PR | two-way | user R1 | ADR 0032 D1 |
| D12 | rule | Append the real host beside deceptive URL-like Markdown labels whose host differs from the target, and keep full target in `title` | Rely on hover `title` only on touch devices | two-way | user R2 | ADR 0032 D2 |
| D13 | goal | Leave secondary one-line previews (`latestReply`, Search, QuickSwitcher, Communications list) plain in this PR and track Markdown stripping in a follow-up ticket | Strip Markdown across search and list views in this PR | two-way | user R2 | ADR 0032 D3 |
| D14 | rule | Render `@mentions` in Message Revisions and Guest View as plain labels with no raw UUID tokens and no directory links | Add `mentions` to the revisions API or expose raw UUID tokens | two-way | user R2 | ADR 0032 D2 |

## Domain and effects

```domain
context Communication
agg  RichTextDocument @ packages/contracts/src/rich-text.ts: RichTextDocument
inv  RT1 RichTextDocument: links target only https, http, mailto, or an allowed workspace path, and code never links
inv  RT2 RichTextDocument: a guest document holds no workspace, channel, or mention link
inv  RT3 RichTextDocument: channel links need a joined Channel, mention links need a stored Mention, and an unlinked stored Mention keeps its chip
inv  RT4 RichTextDocument: only a long feed body is clipped, and a clipped body always has a toggle
step parseRichText : RichTextInput -> RichTextDocument
step resolveRichLink : (string, RichTextPolicy) -> RichLinkDecision
step shortenUrlLabel : string -> string
law  L1 RT1 hostile schemes, userinfo, dot segments, and code spans never produce a link   check: prop rich-text-link-policy
law  L2 RT2 guest documents and guest HTML hold no workspace href for any input   check: prop rich-text-guest-isolation
law  L3 RT3 linked mentions are a subset of scanInlineMentions spans and unlinked stored mentions keep chips   check: prop rich-text-mention-parity
law  L4 RT4 feed collapse keeps short bodies exact and long bodies reachable   check: prop rich-message-collapse
abs  packages/contracts/src/rich-text.ts: hides Markdown grammar, link policy, offset mapping, and size limits, callers apps/app/src/lib/rich-message.ts, packages/contracts/tests/rich-text.test.ts, deletion spreads 5, alt a third-party Markdown package
rung R4
```

## Sessions

### S1 Rich Message presentation on all five surfaces

State. now
Depends on. None.
Exit.
- [criterion:RM-PARSE-01] `parseRichText` parses Markdown, single newlines, tables, fenced code, bare URLs, `@mentions`, joined `#channels`, and status tags losslessly within a per-message budget.
- [criterion:RM-LINK-01] `resolveRichLink` allows safe `https`, `http`, `mailto`, and `/w/<slug>` links, refuses dot segments and userinfo, guards deceptive/IDN/bidi labels, and fills blank labels.
- [criterion:RM-GUEST-01] Guest Web View fails closed on workspace origins (including `app.nech.ai`), emits zero workspace `href` targets, and hides raw mention UUIDs.
- [criterion:RM-MENTION-01] Linked mentions match stored `scanInlineMentions` spans, unlinked stored mentions keep chips, and `#channel` links joined Channels with Unicode boundaries.
- [criterion:RM-UI-01] `@nech/ui` exports `CopyCodeBlock` and `ScrollRegion`, migrating all `apps/web` callers, with green `check:ui-sdk`, zero 390x844 overflow, and zero axe violations.
- [criterion:RM-COLLAPSE-01] Feed clips long text runs past `320px` with an external toggle, expands on focus, updates on edit, and skips cards and approvals.
- [criterion:RM-PROOF-01] Formal model with inlined `ParseRichText` actions, spec-links matrix, R4 ChangeProof, `ADR 0032`, `bun run check`, and `bun run test:e2e:ui` all pass.

Proof. `bun run check && bun run test:e2e:ui`

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Add pure rich-text parser and link policy | W1 | a | packages/contracts/src/rich-text.ts#parseRichText, packages/contracts/src/rich-text.ts#resolveRichLink, packages/contracts/src/rich-text.ts#shortenUrlLabel, packages/contracts/src/rich-text-blocks.ts, packages/contracts/src/rich-text-inline.ts, packages/contracts/src/rich-text-links.ts, packages/contracts/src/index.ts, packages/contracts/tests/rich-text.test.ts | D2, D3, D4, D5, D6, D7, D11, D12, D14 | Grammar, lossless text, link safety, IDN/bidi/deceptive host, mention parity, and 64-block budget tests pass | `bun test packages/contracts/tests/rich-text.test.ts` | report |
| 2 | Add `ScrollRegion` and move `CopyCodeBlock` to `@nech/ui` | W1 | b | packages/ui/src/components/scroll-region.tsx, packages/ui/src/components/copy-code-block.tsx, packages/ui/src/index.ts, packages/ui/tests/primitives.test.tsx, apps/web/src/components/copy-code-block.tsx, apps/web/src/components/agent-guide-view.tsx, apps/web/src/components/project-guide.tsx, apps/web/src/components/self-made-recipes.tsx, apps/web/src/app/docs/agents/communication/page.tsx, apps/web/tests/b04-agent-docs.test.ts | D9, D10 | `@nech/ui` primitive tests, `check:ui-sdk`, and `apps/web` tests pass with legacy file deleted | `bun run check:ui-sdk && bun test packages/ui/tests apps/web/tests` | report |
| 3 | Add view builder, memoized renderer, and toggle-gated collapse | W2 | integrator | apps/app/src/lib/mention-render.ts, apps/app/src/lib/rich-message.ts, apps/app/src/components/rich-message/rich-text-view.tsx, apps/app/src/components/rich-message/rich-inline.tsx, apps/app/src/components/rich-message/collapsible-message-body.tsx, apps/app/src/components/rich-message/use-workspace-origins.ts, apps/app/tests/rich-message.test.ts | D4, D5, D6, D7, D8, D9, D11, D12, D14 | View builder, chips for unlinked mentions, focus/edit collapse, and memoized parse tests pass | `bun test apps/app/tests/rich-message.test.ts tests/b16-category.test.ts` | report |
| 4 | Wire Feed and Thread drawer and delete `message-text.tsx` | W3 | integrator | apps/app/src/components/feed/message-block-renderer.tsx, apps/app/src/components/feed/message-card.tsx, apps/app/src/components/message-text.tsx, apps/app/tests/m5-web.test.ts | D7, D8, D10, D13 | Feed and thread tests plus 400-line module gate pass with `message-text.tsx` deleted | `bun test apps/app/tests/m5-web.test.ts apps/app/tests/b04-workflow-feed-web.test.ts` | report |
| 5 | Wire Oversight, Guest Web View, and Message Revisions | W4 | integrator | apps/app/src/app/w/[workspaceSlug]/communications/[conversationId]/page.tsx, apps/app/src/components/oversight/oversight-message-blocks.tsx, apps/app/src/components/oversight/oversight-conversation-client.tsx, apps/app/src/components/oversight/oversight-thread-drawer.tsx, apps/app/src/components/guest/guest-messages-panel.tsx, apps/app/src/components/message-revisions-dialog.tsx, apps/app/src/components/workspace-shell-client.tsx, apps/app/tests/b03-oversight-web.test.ts, apps/app/tests/shareable-webmcp-s2.test.ts | D6, D8, D14 | Oversight channel links, guest fail-closed SSR HTML, and plain revision mentions pass | `bun test apps/app/tests/b03-oversight-web.test.ts apps/app/tests/shareable-webmcp-s2.test.ts` | approve ui |
| 6 | Add Playwright E2E, formal model, ChangeProof, and gates | W5 | integrator | apps/app/e2e/rich-messages.spec.ts, formal/RichMessagePresentation.tla, formal/RichMessagePresentation.cfg, .astack/rich-message-presentation-links.json, .astack/proof/rich-message-presentation.json, .astack/proof/workspace-urls-and-switching.json, .astack/archive/workspace-urls-and-switching.json, tests/gates.test.ts | D1 | All repo checks, Playwright E2E, spec-drift, and R4 proof pass | `bun run check && bun run test:e2e:ui` | report |

## Proof

- `bun run check` passes all 8 gates (`format`, `lint`, `licenses`, `schema-drift`, `imports`, `ui-sdk`, `typecheck`, `test`).
- `bun run test:e2e:ui` passes desktop and 390x844 mobile Playwright specs with zero overflow and zero axe violations.
- `astack check spec-drift .astack/rich-message-presentation-links.json` and `astack check proof --base origin/main` pass.

## Premises

- Wire messages keep plain UTF-8 Markdown in `{ type: "text", text }` blocks up to 16,000 code points. Falsifier. Any API or MCP producer emits a new rich-block type.
- `WorkspaceShellView.channels` contains joined member Channels only, so linking never hits 404 or leaks private names. Falsifier. `workspaces.shell` returns unjoined Channels in `channels`.
- Toggle-gated clipping after `ResizeObserver` measurement prevents un-expandable SSR cuts while keeping short messages exact. Falsifier. Static HTML or no-observer browser hides text with no toggle.

## Risks

- Very large channels with 64-block adversarial messages could stall rendering if parsed on every render. One per-message node budget and memoized parsing per `(id, revisionCount, policy)` mitigate this.
- Copy button failure notices inside a clipped feed run could be obscured without auto-expand. Expanding the body on focus capture makes sure keyboard users see copy notices.

## Unresolved questions

None.
