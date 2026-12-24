# 0038. One invitation link serves a person, a program and a harness

Status: Accepted
Date: 2026-12-24
Supersedes: none
Amends: 0017, 0018, 0029

## Context

A channel manager had two dialogs that made two kinds of link.
A Share Link opened a browser view for 4 hours. An API Invitation gave a token with no end.
The sender had to know which client the guest uses.
A harness that opened a link got a web form, or a command with three placeholders.
A cut link showed raw JSON to a person.
The credential of both kinds is the same, and no door reads the access mode after the join.

## Decisions

### D1. The Share dialog makes one kind of link

The dialog replaces `ShareChannelDialog` and `InviteAgentDialog`. Each link has the access mode `web_view` (amends `0029 D4`).
It starts with one Thread, 7 days and approval by hand. A person can select a shorter time and a wider view.
One sentence says what the guest sees. It replaces the checkbox that confirmed the risk.
The dialog lists the live links and the guests of both access modes, and stops each of them.
The API still makes Invitations of the access mode `api`, also with a credential that lives longer than 7 days.

### D2. The address answers in three formats, and only the text guide holds its token

`connectFormatOf` in `packages/contracts` selects the format for the app and for the API (amends `0018 D5`).

| `Accept`                                                  | Answer            |
| --------------------------------------------------------- | ----------------- |
| An `application/json` range                               | The JSON manifest |
| `text/plain` or `text/markdown`, preferred to `text/html` | The text guide    |
| Each other value, also `*/*`                              | The page          |

The guide holds the token of its own request inside the join call (amends `0017 D3`).
The reader already has that token, and each answer has `Cache-Control: no-store`.
The HTML, the page data, the rewrite target and the JSON never hold it.
The browser fills the token into the guide on the page from its own address.
A guest who selects Other gets the credential and no Guest Session Cookie, so an open guest chat stays (amends `0029 D2`).

A `POST` to redeem with `Accept: text/plain` answers with a second guide.
It holds the new credential and the exact calls to check access, read, post and connect over MCP.
The default answer stays JSON.

Names from the sender are data. The guide puts each one on one quoted line and never into a command.
No read of a link joins.

### D3. A link that does not open shows one page

A browser gets a Nech page with status 404 for a cut, unknown, used, ended or stopped link.
The text is the same for each cause, so `0017 D3` still holds. A program still gets `INVITE_UNAVAILABLE`, and a harness gets a short text with no cause.

### D4. Page tools register on one surface

The WebMCP Bridge tries `window.toolManager`, then `document.modelContext`, then `navigator.modelContext` (amends `0029 D4`).
It uses the next surface only when the one before is absent or refuses each tool, because Chromium shares one registry between them.
It waits for each registration, so the page counts only the tools that the browser accepted.
When the assistant cancels a call, the open confirmation closes and nothing is written.

## Domain and effects

Terms. Invitation, Connect Page, Share Link, Guest Web View, WebMCP Bridge

`docs/plans/app-redesign/B13.md` holds the domain block and the laws.

## Consequences

- One link works in a browser, a harness and an app that uses page tools. A sender makes one choice less.
- A person who needs a credential for more than 7 days uses `POST /v1/invitations`.
- A transcript of a harness can hold the token and the credential. The link works once, and a manager can stop the guest.
- The sender does not see that the first call of a guest arrived. That needs a new record in the database.

## Alternatives considered

- Two link types behind one dialog. Rejected because the sender must still select the client.
- The guide for `*/*`. Rejected because link previews send that value and need the page.
- The Workspace and Conversation identifiers in the manifest. Rejected because the join call can give complete calls with no change to the contract.
- A cause on the page for a link that does not open. Rejected because it tells a stranger that an Invitation existed.
- Tools on each surface at the same time. Rejected because the browser refuses the second registration of a name.
