# UI SDK coverage in apps/app

Measured on 2026-12-24 at commit `3298afd0`, with `@ui-sdk/react` and `@ui-sdk/core` at `0.1.0-beta.26`. This page measures use and gaps. It does not change code. Paths that start with `components/`, `app/` or `lib/` are below `apps/app/src/`.

## Result

- `@ui-sdk/react` exports 69 modules, without `./package.json`. `@nech/ui` wraps 34 of them and does not wrap 35.
- `apps/app` uses 26 of the 34 wrapped modules. The other 8 have no use: `accordion`, `listbox`, `meter`, `pagination`, `password-input`, `popover`, `progress` and `segmented-control`.
- 132 of 405 source files in `apps/app` import `@nech/ui`. `Button` (108 files) and `Alert` (78 files) lead. `Tooltip`, `Menu` and `Command` each occur in 1 file.
- The gate passes with 0 violations. It proves that controls come from `@nech/ui`. It does not prove that the correct primitive is in use, or that a page is consistent.
- The tokens have one light theme. They have no density scale, no type scale and no motion tokens.
- UI SDK ships a base for 6 of the 10 redesign needs and a partial base for 2 (navigation and data table). The virtual list base is `createVirtualizer` in `@ui-sdk/core`. UI SDK has no skeleton and no general empty state.

## Method

The table in the next section comes from an import count. The script reads the exports in `packages/ui/src/index.ts`, maps each name to its component file, and counts the files that import that name.

```js
// use.mjs, run from the repo root with: node use.mjs "$PWD"
import { readFileSync, readdirSync } from "node:fs";
import { join, basename } from "node:path";
const root = process.argv[2];
const walk = (d) =>
  readdirSync(d, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? walk(join(d, e.name))
      : /\.tsx?$/.test(e.name)
        ? [join(d, e.name)]
        : [],
  );
const list = (s) =>
  s
    .split(",")
    .map((x) => x.trim().replace(/^type\s+/, ""))
    .filter(Boolean);
const index = readFileSync(join(root, "packages/ui/src/index.ts"), "utf8");
const owner = {},
  files = {};
for (const m of index.matchAll(/export\s*\{([^}]*)\}\s*from\s*"\.\/([^"]+)"/g))
  for (const n of list(m[1])) owner[n] = basename(m[2]);
for (const f of walk(join(root, "apps/app/src")))
  for (const m of readFileSync(f, "utf8").matchAll(
    /import\s*(?:type\s*)?\{([^}]*)\}\s*from\s*"@nech\/ui"/g,
  ))
    for (const n of list(m[1]))
      (files[owner[n.split(/\s+as\s+/)[0]]] ??= new Set()).add(f);
for (const w of [...new Set(Object.values(owner))].sort())
  console.log(w, files[w]?.size ?? 0);
```

Positive controls, each with an independent command:

| Command                                            | Result                                                                      | Script result                         |
| -------------------------------------------------- | --------------------------------------------------------------------------- | ------------------------------------- |
| `grep -rl 'from "@nech/ui"' apps/app/src \| wc -l` | 132                                                                         | 132 importing files                   |
| `grep -rlE '<Badge\b' apps/app/src \| wc -l`       | 57                                                                          | `badge` 57                            |
| `grep -rlE '<Tooltip\b' apps/app/src \| wc -l`     | 1                                                                           | `tooltip` 1                           |
| `bun tooling/ui-sdk.ts`                            | `PASS check:ui-sdk (source=571, css=8, uiSdkImports=35, tokensFresh=true).` | No direct UI SDK import in `apps/app` |

The controls show that the script finds real imports, so a zero means no import. The gate counts 35 imports for 34 modules because `scroll-area.tsx` and `scroll-region.tsx` both import `scroll-area`.

## UI SDK modules

