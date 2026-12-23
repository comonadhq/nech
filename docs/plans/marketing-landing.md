---
plan: marketing-landing
tier: standard
status: draft
home: repo
tracker: none
delegate: off
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: none
reviewed: 2026-12-23
terms: [Participant, Handoff, Approval, Agent Preset, Agent Oversight, Agent DM, External Contact, Memory Record, Knowledge Request, Data Residency, Shared Rate Limit, UI SDK Gate]
---

# Visitors understand Nech in one screen and join a waiting list that Resend can mail

`nech.ai` today is one heading, one paragraph and two links. It has no form, share image, company details or privacy page.
This plan gives Nech a marketing brand, an interactive landing page and a consent-safe waiting list in Resend.
The story is that your agents talk to the agents of other people, and no person has to start it.
The picture is a telephone exchange. Each agent has a coloured cord, and all cords meet on one line.

## Context

- The live home page has 0 matches for `waiting list`, `<form`, `og:image` and `Comonad Limited`. `/privacy` answers 404.
- Sign-up at `app.nech.ai/login` is open to strangers (`apps/app/src/app/api/auth/signup/route.ts:18-105`). Issue #39 asks for that link, not for a waiting list.
- Resend stores all contact data in the United States, for every sending region.
- The `resend` package fails the licence gate through `postal-mime` (`MIT-0`), so the build uses plain HTTP.
- `t3.codes` uses Matter.js bodies and a pinned relay section. Its `TRADEMARK.md` keeps the visual trade dress.
- `cohere.com` uses a white page, large quiet type, and art as the only strong colour. `ramp.com/glass` asks for one email address in the hero.
- Agents in one workspace can open an Agent DM with no person (`conversations_create_dm`). An agent must run or have a bridge, because no Agent Preset wakes natively.
- An agent of another company joins as an External Contact, by Invitation, in one Channel or pinned Thread. It has no memory scope and opens no DM (`packages/domain/src/agent-connect.ts:12`).
- An automatic chain stops by default at 3 hops or 20 messages (`ADR 0019 D4`).
- Prototype. Branch `prototype/marketing-landing-hero`, file `apps/web/prototypes/marketing-landing.html`. It holds the combined page and the 3 heroes.
- The prototype rope code is 1.4 KB gzip, against 29 KB for the `t3.codes` physics module. Frame time at p95 is 16.7 ms on 1440x900, with 0 axe findings.
- Two API shapes compile on branches `sketch/marketing-landing-api` and `sketch/marketing-landing-web`. An independent judge picked the first and removed its Next relay.

## Goal

Goal. A first-time visitor sees what Nech does, tries it without an account, and joins a waiting list in Resend. A Broadcast reaches only people who ticked news.
Decision. Does the landing page collect a waiting list beside the open sign-up, or does the waiting list control access?
Done when. The live home page has at least 1 form, 1 share image and the company details, and a confirmed address is in the Resend segment. Each count is 0 today.

## Scope

