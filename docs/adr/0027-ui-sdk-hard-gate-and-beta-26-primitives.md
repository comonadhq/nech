# 0027. UI SDK Gate enforces @ui-sdk/react 0.1.0-beta.26 across all web apps with zero exemptions

Status: Accepted
Date: 2026-12-18
Supersedes: none
Amends: 0004, 0016

## Context

`ADR 0004 D1` adopted `@ui-sdk/core` and `@ui-sdk/react` (`0.1.0-beta.23`) gated by `tooling/ui-sdk.ts`, and `ADR 0016 D4` wrapped 5 additional modules, bringing `packages/ui` to 17 of 68 subpaths.
An audit of `apps/app` found 37 client files totaling 21,228 lines (8 files over 1,000 lines) and zero unit tests in `packages/ui`.
`packages/ui/src/components/checkbox.tsx:25` uses undefined `focus-visible:outline-focus`.
`apps/app` has 1 `<details>`, 1 `<Input type="file">`, 23 raw `role="alert"` or `role="status"` nodes, and a custom `<aside>` drawer.
`apps/web` has 4 `<details>` blocks across 3 files, and `lefthook.yml` omits `check:ui-sdk`.

In rounds `R1` and `R2`, the owner chose to pin `@ui-sdk/core` and `@ui-sdk/react` to exact `0.1.0-beta.26` first.
`B01` expands `packages/ui` with unit tests and enforces a zero-exemption UI SDK Gate in `tooling/ui-sdk.ts`, `lefthook.yml`, CI, and `AGENTS.md`.

## Decisions

### D1. Upgrade to @ui-sdk 0.1.0-beta.26, wrap missing interactive primitives, and test packages/ui

Root `workspaces.catalog` pins `@ui-sdk/core` and `@ui-sdk/react` to exact `0.1.0-beta.26`, declared with `"catalog:"` only in `packages/ui/package.json` (amends `0004 D1`, `0016 D4`).
`packages/ui` adds 17 interactive wrappers (`drawer`, `collapsible`, `file-input`, `toast`, `overlays`, `menu`, `popover`, `tooltip`, `password-input`, `switch`, `listbox`, `pagination`, `meter`, `progress`, `resizable`, `segmented-control`, `accordion`), giving 34 total wrapped modules.
It fixes `checkbox.tsx` to use `focus-visible:outline-focus-ring` and mounts `OverlayHost` and `Toast` in `apps/app`.
Purely static structural containers (`Alert`, `Badge`, `Card`, `ShellFrame`) remain lightweight `@nech/design-tokens` wrappers in `packages/ui`.
`packages/ui/tests/` adds behavioral unit tests using `@ui-sdk/core/testing` wired into the root `bun run test` script.

### D2. Harden tooling/ui-sdk.ts, lefthook.yml, CI, and AGENTS.md with zero exemptions

`tooling/ui-sdk.ts` stays the single AST, CSS, manifest, and token-freshness gate for `packages/ui`, `packages/design-tokens`, `apps/app`, and `apps/web`.
`scanUiSdkSourceFile` adds five structural bans with fail-closed parse handling and negative fixtures in `tests/ui-sdk.test.ts`:

- Ban `<details>`, `<summary>`, `<progress>`, and `<meter>` in JSX and element factory calls.
- Ban `<Input type="file">` outside `packages/ui`, requiring `@nech/ui` `FileInput`.
- Ban raw `role="alert"` and `role="status"` outside `packages/ui`, requiring `@nech/ui` `Alert` or `Toast`.
- Ban interactive DOM handlers (`onClick`, `onKeyDown`, `onKeyUp`, `onPointerDown`, `onMouseDown`) and non-negative `tabIndex` on non-interactive HTML elements outside `packages/ui`.
- Validate Tailwind color token classes (`bg-*`, `text-*`, `border-*`, `outline-*`, plus directional borders) after stripping variant prefixes and `/opacity`, while allowing CSS keywords and non-color utilities (`text-sm`, `outline-none`, `bg-transparent`).

`lefthook.yml` adds a path-scoped `check:ui-sdk` job to `pre-commit` for UI, token, and gate files, and `AGENTS.md` states the zero-exemption rule.
All existing violations in `apps/app` and `apps/web` migrate in `B01` with zero ignore lists.

## Domain and effects

Terms. UI SDK Gate, Workspace, Conversation, Artefact

None. `docs/plans/admin-dms-ui-sdk/B01.md` holds the executable domain block, negative fixtures, and `R3` verification obligations for `B01/S1`.

## Consequences

- Every future PR in `apps/app` and `apps/web` fails locally in `lefthook.yml` and in CI on any gate violation. That covers bare controls, raw alert roles, clickable `div` elements, direct `@ui-sdk/*` imports, and undefined token classes.
- `B03` through `B06` inherit a tested `packages/ui` catalog on `0.1.0-beta.26` without inventing local composite wrappers inside `apps/app`.
- Migrating `apps/web` docs pages from `<details>` to `@nech/ui` `Collapsible` updates two `<summary>` regex assertions in `apps/web/tests/b24-web.test.ts`.

## Alternatives considered

- Stay on `0.1.0-beta.23` or `0.1.0-beta.25`. Rejected in Round 1 and Round 2 because the owner wants the latest `0.1.0-beta.26` release before refactoring `apps/app`.
- Require `@ui-sdk/core` `definePrimitive` and `createParts` on purely static `Card`, `Badge`, and `ShellFrame` wrappers. Rejected because static layout containers carry no interactive state machine.
- Split UI checks across custom `oxlint` rules and `tooling/ui-sdk.ts`, or exempt `apps/web`. Rejected to keep one single AST enforcement engine with zero ignore baselines.
