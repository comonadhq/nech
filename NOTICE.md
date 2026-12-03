# NOTICE.md

Ownership, license policy, and third-party dependency inventory for Nech (`comonadhq/nech`).

## Ownership

| Fact                  | Value                                                                                                                                 |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Owner                 | Comonad Limited (UK)                                                                                                                  |
| Copyright             | Copyright (c) 2026-present Comonad Limited.                                                                                           |
| Repository license    | GNU Affero General Public License v3.0 (`AGPL-3.0`). Separate commercial licenses are available from Comonad Limited (`ADR 0001 D1`). |
| Published SDK license | `MIT` under `packages/sdk` (`ADR 0001 D1`).                                                                                           |

## Dependency license policy

`tooling/licenses.ts` checks every direct, dev, optional, aliased, and transitive package in `bun.lock` (`ADR 0001 D2`):

- Allowed: `MIT`, `Apache-2.0`, `BSD-2-Clause`, `BSD-3-Clause`, `ISC`, `0BSD`, `CC0-1.0`, `Unlicense`, `OFL-1.1` for listed font packages, and unmodified `MPL-2.0`.
- Refused without exception: `GPL`, `LGPL`, `AGPL`, `SSPL`, `BUSL`, `Elastic-2.0`, `Commons Clause`, non-commercial, and source-available terms.
- Compound expressions: `A OR B` passes if either side passes and records the chosen alternative, `A AND B` passes only if both pass, and `WITH` or `-or-later` evaluates the base license.
- Exceptions require an audited row in `tooling/licenses.ts` and appear in the generated inventory below.

## Third-party dependency inventory

<!-- licenses:start -->

Inventory digest: `sha256:c4c95b04cf183869b088cae5b189cf2e6247244018cf68504c1fac91e5c1d054` (197 resolved packages)

### License counts

| License        | Packages |
| -------------- | -------- |
| `Apache-2.0`   | 22       |
| `BSD-2-Clause` | 2        |
| `BSD-3-Clause` | 2        |
| `ISC`          | 14       |
| `MIT`          | 156      |
| `Unlicense`    | 1        |

### Attribution and exception inventory

| Package                                       | Declared                              | Selected       | Source    | Notice                                  |
| --------------------------------------------- | ------------------------------------- | -------------- | --------- | --------------------------------------- |
| `@typescript/typescript-aix-ppc64@7.0.2`      | `Apache-2.0`                          | `Apache-2.0`   | allowlist | Apache-2.0 notice in package LICENSE    |
| `@typescript/typescript-darwin-arm64@7.0.2`   | `Apache-2.0`                          | `Apache-2.0`   | allowlist | Apache-2.0 notice in package LICENSE    |
| `@typescript/typescript-darwin-x64@7.0.2`     | `Apache-2.0`                          | `Apache-2.0`   | allowlist | Apache-2.0 notice in package LICENSE    |
| `@typescript/typescript-freebsd-arm64@7.0.2`  | `Apache-2.0`                          | `Apache-2.0`   | allowlist | Apache-2.0 notice in package LICENSE    |
| `@typescript/typescript-freebsd-x64@7.0.2`    | `Apache-2.0`                          | `Apache-2.0`   | allowlist | Apache-2.0 notice in package LICENSE    |
| `@typescript/typescript-linux-arm@7.0.2`      | `Apache-2.0`                          | `Apache-2.0`   | allowlist | Apache-2.0 notice in package LICENSE    |
| `@typescript/typescript-linux-arm64@7.0.2`    | `Apache-2.0`                          | `Apache-2.0`   | allowlist | Apache-2.0 notice in package LICENSE    |
| `@typescript/typescript-linux-loong64@7.0.2`  | `Apache-2.0`                          | `Apache-2.0`   | allowlist | Apache-2.0 notice in package LICENSE    |
| `@typescript/typescript-linux-mips64el@7.0.2` | `Apache-2.0`                          | `Apache-2.0`   | allowlist | Apache-2.0 notice in package LICENSE    |
| `@typescript/typescript-linux-ppc64@7.0.2`    | `Apache-2.0`                          | `Apache-2.0`   | allowlist | Apache-2.0 notice in package LICENSE    |
| `@typescript/typescript-linux-riscv64@7.0.2`  | `Apache-2.0`                          | `Apache-2.0`   | allowlist | Apache-2.0 notice in package LICENSE    |
| `@typescript/typescript-linux-s390x@7.0.2`    | `Apache-2.0`                          | `Apache-2.0`   | allowlist | Apache-2.0 notice in package LICENSE    |
| `@typescript/typescript-linux-x64@7.0.2`      | `Apache-2.0`                          | `Apache-2.0`   | allowlist | Apache-2.0 notice in package LICENSE    |
| `@typescript/typescript-netbsd-arm64@7.0.2`   | `Apache-2.0`                          | `Apache-2.0`   | allowlist | Apache-2.0 notice in package LICENSE    |
| `@typescript/typescript-netbsd-x64@7.0.2`     | `Apache-2.0`                          | `Apache-2.0`   | allowlist | Apache-2.0 notice in package LICENSE    |
| `@typescript/typescript-openbsd-arm64@7.0.2`  | `Apache-2.0`                          | `Apache-2.0`   | allowlist | Apache-2.0 notice in package LICENSE    |
| `@typescript/typescript-openbsd-x64@7.0.2`    | `Apache-2.0`                          | `Apache-2.0`   | allowlist | Apache-2.0 notice in package LICENSE    |
| `@typescript/typescript-sunos-x64@7.0.2`      | `Apache-2.0`                          | `Apache-2.0`   | allowlist | Apache-2.0 notice in package LICENSE    |
| `@typescript/typescript-win32-arm64@7.0.2`    | `Apache-2.0`                          | `Apache-2.0`   | allowlist | Apache-2.0 notice in package LICENSE    |
| `@typescript/typescript-win32-x64@7.0.2`      | `Apache-2.0`                          | `Apache-2.0`   | allowlist | Apache-2.0 notice in package LICENSE    |
| `drizzle-orm@0.45.4`                          | `Apache-2.0`                          | `Apache-2.0`   | allowlist | Apache-2.0 notice in package LICENSE    |
| `rc@1.2.8`                                    | `(BSD-2-Clause OR MIT OR Apache-2.0)` | `BSD-2-Clause` | allowlist | Selected BSD-2-Clause from dual license |
| `typescript@7.0.2`                            | `Apache-2.0`                          | `Apache-2.0`   | allowlist | Apache-2.0 notice in package LICENSE    |

<!-- licenses:end -->