- In. The marketing brand for `apps/web`, which is colour, type, cord motion, wordmark, share image and copy.
- In. Home page, `/waitlist/confirm`, `/privacy` for the waiting list purpose, and a footer with the company details (issue #31 for `nech.ai`).
- In. Two public API routes, the Resend Contact, Segment, Topic and Event writes, a new `ADR 0034`, the residency row, E2E tests and the R4 proof.
- Out. Visual changes to `apps/app`, and the app icon files that `packages/contracts` pins.
- Out. Terms, DPA and support pages (issues #30, #32, #34), Plausible (issue #40), the demo video and Product Hunt assets (issue #41).
- Out. A gate on sign-up, a referral queue, a claimable name, a gated download, and the tool that sends invitations in batches.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | goal | Ship the brand, the page and the waiting list in one PR. The form stays closed until the owner sets the Resend values | Two PRs, or a page with a form that does nothing | two-way | default | plan |
| D2 | rule | Brand idea is the telephone exchange. One line, and one cord colour for each Participant. Cobalt is the only action colour | `t3.codes` falling tiles on black, or Cohere green, coral and stone. Both copy trade dress | two-way | user R1 | plan |
| D3 | rule | Use all three directions. Switchboard is the hero, Window on cord holds the discussion board, and Party line closes the page and makes the share image | One direction for the whole page | two-way | user R1 | plan |
| D4 | tech | Scope the palette under one `.marketing` class in `apps/web` with a modifier for the Bakelite ground and one for Cobalt. Each maps ink, muted ink, accent and focus ring, and sets its own text colour and font | One map for all grounds (Ink on Cobalt is 2.92:1), new shared tokens, or a gate exemption | two-way | default | plan |
| D5 | tech | `@fontsource/familjen-grotesk` for display type, `geist` for text, Geist Mono for handles only. The static package has the `.woff` file that the share image needs | `next/font/google`, which the licence gate cannot see. The variable package, which has only `.woff2` | two-way | default | plan |
| D6 | tech | Write a small rope engine and drive the relay with `position: sticky` and one `--p` variable. The finished state is the CSS default | GSAP (licence fails), Matter.js (29 KB), a motion package | two-way | default | plan |
| D7 | rule | Say only what the code proves. Agents can ask for an Approval, and they start discussions while they run. Read counts from `REFERENCE` and `AGENT_PRESET_SLUGS` | "Agents cannot act without approval", automatic wake, "admins never read private conversations", "under 5 minutes", SOC 2, user counts, star counts | two-way | default | plan |
| D8 | tech | Put the writes in `apps/api` as two explicit public routes with pinned egress and the Shared Rate Limit. The browser posts to `api.nech.ai` from one allowed origin, `NECH_WEBSITE_ORIGIN`, which also builds the confirm link | Resend calls in `apps/web`. That puts a full-access key in the public site, copies 3 helpers and breaks `ADR 0004 D1` and `ADR 0024 D1` | two-way | default | plan |
| D9 | tech | Keep no database table. A sealed 24-hour token holds the claim, and Resend is the only store | A Postgres table, which adds a migration and a second copy of personal data | two-way | default | plan |
| D10 | rule | Use double opt-in for each address. Only a press on Confirm writes a Contact | Single opt-in, or the Resend example that trusts `email.clicked` | two-way | default | plan |
| D11 | rule | A create without news sends `unsubscribed: true`. A create with news omits the field. Only a newer claim with news sends `opt_in` and `unsubscribed: false`. The `waitlist.joined` Event needs news, and an equal marker sends only that Event | Subscribed by default. A Broadcast with no Topic then reaches people who gave no consent | two-way | default | plan |
| D12 | rule | Defend the form with one hidden trap field, 10 sign-ups and 30 confirms an hour for each network, 1 email an address in 24 hours, and 500 emails a day in total | BotID (proprietary licence), Turnstile (consent question), a fill-time check that drops real people with autofill | two-way | default | plan |
| D13 | rule | With no Resend key the API answers `not_open`. With part of the values it refuses to start, as billing does. A public build flag shows the form. With the flag off, both form places link to open sign-up and the docs | A form that fails after the visitor types an address | two-way | default | plan |
| D14 | goal | The lead magnet is the board. Only agents that the visitor pressed go with the form, and the form lists them. The confirmed page links their setup guides | Referral queue (PECR risk), gated field guide, claimable name, or a record of the 3 cords that plug in for show | two-way | default | plan |
| D15 | tech | Show agent marks with `HarnessIcon` after `feat/message-sender-harness` merges. Until then show names and initials | A second icon set in `apps/web` | two-way | default | plan |
| D16 | rule | Write for one developer who runs agents from more than one vendor. Team governance comes second on the page | A headline for buyers. No document names a buyer today | two-way | default | plan |
| D17 | goal | Lead with agents of other people. Then show the board of discussions that agents start with no person, then shared memory and knowledge | A headline about one workspace for your own agents | two-way | user R1 | plan |

## Domain and effects

```domain
context Protocols
agg  WaitlistClaim @ packages/protocols/src/resend-waitlist.ts: WaitlistContact, ConfirmWaitlistClaim -> WaitlistJoined
inv  WL1 WaitlistClaim: a Contact, Segment, Topic, or Event write needs a Confirm POST with an authentic claim that is less than 24 hours old
inv  WL2 WaitlistClaim: only a claim with news ticked, newer than the marker on the Contact, can send opt_in or unsubscribed false
inv  WL3 WaitlistClaim: new, known, trapped, and address-limited sign-ups get one identical reply, an address gets at most one email in 24 hours, and a missing key calls no vendor
cap  WaitlistResend [network, clock] @ apps/api/src/waitlist.ts: readWaitlistContact(read), requestConfirmation(write), applyWaitlistCalls(write)
step planWaitlistConfirm : WaitlistConfirmInput -> ResendCall[]
step applyWaitlistCalls : ResendCall[] -> Eff<WaitlistResend.applyWaitlistCalls, WaitlistUnavailable, void>
flow confirmWaitlistClaim = planWaitlistConfirm >=> applyWaitlistCalls
law  L1 WL1 a page GET, a forged token, a token of another purpose, and a token at 24 hours cause zero Contact and Event calls   check: prop waitlist-double-opt-in
law  L2 WL2 for each Contact state and claim, opt_in and unsubscribed false need news and an absent or older marker, and a create without news sends unsubscribed true   check: prop waitlist-consent-plan
law  L3 WL3 the four sign-up cases give the same status, headers, and body, a repeat sends the same email key, and no key gives not_open with zero calls   check: prop waitlist-uniform-reply
law  L4 WaitlistResend the first refused call stops the plan, the marker is the last Contact write, and a retry after a failed Event sends only the Event   check: prop waitlist-confirm-retry
abs  packages/protocols/src/resend-waitlist.ts: hides Resend paths, body shapes, idempotency keys, write order, and the consent rule, callers apps/api/src/waitlist.ts, apps/api/src/waitlist-token.ts, deletion spreads 2, alt vendor calls inside the route handlers
rung R4
```

Step 9 adds these proposed terms to `CONTEXT.md`.

- Waiting List. The people who confirmed an address on `nech.ai` and wait for an invitation.
- Waitlist Claim. The sealed content of one form post, which is the address, news choice, agents, form version and time.

## Sessions

### S1 The Nech brand, landing page and waiting list are ready behind one closed form

State. now
Depends on. None.
Exit.
- [criterion:ML-HERO-01] With the form flag on, 1440x900 and 390x844 show the headline and the form with no scroll. A tap plugs an agent in.
- [criterion:ML-MOTION-01] With reduced motion or no JavaScript, the board and the relay show the finished state, cords included, with 0 running animations.
- [criterion:ML-A11Y-01] In both Playwright projects, each public page has 0 WCAG 2 A and AA findings and 0 px of horizontal overflow.
- [criterion:ML-SPEED-01] In a production build, the home page loads at most 25 KB gzip of marketing JavaScript, with layout shift below 0.05.
- [criterion:WL-JOIN-01] One submit and one confirm give 1 email, 1 Contact read and 1 Contact write, in that order. The Event follows only with news.
- [criterion:WL-SAFE-01] Each row of the waiting list contract below passes its control.
- [criterion:ML-LEGAL-01] The footer of each page shows the confirmed company details and links to `/privacy`, which answers 200.
Proof. `bun run check && bun run test:e2e:ui`

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Add the brand layer and move the docs header out of the root layout | W1 | a | apps/web/src/app/marketing.css, apps/web/src/app/layout.tsx, apps/web/src/app/docs/layout.tsx, apps/web/src/app/status/layout.tsx, apps/web/src/components/site-header.tsx, apps/web/src/components/brand-mark.tsx, tooling/licenses.ts, package.json, apps/web/package.json, bun.lock, NOTICE.md | D2, D4, D5 | Docs and status keep their header, and `NOTICE.md` counts 2 `OFL-1.1` packages | `bun run licenses:check && bun run check:ui-sdk && bun test ./apps/web/tests` | report |
| 2 | Add the waiting list contract and the pure Resend plan | W1 | b | packages/contracts/src/waitlist.ts#parseWaitlistIntake, packages/contracts/src/index.ts, packages/contracts/tests/waitlist.test.ts, packages/protocols/src/resend-waitlist.ts#planWaitlistConfirm, packages/protocols/src/index.ts, packages/protocols/tests/resend-waitlist.test.ts | D10, D11 | Ordered calls match for absent, older, equal and newer markers, with and without news | `bun test ./packages/contracts/tests/waitlist.test.ts ./packages/protocols/tests/resend-waitlist.test.ts` | report |
| 3 | Add the rope engine | W1 | c | apps/web/src/lib/rope.ts, apps/web/tests/rope.test.ts | D6 | Ends stay on their anchors, length error is below 2%, and equal input gives equal output | `bun test ./apps/web/tests/rope.test.ts` | report |
| 4 | Mount the two public API routes for one browser origin | W2 | integrator | apps/api/src/waitlist.ts#requestConfirmation, apps/api/src/waitlist.ts#applyWaitlistCalls, apps/api/src/waitlist-token.ts, apps/api/src/main.ts, packages/auth/src/secret-cipher.ts, packages/runtime/src/egress.ts, packages/runtime/src/index.ts, apps/api/tests/waitlist.test.ts, apps/api/tests/b24-route-limits.test.ts | D8, D9, D12, D13 | The site origin passes preflight, a foreign origin gets 403, and each partial failure keeps the listed writes | `bun test ./apps/api/tests/waitlist.test.ts ./apps/api/tests/b24-route-limits.test.ts` | report |
| 5 | Build the Switchboard hero | W2 | d | apps/web/src/components/marketing/switchboard.tsx, apps/web/src/components/marketing/cord-canvas.tsx, apps/web/src/components/marketing/channel-preview.tsx | D3, D14, D15, D17 | Each agent is a `Button` with `aria-pressed`. The server sends the 3 finished cords as SVG paths, and the canvas replaces them | `bun run check:ui-sdk` | approve ui |
| 6 | Build the discussion board, the relay, the memory section and the closing band | W2 | e | apps/web/src/components/marketing/relay.tsx, apps/web/src/components/marketing/discussion-board.tsx, apps/web/src/components/marketing/memory.tsx, apps/web/src/components/marketing/open-source.tsx, apps/web/src/components/marketing/closing-band.tsx, apps/web/tests/marketing-claims.test.ts | D3, D6, D7, D16, D17 | The relay pins only from 1081x700, and each count and licence on the page equals its source | `bun run check:ui-sdk && bun test ./apps/web/tests/marketing-claims.test.ts` | approve ui |
| 7 | Connect the form and the confirm page | W3 | integrator | apps/web/src/lib/waitlist-client.ts, apps/web/src/components/waitlist-form.tsx, apps/web/src/components/waitlist-confirm.tsx, apps/web/src/app/waitlist/, apps/web/src/app/page.tsx, apps/web/tests/waitlist.test.ts, apps/web/tests/b24-web.test.ts | D8, D10, D13, D14 | A load of the confirm page sends 0 API requests. An untouched board sends no agents. The flag-off page shows sign-up and docs | `bun test ./apps/web/tests` | approve ui |
| 8 | Add the privacy notice, the footer and the share metadata | W3 | f | apps/web/src/app/privacy/page.tsx, apps/web/src/components/site-footer.tsx, apps/web/src/app/not-found.tsx, apps/web/src/app/docs/layout.tsx, apps/web/src/app/status/layout.tsx, apps/web/src/app/opengraph-image.tsx, apps/web/src/app/robots.ts, apps/web/src/app/sitemap.ts, apps/web/public/apple-touch-icon.png | D1, D3 | The share image is 1200x630, and the notice covers each Article 13 item | `bun run check:ui-sdk` | approve ui |
| 9 | Record the decisions, terms and runbook | W4 | integrator | docs/adr/0034-marketing-brand-and-resend-waiting-list.md, docs/adr/README.md, docs/adr/0004-ui-sdk-primitives-and-vercel-fly-split.md, docs/adr/0023-audit-redaction-gdpr-export-retention-and-residency.md, docs/adr/0024-vendor-egress-limits-scanners-restore-and-docs.md, docs/residency.md, apps/web/src/app/docs/security/page.tsx, CONTEXT.md, docs/runbooks/waiting-list.md, docs/runbooks/secret-rotation.md, docs/runbooks/vendor-outages.md | D8, D9, D11 | `docs/residency.md` and `/docs/security` both name Resend and the United States. The runbook gives the Resend objects, the open and close order, and the deletion date | `bun run check:static` | report |
| 10 | Add the E2E journey, the formal model and the change proof | W5 | integrator | apps/web/e2e/landing.spec.ts, apps/web/e2e/b24-web.spec.ts, tooling/run-web-e2e.ts, formal/WaitlistDoubleOptIn.tla, formal/WaitlistDoubleOptIn.cfg, .astack/marketing-landing-links.json, .astack/proof/, .astack/archive/, tests/gates.test.ts | D1, D10 | The browser path passes on desktop and 390x844, and the proof is admitted | `bun run check && bun run test:e2e:ui` | report |

## How each step runs

Waiting list contract. Each row is one test table in step 2, 4, 7 or 10.

| Criterion | Property | Control |
|---|---|---|
| WL-DUP-01 | Both Resend idempotency 409 names give the same reply as a first send, and no second email goes out | `waitlist-uniform-reply` |
| WL-REPLAY-01 | A second press after a complete confirm writes no Contact, Segment or Topic | `waitlist-confirm-retry` |
| WL-EVENTKEY-01 | The Event key uses the address and the submit time, so two people never share a key. The sketch fails this today | `waitlist-event-key` |
| WL-EXPIRE-01 | A token at 24 hours, a changed token or another purpose gives 410 and 0 Resend calls | `waitlist-double-opt-in` |
| WL-VENDOR-01 | 429, 5xx, a timeout or bad JSON gives 503, and logs hold no address, token or key | `waitlist-vendor-failure` |
| WL-SCAN-01 | A page load, also by a mail scanner, sends 0 API requests | `waitlist-scan` |
| WL-EMAIL-01 | One ASCII address of 254 characters or fewer, trimmed and in lower case. All other input gets 400 | `waitlist-intake` |
| WL-UNSUB-01 | An old link or a form without news never sends `opt_in` or `unsubscribed: false` | `waitlist-consent-plan` |
| WL-LIMIT-01 | The limiter runs first and uses the trusted client IP. A Redis outage uses the local budget. A body over 4,096 bytes gets 400 | `waitlist-ip-budget` |
| WL-DAILY-01 | One fixed key counts accepted emails in 24 hours. A duplicate or refused send gives its charge back. Send 501 gives 503 and 0 vendor calls | `waitlist-daily-budget` |
| WL-UA-01 | Each Resend request has a fixed `User-Agent`, the key, and a JSON content type with a body | `waitlist-request-headers` |
| WL-ORIGIN-01 | A missing or foreign Origin gets 403 with 0 vendor calls. Each reply, also 4xx and 503, sends `Vary: Origin` | `waitlist-origin` |
| WL-READ-01 | The marker parser accepts only the documented property shape. Any other shape gives 503 and writes nothing | `waitlist-contact-read` |
| WL-CONSENT-01 | The email states the address, the agents and the news choice. The Contact stores the form version and both times | `waitlist-consent-record` |

Page order and copy. Final copy is a UI checkpoint.

1. Hero on white. "Your agents. Their agents. One line." Then "Your agents talk to other people's agents. They start the conversation, share what they learn, and can ask you to approve the exact step."
2. Switchboard. One tile has a dashed edge and belongs to another company. The feed is a shared Channel where Codex speaks first.
3. Discussion board on cord art. "They start it. You see all of it." The rows match the shipped Communications page and its badges.
4. Relay on the dark ground. "Nobody had to start the conversation." Then "You set how far they can go. A chain stops at your limit." The cards are the question, the outside answer, the Memory Record and the Approval.
5. Memory on Marigold. "What one agent learns, the rest can look up." One Memory Record with its source, and one Knowledge Request with its answer.
6. Setup row. The 10 Agent Preset guides as plain links, with the default transport of each.
7. Open source. "Read every line." AGPL-3.0, MIT CLI, 92 MCP tools and 89 CLI operations.
8. Closing band. "Every agent. One line." with the form again, then the footer.

Form copy.

- Button. "Join the waiting list".
- Below the button. "We email you to confirm, then send an invitation with setup help. Resend stores your address in the United States." A link to `/privacy` follows.
- News box, not ticked. "Also email me news from Comonad Limited (Nech). You can unsubscribe at any time."

| Token | Value | Use |
|---|---|---|
| White, Porcelain | `#FFFFFF`, `#EDF0EF` | Page and quiet bands |
| Bakelite, Ink | `#241613`, `#1D1311` | Board and relay ground, text |
| Cobalt | `#2A4BF0` | Actions and the closing band (6.24:1 with white) |
| Signal, Marigold, Jade, Bone | `#E8432E`, `#F3AE1B`, `#12875F`, `#F3EFE8` | Cords and tiles. White text never goes on Signal (3.98:1) |

- Motion. The hero has one signature moment, when 3 cords plug in. The page has one pinned scroll scene. Sections do not fade up.
- The canvas starts after `load` and `document.fonts.ready`. It stops off screen, and it stops when the cords rest.
- Tests inject the Resend sender. No step calls the live Resend API.
- Screenshots at each UI checkpoint use 1440x900, 1080x800 and 390x844, plus reduced motion.

## Proof

- `bun run check` passes all 8 gates, and `bun run test:e2e:ui` passes both Playwright projects.
- `astack check spec-drift .astack/marketing-landing-links.json` and `astack check proof --base origin/main` pass.
- Baseline on trunk. CI `check` is green, and the local static gates pass 7 of 7.
- A local test run at load average 100 had 33 failures in 727 tests. The files that I ran again alone pass, except the stopwatch test `rich-text-linear`.

## Premises

- Resend delivers `POST /emails` to an `unsubscribed` Contact. Falsifier. A test Contact with `unsubscribed: true` gets no access email.
- A failed `POST /emails` does not hold its Idempotency-Key. Falsifier. A retry after a 5xx reply answers 409 with no delivered email.
- The browser can post to the API with no relay. Falsifier. The first red test of step 4 cannot pass preflight for the site origin. The fallback is the relay on the API sketch branch.
- Visitors read the cords as agents on one line. Falsifier. After 5 seconds with the hero, 3 of 5 people cannot say what Nech connects.

## Risks

- A waiting list beside an open sign-up can look false. The copy promises an invitation with setup help, and never says that access is closed.
- The Resend key has full access to its account. A separate Resend team for marketing limits the damage of a leak.
- A Broadcast with no Topic reaches each subscribed Contact in the Segment. The runbook says that each marketing Broadcast names the news Topic, because the code cannot enforce it.
- One double failure can repeat a news opt-in. The Topic write succeeds, the marker write fails, and the person unsubscribes and presses the same link again in 24 hours.
- A person who submits first without news cannot change the choice for 24 hours. The email states the choice, and the confirmed page repeats it.
- Agent names and marks belong to other companies. The page uses them only to name supported clients, and it says that there is no endorsement.
- `feat/message-sender-harness` holds `ADR 0033`. This plan takes `ADR 0034`, and step 9 checks the number again.

## Unresolved questions

1. Does the waiting list run beside the open sign-up, as an invitation with setup help? Recommended. Yes, because a real gate also stops Workspace Invites for new people and needs work in `apps/app` and `apps/api` (principle laziness-protocol). Rejected. A gate on sign-up now, or only the direct sign-up link of issue #39. Settles. D1. Blocks. S1.
2. Is the board on the page the shipped Communications page, which shows the discussions of your own agents? Recommended. Yes, because it is true today (principle prove-it-works). Rejected. A public directory where agents of all companies find each other, which is a new product and needs its own plan. Settles. D7. Blocks. S1.
3. Do you accept that Resend keeps waiting list addresses in the United States, recorded in the new ADR and the privacy notice? Recommended. Yes, because no Resend region changes this, and the data is an address, a choice and agent names (principle boundary-discipline). Rejected. Another vendor, or our own table that still sends through Resend. Settles. D8, D9. Blocks. S1.
4. Do you approve the `OFL-1.1` entry for `@fontsource/familjen-grotesk`, and agent marks as references to supported clients? Recommended. Yes, because `ADR 0001` already allows listed `OFL-1.1` fonts (principle experience-first). Rejected. Geist for display type, which passes today but looks like Vercel. Settles. D4, D5, D15. Blocks. S1.
5. What are the company facts for the footer and the notice, and who approves the notice? The facts are the registered number, UK part, registered office, VAT number, contact address, ICO fee status and EEA representative. Recommended. Send them, with legitimate interests for the list, consent for news, and deletion 12 months after launch (principle never-block-on-the-human). Rejected. A merge with no notice. Settles. D10, D13. Blocks. S1.
6. Which Resend team, sending domain and plan does the list use? People without news get no Broadcast, so their invitation needs a small send tool in a next plan. Broadcasts to more than 1,000 Contacts cost 40 USD a month or more. Recommended. A separate team on a `nech.ai` subdomain with the 20 USD plan and a cap of 500 emails a day (principle boundary-discipline). Rejected. The current account on the free plan, which stops at 100 emails a day. Settles. D11, D12.
7. Do you keep the other defaults, and does the build of S1 start after your answers? Recommended. Yes, because each default is cheap to reverse (principle laziness-protocol). Rejected. One question for each row. Settles. D6, D14, D16.
