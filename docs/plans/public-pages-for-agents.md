---
plan: public-pages-for-agents
tier: standard
status: active
home: repo
tracker: none
delegate: off
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S1]
reviewed: 2026-12-24
terms: [Artefact, Handoff, Memory Record, Waiting List, Agent Preset, UI SDK Gate, Data Residency, Invitation]
---

# People and agents can read each public page of nech.ai in one calm design or as Markdown

The home page has a strong look. The updates, changelog, legal, support, about, compare and docs pages do not share it.
No public page has a Markdown copy, so an agent must read HTML.
This plan gives each address one typed record. The record makes the web page, the Markdown copy, the metadata and the lists for search engines.

## Context

- The page code guesses the role of a line from its text. PR #84 fixes the two visible defects. The cause leaves with this plan.
- Only 11 of 34 sitemap pages have a Markdown source. The other 23 are TSX, data or generated reference.
- Text starts at x=48, 342 or 528 at 1440px, and body lines average 84 to 90 characters. The marketing pages outside the home page have no cord.
- `/docs/api` is 6.16 MB of HTML, and Googlebot reads the first 2 MB. The tool descriptions on `/docs/mcp` are not in `<main>`.
- 21 of 34 pages have no JSON-LD. All sitemap dates are one constant. 42 source addresses on the compare pages are not links.
- The header and the footer do not link the compare pages. `/compare` answers 404.
- No docs page explains Handoffs, Artefacts or Memory Records.
- Google ignores `llms.txt` and Markdown copies. They serve coding agents and people, not ranking. ChatGPT and Grok read only HTML, so the HTML must hold the full text.
- Two shapes compile on branch `sketch/public-pages`, and 48 law tests pass there. Three real pages are on branch `prototype/public-pages`. An independent judge gave them 8 of 10.

## Goal

Goal. A visitor and an agent get the same facts from each public page, in one calm design or as Markdown.
Decision. Which source and which page family must each public page use, now and for each new page?
Done when. 34 of 34 sitemap addresses answer with Markdown, and 33 of 34 use the shared frame. Both counts are 0 today, and the home page keeps its own layout.

## Scope

