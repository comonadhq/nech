---
plan: list-parts
tier: standard
status: active
home: repo
tracker: none
delegate: on
checkpoints: report
owner-gates: [production merge, hosted migration, money, legal, accounts, secrets, client messages, destructive resets]
execute: [S1]
reviewed: 2026-12-25
terms: [Workspace, Participant, Request, Handoff]
---

# One set of parts draws each list of the app

Work, Home, a thread of questions, Library and People get the same page: a list, a filter line and one open item.
Today Home has this behaviour inside one client, and the controls take more space than the content.
This plan adds the static parts to `@nech/ui` before the first page uses them. The owner gave a delegation grant for this programme.

## Goal

Goal. Each new list page uses the same parts, with the sizes of the space system in one place.
Decision. Can one set of static parts carry Work, Home and a thread of questions with no copy in the app?
Done when. The test page shows a Work list, a Home list and an open item only with exports of `@nech/ui` (no such part today).

## Scope

- In. The page bar, the filter line, the names of the columns, the group, the row and the notice line.
- In. The side pane, the state mark and the question with its answer.
- In. `CompactButton`, `CompactInput`, and one size of `SegmentedControl` and `ParticipantAvatar` for a bar and for a row. The sizes and the colours of the marks in the design tokens.
- Out. The words, the numbers, the addresses, the keys and the focus. They stay in the app.
- Out. The board, the time band of Home, the decision card and the filter panel. The first page that needs one builds it.
- In. The colour of a text that another company reads, the ground of a person in a list, and an own sign for Codex.
- Out. Each present page. Only the sign of Codex changes there.
- Out. A field below the list, a group with a link in its heading, and a small form of the frame. Library and People need them later.

## Decisions

| # | Kind | Decision | Rejected | Door | Settled | Record |
|---|---|---|---|---|---|---|
| D1 | tech | The parts are static and have only slots | Parts that know Requests and Handoffs, which each other page must copy | two-way | delegated | ADR 0027 D1 |
| D2 | tech | The list and the pane measure their own width with container queries | A width from JavaScript, which moves the columns after the first paint | two-way | delegated | plan |
| D3 | tech | The names, the plot and the rows take their columns from one list | A width for each part, which moves them apart | two-way | delegated | plan |
| D4 | rule | A row is a list item with one link, and a button stands beside the link | A button in a link, which is not valid HTML, or a listbox, which hides the button from a screen reader | two-way | delegated | plan |
| D5 | rule | The pane is one region at each width: beside the list, over its right part, or a full page | A dialog for a small window, which loses the text that a person typed | two-way | delegated | plan |
| D6 | rule | One condition gives the sizes for touch: a window below 48 rem or a coarse pointer | The width alone, which gives a tablet 28 px controls | two-way | delegated | plan |
| D7 | rule | A list cuts a question first and never cuts an answer or a name | One line for both, where a question had 3 of 240 px | two-way | delegated | plan |
| D8 | rule | A notice stands in the row above the buttons of the open item, in one grid with it | A fixed distance from the edge, which covers a higher row of buttons | two-way | delegated | plan |
| D9 | tech | The ground of a row lets the light through | A full ground, which makes a hole in the time band of Home | two-way | delegated | plan |
| D10 | rule | One purple says that another company reads something, and it says nothing else | A second use of the accent colour, which already means an action | two-way | delegated | plan |
| D11 | rule | Codex has a prompt as its sign, and ChatGPT keeps the flower | One flower for both, so a person cannot tell them apart in a list | two-way | delegated | plan |
| D12 | tech | The compact button and field are own parts, and `Button` and `Input` do not change | More sizes in `Button`, which each public page loads. They added 470 bytes to the home page of the website | two-way | delegated | plan |

## Domain and effects

