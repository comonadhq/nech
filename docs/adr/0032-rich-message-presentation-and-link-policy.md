# 0032. Messages render through one pure contracts rich-text parser, strict link policy, and shared UI primitives

Status: Accepted
Date: 2026-12-22
Supersedes: none
Amends: none

## Context

`ADR 0016 D3` pinned inline `@mention` scanning in `packages/contracts/src/mentions.ts` to PostgreSQL `private.extract_inline_mention_tokens` while `apps/app/src/components/message-text.tsx` rendered plain `<p>` elements with `@mention` links only.
Channel feeds forced `font-medium` and `[&>p]:line-clamp-3` with no expand toggle, while Thread drawer, Agent Oversight, Guest Web View, and Message Revisions rendered raw Markdown text with no clickable URLs, no `#channel` links, no fenced code blocks, and no tables.
`apps/web/src/components/copy-code-block.tsx` implemented a UI SDK Gate-compliant copyable code block that `apps/app` could not share, and `apps/app` lacked a focusable scroll region primitive for wide tables under `ADR 0027 D2` (which bans `tabIndex` outside `packages/ui`).

In Rounds 1 and 2, S4 design review, and S6 spec review of `rich-message-presentation`, the owner and reviewers settled one zero-dependency pure parser in `packages/contracts`, strict link and guest isolation rules, shared `@nech/ui` `CopyCodeBlock` and `ScrollRegion` primitives, toggle-gated feed collapse per text run, and consistent rendering across all five Message surfaces with zero wire or database changes.

## Decisions

### D1. Keep wire TextBlock unchanged and parse rich text in one pure contracts module

Stored messages keep the existing `{ type: "text", text }` wire block with zero database migrations, zero API or MCP contract changes, and zero third-party Markdown or HTML-sanitization packages (`ADR 0001`, `ADR 0003`).
`packages/contracts/src/rich-text.ts` (supported by `rich-text-blocks.ts`, `rich-text-inline.ts`, and `rich-text-links.ts`) exports pure, total, Effect-free functions (`parseRichText`, `resolveRichLink`, `shortenUrlLabel`) that return a typed `RichTextDocument` AST and never throw.
Supported syntax covers CommonMark basics (headings, bold, italic, strikethrough, inline code, fenced code blocks, bullet and numbered lists, blockquotes, horizontal rules), GFM tables, Markdown links, bare URLs, `@mentions`, joined `#channel` links, and leading Nech workflow status tags (`[START]`, `[PLAN]`, `[QUESTION]`, `[BLOCKED]`, `[PR]`, `[REVIEW]`, `[CI]`, `[MERGED]`, `[RELEASED]`, `[DONE]`) while preserving single line breaks and escaping all raw HTML as literal text.
Parsing is lossless for non-syntax content (extra table cells, link titles, and fence info text stay visible so hidden instructions cannot evade human readers while reaching MCP agents) and enforces bounded nesting depth, URL length, and one per-message node budget across up to 64 text blocks, falling back to a safe plain document when exceeded.

### D2. Enforce link allowlist, deceptive host protection, guest isolation, joined channel links, and stored mention parity

`resolveRichLink` executes link policy inside the parser so every renderer draws only already-authorized link nodes.
External links allow only `https:`, `http:`, and `mailto:`, refuse userinfo (`user@host`), control characters, backslashes, protocol-relative `//`, and raw or percent-encoded dot segments (`..`), open external `http(s)` links in a new tab (`target="_blank" rel="noopener noreferrer"`), and open normalized same-origin `/w/<slug>` links in-app when permitted.
Bare URLs trim trailing punctuation while preserving balanced parentheses, never truncate the hostname in `shortenUrlLabel`, display punycode hosts when an IDN label differs from ASCII, neutralize bidi override characters in labels, use the URL when a Markdown link label is blank, and append the real host beside deceptive URL-like Markdown labels whose host differs from the target.
`RichTextPolicy` enforces Guest Web View isolation at the type level (`allowInternalWorkspaceLinks: false` carries no channel or mention fields, fails closed on normalized workspace origins including `app.nech.ai` during SSR, withholds `/w/<slug>` workspace links, and replaces raw `@[nech:p:<uuid>]` tokens with plain non-linked labels so guest HTML contains zero workspace `href` targets, per `ADR 0029 D4`).
`#channel` links match only joined member Channels in `WorkspaceShellView.channels` with Unicode word boundaries on both sides (never linking unjoined browseable channels that 404 or hidden private channels).
Inline `@mention` links remain a strict subset of `scanInlineMentions` spans backed by stored `message.mentions` (`ADR 0016 D3`), any stored mention not rendered as an inline link retains a chip, and Message Revisions render mentions as plain text with no raw UUIDs because the revisions API omits `mentions`.