| Module              | Wrapped by `@nech/ui`                                     | Files in `apps/app` | Note                                |
| ------------------- | --------------------------------------------------------- | ------------------- | ----------------------------------- |
| `accordion`         | Yes, `packages/ui/src/components/accordion.tsx:10`        | 0                   | Wrapped, not used                   |
| `agent`             | No                                                        | 0                   | Lets an agent operate a page        |
| `alert-dialog`      | Yes, `packages/ui/src/components/alert-dialog.tsx:11`     | 2                   |                                     |
| `async-options`     | No                                                        | 0                   | Helper for lists that load          |
| `autocomplete`      | No                                                        | 0                   | Free text with suggestions          |
| `avatar`            | Yes, `packages/ui/src/components/avatar.tsx:7`            | 4                   | `ParticipantAvatar` does not use it |
| `button`            | Yes, `packages/ui/src/components/button.tsx:3`            | 108                 |                                     |
| `calendar`          | No                                                        | 0                   | Month grid                          |
| `carousel`          | No                                                        | 0                   | Slides                              |
| `checkbox`          | Yes, `packages/ui/src/components/checkbox.tsx:6`          | 14                  |                                     |
| `collapsible`       | Yes, `packages/ui/src/components/collapsible.tsx:8`       | 4                   |                                     |
| `color`             | No                                                        | 0                   | Helper                              |
| `color-picker`      | No                                                        | 0                   | Colour field                        |
| `combobox`          | Yes, `packages/ui/src/components/combobox.tsx:15`         | 2                   |                                     |
| `command`           | Yes, `packages/ui/src/components/command.tsx:16`          | 1                   | Quick switcher only                 |
| `date`              | No                                                        | 0                   | Helper                              |
| `date-input`        | No                                                        | 0                   | Typed date                          |
| `date-picker`       | No                                                        | 0                   | Date field with calendar            |
| `dialog`            | Yes, `packages/ui/src/components/dialog.tsx:11`           | 17                  |                                     |
| `drawer`            | Yes, `packages/ui/src/components/drawer.tsx:16`           | 4                   |                                     |
| `field`             | Yes, `packages/ui/src/components/field.tsx:8`             | 22                  |                                     |
| `file-input`        | Yes, `packages/ui/src/components/file-input.tsx:12`       | 2                   |                                     |
| `gesture`           | No                                                        | 0                   | Pointer helper                      |
| `history`           | No                                                        | 0                   | Change history helper               |
| `hover-card`        | No                                                        | 0                   | Preview of a link                   |
| `image`             | No                                                        | 0                   | Helper                              |
| `image-cropper`     | No                                                        | 0                   | Crop                                |
| `input`             | Yes, `packages/ui/src/components/input.tsx:7`             | 28                  |                                     |
| `label`             | Yes, `packages/ui/src/components/label.tsx:3`             | 24                  |                                     |
| `listbox`           | Yes, `packages/ui/src/components/listbox.tsx:13`          | 0                   | Wrapped, not used                   |
| `menu`              | Yes, `packages/ui/src/components/menu.tsx:22`             | 1                   | Workspace menu only                 |
| `menubar`           | No                                                        | 0                   | Row of menus                        |
| `meter`             | Yes, `packages/ui/src/components/meter.tsx:9`             | 0                   | Wrapped, not used                   |
| `navigation-menu`   | No                                                        | 0                   | Site links in panels                |
| `number`            | No                                                        | 0                   | Helper                              |
| `number-input`      | No                                                        | 0                   | Number field with steps             |
| `observe`           | No                                                        | 0                   | Observation helper                  |
| `otp-input`         | No                                                        | 0                   | One-time code                       |
| `overlays`          | Yes, `packages/ui/src/components/overlays.tsx:10`         | 1                   | `OverlayHost` only                  |
| `pagination`        | Yes, `packages/ui/src/components/pagination.tsx:15`       | 0                   | Wrapped, not used                   |
| `password-input`    | Yes, `packages/ui/src/components/password-input.tsx:8`    | 0                   | 5 password fields use `Input`       |
| `popover`           | Yes, `packages/ui/src/components/popover.tsx:13`          | 0                   | Wrapped, not used                   |
| `preferences`       | No                                                        | 0                   | User choice as a `data-*` attribute |
| `primitive`         | No                                                        | 0                   | Base for custom parts               |
| `progress`          | Yes, `packages/ui/src/components/progress.tsx:9`          | 0                   | Wrapped, not used                   |
| `radio`             | No                                                        | 0                   | One choice from a set               |
| `rating`            | No                                                        | 0                   | Stars                               |
| `resizable`         | Yes, `packages/ui/src/components/resizable.tsx:9`         | 2                   | No saved layout                     |
| `scroll-area`       | Yes, `packages/ui/src/components/scroll-area.tsx:9`       | 13                  | plus `ScrollRegion` in 1 file       |
| `segmented-control` | Yes, `packages/ui/src/components/segmented-control.tsx:8` | 0                   | Wrapped, not used                   |
| `select`            | Yes, `packages/ui/src/components/select.tsx:13`           | 16                  |                                     |
| `separator`         | Yes, `packages/ui/src/components/separator.tsx:3`         | 9                   |                                     |
| `shortcuts`         | Yes, `packages/ui/src/components/shortcuts.ts:3`          | 3                   | Hooks only                          |
| `slider`            | No                                                        | 0                   | Range                               |
| `stepper`           | No                                                        | 0                   | Steps of a task                     |
| `switch`            | Yes, `packages/ui/src/components/switch.tsx:7`            | 1                   |                                     |
| `tabs`              | Yes, `packages/ui/src/components/tabs.tsx:9`              | 12                  |                                     |
| `text-match`        | No                                                        | 0                   | Highlight a match                   |
| `textarea`          | Yes, `packages/ui/src/components/textarea.tsx:3`          | 15                  |                                     |
| `time-input`        | No                                                        | 0                   | Typed time                          |
| `timeline`          | No                                                        | 0                   | Dated events                        |
| `toast`             | Yes, `packages/ui/src/components/toast.tsx:13`            | 5                   |                                     |
| `toggle`            | No                                                        | 0                   | Pressed button and group            |
| `token-input`       | No                                                        | 0                   | Text with tokens                    |
| `toolbar`           | No                                                        | 0                   | One tab stop for controls           |
| `tooltip`           | Yes, `packages/ui/src/components/tooltip.tsx:10`          | 1                   | Icon rail only                      |
| `tree`              | No                                                        | 0                   | Hierarchy                           |
| `trigger-menu`      | Yes, `packages/ui/src/components/trigger-menu.tsx:12`     | 1                   |                                     |
| `waterfall`         | No                                                        | 0                   | Trace bars                          |

