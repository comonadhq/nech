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

`workspaceNavigation` returns Approvals, Work, People and AI, Library and Settings, and each one holds its pages.
The sidebar, the icon rail, the page tabs and the quick switcher read that function (amends `0021`).
Each URL stays the same. In the sidebar and the quick switcher, "Agent DMs" has the name "AI to AI" (amends `0026 D4`).

### D3. A page never writes its default selection to the URL

A late URL write cancels a click on another page. Only the choice of a person changes the URL.

### D4. A page with its own bar carries the menu button, and the frame then shows none

On a phone, the frame and the chat had two bars, and 188 of 844 px went away before the first Message.
`FramePageBar` puts the button of the navigation into the bar of the page. The frame hides its own bar with CSS when it finds this bar, so the first paint is right.

- Home, Work, and People and AI use the same bar. `--shell-top` of the frame gives the height of each page that fills the screen.
- Below 384 px, the bar of a list page takes out the spaces between its buttons, and below 352 px also the spaces of its text. Each button stays 40 px wide. The number of items that need the person, and its words, then stay complete.
- When nothing needs the person, Home says this in the bar only from 416 px. A smaller phone shows no number, as Work and People and AI do.
- An open item covers the list on a phone. Its bar has Back in place of the menu button.
- After a page change on a phone, the focus goes to the name of the new page, because the button that had it is gone.
- The name gets the space first. The number of guests is never cut, because a guest can belong to a different company.
- The other numbers show as a whole or not at all. The menu has the full name, the kind of the chat and all numbers in words.
- A private Channel has a lock in place of `#`, as in the sidebar.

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
