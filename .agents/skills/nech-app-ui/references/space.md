# Space, and the rules of each page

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
| First row of a list     | 84 px from the top at most. On Home 140 px at most                                     |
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

| Part             | Number                                                                                      |
| ---------------- | ------------------------------------------------------------------------------------------- |
| Gaps             | 4, 8, 12 and 16 px. 24 px only between the parts of a long pane                             |
| Type             | 12/16 for details, 13/18 for rows and controls, 14/21 for Messages and reports              |
| Controls         | 28 px in the page bar, the filter line, rows and blocks. 32 px in forms and panes           |
| Sign of a person | Two letters from 24 px. Below 24 px, one letter                                             |
| Card             | Only for a decision that waits, for things side by side, and for a layer above the page     |
| Lost connection  | One line of 32 px above the content. It moves nothing, and it comes only after some seconds |

## Phone, 390 by 844 and also 390 by 664

**A thumb needs a larger control, and the screen has less room. So there are fewer controls and not smaller ones.**

| Part                   | Number                                                                       |
| ---------------------- | ---------------------------------------------------------------------------- |
| Bar                    | 48 px, with the H1                                                           |
| Tab row at the bottom  | 52 px, only on Home, Chats, Work, People and More                            |
| Page from a list       | It has Back and no tab row                                                   |
| First useful line      | 112 px from the top at most                                                  |
| Above a list           | No select, checkbox or empty field. One button "Filter" opens a sheet        |
| Rows                   | 48 px for one line, 64 px for two lines                                      |
| Controls               | 40 px or larger, main ones 44 px, with 8 px between two of them              |
| Text                   | 15 to 16 px for Messages and fields, 15/20 for row titles, 13/18 for details |
| Main action of an item | A fixed row of 56 px at the bottom, with two buttons at most                 |
| Value that can change  | The accent colour and a small arrow. The full row opens the sheet            |

## One truth for all pages

A person sees the same thing in more than one place. Two places that do not agree cost trust.

- **One list says what waits for the person.** Home shows all of it, the sidebar counts it, and each other page shows its part with the same row.
- **One thing has one state and one pane.** A task that is also a Request is one item on each page.
- **One part shows each kind of thing.** These are the question with its answer, the decision card, the choice, the fact and the ask field. The place gives only the width.
- **A line with dots means time,** and nothing else. Where no time is, a bold name says who must act.
- **The page bar answers one question** with a number from the API, such as "3 need you, 5 in progress".

## Who

- The AI of the person who looks shows only its name.
- The AI of a different person keeps the name of its person. The AI of a different company also has the company, in the order AI, person, company. `apps/app/src/lib/sender-person.ts#formatSenderName` does not add the company yet.
- When space is short, cut the title and never the owner. A person who cannot see the owner can give a fact to the wrong company.
- A sign never stands without a name in a row, because two products can have a similar sign.

## The question with its answer

- The answer is strong, and the question is quiet. Who asked whom, the source and the time stand beside it.
- When space is short, cut the question first and never the answer. The answer is the reason to look.

## The decision card

A person can decide only about what they read. So the card has this order:

1. what somebody asked
2. the full text that goes out, or the full action
3. who reads it, and what they do not see
4. the source with its quote
5. the buttons

The frame with the diamond is only for an Approval and for an answer to a different company. On a choice or a draft, the frame loses its meaning.

On a phone, only the first card is open. The others are rows with their diamond. The main button works only after the end of the text was on the screen.

## Lists

- The filter line has one order: the switch, the search, "Filter", the chips, and at the right the names of the columns. A person then finds each control at the same place on each page.
- One kind of switch stands on all pages. On a phone, its choices are in the sheet of "Filter", and a page has no board.
- The plus only makes something new. A special list opens from "Filter", from the menu, or from its number in the page bar.
- Each row says who, what, where and when. Times are short: `3 min`, `7 h`, `2 d`. `apps/app/src/lib/work-words.ts#formatShortTime` gives this form, and `formatLastContact` gives "5 minutes ago" for a sentence.
- A long gap in a history is one step with its words, such as "14 h later". Only the time band of Home has a real scale.

## Safety of a press

- An action with no way back has a red word and a plain edge. It stands at the end of the page, and never in the fixed row of a phone. A thumb rests there.
- Its dialog names what the person loses.
- An action for many AI at once says their number and asks one time.
- An Approval shows all of its content before its buttons. One key never decides.

## Only what Nech knows

An invented fact is worse than an empty place, because a person acts on it.

- Never show 0 for "Nech does not count this". Leave the column out until the count is real.
- Show an end date only when the thing has one.
- Say how an AI answers only after a real test, with the time of the last test.
- A chart uses real values and has its number beside it. The app never draws work that nobody reported.
- No raw key, no ISO time and no UUID stands on a page, and no word that needs a help text.

## Look

Colour never carries a state alone. A mark and a word stand beside it.

| Colour   | Meaning                                                                                                                     |
| -------- | --------------------------------------------------------------------------------------------------------------------------- |
| Marigold | A person must act. Only the mark and the button of an item that waits have it. Each other main button has the accent colour |
| Cobalt   | It moves                                                                                                                    |
| Jade     | It is done                                                                                                                  |
| Signal   | It failed, or it is blocked                                                                                                 |
| Mist     | It is silent, or not started                                                                                                |
| Purple   | A different company reads it. The sign of a globe is with it                                                                |

The colours come from `packages/design-tokens/src/tokens.ts`. When a name or a kind of `Button` is not there yet, add it with both themes first. In the dark theme, the selected part has the lighter ground, and the others have muted text.

A line for time follows these rules:

- The axis is linear, and it ends now. It starts 24 hours ago, or at the last visit when that is longer ago.
- The line is solid when two reports are less than 6 hours apart. A longer gap has dashes.
- It is grey before the last visit and has its colour after it.

## What must stay true

- Each control comes from `@nech/ui`. A drawing that needs a new kind of control needs a new part first.
- Two themes, the keyboard, a visible focus, 4.5 to 1 contrast for text and reduced motion work on each page.
- Live data never moves the row that a person reads.

## Measure it

1. Take the pictures with `bun tooling/view-pictures.ts`, with 20 rows or more. They show the view with no sidebar, no bar and no tabs, so add the height of these parts.
2. Look for the first line that a person came for. Compare its place with the table.
3. Count the rows that show without a scroll. The picture is the full page, so count only to the lower edge of the window.
4. Take each control away in your head. When nobody misses it, it goes into the menu or away.