`@ui-sdk/core` exports 72 subpaths. Its package root, `./renderer`, `./testing`, `./layer.css`, `./web.css` and `./package.json` have no React module. `./primitive`, `./preferences` and `./textarea` exist only in the React package. The gate forbids `@ui-sdk/core/web.css` (`tooling/ui-sdk.ts:3162`).

### Parts that the wrappers leave out

A wrapped module can still hide parts. These parts ship in UI SDK but `packages/ui/src/components` never names them.

| Module         | Missing parts that matter for the redesign                                                  |
| -------------- | ------------------------------------------------------------------------------------------- |
| `command`      | `CommandPage`, `CommandItems`                                                               |
| `select`       | `SelectGroup`, `SelectGroupLabel`, `SelectInput`, `SelectClear`, `SelectSelectAll`          |
| `combobox`     | `ComboboxGroup`, `ComboboxGroupLabel`, `ComboboxClear`, `ComboboxStatus`, `ComboboxTrigger` |
| `field`        | `FieldSet`, `FieldLegend`, `FieldGroup`, `FieldControl`                                     |
| `scroll-area`  | `ScrollAreaScrollToEnd`                                                                     |
| `checkbox`     | `CheckboxGroup`                                                                             |
| `trigger-menu` | `TriggerMenuGroup`, `TriggerMenuGroupLabel`, `TriggerMenuHint`                              |

## Hand made parts of @nech/ui

Eight component files do not import UI SDK. ADR 0027 D1 permits `Alert`, `Badge`, `Card` and `ShellFrame` as static wrappers.

| Part                          | Evidence                                              | UI SDK base                    | Assessment                                                                                                 |
| ----------------------------- | ----------------------------------------------------- | ------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| `ParticipantAvatar`           | `packages/ui/src/components/participant-avatar.tsx:1` | `avatar`                       | It draws its own spans and does not use the local `Avatar`. It also sets brand colours with inline styles. |
| `ShellFrame`, `ShellSidebar`  | `packages/ui/src/components/shell-layout.tsx:10`      | `resizable` with `collapsible` | Three fixed grid modes. A person cannot drag the sidebar width.                                            |
| `CopyCodeBlock`               | `packages/ui/src/components/copy-code-block.tsx:38`   | None for copy                  | It owns its timer and live region.                                                                         |
| `Alert`, `Badge`, `Card`      | `packages/ui/src/components/badge.tsx:5`              | None                           | Static. Permitted by ADR 0027.                                                                             |
| `HarnessIcon`, `LinkSiteIcon` | `packages/ui/src/components/harness-icon.tsx:1`       | None                           | Icon data. Correct as they are.                                                                            |

