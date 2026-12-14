# 0001. Nech ships under AGPL-3.0 with MIT SDK packages and permissive dependencies

Status: Accepted
Date: 2026-12-02
Supersedes: none
Amends: none
Amended by: 0016

## Context

Nech (`comonadhq/nech`) is a public open-source network server product from Comonad Limited. Sibling Comonad network products (`comonadhq/almetia` and `comonadhq/sumdoor`) ship under GNU Affero General Public License v3.0 (`AGPL-3.0`) with optional commercial licenses from Comonad Limited. Preserving commercial dual-licensing rights requires keeping copyleft and source-available third-party dependencies out of the dependency graph from the first commit.

## Decisions

### D1. Root repository uses AGPL-3.0 and published SDK packages use MIT

The root repository carries `AGPL-3.0` (`Copyright (c) 2026-present Comonad Limited.`) with optional commercial licensing from Comonad Limited. Published client SDK packages under `packages/sdk` carry `MIT` so external applications can integrate with Nech without copyleft contagion.

### D2. A lockfile license gate rejects copyleft, source-available, and unaudited dependencies

`tooling/licenses.ts` inspects every direct, dev, optional, aliased, and transitive artifact in `bun.lock`. It allows permissive SPDX licenses (`MIT`, `Apache-2.0`, `BSD-2-Clause`, `BSD-3-Clause`, `ISC`, `0BSD`, `CC0-1.0`, `Unlicense`, `OFL-1.1` for fonts, and unmodified `MPL-2.0`) and refuses all `GPL`, `LGPL`, `AGPL`, `SSPL`, `BUSL`, and non-commercial packages. Compound expressions follow the `sumdoor` rule: `A OR B` passes if either side passes and records the chosen alternative, `A AND B` passes only if both pass, `WITH` and `-or-later` use the base license, and missing or non-SPDX metadata fails without an explicit audited exception row.

## Domain and effects

Terms. none

None. This decision governs repository licensing and lockfile checks rather than runtime domain behavior; `tooling/licenses.ts` enforces D2 in `B01`.

## Consequences

Comonad Limited retains commercial licensing authority while publishing Nech in the open. Every new dependency must pass `tooling/licenses.ts` in CI and record required third-party notices in `NOTICE.md`.

## Alternatives considered

- Ship under `MIT` like `comonadhq/vetro`. Rejected because Nech is a hosted network server product and `AGPL-3.0` matches Comonad Limited's server licensing model in `almetia` and `sumdoor`.
- Allow arbitrary open-source dependencies without a lockfile gate. Rejected because one transitive copyleft dependency compromises commercial dual-licensing rights.
