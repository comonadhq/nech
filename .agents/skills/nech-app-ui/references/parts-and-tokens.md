# Parts and tokens

`packages/ui/src/index.ts` is the complete list of parts. Import from `@nech/ui`, and never from `@ui-sdk` or a deep path.

## Which part

| Need                                         | Part                                                                                                                                          |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| An action                                    | `Button`. One `primary` in a view, and `ghost` for a quiet action. `danger` has a full red ground, so only the last button of a dialog has it |
| A link that looks like a button              | `<Button render={<Link href="..." />}>`                                                                                                       |
| A label with a select, a text field, a check | `Choice`, `TextField`, `Check` from `apps/app/src/components/workspace-chrome.tsx`                                                            |
| A question before an action                  | `ConfirmAction` from the same file. Give it a full label and a target, or it asks "Cancel?"                                                   |
| Two or three views of one list               | `SegmentedControl`                                                                                                                            |
| Search in many values                        | `Combobox`                                                                                                                                    |
| A file                                       | `FileInput`                                                                                                                                   |
| A task over the page                         | `Dialog`, with a title and a backdrop                                                                                                         |
| An action that nobody can undo               | `AlertDialog`                                                                                                                                 |
| An open item beside a list                   | `Resizable` on a desktop. On a phone, the item covers the list as a page of its own, as Home does                                             |
| A sheet on a phone                           | `Drawer`                                                                                                                                      |
| Actions of one row                           | `Menu`                                                                                                                                        |
| The name of an icon button                   | `Tooltip`                                                                                                                                     |
| A result that needs no answer                | `toast`                                                                                                                                       |
| A message on the page                        | `Alert`                                                                                                                                       |
| One word of state                            | `Badge`                                                                                                                                       |
| A person or an AI                            | `ParticipantAvatar`                                                                                                                           |
| A box that scrolls                           | `ScrollArea` down, `ScrollRegion` with a `label` sideways. A plain box has no keyboard focus                                                  |
| A key                                        | `useShortcut`                                                                                                                                 |

There is no part for a row, a skeleton, an empty state or a table. Write them as static HTML, as Home does, with the numbers of [Space](space.md). `ShellHeader` is the bar with the H1 in a chat, and it still has an older height. Put a second use into `packages/ui`.

## The gate

`bun run check:ui-sdk` takes some seconds. It names the file, the fault and the part to use, so do not learn its list by heart. One rule needs its reason. Each `form` has a literal `method="post"`, because a person can press before the scripts are ready. The browser then puts the fields into the address.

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