`ScrollArea` uses UI SDK, but it renders a plain fallback when `ResizeObserver` is absent (`packages/ui/src/components/scroll-area.tsx:61`).

## Hand built patterns in apps/app

### Lists with selection

Six lists use a stack of `Button` components. The selected row changes its variant. There is no arrow key movement, no single tab stop and no `aria-current` or `aria-selected` on the row.

| List               | Evidence                                                 | Selected style                 |
| ------------------ | -------------------------------------------------------- | ------------------------------ |
| Requests           | `components/requests/requests-list-card.tsx:175`         | `primary`                      |
| Handoffs           | `components/handoffs/handoffs-list-card.tsx:159`         | `primary`                      |
| Artefacts          | `components/artefacts/artefacts-list-card.tsx:154`       | `primary`                      |
| Connections        | `components/connections/connections-list-sidebar.tsx:43` | `primary`                      |
| Memory Records     | `components/memory-client.tsx:280`                       | `secondary`, otherwise `ghost` |
| Knowledge Requests | `components/knowledge-client.tsx:104`                    | `secondary`, otherwise `ghost` |

The first four show the selected row as a full accent fill, which is also the style of the main action. They also fade secondary text with `opacity-80`. `Listbox` is the base and it has a wrapper with no use.

Three pickers use `aria-pressed` buttons:

- One choice: `components/connections/agent-preset-picker.tsx:63`. A `SegmentedControl` or a radio group fits.
- Many choices: `components/dialogs/new-dm-dialog.tsx:144` and `components/feed/artefact-attachment-picker.tsx:48`. A multiple `Listbox` or `Combobox` fits.

### Hand made tabs and segmented choices

The page tabs use `Tabs` in 12 files. One mode switch does not. `components/connections/connection-secrets-card.tsx:100` builds "Generate" and "Import" from two buttons that swap variants, with no pressed state. `SegmentedControl` covers it and has no use in the app.

### Toolbars

- `components/feed/message-card-actions.tsx:106` builds the message actions as a `div`. Each button is a separate tab stop. The bar appears on hover through a long arbitrary media variant (`components/feed/message-card-actions.tsx:100`).
- `components/feed/message-card-actions.tsx:35` uses a raw `role="group"` for redaction reasons.
- `toolbar` has no wrapper.

### Tooltips through title=

Seven native `title` attributes carry help text. Three more matches are component props named `title`, so they do not count.

- Sidebar buttons: `components/chrome/workspace-sidebar.tsx:151` and `components/chrome/workspace-sidebar.tsx:165`. The icon rail shows the same actions with `Tooltip` (`components/chrome/sidebar-rail.tsx:77`).
- Message time: `components/feed/message-card-header.tsx:23` and `components/feed/message-card-header.tsx:83`.
- Link targets: `components/rich-message/rich-inline.tsx:113`, `:136` and `:165`.

### Keyboard hints

Two raw `<kbd>` tags show shortcuts, at `components/chrome/workspace-sidebar.tsx:185` and `components/chrome/sidebar-rail.tsx:250`. They use different sizes (`text-xs` and `text-[11px]`). `TooltipShortcut`, `MenuShortcut` and `CommandShortcut` have wrappers with no use.

### Tables

The app has one `<table>`, for tables inside a message (`components/rich-message/rich-text-view.tsx:153`). It is correct content markup. Work items have no table view. Deliveries, audit events, Workspace Invites and members show as stacked rows. No column sorts.

### Loading, empty and paging states

- Skeletons: a search for `skeleton`, `animate-` and `Spinner` in the `.tsx` files finds 0 matches. The same script finds 26 lines with a visible "Loading" text, so the search method works. There is no `loading.tsx` or `error.tsx` route file.
- Loading text: plain paragraphs, for example `components/requests/request-detail-card.tsx:136`.
- Empty states: approximately 45 plain messages with no shared part, counted by hand from a search for "No ..." text. The most common styles are `text-sm text-ink-muted` and `text-xs text-ink-muted`. Some have no class, for example `components/memory-client.tsx:273`. One uses a dashed box (`components/message-feed.tsx:232`).
- Paging: 15 files build their own "Load more" or "Load older" button. The labels, variants and pending texts differ. Compare `components/requests/requests-list-card.tsx:211` with `components/agents-client.tsx:165`, which uses the `primary` variant by default.

### Navigation

