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

Inventory digest: `sha256:eef1ea2847dba32eb364e512fa1f8450edcfafd4021f6192950414bc940e2bda` (357 resolved packages)

### License counts

| License                  | Packages |
| ------------------------ | -------- |
| `0BSD`                   | 1        |
| `Apache-2.0`             | 46       |
| `BSD-2-Clause`           | 8        |
| `BSD-3-Clause`           | 3        |
| `BlueOak-1.0.0`          | 2        |
| `CC-BY-4.0`              | 1        |
| `ISC`                    | 18       |
| `MIT`                    | 264      |
| `MPL-2.0`                | 12       |
| `SEE LICENSE IN LICENSE` | 2        |

### Attribution and exception inventory

| Package                                       | Declared                              | Selected                 | Source    | Notice                                       |
| --------------------------------------------- | ------------------------------------- | ------------------------ | --------- | -------------------------------------------- |
| `@eslint/config-array@0.23.7`                 | `Apache-2.0`                          | `Apache-2.0`             | allowlist | Apache-2.0 notice in package LICENSE         |
| `@eslint/config-helpers@0.7.0`                | `Apache-2.0`                          | `Apache-2.0`             | allowlist | Apache-2.0 notice in package LICENSE         |
| `@eslint/core@1.2.1`                          | `Apache-2.0`                          | `Apache-2.0`             | allowlist | Apache-2.0 notice in package LICENSE         |
| `@eslint/object-schema@3.0.5`                 | `Apache-2.0`                          | `Apache-2.0`             | allowlist | Apache-2.0 notice in package LICENSE         |
| `@eslint/plugin-kit@0.7.3`                    | `Apache-2.0`                          | `Apache-2.0`             | allowlist | Apache-2.0 notice in package LICENSE         |
| `@humanfs/core@0.19.2`                        | `Apache-2.0`                          | `Apache-2.0`             | allowlist | Apache-2.0 notice in package LICENSE         |
| `@humanfs/node@0.16.8`                        | `Apache-2.0`                          | `Apache-2.0`             | allowlist | Apache-2.0 notice in package LICENSE         |
| `@humanfs/types@0.15.0`                       | `Apache-2.0`                          | `Apache-2.0`             | allowlist | Apache-2.0 notice in package LICENSE         |
| `@humanwhocodes/module-importer@1.0.1`        | `Apache-2.0`                          | `Apache-2.0`             | allowlist | Apache-2.0 notice in package LICENSE         |
| `@humanwhocodes/retry@0.4.3`                  | `Apache-2.0`                          | `Apache-2.0`             | allowlist | Apache-2.0 notice in package LICENSE         |
| `@isaacs/nonrecursive-glob-match@1.1.0`       | `BlueOak-1.0.0`                       | `BlueOak-1.0.0`          | exception | https://blueoakcouncil.org/license/1.0.0     |
| `@opentelemetry/api@1.9.1`                    | `Apache-2.0`                          | `Apache-2.0`             | allowlist | Apache-2.0 notice in package LICENSE         |
| `@opentelemetry/api-logs@0.220.0`             | `Apache-2.0`                          | `Apache-2.0`             | allowlist | Apache-2.0 notice in package LICENSE         |
| `@opentelemetry/core@2.12.1`                  | `Apache-2.0`                          | `Apache-2.0`             | allowlist | Apache-2.0 notice in package LICENSE         |
| `@opentelemetry/instrumentation@0.220.0`      | `Apache-2.0`                          | `Apache-2.0`             | allowlist | Apache-2.0 notice in package LICENSE         |
| `@opentelemetry/resources@2.12.1`             | `Apache-2.0`                          | `Apache-2.0`             | allowlist | Apache-2.0 notice in package LICENSE         |
| `@opentelemetry/sdk-trace@2.12.1`             | `Apache-2.0`                          | `Apache-2.0`             | allowlist | Apache-2.0 notice in package LICENSE         |
| `@opentelemetry/sdk-trace-base@2.12.1`        | `Apache-2.0`                          | `Apache-2.0`             | allowlist | Apache-2.0 notice in package LICENSE         |
| `@opentelemetry/semantic-conventions@1.45.0`  | `Apache-2.0`                          | `Apache-2.0`             | allowlist | Apache-2.0 notice in package LICENSE         |
| `@typescript/typescript-aix-ppc64@7.0.2`      | `Apache-2.0`                          | `Apache-2.0`             | allowlist | Apache-2.0 notice in package LICENSE         |
| `@typescript/typescript-darwin-arm64@7.0.2`   | `Apache-2.0`                          | `Apache-2.0`             | allowlist | Apache-2.0 notice in package LICENSE         |
| `@typescript/typescript-darwin-x64@7.0.2`     | `Apache-2.0`                          | `Apache-2.0`             | allowlist | Apache-2.0 notice in package LICENSE         |
| `@typescript/typescript-freebsd-arm64@7.0.2`  | `Apache-2.0`                          | `Apache-2.0`             | allowlist | Apache-2.0 notice in package LICENSE         |
| `@typescript/typescript-freebsd-x64@7.0.2`    | `Apache-2.0`                          | `Apache-2.0`             | allowlist | Apache-2.0 notice in package LICENSE         |
| `@typescript/typescript-linux-arm@7.0.2`      | `Apache-2.0`                          | `Apache-2.0`             | allowlist | Apache-2.0 notice in package LICENSE         |
| `@typescript/typescript-linux-arm64@7.0.2`    | `Apache-2.0`                          | `Apache-2.0`             | allowlist | Apache-2.0 notice in package LICENSE         |
| `@typescript/typescript-linux-loong64@7.0.2`  | `Apache-2.0`                          | `Apache-2.0`             | allowlist | Apache-2.0 notice in package LICENSE         |
| `@typescript/typescript-linux-mips64el@7.0.2` | `Apache-2.0`                          | `Apache-2.0`             | allowlist | Apache-2.0 notice in package LICENSE         |
| `@typescript/typescript-linux-ppc64@7.0.2`    | `Apache-2.0`                          | `Apache-2.0`             | allowlist | Apache-2.0 notice in package LICENSE         |
| `@typescript/typescript-linux-riscv64@7.0.2`  | `Apache-2.0`                          | `Apache-2.0`             | allowlist | Apache-2.0 notice in package LICENSE         |
| `@typescript/typescript-linux-s390x@7.0.2`    | `Apache-2.0`                          | `Apache-2.0`             | allowlist | Apache-2.0 notice in package LICENSE         |
| `@typescript/typescript-linux-x64@7.0.2`      | `Apache-2.0`                          | `Apache-2.0`             | allowlist | Apache-2.0 notice in package LICENSE         |
| `@typescript/typescript-netbsd-arm64@7.0.2`   | `Apache-2.0`                          | `Apache-2.0`             | allowlist | Apache-2.0 notice in package LICENSE         |
| `@typescript/typescript-netbsd-x64@7.0.2`     | `Apache-2.0`                          | `Apache-2.0`             | allowlist | Apache-2.0 notice in package LICENSE         |
| `@typescript/typescript-openbsd-arm64@7.0.2`  | `Apache-2.0`                          | `Apache-2.0`             | allowlist | Apache-2.0 notice in package LICENSE         |
| `@typescript/typescript-openbsd-x64@7.0.2`    | `Apache-2.0`                          | `Apache-2.0`             | allowlist | Apache-2.0 notice in package LICENSE         |
| `@typescript/typescript-sunos-x64@7.0.2`      | `Apache-2.0`                          | `Apache-2.0`             | allowlist | Apache-2.0 notice in package LICENSE         |
| `@typescript/typescript-win32-arm64@7.0.2`    | `Apache-2.0`                          | `Apache-2.0`             | allowlist | Apache-2.0 notice in package LICENSE         |
| `@typescript/typescript-win32-x64@7.0.2`      | `Apache-2.0`                          | `Apache-2.0`             | allowlist | Apache-2.0 notice in package LICENSE         |
| `baseline-browser-mapping@2.11.41`            | `Apache-2.0`                          | `Apache-2.0`             | allowlist | Apache-2.0 notice in package LICENSE         |
| `caniuse-lite@1.0.30001829`                   | `CC-BY-4.0`                           | `CC-BY-4.0`              | exception | https://creativecommons.org/licenses/by/4.0/ |
| `detect-libc@2.1.2`                           | `Apache-2.0`                          | `Apache-2.0`             | allowlist | Apache-2.0 notice in package LICENSE         |
| `eslint-visitor-keys@3.4.3`                   | `Apache-2.0`                          | `Apache-2.0`             | allowlist | Apache-2.0 notice in package LICENSE         |
| `eslint-visitor-keys@5.0.1`                   | `Apache-2.0`                          | `Apache-2.0`             | allowlist | Apache-2.0 notice in package LICENSE         |
| `import-in-the-middle@3.7.1`                  | `Apache-2.0`                          | `Apache-2.0`             | allowlist | Apache-2.0 notice in package LICENSE         |
| `lightningcss@1.33.0`                         | `MPL-2.0`                             | `MPL-2.0`                | allowlist | Unmodified MPL-2.0 source                    |
| `lightningcss-android-arm64@1.33.0`           | `MPL-2.0`                             | `MPL-2.0`                | allowlist | Unmodified MPL-2.0 source                    |
| `lightningcss-darwin-arm64@1.33.0`            | `MPL-2.0`                             | `MPL-2.0`                | allowlist | Unmodified MPL-2.0 source                    |
| `lightningcss-darwin-x64@1.33.0`              | `MPL-2.0`                             | `MPL-2.0`                | allowlist | Unmodified MPL-2.0 source                    |
| `lightningcss-freebsd-x64@1.33.0`             | `MPL-2.0`                             | `MPL-2.0`                | allowlist | Unmodified MPL-2.0 source                    |
| `lightningcss-linux-arm-gnueabihf@1.33.0`     | `MPL-2.0`                             | `MPL-2.0`                | allowlist | Unmodified MPL-2.0 source                    |
| `lightningcss-linux-arm64-gnu@1.33.0`         | `MPL-2.0`                             | `MPL-2.0`                | allowlist | Unmodified MPL-2.0 source                    |
| `lightningcss-linux-arm64-musl@1.33.0`        | `MPL-2.0`                             | `MPL-2.0`                | allowlist | Unmodified MPL-2.0 source                    |
| `lightningcss-linux-x64-gnu@1.33.0`           | `MPL-2.0`                             | `MPL-2.0`                | allowlist | Unmodified MPL-2.0 source                    |
| `lightningcss-linux-x64-musl@1.33.0`          | `MPL-2.0`                             | `MPL-2.0`                | allowlist | Unmodified MPL-2.0 source                    |
| `lightningcss-win32-arm64-msvc@1.33.0`        | `MPL-2.0`                             | `MPL-2.0`                | allowlist | Unmodified MPL-2.0 source                    |
| `lightningcss-win32-x64-msvc@1.33.0`          | `MPL-2.0`                             | `MPL-2.0`                | allowlist | Unmodified MPL-2.0 source                    |
| `minimatch@11.0.10`                           | `BlueOak-1.0.0`                       | `BlueOak-1.0.0`          | exception | https://blueoakcouncil.org/license/1.0.0     |
| `oxlint-plugin-react-doctor@0.9.23`           | `SEE LICENSE IN LICENSE`              | `SEE LICENSE IN LICENSE` | exception | See package LICENSE                          |
| `playwright-core@1.65.2`                      | `Apache-2.0`                          | `Apache-2.0`             | allowlist | Apache-2.0 notice in package LICENSE         |
| `rc@1.2.8`                                    | `(BSD-2-Clause OR MIT OR Apache-2.0)` | `BSD-2-Clause`           | allowlist | Selected BSD-2-Clause from dual license      |
| `react-doctor@0.9.23`                         | `SEE LICENSE IN LICENSE`              | `SEE LICENSE IN LICENSE` | exception | See package LICENSE                          |
| `type-fest@5.10.0`                            | `(MIT OR CC0-1.0)`                    | `MIT`                    | allowlist | Selected MIT from dual license               |
| `typescript@5.9.3`                            | `Apache-2.0`                          | `Apache-2.0`             | allowlist | Apache-2.0 notice in package LICENSE         |
| `typescript@7.0.2`                            | `Apache-2.0`                          | `Apache-2.0`             | allowlist | Apache-2.0 notice in package LICENSE         |

<!-- licenses:end -->