```domain
context Surface
agg  ListColumns @ packages/ui/src/components/list-columns.tsx: ListColumn
inv  LP1 ListColumns: the names, the plot and the cells of a column have one place at each width
inv  LP2 ListColumns: a row keeps its height and its place when an item opens or closes
inv  LP3 ListColumns: nobody can reach a part that the open item covers completely
law  L1 LP1 each name stands above its column, with an open item too   check: prop list-parts-columns
law  L2 LP2 the boxes of all rows are equal before and after an item opens   check: prop list-parts-pane-place
law  L3 LP3 the keyboard reaches no control below the open item   check: prop list-parts-covered
rung R4
```

## Sessions

### S1 The parts and their test page

State. now
Depends on. None.
Exit.
- `[criterion:PARTS-ROW-01]` Given a row with a button, when a person uses the keyboard, then the link and the button are two stops with names.
- `[criterion:PARTS-WIDTH-01]` Given a page of 1,440, 1,100 or 390 px, when an item opens, then no row moves and the pane has its place.
- `[criterion:PARTS-SIZE-01]` Given a desktop or a phone, when a list shows, then its controls and rows have the sizes of the space system.
- `[criterion:PARTS-ANSWER-01]` Given a question and an answer, when the place is narrow, then the part cuts the question and shows the complete answer.
- `[criterion:PARTS-LOOK-01]` Given both themes and forced colours, when `axe-core` runs, then it reports zero findings, and no state needs its colour.
Proof. `bun run check:all && bun run build && bun run test:e2e:ui`
Baseline. The first useful line of a page starts at 446 px today, and at 84 px on the test page.

| # | Step | Wave | Lane | Files | Covers | Exit | Proof | Checkpoint |
|---|---|---|---|---|---|---|---|---|
| 1 | Put the sizes and the mark colours in the tokens | W1 | d | packages/design-tokens/src/, packages/design-tokens/tests/tokens.test.ts | D6, D10 | `[control:state-mark-contrast]` passes in both themes | `bun run test` | report |
| 2 | Build the parts with their markup tests | W1 | d | packages/ui/src/, packages/ui/tests/, NOTICE.md | D1, D3, D4, D7, D9, D11, D12 | Each markup control passes | `bun run test` | report |
| 3 | Measure the parts in a browser | W1 | d | apps/app/tests/support/, apps/app/e2e/list-parts.spec.ts | D2, D5, D6, D7, D8 | Each browser control passes | `bun run test:e2e:ui` | report |
| 4 | Record the skill, the model and the proof | W2 | integrator | docs/plans/list-parts.md, .agents/skills/nech-app-ui/, formal/, .astack/, tests/gates.test.ts | D1, D2, D3, D4, D5, D6, D7, D8, D9, D10, D11, D12 | All gates pass | `bun run check:all` | report |

## How each step runs

The test page is a script that prints complete HTML with the compiled styles. It holds a Work list, a Home list and an open item with everyday content.
One form of it runs in the browser, so the test presses a filter, a number, a group and a row.
The browser test loads these pages with no server and no database, so it measures the parts and no page of the app.

## Proof

- `bun run check:all && bun run build && bun run test:e2e:ui` passes on the session branch.

## Premises

- A list page fills the window below the frame of the app. Falsified if a page needs the scroll of the document.
- The first users are Work and Home. Falsified if one of them must copy a part.

## Risks

- A part with no user can have a wrong slot. The thread of the new Home read the parts and asked for eight slots, and all of them are in. Six reviewers tested the parts, and one of them built a screen for each later page.
- The public home page has little room for more scripts. Its limit is 200,800 bytes, and it has 200,309 bytes in Chromium, so 491 bytes are left.
- WebKit counts more. One version of this change had 200,779 bytes in Chromium on a work machine and 200,998 bytes in WebKit in CI. So WebKit has approximately 270 bytes left. This number is a calculation.
- A new size or kind in `Button`, `Input` or a different part that the website loads uses this room. Make an own part for the app, as D12 says.
- With a classic scroll bar, the open row ends 10 px before the open item. The bar of the browser takes this place.
- The app frame still has its own bar on a phone, so a phone page has two bars until the frame changes.

## Gates

- exhaust the design space. n/a. Each choice is a two-way door.

## Unresolved questions

None.