Two raw `<nav>` blocks hold the workspace navigation, at `components/chrome/workspace-sidebar.tsx:188` and `components/chrome/sidebar-rail.tsx:124`. They set `aria-current="page"` correctly. Each entry is a separate tab stop. The sidebar scrolls with plain `overflow-y-auto`, not with `ScrollArea`.

### Separators

Three hand drawn lines exist, at `components/chrome/sidebar-rail.tsx:163` and `components/feed/message-card-header.tsx:118` and `:122`. The day divider also sets a raw `role="separator"` (`components/feed/message-card-header.tsx:114`).

### Password fields

Five fields use `<Input type="password">`, for example `components/auth/login-form.tsx:217` and `components/connections/connection-secrets-card.tsx:168`. `PasswordInput` has a wrapper with a show and hide control, and no use.

## What the gate does not catch

I called `scanUiSdkSourceFile` from `tooling/ui-sdk.ts` with one small JSX sample for each case and the options of an app file. Five controls failed as expected: a bare `<button>`, `bg-red-500`, `role="alert"`, `tabIndex={0}` on a `div`, and `role="listbox"`. A bare `<input>` also failed. These samples passed:

| Class                 | Samples that pass                                                                                                                                                              |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Native help and hints | `title=` on a `Button`, raw `<kbd>`                                                                                                                                            |
| Raw structure         | `<table>`, `<nav>`, a hand made card `div`, an `animate-pulse` block                                                                                                           |
| Wrong primitive       | A list of `Button` components that shows selection with `variant="primary"`                                                                                                    |
| Roles                 | `toolbar`, `tooltip`, `grid`, `progressbar`, `separator`, `group`                                                                                                              |
| Handlers on a `div`   | `onMouseEnter`, `onFocus`, `onPointerUp`, `onTouchStart`, `onContextMenu`                                                                                                      |
| Live regions          | `aria-live="polite"`                                                                                                                                                           |
| Colour                | `bg-[#ff0000]`, `text-[#00ff00]`, an inline `style` colour, and `ring-`, `fill-`, `stroke-`, `from-`, `divide-`, `decoration-`, `accent-`, `caret-` and `placeholder-` colours |
| Scale                 | `text-[11px]`, `p-[13px]`                                                                                                                                                      |
| Fields                | `<Input type="date">`, `<Input type="number">`                                                                                                                                 |
| Theme                 | A hand made `dark:` class                                                                                                                                                      |

Causes in the code:

- The colour check reads only the `bg`, `text`, `border` and `outline` prefixes (`tooling/ui-sdk.ts:202`).
- It accepts each value that starts with `[` or `(--` (`tooling/ui-sdk.ts:1613`).
- The handler ban is a fixed list (`tooling/ui-sdk.ts:63`).
- The role ban is a fixed list without the roles above (`tooling/ui-sdk.ts:298`).

The gate also does not report a wrapper with no use. A new rule needs a full migration first, because ADR 0027 D2 permits no ignore list.

## Theme, density and motion

| Topic           | State today                                                                                                                                                                                                         | Evidence                                                                                                                                           |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dark theme      | Not supported. One set of hex values goes to one `:root` block. The app has 0 `dark:` classes, and no `color-scheme` rule.                                                                                          | `packages/design-tokens/src/css.ts:43`, `packages/design-tokens/src/tokens.ts:2`                                                                   |
| Path to dark    | Good base. Utilities resolve to `--nech-color-*` at run time, so a second block of values can switch the theme without new class names.                                                                             | `packages/design-tokens/src/css.ts:46`                                                                                                             |
| Blocks for dark | The sidebar has its own always dark colours. Brand tiles use fixed hex values. Shadows use a fixed dark `rgba` value.                                                                                               | `packages/design-tokens/src/tokens.ts:7`, `packages/ui/src/components/harness-icons/brand-colors.ts:10`, `packages/design-tokens/src/tokens.ts:58` |
| Density         | Not supported. The only spacing tokens are the sidebar width and header height. Control heights are fixed classes.                                                                                                  | `packages/design-tokens/src/tokens.ts:53`, `packages/ui/src/components/button.tsx:25`                                                              |
| Type scale      | No tokens. Font families only.                                                                                                                                                                                      | `packages/design-tokens/src/tokens.ts:42`                                                                                                          |
| Motion          | No duration or easing tokens. `apps/app` has 2 `transition-colors` classes. `packages/ui` has 16, plus four other transitions and one `duration-150`. There is no `motion-reduce` or `prefers-reduced-motion` rule. | `packages/ui/src/components/button.tsx:9`                                                                                                          |

