# Parts and tokens

`packages/ui/src/index.ts` is the complete list of parts. Import from `@nech/ui`, and never from `@ui-sdk` or a deep path.

## Which part

| Need                                         | Part                                                                                         |
| -------------------------------------------- | -------------------------------------------------------------------------------------------- |
| An action                                    | `Button`. One `primary` in a view, `ghost` for a quiet action, `danger` for one that removes |
| A link that looks like a button              | `<Button render={<Link href="..." />}>`                                                      |
| A label with a select, a text field, a check | `Choice`, `TextField`, `Check` from `apps/app/src/components/workspace-chrome.tsx`           |
| A question before an action                  | `ConfirmAction` from the same file. Give it a full label and a target, or it asks "Cancel?"  |
| Two or three views of one list               | `SegmentedControl`                                                                           |
| Search in many values                        | `Combobox`                                                                                   |
| A file                                       | `FileInput`                                                                                  |
| A task over the page                         | `Dialog`, with a title and a backdrop                                                        |
| An action that nobody can undo               | `AlertDialog`                                                                                |
| A side pane                                  | `Drawer` on a phone, `Resizable` on a desktop                                                |
| Actions of one row                           | `Menu`                                                                                       |
| The name of an icon button                   | `Tooltip`                                                                                    |
| A result that needs no answer                | `toast`                                                                                      |
| A message on the page                        | `Alert`                                                                                      |
| One word of state                            | `Badge`                                                                                      |
| A person or an AI                            | `ParticipantAvatar`                                                                          |
| A box that scrolls                           | `ScrollArea` down, `ScrollRegion` with a `label` sideways. A plain box has no keyboard focus |
| A key                                        | `useShortcut`                                                                                |

There is no part for a skeleton, an empty state, a page header or a table. Write them as static HTML, as Home does. Put a second use into `packages/ui`.

## What the gate refuses

`bun run check:ui-sdk` takes some seconds and names the file.

- The tags `button`, `select`, `textarea`, `dialog`, `label`, `details`, `summary`, `progress` and `meter`, and each `input` without `type="hidden"`.
- A `form` with no literal `method="post"`. A person can press before the scripts are ready, and then the browser puts the fields into the address.
- `role="alert"` and `role="status"`. Use `Alert` or `toast`.
- A role such as `tab` or `menu` by hand, and `asChild`.
- A click or key handler on a `div`, a `span` or a different static tag.
- A colour class that is not a token, such as `text-white` or `bg-gray-100`.

The gate does not see these faults, but they are faults:

- `ring-*`, `fill-*` and `divide-*` with a wrong name, and `bg-[#fff]`
- a class name that the code puts together, such as `bg-${tone}`: Tailwind makes no CSS for it, so use a map with full names
- `addEventListener` on a static element

## Tokens

`packages/design-tokens/src/tokens.ts` holds each name with a light and a dark value.

| Use                   | Names                                                    |
| --------------------- | -------------------------------------------------------- |
| Ground                | `canvas`, `surface`, `surface-subtle`, `surface-hover`   |
| Text                  | `ink`, `ink-secondary`, `ink-muted`                      |
| Line                  | `edge`, `edge-strong`                                    |
| Action                | `accent`, `accent-hover`, `accent-subtle`                |
| Text on a full colour | `accent-ink`, `danger-ink`                               |
| State                 | `success`, `warning`, `danger`, each also with `-subtle` |
| Focus                 | `focus-ring`                                             |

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
