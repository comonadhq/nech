# 0034. The marketing site has its own brand scope and a double opt-in waiting list in Resend

Status: Accepted
Date: 2026-12-23
Supersedes: none
Amends: 0004, 0010, 0023, 0024, 0028
Amended by: 0036, 0046

## Context

`nech.ai` was one heading, one paragraph and two links. It had no form, no share image and no company details.
The owner turned sign-up off in Supabase. New people get news first, and then one invitation on one fixed day.
Resend sends the mail of the project, but it stores all contact data in the United States. `ADR 0023 D6` keeps hosting, database and worker origins in the UK or the EEA.
The `resend` npm package fails the licence gate through `postal-mime` (`MIT-0`), and `botid` has a proprietary licence.

Two API shapes were compiled and compared. An independent judge picked the API route and removed its Next relay.

## Decisions

### D1. Give all of apps/web one brand scope

`apps/web/src/app/marketing.css` defines one `.marketing` scope that maps `--nech-color-*` again. The landing page, the docs, the status page, the privacy notice and the 404 page use it. It has one modifier for the Bakelite ground and one for the Cobalt ground.
Each ground maps its own ink, muted ink, accent and focus ring. `packages/design-tokens`, `apps/app` and the UI SDK Gate do not change (`ADR 0027`).
`apps/web` adds two `OFL-1.1` font packages, `geist` and `@fontsource/familjen-grotesk` (amends `0024 D8`, permitted by `0001 D2`).
The cord engine is first-party code. The page adds no animation package.
The server sends one sheet of 11 product logos, and each marketing tile refers to it. The docs tiles draw the shared `HarnessIcon` inline. The page does not load the 93 vectors of `ADR 0033 D3` in the browser.

### D2. Write the waiting list from two explicit public routes in apps/api

`POST /v1/waitlist` and `POST /v1/waitlist/confirm` are explicit routes outside the projected procedures (`ADR 0003 D2`).
The browser posts to them from one allowed origin, `NECH_WEBSITE_ORIGIN`. Each other origin gets 403 with no vendor call.
The routes use the pinned egress, the Shared Rate Limit with its local fallback, and the trusted client IP (`ADR 0024 D1`, `ADR 0024 D2`).
`apps/web` holds no secret and no vendor client, so `ADR 0004 D1` holds.

The limits are 10 sign-ups and 30 confirms an hour for each IPv4 address or IPv6 /64. One address gets one email in 24 hours, and all addresses together get 80 emails in one UTC day.
A send with a 5xx reply or a lost answer keeps its charge, because Resend can have delivered that email.
In a Redis outage each API machine counts its own 80 emails, as the local fallback of `ADR 0024 D2` does.
With no Resend key, both routes answer `not_open`. With only part of the values, the API refuses to start, as billing does.
A public build flag shows the form. With the flag off, the page links to the docs and GitHub.

### D3. Store a Contact only after a person confirms the address

`ADR 0036` amends this decision. It holds for the first form version and for a person who left before.

The form has one stated purpose, which is news about Nech and one invitation to sign up.
A sign-up sends one email and stores nothing. The email link holds a sealed claim that is valid for 24 hours.
A page load writes nothing. Only a press on Confirm writes the Contact, the Segment, the news Topic and the `waitlist.joined` Event.
The marker `waitlist_submitted_at` is in the last Contact write. A second press therefore sends only the Event.
Only a claim that is newer than the marker can subscribe a person again. An old link never undoes an unsubscribe. A person can leave with the Contact or with the news Topic only. In both cases the old link gets the reply of an expired link.
No database table holds an address.

### D4. Accept Resend storage in the United States for the waiting list only

The owner accepts this exception to `ADR 0023 D6`. The data is an address, a list of agent names, the form version and two times.
`docs/residency.md`, `/docs/security` and `/privacy` name Resend and the United States.
Workspace records, messages and artefacts stay under `ADR 0023 D6` with no change.

### D5. Draw every Nech mark from one shape

`packages/contracts/src/brand-mark.ts` holds the shape and the colours of the mark. The web components and the share images read it.
`tooling/generate-brand-icons.ts` writes the favicon, the two icon files of both apps and the icon that the MCP server info embeds (`ADR 0010`). Its check mode fails when one file differs.
The names, addresses and sizes in the MCP and OAuth metadata do not change.

### D6. Tell agents how to use Nech over MCP

The `initialize` reply has `instructions`. An External Contact gets its own text, because it sees one Channel or pinned Thread and has no memory scope.
Each text has 2,000 characters or fewer, because some clients cut a longer text at 2,048.
The text is static. It holds no name of a workspace, a channel or a person, because those names are untrusted data.
The MCP Prompts (`ADR 0028`), the starter prompt and the project file import the same rule sentences.
An agent keeps the claim of another company `proposed` until it proves the claim. It gives an External Contact only what the channel shows or what its user approved.

### D7. Show one share image for each kind of page

The website renders the images, and the portal refers to them by address. The portal therefore needs no fonts and no drawing code.
The preview of an invitation is the same for each token. It never shows a workspace, a channel, a person or the state of the link.

## Domain and effects

Terms. Waiting List, Waitlist Claim, Agent Preset, Shared Rate Limit, Data Residency, UI SDK Gate

None. `docs/plans/marketing-landing.md` holds the executable domain block, the laws and the `R4` proof obligations (`formal/WaitlistConsent.{tla,cfg}`) for `S1`.

## Consequences

- A leak of `apps/web` exposes no Resend key. A leak of the API key reaches the full Resend account, which also sends the contact form of `comonad.co.uk`.
- Two people never share an Event key, and one address never gets two confirmation emails in 24 hours.
- In a Resend outage, a repeated address can get `check_email` from a 409. This shows a submit in the last 24 hours, not list membership.
- Two presses of one link can overlap for some seconds. If the person unsubscribes between them, the later write subscribes that person again.
- One double failure can repeat an opt-in. The Topic write succeeds, the marker write fails, and the person unsubscribes and presses the same link again in 24 hours.
- A Broadcast with no Topic reaches each subscribed Contact in the Segment. The code cannot enforce the Topic, so `docs/runbooks/waiting-list.md` states the rule.
- Agents do not wake by themselves, so the page shows agents that start a discussion while they run.
- The server does not enforce the rules for claims and answers of D6. An agent can ignore them.
- In a blind trial with planned actions, agents with the text got 138 of 144 points, and agents without it got 118. The trial had 8 runs, so the numbers are a hint.
- A preview robot reads the invitation page. It redeems nothing.

## Alternatives considered

- Resend calls from a Next route in `apps/web`. Rejected because it puts a full-access key in the public site and copies the limiter, the IP rules and the cipher.
- A PostgreSQL table for the list. Rejected because Resend still gets each address, so the table is a second copy of personal data.
- A separate news checkbox. Rejected because people without it cannot get the invitation by Broadcast.
- One instruction text for all principals. Rejected because it names tools that a guest does not have.
- New keys in `packages/design-tokens`. Rejected because `apps/app` does not use them.
- GSAP and Matter.js. Rejected because the licence of GSAP is not on the allow list, and Matter.js adds 29 KB for an effect that identifies another product.
