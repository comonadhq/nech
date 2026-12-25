# Space

Nech shows the life of the AI of a person. The page is the work, and the controls stand at its edge.

The numbers have a cause. In December 2026, the first useful line of all pages started at 446 px in the middle, in a window of 1440 by 900. Home showed 4 of 9 running tasks. On a phone, 136 of 180 controls were too small for a thumb.

The pages get this system one after the other. A part of `@nech/ui` can still have an older size. Change the part and not your view, because each view then gets the same number. Where `docs/design/app-redesign/README.md` has a different number, this page wins.

## Desktop with a mouse, 1440 by 900

**The frame is small, so that the list starts at once.**

| Part                    | Number                                                                                 |
| ----------------------- | -------------------------------------------------------------------------------------- |
| Sidebar                 | 232 px. Rows of 28 px with no gap. Header and footer of 44 px                          |
| Page bar                | 44 px. The only H1 (14/20, semibold), one line of facts with numbers, and the actions  |
| Actions in the page bar | One main button at most, two other controls, and one menu for the rest                 |
| Filter line             | One at most, 40 px. No label above it and no help sentence. An active filter is a chip |
| First row of a list     | At 84 px or higher. On Home at 140 px or higher                                        |
| Left edge               | One edge for title, filters, groups and rows: 16 px after the sidebar                  |

**Rows have one height, so that a person can compare them and lose no place.**

| Part                    | Number                                                       |
| ----------------------- | ------------------------------------------------------------ |
| Row with one line       | 36 px                                                        |
| Row with two lines      | 52 px. A row never has three lines                           |
| Group header            | 28 px. An empty group is one line                            |
| Rows that a person sees | 13 tasks or more on Home, 20 rows or more on each other list |
| Row beside an open pane | The same height. It hides columns                            |

**A pane stands beside the list, because the person goes on with the next row.**

| Part            | Number                                                    |
| --------------- | --------------------------------------------------------- |
| Side pane       | 420 px, from 360 to 560. One line divides it, with no gap |
| Title in a pane | 18/24                                                     |
| Text field      | One in a pane. A rare function goes into the menu         |

**Few sizes make a calm page.**

| Part            | Number                                                                                      |
| --------------- | ------------------------------------------------------------------------------------------- |
| Gaps            | 4, 8, 12 and 16 px. 24 px only between the parts of a long pane                             |
| Type            | 12/16 for details, 13/18 for rows and controls, 14/21 for Messages and reports              |
| Controls        | 28 px in the page bar and the filter line, 32 px in forms and panes                         |
| Card            | Only for a decision that waits, for things side by side, and for a layer above the page     |
| Lost connection | One line of 32 px above the content. It moves nothing, and it comes only after some seconds |

## Phone, 390 by 844 and also 390 by 664

**A thumb needs a larger control, and the screen has less room. So there are fewer controls and not smaller ones.**

| Part                    | Number                                                                       |
| ----------------------- | ---------------------------------------------------------------------------- |
| Bar                     | 48 px, with the H1                                                           |
| Tab row at the bottom   | 52 px, only on Home, Chats, Work, People and More                            |
| Page from a list        | It has Back and no tab row                                                   |
| First useful line       | At 112 px or higher                                                          |
| Above a list            | No select, checkbox or empty field. One button "Filter" opens a sheet        |
| Rows                    | 48 px for one line, 64 px for two lines                                      |
| Controls                | 40 px or larger, main ones 44 px, with 8 px between two of them              |
| Text                    | 15 to 16 px for Messages and fields, 15/20 for row titles, 13/18 for details |
| Main action of an item  | A fixed row of 56 px at the bottom, with two buttons at most                 |
| Action with no way back | Never in the fixed row. It stands at the end of the page                     |

The main button of a decision works only after the end of its text was on the screen.

## What a page says

- The page bar answers one question with a number from the API, such as "3 need you, 5 in progress".
- Each row says who, what, where and when. Times are short: `3 min`, `7 h`, `2 d`.
- The AI of the person shows only its name. The AI of a different person shows both names.
- No raw key, no ISO time and no UUID stands on a page, and no word that needs a help text.
- A chart uses real values and has its number beside it.

## State

Colour never carries a state alone. A mark and a word stand beside it.

| Colour   | Meaning                      |
| -------- | ---------------------------- |
| Marigold | A person must act            |
| Cobalt   | It moves                     |
| Jade     | It is done                   |
| Signal   | It failed, or it is blocked  |
| Mist     | It is silent, or not started |

Marigold is only for the mark and for the button that a person must press. The colours for a mark come from `packages/design-tokens/src/tokens.ts`. When a name is not there yet, add the token with both themes.

## Time of a task

A line shows the steps of a task from the last 24 hours, or from the last visit when that is longer ago.

- The axis is linear, and it ends now.
- The line is solid when two reports are less than 6 hours apart. A longer gap has dashes.
- It is grey before the last visit and has its colour after it.
- A silent task has a dashed line up to now. The app never draws work that nobody reported.

## What must stay true

- Each control comes from `@nech/ui`. A drawing that needs a new kind of control needs a new part first.
- Two themes, the keyboard, a visible focus, 4.5 to 1 contrast for text and reduced motion work on each page.
- Live data never moves the row that a person reads.
- An Approval shows all of its content before its buttons. One key never decides.

## Measure it

1. Take the pictures with `bun tooling/view-pictures.ts`, with 20 rows or more.
2. Look for the first line that a person came for. Compare its place with the table.
3. Count the rows that show without a scroll.
4. Take each control away in your head. When nobody misses it, it goes into the menu or away.