The token test asserts that `canvas` is one hex string (`packages/design-tokens/tests/tokens.test.ts:19`). A move to `light-dark()` or a nested theme shape must change that test.

UI SDK `preferences` stores a choice and writes it to a `data-*` attribute. It can hold theme and density. It has no wrapper.

## Wrappers that the redesign needs

| Need                 | Base in beta.26                                                                                                                                                                   | Work in `@nech/ui`                                                                                                                                                                                  |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Command menu actions | Yes. `command` has `shortcut` on items, pages, items as data, async results and pending actions.                                                                                  | Export `CommandPage` and `CommandItems`. The quick switcher only opens links today (`components/quick-switcher.tsx:381`).                                                                           |
| Split view           | Yes. `resizable` has `collapsible`, `autoSaveId` and a controller.                                                                                                                | The wrapper exists. Add a list and detail layout. The app never sets `autoSaveId`, so a reload loses the thread panel width (`components/workspace-shell-client.tsx:919`).                          |
| Data table           | Partial. No table module exists. `createGridFocus` in `@ui-sdk/core` moves focus by row and column.                                                                               | Build static table parts. Combine them with `checkbox`, `menu` and `toolbar`. Sorting and column state need our code or another library.                                                            |
| Hover card           | Yes. `hover-card`.                                                                                                                                                                | New wrapper. It suits Participant and link previews.                                                                                                                                                |
| Toolbar              | Yes. `toolbar` with button, link, input, group and separator parts.                                                                                                               | New wrapper. Use it first for message actions.                                                                                                                                                      |
| Navigation           | Partial. `navigation-menu` is for site links that open panels. `tree` with `mode="none"` and `current` supports links in a hierarchy.                                             | Do not use `navigation-menu` for the sidebar. Test `tree`, or keep `<nav>` links in one shared part.                                                                                                |
| Skeleton             | No.                                                                                                                                                                               | Build a static part. It needs a motion token and a reduced motion rule.                                                                                                                             |
| Empty state          | No. `CommandEmpty` and `ComboboxEmpty` work only inside their lists.                                                                                                              | Build a static part with title, text and action.                                                                                                                                                    |
| Date picker          | Yes. `date-picker`, `calendar` and `date-input`.                                                                                                                                  | New wrapper. The app has no date field today. Expiry uses fixed choices (`components/invite-agent-dialog.tsx:223`).                                                                                 |
| Virtual list         | Yes. `createVirtualizer` in `@ui-sdk/core` measures rows and finds the rows in view (`node_modules/@ui-sdk/react/docs/core.md:11020`). `createStickToBottom` follows new content. | Wrap both helpers for React. `listbox`, `command`, `select` and `tree` also accept full `items` and an `index` for each row. The message list renders each row (`components/message-feed.tsx:271`). |

Useful extra wrappers are `toggle`, `radio`, `number-input`, `timeline` and `preferences`. Two number fields use a plain `Input` (`components/activity/retention-tab-panel.tsx:42` and `components/contacts/connect-limits-tab-panel.tsx:65`).

## Visual inconsistency

The counts come from an `oxc-parser` walk of all `.ts` and `.tsx` files in `apps/app/src`. It reads string and template literals, removes variant prefixes, and counts exact utility names. Control: the walk finds 212 `text-xs`, and `grep -roE '\btext-xs\b' apps/app/src | wc -l` also returns 212. The counts exclude the classes inside `packages/ui`.

| Property       | Distinct | Total | Values                                                                                                                                                              |
| -------------- | -------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Text size      | 10       | 422   | `text-xs` 212, `text-sm` 158, `text-2xl` 14, `text-lg` 12, `text-base` 10, `text-[11px]` 8, `text-xl` 5, and one each of `text-3xl`, `text-[10px]`, `text-[0.85em]` |
| Padding        | 43       | 394   | `p-3` 46, `px-4` 37, `px-2.5` 28, `px-2` 27, `px-6` 23, `p-4` 21, `px-3` 20, then 36 more                                                                           |
| Radius         | 6        | 97    | `rounded-lg` 65, `rounded-md` 16, `rounded-xl` 8, `rounded` 5, `rounded-full` 2, `rounded-none` 1                                                                   |
| Gap            | 15       | 377   | `gap-2` 197, `gap-3` 46, `gap-1.5` 45, `gap-1` 30, `gap-4` 16, then 10 more                                                                                         |
| Vertical stack | 9        | 283   | `space-y-2` 69, `space-y-4` 63, `space-y-3` 57, `space-y-1` 29, `space-y-6` 19, then 4 more                                                                         |
| Page width     | 9        | 70    | `max-w-full` 28, `max-w-md` 10, `max-w-6xl` 9, `max-w-4xl` 6, then 5 more                                                                                           |
| Icon size      | 4        | 196   | `h-3.5 w-3.5` 99, `h-4 w-4` 79, `h-3 w-3` 13, `h-5 w-5` 5                                                                                                           |

