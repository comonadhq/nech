# Parts and tokens

`packages/ui/src/index.ts` is the complete list of parts. Import from `@nech/ui`, and never from `@ui-sdk` or a deep path.

## Which part

| Need                                         | Part                                                                                                                                                                                                         |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| An action                                    | `Button`. One `primary` in a view, and `ghost` for a quiet action. `danger` has a full red ground, so only the last button of a dialog has it                                                                |
| A button in a bar, a row or a form of a pane | `CompactButton`, with `bar`, `bar-icon` or `form` as its size. `attention`, `danger-line` and `inverse` are its own kinds. The public pages load each size of `Button`, so an app-only size never goes there |
| A field in a bar or a form of a pane         | `CompactInput`                                                                                                                                                                                               |
| A link that looks like a button              | `<Button render={<Link href="..." />}>`                                                                                                                                                                      |
| A label with a select, a text field, a check | `Choice`, `TextField`, `Check` from `apps/app/src/components/workspace-chrome.tsx`                                                                                                                           |
| A question before an action                  | `ConfirmAction` from the same file. Give it a full label and a target, or it asks "Cancel?"                                                                                                                  |
| Two or three views of one list               | `SegmentedControl`                                                                                                                                                                                           |
| Search in many values                        | `Combobox`                                                                                                                                                                                                   |
| A file                                       | `FileInput`                                                                                                                                                                                                  |
| A task over the page                         | `Dialog`, with a title and a backdrop                                                                                                                                                                        |
| An action that nobody can undo               | `AlertDialog`                                                                                                                                                                                                |
| A page with a list                           | `ListPage`, with `PageBar`, `FilterLine` and `ColumnHeads`. It fills the window below the frame, and only the list scrolls                                                                                   |
| The button "Filter" of a list                | `FilterPopover` from `apps/app/src/components/list-page/filter-popover.tsx`, with `isIcon` on a phone                                                                                                        |
| A phone layout that needs a script           | `usePageWidth` from `apps/app/src/components/list-page/use-page-width.ts`. It measures the page and not the window                                                                                           |
| A row of a list                              | `ListRow` in a `ListGroup`. `ListCells` gives the columns, and `ColumnHeads` takes the same list of columns                                                                                                  |
| The last line of a group, or an empty list   | `ListLine`                                                                                                                                                                                                   |
| A question with its answer                   | `QuestionAnswer`, and `QuestionAnswerRow` in a list                                                                                                                                                          |
| An open item beside a list                   | `SidePane` in the slot `pane` of `ListPage`. It stands beside the list, over it, or as a full page, with no script                                                                                           |
| The result of an action in a list            | `NoticeLine` in the slot `notice` of `ListPage`. It moves nothing, and a narrow page shows two lines of its text                                                                                             |
| The state of a task                          | `StateMark`, always with a word beside it                                                                                                                                                                    |
| Two open parts that a person can resize      | `Resizable`, as the thread in a chat                                                                                                                                                                         |
| A sheet on a phone                           | `Drawer`                                                                                                                                                                                                     |
| Actions of one row                           | `Menu`                                                                                                                                                                                                       |
| The name of an icon button                   | `Tooltip`                                                                                                                                                                                                    |
| A result that needs no answer                | `toast`                                                                                                                                                                                                      |
| A message on the page                        | `Alert`                                                                                                                                                                                                      |
| One word of state                            | `Badge`                                                                                                                                                                                                      |
| A person or an AI                            | `ParticipantAvatar`                                                                                                                                                                                          |
| A box that scrolls                           | `ScrollArea` down, `ScrollRegion` with a `label` sideways. A plain box has no keyboard focus                                                                                                                 |
| A key                                        | `useShortcut`                                                                                                                                                                                                |

There is no part for a skeleton or a table. Write them as static HTML with the numbers of [Space](space.md). `ShellHeader` is the bar with the H1 in a chat, and it still has an older height. Put a second use into `packages/ui`.

The parts of a list page take their width from the list and the page, and not from the window. In a slot, `null`, `false` and an empty list mean nothing. `apps/app/tests/support/list-parts-scenes.tsx` shows a complete Work list and a Home list.

The foot of a `SidePane` has its own space. Put no padding on what you give it. With one row of buttons it is 56 px high for a finger, and `Button` with the size `lg` is 44 px high there.

The variant `tall:` is for a window of 480 px or more. In a lower one, such as at a zoom of 400 %, a `SidePane` scrolls as one part, and its foot stands after the text.

Do not let a grid item with an automatic row scroll itself. Safari gives it only its minimum height. Put the box that scrolls inside a plain one, as the foot of `SidePane` does.

## The gate

`bun run check:ui-sdk` takes some seconds. It names the file, the fault and the part to use, so do not learn its list by heart. One rule needs its reason. Each `form` has a literal `method="post"`, because a person can press before the scripts are ready. The browser then puts the fields into the address. A script at the top of each page holds such a press, so the text stays in its field (`apps/app/src/lib/early-press.ts`). When the page does not start, one line with a button says so (`apps/app/src/lib/lost-page.ts`). A form or a button with an address of its own keeps the way of the browser.

Each text field of the kit shows only what this person typed in this load of the page. The one exception is a chat: `apps/app/src/lib/kept-texts.ts` brings its drafts and unsent messages back. A new field of a draft needs a decision there, and no other file may put a typed text into the storage of the browser. It has `autocomplete="off"`, and it gives up a text that nobody typed (`packages/ui/src/lib/typed-text.ts`). A field for a name, an email or a password sets `autoComplete` itself, and `apps/app/tests/no-copy-of-a-text.test.ts` has the list of these fields.

The gate does not see these faults, but they are faults:

- `ring-*`, `fill-*` and `divide-*` with a wrong name, and `bg-[#fff]`
- a class name that the code puts together, such as `bg-${tone}`: Tailwind makes no CSS for it, so use a map with full names
- `addEventListener` on a static element

## Tokens

`packages/design-tokens/src/tokens.ts` holds each name with a light and a dark value.

| Use                          | Names                                                                        |
| ---------------------------- | ---------------------------------------------------------------------------- |
| Ground                       | `canvas`, `surface`, `surface-subtle`, `surface-hover`                       |
| Text                         | `ink`, `ink-secondary`, `ink-muted`                                          |
| Line                         | `edge`, `edge-strong`                                                        |
| Action                       | `accent`, `accent-hover`, `accent-subtle`                                    |
| Text on a full colour        | `accent-ink`, `danger-ink`                                                   |
| State                        | `success`, `warning`, `danger`, each also with `-subtle`                     |
| Focus                        | `focus-ring`                                                                 |
| Row of a list                | `row-hover`, `row-current`, `selected`                                       |
| Mark of a state              | `state-need`, `state-moving`, `state-done`, `state-failed`, `state-quiet`    |
| Read by another company      | `outside`, `outside-subtle`, always with the globe sign and for nothing else |
| Circle of a person in a list | `person`, with `ink` for its letter                                          |

For a new token:

1. Add it to `designTokens.color` and to `darkColorTokens`.
2. Add its pair to `packages/design-tokens/tests/tokens.test.ts` when it carries text. The contrast is 4.5 to 1 in both themes.
3. Run `bun run tokens:generate`. The CSS file goes into the same commit.

Colour is never the only sign of a state. Add a word or a shape.

## A new part in packages/ui

1. Wrap the module of `@ui-sdk/react` in one file of `packages/ui/src/components/`.
2. Join `className` with `cn`, so that the last class wins.
3. Export the part and its type from the index.
4. Add its behaviour to `packages/ui/tests/primitives.test.tsx`.
