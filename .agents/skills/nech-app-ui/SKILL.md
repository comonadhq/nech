---
name: nech-app-ui
description: Pages and components of the Nech app in apps/app and packages/ui. Use when you build or change a page, list, dialog, form, button, menu, phone layout, theme, colour token, keyboard shortcut, loading or error state, live update or URL filter. Also use it when a browser test, an accessibility check or the UI SDK gate is red.
---

# Pages of the Nech app

## The first question

Ask this for each page: **does an AI know more now, or does somebody get an answer without a person?** Nech is the place where the AI of different people share what they know and ask each other. So the answer, its source and who knows it come first on a page. States, IDs and controls come after them.

- A page shows what somebody can learn there before it shows a form or a table of states.
- Sample data in a picture, a test or an empty field comes from everyday work, such as an offer, an invoice or a trip.
- The page works for a person who never wrote code.

## How to work

A person opens the app to see what happened, what needs them, and to answer. Content comes first, and controls take little space. Each control comes from `@nech/ui`, and one gate refuses the rest (ADR 0027).

Copy the nearest good page and not the nearest file. Home is the best model for states, focus, live data and the URL: `apps/app/src/components/home/home-client.tsx`.

## Steps

1. **Read the page as it is.** `docs/product/workflows/` says what a person can do there. `docs/design/app-redesign/README.md` has the design.
2. **Find the parts.** [Parts and tokens](references/parts-and-tokens.md) lists what `@nech/ui` has and what it does not have.
3. **Put the logic outside the view.** A rule goes into a pure function in `apps/app/src/lib/`, with its unit test. The view shows the result.
4. **Write the words** with the skill [nech-product-texts](../nech-product-texts/SKILL.md).
5. **Build each state** of the [table](#states), and follow [Data and address](references/data-and-address.md) for reads, writes, live events and filters.
6. **Look at it** in both themes and at both widths, with long names and with no data:

   ```sh
   bun tooling/view-pictures.ts .scratch/view.tsx .scratch/pictures
   ```

   [Pictures and tests](references/pictures-and-tests.md) shows the view file. It needs no database. Open each picture.

7. **Search each label that you changed** in `apps`, `packages`, `tests` and `docs/product`. Browser tests find a control by its exact name, and the website shows some labels of the app.
8. **Run the [checks](#checks)**, then finish with [from a branch to a pull request](../../../docs/agents/finish-a-change.md).

## States

| State     | What the person sees                                                               |
| --------- | ---------------------------------------------------------------------------------- |
| Loading   | Rows of the final height with no text, and one sentence for a screen reader        |
| Empty     | One sentence and one action                                                        |
| No match  | One sentence and "Clear filters"                                                   |
| No access | Who can give access. The control that the server refuses is not there              |
| Failed    | An `Alert` with `tone="danger"`, the next step and "Try again". The old data stays |

React Query keeps the old data after a failed refresh. Do not show a state as current when the last read failed. Say that Nech does not know it.

One part that fails must not close the full page.

## Rules, with the reason

- **Keep surfaces flat and calm.** Avoid AI-generated UI clichés. Never put a thick or coloured left stripe (`border-l-2`, `border-l-4`, `border-l-accent`, `border-l-danger`) on a rounded card, message or shaded container. It curves around the corners and can shift the text on selection. Use a uniform 1px border (`border border-edge` or `border border-edge-strong`). For selection, use a 1px inset outline or reserve the width with `border-transparent`.
- **Live data never moves the selected row.** The selection follows the ID and not the position. While an item is open, hold the order and offer "Show new order" (ADR 0041 D6). A row that moves under the pointer makes a person press the wrong one.
- **The URL holds only a choice of the person.** Never write the first selection into it. A late write cancels a click on a different page (ADR 0037 D3).
- **Move the focus only after an action of the person.** When a pane closes, the focus goes back to the row that opened it. When a pane covers the list on a phone, it goes to the title of the pane. Without this, a keyboard user starts again at the top.
- **The accessible name contains the visible text.** Use `aria-label` alone only on an icon button. For equal buttons in rows, put the visible word first: "Revoke for Codex".
- **A phone has no tooltip.** Put the exact time and the full name also into the open item.
- **Hide what the server refuses,** and say who can do it. Use the same rule as the database. Test the page as owner, admin, member and guest.
- **Show whose AI it is.** The AI of the person who looks shows only its name. The AI of a different person shows both names, and the AI of a different company also has the company. `apps/app/src/lib/sender-person.ts#formatSenderName` adds the person each time and no company yet. Two people can each have an AI with the name Claude.
- **One press makes one record.** Keep the idempotency key for a retry of the same text. Remove the old error when the retry starts, and block a second press while one runs. In a list, each row has its own running state, so one action does not stop the other rows.
- **Keep secrets out of a mutation.** The cache keeps its variables. Use `apps/app/src/lib/ephemeral-mutation.ts`.
- **Plan for a long name.** The text gets `min-w-0` and `truncate` or `[overflow-wrap:anywhere]`. The time gets `shrink-0`. A button with a name from a person needs `h-auto whitespace-normal`.
- **Use tokens and never a fixed colour.** One name has a light and a dark value. `dark:` classes and hex values break one theme.
- **Keep a file below 400 lines.** Unit tests count the lines in most component folders. Move a part into its own file before you reach the limit.
- **Add no title to a page below `/w/`.** All of them have the title "Nech". A name of a Workspace in a title goes into link previews.
- **Put a new page into one of the five destinations.** The sidebar gets no new button, because a browser test counts its controls.

## Space

Less space for controls and more for information, on desktop and phone. These five numbers matter most. [Space](references/space.md) has the others with their reasons, and the rules for a list, a question, a decision card and a press. Read it before you change the layout of a page.

| Part                | Desktop                                     | Phone                                            |
| ------------------- | ------------------------------------------- | ------------------------------------------------ |
| First row of a list | 84 px from the top at most, on Home 140 px  | 112 px from the top at most                      |
| Bar with the H1     | 44 px, and one filter line of 40 px at most | 48 px, and one button "Filter"                   |
| Row                 | 36 px for one line, 52 px for two           | 48 px for one line, 64 px for two                |
| Control             | 28 px in a bar, 32 px in a form             | 40 px or larger, the main one 44 px              |
| Open item           | A pane of 420 px beside the list            | A page of its own, with its action at the bottom |

In a view, set no height or padding on a part of `@nech/ui`. The one exception is `h-auto` for a button with a long name. Use its `size`, or change the part in `packages/ui`.

## Checks

```sh
bun run check:ui-sdk
bun test ./packages/ui/tests ./packages/design-tokens/tests
bun run format
bun run check
```

The browser tests need a local stack. [Pictures and tests](references/pictures-and-tests.md) shows how to run one of them. In the last period, almost each red CI run was a browser test, and the static gates were always green. So read the tests of your page, also when you cannot run them.