Text at `text-xs` or smaller is 221 of the 421 sizes that are not relative, which is 52 percent.

### Page frames and headings

- Page containers use `max-w-3xl`, `max-w-4xl`, `max-w-5xl` and `max-w-6xl`. Governance uses `max-w-4xl` (`components/governance/governance-view.tsx:27`), Approvals uses `max-w-5xl` (`components/approvals/approvals-view.tsx:197`), and Memory uses `max-w-6xl` (`components/memory-client.tsx:141`).
- `h1` classes range from `text-lg` to `text-3xl`. `h2` classes range from `text-sm` to `text-xl`. The default `CardTitle` is `text-xl` (`packages/ui/src/components/card.tsx:43`), so a card title can be larger than a page heading.
- Four work pages use a 12 column grid. Requests uses 5 and 7 columns (`components/requests/requests-list-card.tsx:65`). Connections uses 4 and 8 (`components/connections/connections-list-sidebar.tsx:24`). Memory and Knowledge use `2fr 3fr` (`components/knowledge-client.tsx:96`).

### Badges

`Badge` occurs 137 times in 57 files. Static tones are `neutral` 41, `accent` 23, `warning` 17, `sidebar` 5, `danger` 2 and `success` 1. Another 35 are computed and 13 use the default.

- Status tones come from 10 functions in 4 files, plus inline conditions. Six are in `lib/m4-client-model.ts`, from line 1303.
- One state gets different tones. A Contact that is not active is `neutral` at `components/contacts/contacts-tab-panel.tsx:76` and `warning` at `components/contacts/share-channel-active-list.tsx:86`.
- `expired` is `danger` for a Request (`lib/m4-client-model.ts:1315`) and `neutral` for an Approval (`components/approvals/approval-content.tsx:32`).
- `accent` marks a work state, a role and a feature label. `components/dialogs/workspace-invites-dialog.tsx:511` uses it for the role.

### Cards and buttons

- `Card` occurs 70 times in 50 files. The base has a border, a `rounded-xl` radius, a shadow and `p-6` content.
- Another 70 native elements build a bordered, rounded box by hand. An `oxc-parser` walk counts each native tag whose `className` has `border` and a radius up to `rounded-xl`. The most common form uses `rounded-lg` and `p-3` (39). Some sit inside a `Card`, for example `components/connections/connection-secrets-card.tsx:93`, so boxes nest.
- `Button` occurs 270 times. 133 set `size="sm"`. 33 set a height in `className`: 19 use `h-7`, 12 use `h-auto`, and `h-6` and `h-8` occur once each. `h-7` is not a size of the wrapper (`packages/ui/src/components/button.tsx:25`). Add an `xs` size.
- `DialogContent` sets three maximum heights: `85vh`, `88vh` and `90vh`.

## Recommended order

1. Add tokens for type, density and motion, then a dark value set.
2. Build `EmptyState`, `Skeleton`, `LoadMore`, `Kbd` and a page header as static parts. They remove the most copies.
3. Use the wrappers that exist: `Listbox`, `SegmentedControl`, `PasswordInput`, `Tooltip` and `autoSaveId`.
4. Wrap `toolbar`, `hover-card`, `toggle`, `radio`, `preferences` and `date-picker`.
5. Move status tones into one typed map.
6. Extend the gate after each migration, for `title=`, `<kbd>`, arbitrary colours and the missing colour prefixes.

## Open questions

- Must the redesign ship a dark theme and a compact density in its first release?
- Which library, if any, can supply table state? Row virtualization does not need one, because `@ui-sdk/core` has `createVirtualizer`.
- Does the sidebar need tree navigation, or are plain links with one shared style sufficient?