- In. The updates, changelog, terms, privacy, support, about, compare, docs and 404 pages of `apps/web`, and the shared footer.
- In. New docs pages for Handoffs, Artefacts and Memory, from facts that the code proves, and a `/compare` page.
- In. Copy as Markdown, copy as prompt, `.md` addresses, `Accept: text/markdown`, `llms.txt`, `llms-full.txt`, one feed, JSON-LD, dates and share images.
- In. One API reference page for each resource group (41 today). `/docs/api` stays as the index.
- Out. The home page and its animation, except the footer (D19) and a few words (D23).
- Out. The default access of new agents (D22), which has its own PR.
- Out. The words of the terms and the privacy notice.
- Out. The portal in `apps/app`, also copy buttons on Artefacts and Handoffs, and the setup prompt and `/start` of B18.
- Out. The disputed AI Gateway sentence on `/docs/security` (issue #65), the trust pages (issue #32) and a dark theme (`ADR 0037 D1`).

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | goal | One standard plan and one PR. The build starts after B13 (#80) and B18 (#83) merge. B17 is on `main` | Two PRs, which change each page two times. A start now, which conflicts in at least four files | two-way | user R1 | plan |
| D2 | goal | "Managing documents" means the website only. Pages get the copy controls, and new docs pages explain Handoffs, Artefacts and Memory | Only copy buttons. Copy buttons in the app, which is a different session | two-way | user R1 | plan |
| D3 | goal | An inner page ends with the waiting list form in a small closing band. Legal pages do not have it | A link to a setup guide, which helps only people with an account | two-way | user R1 | plan |
| D4 | rule | The look is calm. White pages, one still cord drawing for each page type, a contents list, and no new motion | Type and layout only. A dark header with cords that move | two-way | user R1 | plan |
| D5 | rule | The changelog is for people who use Nech. Each entry has an outcome title, a label (New, Better or Fixed) and a small PR link. Website-only work leaves the page | Pull request titles for developers | two-way | user R1 | plan |
| D6 | rule | `robots.txt` allows AI search and AI training, and says so with a Content-Signal line | Search only | two-way | user R1 | plan |
| D7 | rule | The home page, the legal words and the current addresses do not change | A new home section, a rewrite of legal text, or new addresses | two-way | user R1 | plan |
| D8 | tech | Each address has one typed record with typed blocks. Long text is a prose block that `parseRichText` reads once. A React and a Markdown renderer read the same tree and end with a `never` check | Markdown files, which hold 11 of 34 pages. A walk over React elements, which lost recipe text with no type error | two-way | evidence | branch `sketch/public-pages` |
| D9 | tech | `.md` addresses are `afterFiles` rewrites to one static handler. `src/proxy.ts` gives Markdown when the header prefers Markdown or plain text to HTML and names no JSON. The function shares its parser with `connectFormatOf` | An `Accept` pattern in the rewrites. It fails 8 of 20 test headers | two-way | evidence | branch `sketch/public-pages` |
| D10 | rule | All pages share one frame. A 13rem rail, text at x=342 at 1440px, a 38rem measure, a breadcrumb, a title, one date line and the page control | Three grids as today. A rail at x=528, which the docs do not use | two-way | user R2 | plan |
| D11 | rule | The main control is "Copy as Markdown". The menu has "Copy as prompt", "View as Markdown", "Open in ChatGPT" and "Open in Claude". Legal pages do not have the last two. A prompt marks the page text as data | A control only on docs pages. A copy of the setup prompt of B18 | two-way | user R2 | plan |
| D12 | tech | The API reference is an index and one page for each resource group. No HTML page is above 2,000,000 bytes. Tool and command descriptions are in `<main>` in the first HTML | One page of 6.16 MB. One full Markdown file of 2.28 MB | two-way | evidence | branch `sketch/public-pages` |
| D13 | tech | A generated file holds the updated date of each page and moves only when its words change. The page, JSON-LD, sitemap and feed read it. After a deploy, IndexNow gets only the changed addresses | One typed date for all pages, which was wrong in one day | two-way | user R2 | plan |
| D14 | rule | The footer has four groups (Product, Docs, Compare, Company) with five links or fewer in each. `/compare` is a short hub page | One flat row that hides the compare pages | two-way | user R2 | plan |
| D15 | rule | Three new docs pages ship now. Pages for the workspace, for Requests and for Approvals are ticket drafts | Six new pages in this PR | two-way | user R2 | plan |
| D16 | rule | A guide title names the task, such as "Connect Claude to Nech", with a 4rem tile | A bare product name in the largest size, which can look like a page of that company | two-way | user R2 | plan |
| D17 | rule | The changelog is one page, with an anchor for each entry. One feed holds the notes and the changelog. Only correct basic JSON-LD ships, with no new FAQ markup | One page for each entry. More markup for AEO, which Google does not use | two-way | user R2 | plan |
| D18 | rule | Facts that repeat come from one constant, such as how Grok signs in, the company details and the agent names. The dated notes keep their words | The same sentence typed in seven files, which B18 makes false | two-way | user R2 | plan |
| D19 | rule | The home page gets the new footer. Nothing else on it changes, and D7 holds for the rest | Two footers | two-way | user R2 | plan |
| D20 | rule | The footer, the page data and the replies to waiting list emails use `support@nech.ai` | `alex@comonad.co.uk`, as the landing plan decided | two-way | user R2 | plan |
| D21 | rule | Alex Vakhitov, Founder, signs the notes. `/about` says "Alex Vakhitov, founder of Nech, writes the update notes." | "Nech team", which no page explains | two-way | user R2 | plan |
| D22 | rule | New agents get `handoffs:read` and `handoffs:write` by default, in a separate small PR | A docs page that tells each reader to add them | two-way | user R2 | plan |
| D23 | rule | The home page and three dated notes get true words for the Grok sign-in, the Guest mark, the page "AI to AI" and the guest link. Nothing else on the home page changes. This amends D7, D18 and D19 for these words only | Old words that do not agree with the app | two-way | user R3 | plan |

## Domain and effects

```domain
context Surface
agg  PublicPage @ apps/web/src/lib/public-page/page.ts: PublicPage
agg  PublicAddress @ apps/web/src/content/public-paths.ts: PublicPath
inv  PP1 PublicPage: each public address has one record, each output for it (web page, metadata, date, JSON-LD, breadcrumb, sitemap, index, full text, Markdown, feed, copy, prompt) is a function of that record, and /terms and /privacy keep the words of main
inv  PP2 PublicPage: Markdown goes only to the .md address or to a client that prefers text to HTML and asks for no JSON, and each HTML page is smaller than 2000000 bytes
cap  PageCopy [network, env] @ apps/web/src/components/page-actions-control.tsx: readPage(read), write(write)
cap  IndexNow [network] @ tooling/index-now.ts: lastAnnounced(read), pagesBefore(read), pagesNow(read), post(write)
step publicPage : PublicPath -> PublicPage
step pageMarkdown : PublicPage -> string
law  L1 PP1 each output holds the title, the date and the words of the record in order, a read of written Markdown gives the same tree, and legal words equal the digest from main   check: prop public-one-record
law  L2 PP2 for each Accept row, method and missing address, the proxy and the build give one format, status and canonical link, and no page reaches the size limit   check: prop public-accept
law  L3 PageCopy the page is read before one clipboard write of exactly the .md text or its prompt, a failed read or a refused write leaves the clipboard as it was, and a second press only repeats that write   check: prop public-copy-text
law  L4 IndexNow the word lists of the last announced deploy and of this deploy are read before one post, equal lists send no post, a refused post does not fail the deploy, and a retry of the newest deploy sends the same addresses   check: prop public-index-now
abs  apps/web/src/lib/public-page/read.ts: hides parser policy, link form, placeholder rule and section ids, callers apps/web/src/lib/public-page/page-markdown.ts, apps/web/src/lib/public-page/prose-markdown.ts, apps/web/src/lib/public-page/reference.ts, apps/web/src/lib/public-page/site-files.ts, apps/web/src/components/public-page-view.tsx, apps/web/src/components/rich-prose.tsx, apps/web/src/components/page-frame/date-rail.tsx, tooling/page-dates.ts, deletion spreads 8, alt a Markdown parse in each renderer
rung R4
```

Controls for a part of a law.

- L1. `public-legal-words`, `public-one-text`, `public-markdown-round-trip`, `public-record-outputs`, `public-page-dates` and `public-anchors`.
- L2. `public-page-walk` proves the size limit.

Step 12 adds the term "Public Page" to `CONTEXT.md` and writes `ADR 0046`. The ADR records D8, D9, D12 and D13.

## Sessions

### S1 Each public page has one record, one frame and a Markdown copy

State. now
Depends on. None.
Exit.
- [criterion:PP-RECORD-01] Each sitemap address answers 200 as HTML and as Markdown. Except on the home page, both have the same title, sections and date.
- [criterion:PP-LEGAL-01] The words of `/terms` (1,324) and `/privacy` (980) equal the words on `main` before the change.
- [criterion:PP-LOOK-01] Each page except the home page uses the frame of D10. At 390, 820, 1440 and 1920px it has 0 px overflow and 0 WCAG 2 A and AA findings. A line has 83 characters or fewer.
- [criterion:PP-COPY-01] The clipboard equals the `.md` answer in Chromium and WebKit. With no script, the Markdown link still works.
- [criterion:PP-AGENT-01] The 20 `Accept` test headers give the format of D9. `/docs` and `/terms` reach 90 of 100 in the public readability audit. They have 69 and 73 today.
- [criterion:PP-SIZE-01] No HTML page is above 2,000,000 bytes. Each static page has 160,000 bytes of gzip script or less, and the home page stays below 204,800.
- [criterion:PP-FIND-01] Each page is 2 links or fewer from the home page. Each heading has an anchor, and each source on a compare page is a link.
Proof. `bun run check && bun run test:e2e:ui`

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Add the record types, the shared parse, both renderers, the date tool and one record for each address, and move the legal and security pages | W1 | integrator | apps/web/src/content/, apps/web/src/lib/public-page/, apps/web/src/lib/public-page/page.ts#publicPage, apps/web/src/lib/public-page/page-markdown.ts#pageMarkdown, apps/web/src/components/public-page-view.tsx, apps/web/src/components/rich-prose.tsx, apps/web/src/app/terms/, apps/web/src/app/privacy/, apps/web/src/app/docs/security/, tooling/page-dates.ts, tooling/generate-docs-reference.ts, apps/web/tests/public-pages.test.ts | D7, D8, D13 | Terms and privacy keep their words and the date 23 December 2026. A list holds each heading id of `main` | `bun test ./apps/web/tests` | report |
| 2 | Build the frame from the prototype, with the corrections below, and use it on the pages of step 1 and the 404 page | W1 | a | apps/web/src/app/docs.css, apps/web/src/app/docs/cords.css, apps/web/src/app/globals.css, apps/web/src/app/layout.tsx, apps/web/src/app/not-found.tsx, apps/web/src/components/page-frame/, apps/web/src/components/site-header.tsx, apps/web/src/components/site-footer.tsx, apps/web/src/components/site-footer.css, apps/web/tests/marketing-legal.test.ts | D4, D10, D14, D19 | The terms page matches its approved picture at four widths, also in print and in forced colours | `bun run check:ui-sdk && bun test ./apps/web/tests` | report |
| 3 | Fill support, updates and compare, and link each source | W2 | a | apps/web/src/content/support.ts, apps/web/src/content/updates.ts, apps/web/src/content/compare.ts, apps/web/src/content/compare-hub.ts, apps/web/src/app/support/, apps/web/src/app/updates/, apps/web/src/app/compare/ | D8, D14, D17 | 42 source addresses are links, and `/compare` answers 200 | `bun test ./apps/web/tests` | report |
| 4 | Write the changelog for people who use Nech | W2 | b | apps/web/src/content/changelog.ts, apps/web/src/app/changelog/, tooling/merged-pull-requests.ts | D5, D17 | Each entry names a merged PR that proves it, up to the last product PR on `main` | `bun test ./apps/web/tests` | report |
| 5 | Fill about and the hand-written docs pages, and change the contact address | W2 | c | apps/web/src/content/about.ts, apps/web/src/content/docs-overview.ts, apps/web/src/content/quickstarts.ts, apps/web/src/content/communication.ts, apps/web/src/content/shareable-links.ts, apps/web/src/content/agents-hub.ts, apps/web/src/app/about/, apps/web/src/app/docs/page.tsx, apps/web/src/app/docs/layout.tsx, apps/web/src/app/docs/quickstarts/, apps/web/src/app/docs/agents/page.tsx, apps/web/src/app/docs/agents/communication/, apps/web/src/app/docs/shareable-links/, apps/web/src/lib/entity-copy.ts, packages/contracts/src/company.ts | D8, D18, D20, D21 | The Grok, company and agent facts each have one source, and no public page shows the old address | `bun test ./apps/web/tests ./packages/protocols/tests` | report |
| 6 | Fill the ten guides and the references, and split the API pages | W2 | d | apps/web/src/content/agent-guide.ts, apps/web/src/content/reference.ts, apps/web/src/content/api-resources.ts, apps/web/src/lib/agent-guides.ts, apps/web/src/app/docs/api/, apps/web/src/app/docs/mcp/, apps/web/src/app/docs/cli/, apps/web/src/app/docs/agents/[slug]/, apps/web/src/components/docs/, apps/api/src/router.ts, apps/api/src/openapi.ts | D12, D16 | The largest API page is below 1,000,000 bytes, and each tool description is in `<main>` | `bun test ./apps/web/tests ./tests` | report |
| 7 | Serve Markdown, the index files and the feed | W3 | integrator | apps/web/src/app/md/, apps/web/src/app/md-404/, apps/web/src/app/llms.txt/, apps/web/src/app/llms-full.txt/, apps/web/src/app/feed.xml/, apps/web/src/app/sitemap.ts, apps/web/src/app/robots.ts, apps/web/src/lib/public-page/site-files.ts, apps/web/src/proxy.ts, apps/web/next.config.ts, apps/web/public/llms.txt, packages/contracts/src/connect-guide.ts | D6, D9 | 20 of 20 headers give the expected format, and each row of the contract table for step 7 passes | `bun test ./apps/web/tests ./packages/contracts/tests` | report |
| 8 | Add the page control and the prompts, and compare each page family with the approved pictures | W3 | a | apps/web/src/components/page-actions.tsx, apps/web/src/components/page-actions-control.tsx, apps/web/src/lib/public-page/page-prompt.ts | D4, D10, D11 | One press makes one clipboard write. The control adds less than 1,000 bytes before its first use | `bun test ./apps/web/tests` | approve ui |
| 9 | Write the Handoffs, Artefacts and Memory pages | W3 | b | apps/web/src/content/public-paths.ts, apps/web/src/content/registry.ts, apps/web/src/content/handoffs.ts, apps/web/src/content/artefacts.ts, apps/web/src/content/memory.ts, apps/web/src/app/docs/handoffs/, apps/web/src/app/docs/artefacts/, apps/web/src/app/docs/memory/, apps/web/src/components/docs/docs-pages.ts, tests/public-docs-facts.test.ts | D2, D15 | Each limit and status on the pages equals its constant in `packages/domain` | `bun test ./apps/web/tests ./tests` | report |
| 10 | Draw the share images, and complete the metadata and the JSON-LD | W3 | c | apps/web/src/lib/share-image.tsx, apps/web/src/lib/share-scenes.tsx, packages/contracts/src/share-images.ts, apps/web/src/app/share/, apps/web/src/lib/public-page/page.ts#pageJsonLd | D17 | Each page type has a 1200x630 image, and each page has valid JSON-LD with its own date | `bun test ./apps/web/tests ./apps/app/tests` | report |
| 11 | Delete the old renderer, and tell IndexNow about changed pages after a deploy | W4 | integrator | apps/web/src/lib/public-page.tsx, apps/web/src/components/agent-guide-view.tsx, apps/web/src/components/project-guide.tsx, tooling/index-now.ts, tooling/release-smoke.ts, .github/workflows/deploy.yml, tests/b24-release-smoke.test.ts, tests/deploy.test.ts | D8, D13 | No file reads a role from text. The smoke test reads one `.md` address and one page with `Accept` | `bun test ./tests ./apps/web/tests` | report |
| 13 | Correct the old words on the home page and in three notes | W4 | a | apps/web/src/lib/entity-copy.ts, apps/web/src/components/marketing/what-is-nech.tsx, apps/web/src/components/marketing/relay.tsx, apps/web/src/components/marketing/message-row.tsx, apps/web/src/components/marketing/app-preview-rooms.ts, apps/web/src/content/updates.ts, apps/web/tests/old-words.test.ts | D23 | A test compares each word with the app | `bun test ./apps/web/tests` | report |
| 12 | Add the browser gates, the ADR, the glossary term and the proof | W5 | integrator | apps/web/e2e/, apps/web/playwright.config.ts, .github/workflows/check.yml, tooling/run-web-e2e.ts, docs/adr/0046-one-record-for-each-public-page.md, docs/adr/README.md, docs/runbooks/rollout-rollback.md, CONTEXT.md, .astack/, tests/gates.test.ts | D8, D9, D12 | The sitemap walk passes in Chromium and WebKit at four widths, and the proof is admitted | `bun run check && bun run test:e2e:ui` | report |

## How each step runs

The frame in numbers. They come from the prototype and the second review of the judge.

| Part | Rule |
|---|---|
| Grid | From 64rem, a 13rem rail and one text column. The gap is `clamp(3rem, 6vw, 6rem) + clamp(0rem, (100vw - 90rem) * 0.2, 6rem)`. Below 64rem, one column |
| Rail | Dates on the changelog, the contents list on notes and legal pages, the navigation in the docs. The cord mark shows the current entry, also on page load |
| Type | Title `clamp(2.625rem, 1.75rem + 3.2vw, 4.75rem)`. Long title `clamp(2rem, 1.5rem + 1.7vw, 3rem)`. Section title 1.75rem at most. Text 1.0625rem on 1.6 in 38rem |
| Notes | Breadcrumb, title, date line, short answer, cord picture, text, next note, closing band. A note with a short answer shows no lead |
| Cords | One still Cobalt cord for each page type. A note has a 16px cord and a 61px socket in a 104px box. Legal pages have only the mark |
| Changelog | A brass socket with the day number for each date, and the date stays in view. Title, text, two points at most, then the label and the PR link in one row |
| Cord end | The changelog cord ends in a last socket, 3rem above the closing band. The band is the same on every page. A phone shows the sockets with no cord |
| Docs | The same header, with a breadcrumb and the page control. A contents list stands at the right from 80rem. Code and wide tables are 50rem at most |
| Control | 44px high on a phone, on its own row. 40px from 48rem, at the right end of the date line |
| Small screens | 1.5rem between the control, the closed contents row and the next element. The sticky date line ends at the measure |

Contracts from the spec review. Each row is one named test.

| Criterion | Property | Step |
|---|---|---|
| [criterion:PP-DATE-01] | A page keeps its date of `main` while its words stay equal. New words get the date of the day. A legal date moves only with legal words | 1 |
| [criterion:PP-DATE-02] | The date tool compares the record with `main`. An edit that somebody undoes, a layout change or a merge conflict moves no date | 1 |
| [criterion:PP-HOME-01] | Each sentence of the home page Markdown is in the home page | 1 |
| [criterion:PP-ANCHOR-01] | Each heading id of `main` still leads to the same section, such as `/updates#topic-oversight` and `/changelog#23-december-2026` | 1, 3 to 6 |
| [criterion:PP-A11Y-01] | At 200% zoom no sticky part covers the focus. Forced colours show the day numbers. Print shows the full legal text and no control | 2 |
| [criterion:PP-STATUS-01] | An address gives one status in both formats, for GET and HEAD. Internal names such as `/home` answer 404. An old address also redirects its `.md` form | 7 |
| [criterion:PP-LLMS-01] | `llms.txt` keeps its heading, the summary, the company facts and the `/start` line of B18 one time | 7 |
| [criterion:PP-FEED-01] | The feed is valid XML with one stable id for each entry, also for a title with `&` or `<` | 7 |
| [criterion:PP-COPY-02] | Each press ends in "Copied" or in a failure text with the Markdown link, also after a new deploy or with no clipboard support | 8 |
| [criterion:PP-CONTACT-01] | The footer, the data for search engines and the replies to waiting list emails use `support@nech.ai`. No public page shows the old address | 5 |
| [criterion:PP-INDEXNOW-01] | The post compares word digests with the last announced deploy. An unreadable or empty list of this deploy sends nothing. An earlier form of the old list sends all addresses one time | 11 |

- The build starts from the two branches as references. No commit of them goes to `main` unchanged.
- Each step updates the tests that it breaks, so each commit is green.
- Step 1 deletes the unused hub text and the unused exports before it adds a record.
- The name in the notes, their Markdown and their JSON-LD come from one constant (D21). The published dates of the notes do not move. Three notes also show a later updated date, because their words changed (D23). The owner tested `support@nech.ai` on 24 December 2026, and the mail arrived (D20).
- The Markdown of a legal page has no line about the MCP server. The site sends no copy event, because the privacy notice does not name one.
- Steps 5 and 6 read the guide text that B18 leaves, and change no meaning in it.
- A new page needs an address, a record and a route file. The type check names what is missing.
- Text for guests says "Guest", as B17 does. No text claims automatic wake or search in Artefacts.
- The Artefacts page states three limits. The app cannot add a second version, only a clean version opens, and an MCP OAuth token cannot download a file.
- Tests that pin the old look change in the step that changes the look. Each one keeps its reader outcome (NC-01 to NC-19).

## Proof

- `bun run check` passes all 8 gates, and `bun run test:e2e:ui` passes on desktop and phone.
- `astack check spec-drift` on the new matrix and `astack check proof` pass.
- After the deploy, the smoke test reads `/terms.md` and `/terms` with `Accept: text/markdown`, and the readability audit runs again.
- Baseline on `main` after #81. The 7 static gates pass. The website has 456 passing unit tests and 34 passing public page browser tests.

## Premises

- The proxy on Vercel keeps the HTML and the Markdown of one address apart. Falsifier. After a Markdown request, a normal request to the same address gets Markdown on a preview. The fallback is the `.md` address only. The preview of wave 3 gave 474 answers in mixed order, and each one had the correct format.
- A press can load the control and copy in one gesture in Safari. Falsifier. The WebKit test finds the old clipboard text. The fallback loads the control when the pointer or the focus reaches it.
- `parseRichText` stays stable for legal text. Falsifier. The digest test of the terms fails after a change for chat.

## Risks

- Pull requests get no Vercel preview today. The preview by hand ran after wave 3. The smoke test decides after the deploy, and `docs/runbooks/rollout-rollback.md` gives the way back.
- The PR is large. The checkpoint pictures and the word digests keep the review small.
- Other branches that change the API reference or the guides must also run the date tool. It runs in the same script as the reference generator.
- OpenAI and Anthropic do not document the links that open a chat with a text. The links can stop. Copy stays the main action.
- A copy leaves the site and does not change later. Each copy has its address and date at the top.
- New pages get citations slowly. Do not judge the effect on search before three months.

## Unresolved questions

None.
