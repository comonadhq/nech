---
plan: workspace-address
tier: standard
status: active
home: repo
tracker: none
delegate: on
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S1]
reviewed: 2026-12-27
terms: [Workspace, Workspace Slug, Conversation, Message]
---

# Keep a chat open when its Workspace address changes

A person can be writing in a chat when the owner changes the Workspace Slug. Another Workspace can take the old address at once.

## Goal

Goal. The person decides when to open the new address. The same chat keeps their text.
Decision. How does the open tab find the Workspace again?
Done when. A member can return to a live chat with their draft, even if the owner changes the address twice.

## Scope

- In. The owner who changes the address and a member with a page already open.
- In. A second move, a return to the original address, reuse by another Workspace and loss of access.
- Out. Redirects for old bookmarks, changes to sign-in and a new Settings page.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | rule | Look up the Workspace ID in the signed-in person's memberships | Use the old address, which another Workspace can take | two-way | delegated | ADR 0031 D2 |
| D2 | rule | Pause live updates and wait for **Open the new address**. Read the membership again on that press | Follow the first answer automatically, even when the owner has moved the Workspace again | two-way | delegated | ADR 0031 D2 |
| D3 | rule | Keep the draft in the same tab. Retry a refused Message only on a separate press with its first key | Send the Message when the chat opens | two-way | delegated | ADR 0043 D12 |

## Domain and effects

```domain
context Surface
agg  OpenWorkspace @ apps/app/src/components/chrome/mobile-shell-bar.tsx: WorkspaceChromeShellProps
inv  WA1 OpenWorkspace: the tab can follow only its own Workspace while the person is still a member
inv  WA2 OpenWorkspace: the person chooses when to open the address and when to retry a Message
inv  WA3 OpenWorkspace: a restored address resumes live updates in the same chat with the draft
law  L1 WA1 the current membership decides the address even after reuse   check: prop address-live-membership
law  L2 WA2 a refused Message waits for Retry and uses its original key   check: prop address-old-send
law  L3 WA3 the first missed Message and the next live Message appear after restoration   check: prop address-restored
rung R4
```

## Sessions

### S1 Preserve the open chat

State. now
Depends on. None.
Exit.
- `[criterion:ADDRESS-01]` The signed-in person gets a new address only for the expected Workspace ID in their memberships. Reuse of the old address cannot send a Message to another Workspace. A person who lost access sees the access notice. A new person in the same browser gets a fresh page without the draft of the first person.
- `[criterion:ADDRESS-02]` A rename and a live update leave the tab in place. The owner and a member can see their draft and choose **Open the new address**, also on a phone. The rules editor keeps an unsaved change while the notice is open. A further move leads to the latest address.
- `[criterion:ADDRESS-03]` When the owner restores the original address before the press, the chat shows the missed Message and the next live Message. The URL and draft stay in place.
- `[criterion:ADDRESS-04]` Opening the new address sends nothing. A Message refused before the write waits for **Retry** and keeps its original key.

Baseline. An open member tab lost the live chat after a move. The owner left the page without a press. On restoration a successful membership check left the notice open and the chat offline.

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Check the Workspace ID before using the address | W1 | d | apps/app/src/lib/active-workspace.ts, apps/app/src/lib/workspace-shell.ts, apps/app/src/lib/route-helpers.ts | D1 | `[control:address-live-membership]` passes | `bun run test` | report |
| 2 | Keep the tab open and check the address on a press | W2 | d | apps/app/src/components/workspace-chrome.tsx, apps/app/src/components/chrome/mobile-shell-bar.tsx, apps/app/e2e/workspace-address.spec.ts | D2, D3 | `[control:address-restored]` and `[control:address-old-send]` pass | `bun run test:e2e:ui` | report |
| 3 | Check the model and the workflows | W3 | integrator | formal/, docs/product/workflows/ | D1, D2, D3 | The model and its negative controls pass | `astack check proof --base origin/main` | report |

## Proof

- Before the restoration repair, the server returned 200 with the expected person and Workspace IDs. The tab still showed the notice and missed the next Message.
- Two account changes stalled because a page refresh waited for every chat and AI list. Even with the first person's address check complete, a delayed list blocked the next layout. The tab now waits only for the address check. The tests hold all other calls until the new layout causes a full page load.
- The rules editor also asked for a page refresh on its own. A membership change opened a missing page and a policy change requested the old address. Both updates now ask for the same address check as the chat.
- A WebKit run found a move between that check and the page read. Holding the page request through a rename reproduced the missing editor in Chromium. The page read now carries the Workspace ID as well. The browser checks both a released address and one that another Workspace of the same person has taken.
- A second move during the press opened a different Workspace with an empty field. The test holds the page request until another Workspace takes the chosen address. The tab now shows the draft and offers the button again. A fresh bookmark opens the other Workspace with an empty field.
- The first six address cases passed in Chromium, WebKit and Firefox. The restored chat kept the text and URL and showed the missed Message and the next live Message.
- Before the merge of main, 42 navigation, theme and phone cases passed. A network change interrupted one menu test. The phone walk reached its time limit on two different pages and passed alone in 56.3 seconds at its original 60-second limit.
- Before the account and page refresh changes, 329 unit tests, 15 Chromium cases and the six address cases in both WebKit and Firefox passed. They include access loss, address reuse, the page refresh queue and the chat and upload changes.
- The browser suite now covers eleven address cases and four account changes. It holds the requests at each step. A fresh visit opens the Workspace with the current address and shows none of the text from the other tab.
- At 390 and 1440 px the button and draft stayed in view in both themes. The accessibility checks found no violations. The phone check used a browser viewport.
- The model checks the move, the membership at the next press and the original key on a retry. Eight negative controls cover early navigation, a different Workspace, an outdated address, a missed reconnection, an automatic send, a replaced key, lost membership and a lost draft.

## Premises

- The list of memberships contains the current Workspace ID and Workspace Slug. A missing membership gives no destination.

## Risks

- The owner may change the address again while the tab is open. Each press asks for the address again.

## Unresolved questions

None.
