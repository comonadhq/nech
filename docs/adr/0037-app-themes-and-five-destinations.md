# 0037. The app has two brand themes and reaches each page from five destinations

Status: Accepted
Date: 2026-12-24
Supersedes: none
Amends: 0004, 0021, 0026, 0035
Amended by: 0041, 0042

## Context

`apps/app` had one light theme in slate and blue, while `nech.ai` uses cobalt and bakelite (`ADR 0034 D1`).
An owner with an agent saw 14 views and 26 fixed controls in the sidebar.
The owner chose the direction in `docs/design/platform.md`. Nech is a shared place for people and all AI.

## Decisions

### D1. One set of token names holds a light and a dark value

`packages/design-tokens` keeps the shape of `designTokens.color` and adds `darkColorTokens` with the same keys.
The dark values apply only under `data-color-scheme`, which `ColorSchemeProvider` in `@nech/ui` puts on `<html>` before the first paint.
The theme follows the device until a person chooses one in the account menu. The browser keeps the choice.
`apps/web` never sets the attribute. Its `.marketing` scope pins the sidebar and shadow values that its app preview uses.
Brand icons mix their colour for the dark theme with `light-dark()` (amends `0035`).

### D2. One function gives the navigation of each role

`workspaceNavigation` returns Home, Work, People and AI, Library and Settings, and each one holds its pages.
The sidebar, the icon rail, the page tabs and the quick switcher read that function (amends `0021`).
Each URL stays the same. In the sidebar and the quick switcher, "Agent DMs" has the name "AI to AI" (amends `0026 D4`).

### D3. A page never writes its default selection to the URL

A late URL write cancels a click on another page. Only the choice of a person changes the URL.

### D4. A page with its own bar carries the way out, and the frame then shows no bar

On a phone, the frame and the chat had two bars, and 188 of 844 px went away before the first Message.
`FramePageBar` says how a person leaves the page: with the tabs or a link to More (D5), with "Back", or with "Back to Chats". The frame hides its own bar with CSS when it finds this bar, so the first paint is right.

- Home, Chats, Work, People and AI and More use the same bar. `--shell-top` of the frame gives the height of each page that fills the screen.
- Below 384 px, the bar of a list page takes out the spaces between its buttons, and below 352 px also the spaces of its text. Each button stays 40 px wide. The number of items that need the person, and its words, then stay complete.
- When nothing needs the person, Home says this in the bar only from 416 px. A smaller phone shows no number, as Work and People and AI do.
- An open item covers the list and the tabs on a phone. Its bar has Back.
- After a page change on a phone, the focus goes to the name of a page with its own bar. The control that had it is gone, or it is a tab.
- The name gets the space first. The number of guests is never cut, because a guest can belong to a different company.
- The other numbers show as a whole or not at all. The menu has the full name, the kind of the chat and all numbers in words.
- A private Channel has a lock in place of `#`, as in the sidebar.

### D5. On a phone, five tabs stand below the five main pages

A person with a phone needed two presses for each page, and saw no number before the first one.
The five tabs open Home, Chats, Work, People and AI and More. More is a page with one row each for Library, Settings, the Workspace and the account. It replaces the navigation drawer.

- Below More and on Connections and AI to AI, "Back" returns to the previous page in this Workspace. It skips steps inside the same group, so a switch from Memory to Artefacts does not send the person back through Library.
- When no such step exists in this document, More replaces the current page. Adding a step would let the browser take the person back to the page they just left. Chats keep their own return rule (`0043 D10`).

- The bar of a page has the mark for the tabs. This one mark shows the tabs, sets `--shell-bottom` for the height of the page, and hides the link to More in the top bar. An old link of Home that shows a chat has no mark, so it still has a way out.
- No tab stands below an open item that covers the page, or below a chat. The page then ends at the lower edge.
- A window with a height below 480 px has a link to More in place of the tabs. Without tabs, More also lists the other four main pages. A phone on its side, a zoom of 200 percent or a keyboard makes a window so low, and the content then needs the space. The width does not decide, so a phone that stands always has the tabs. From a width of 768 px, a page has the sidebar. A rule for "while a person writes" moved the page under the finger, because a press takes the focus away.
- Home shows what needs the person. Chats shows Mentions in Channels and new Messages in direct Messages. Work and People show no number, because Home has the one list of what waits.
- The link to More in the bar shows the sum of Home and Chats, because no tab shows them there. Its name says both numbers.
- The number on Chats is the sum of the black badges on its page. A grey badge counts the other new Messages, so no Message counts two times.
- A press on the tab of the present page goes to the top of its list. It changes no address and closes nothing, because an open form can have a text in it.
- The page Chats has all Channels, direct Messages and talks of AI to AI. More leaves them out so that each chat stands in one place. The sidebar of a wide screen has its lists as before, and no word for Chats.
- A new Message moves no row on Chats. The order stays as it was when the person came, also after "Back to Chats" (`0043 D10`).
- With two or more Workspaces, More shows the letters of the present one.

## Domain and effects

Terms. Workspace, UI SDK Gate

```domain
context Surface
agg  NavigationGroup @ apps/app/src/lib/navigation-model.ts: NavigationGroup
inv  NAV1 NavigationGroup: each page that a role can open has one place in the navigation
law  L1 NAV1 the hrefs of all groups equal the permitted pages of the role   check: prop b01-navigation-complete
rung R2
```

## Consequences

- A new colour token needs a light value and a dark value, or the type check fails.
- A new page joins one destination, and the navigation test lists it.
- Browsers without `light-dark()` show brand icons in the text colour, on the neutral tile.

## Alternatives considered

- `dark:` classes in each component. Rejected because approximately 180 component files hold the classes.
- Dark values under `prefers-color-scheme` alone. Rejected because `apps/web` shares the token sheet and has no dark design.
- The old list with new styles. Rejected because people did not find the page that they needed.