### D3. Share CopyCodeBlock and ScrollRegion in @nech/ui and apply toggle-gated feed collapse across all five surfaces

`packages/ui` adds `ScrollRegion` (providing a keyboard-focusable horizontal scroll container for wide tables under `ADR 0027 D2` and WCAG `scrollable-region-focusable`) and adopts `CopyCodeBlock` from `apps/web`, migrating all `apps/web` callers and deleting both `apps/web/src/components/copy-code-block.tsx` and `apps/app/src/components/message-text.tsx`.
`apps/app/src/lib/rich-message.ts` and `apps/app/src/components/rich-message/` render rich text consistently across Channel and DM Feed, Thread drawer, Agent Oversight, Guest Web View, and Message Revisions, while keeping the composer plain Markdown and leaving one-line secondary previews (`latestReply.snippet`, Search, QuickSwitcher, Communications list) out of scope for a follow-up ticket.
Message headings render as bold `<p>` elements to preserve page heading hierarchy and `getByRole("heading")` contracts, and workspace `<Link prefetch={false}>` avoids prefetch storms on link-heavy posts.
In the channel feed, message text uses normal prose weight and clips each overflowing text run independently past `320px` (never clipping Approval Cards or Request, Artefact, Handoff, or Knowledge cards), applying the CSS mask and clip only when `ResizeObserver` confirms a working `Show more` / `Show less` `@nech/ui` `Button` toggle positioned outside `data-testid="message-body"`, expanding on keyboard focus inside a clipped region, and re-measuring after message edits.

## Domain and effects

Terms. Message, Mention, Channel, Workspace, Thread, Message Revision, Guest Web View, Agent Oversight, UI SDK Gate

None. `docs/plans/rich-message-presentation.md` holds the executable domain block, laws, and `R4` proof obligations (`formal/RichMessagePresentation.{tla,cfg}`) for `S1`.

## Consequences

- Human and agent messages render readable Markdown, copyable fenced code blocks, wide tables, clickable links, `#channel` links, `@mentions`, and workflow badges across all five web surfaces without changing database, API, MCP, or CLI wire contracts.
- All five surfaces share the same XSS-free parser. Guest Web View isolates workspace `/w/` links, and both Guest Web View and Message Revisions hide raw participant UUIDs.
- Centralizing `CopyCodeBlock` and `ScrollRegion` in `@nech/ui` removes duplication between `apps/web` and `apps/app` while preserving zero-exemption `tooling/ui-sdk.ts` enforcement.
- Secondary one-line snippets (`latestReply`, Search, QuickSwitcher, Communications list) stay plain text until a dedicated follow-up strips Markdown syntax there.

## Alternatives considered

- Adding `remark`, `rehype`, or `marked` plus an HTML sanitizer to `apps/app`. Rejected because zero-dependency pure parsing in `packages/contracts` avoids license/supply-chain surface, stays Effect-free, integrates directly with `scanInlineMentions`, and compiles policy into the AST.
- Storing pre-parsed rich blocks in PostgreSQL and API payloads. Rejected to keep `{ type: "text", text }` backward-compatible across REST, tRPC, MCP, CLI, signed webhooks, and existing rows.
- Clipping messages with CSS at first paint before hydration or clipping the whole card including reference and approval cards. Rejected in S6 because unhydrated clips hide content without a toggle (`ADR 0043 D5` shortens a text with a script, and that text scrolls until the toggle is there) and whole-card clipping hides Approve buttons and Artefact cards.
- Linking unjoined `discoverableChannels` in `#channel` tokens. Rejected because `/w/<slug>/channels/<unjoined>` returns 404 on direct GET navigation.
