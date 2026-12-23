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

## Product logos on nech.ai

`apps/web/src/components/product-logo-sprite.tsx` holds single-colour logos from these sources. Product names and logos belong to their owners. They identify the products and do not show an endorsement.

| Source                                                                            | License      | Logos                                         |
| --------------------------------------------------------------------------------- | ------------ | --------------------------------------------- |
| [`agentclientprotocol/registry`](https://github.com/agentclientprotocol/registry) | `Apache-2.0` | Codex, Cursor, Gemini CLI, Muse Code          |
| [`lobehub/lobe-icons`](https://github.com/lobehub/lobe-icons)                     | `MIT`        | Claude, Claude Code, ChatGPT, Grok, Meta Muse |
| [`simple-icons/simple-icons`](https://github.com/simple-icons/simple-icons)       | `CC0-1.0`    | GitHub                                        |
| Comonad Limited                                                                   | `AGPL-3.0`   | Self-made agent                               |

## Third-party dependency inventory

<!-- licenses:start -->

Inventory digest: `sha256:32c5090e00daf3ca092bf3b5ea96a20426862689561b0e182c2eb9b2af74fccf` (405 resolved packages)

### License counts

| License                       | Packages |
| ----------------------------- | -------- |
| `0BSD`                        | 2        |
| `Apache-2.0`                  | 69       |
| `Apache-2.0 AND BSD-3-Clause` | 1        |
| `BSD-2-Clause`                | 2        |
| `BSD-3-Clause`                | 4        |
| `CC-BY-4.0`                   | 1        |
| `ISC`                         | 15       |
| `MIT`                         | 293      |
| `MPL-2.0`                     | 14       |
| `OFL-1.1`                     | 2        |
| `Unlicense`                   | 2        |

### Attribution and exception inventory

| Package                                             | Declared                              | Selected                      | Source    | Notice                                       |
| --------------------------------------------------- | ------------------------------------- | ----------------------------- | --------- | -------------------------------------------- |
| `@ai-sdk/gateway@4.0.160`                           | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@ai-sdk/provider@4.0.40`                           | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@ai-sdk/provider-utils@5.0.87`                     | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@axe-core/playwright@4.14.1`                       | `MPL-2.0`                             | `MPL-2.0`                     | allowlist | Unmodified MPL-2.0 source                    |
| `@electric-sql/client@1.3.0`                        | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@fontsource/familjen-grotesk@5.3.1`                | `OFL-1.1`                             | `OFL-1.1`                     | allowlist | SIL Open Font License 1.1                    |
| `@google-cloud/precise-date@4.0.0`                  | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@opentelemetry/api@1.9.1`                          | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@opentelemetry/api-logs@0.219.0`                   | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@opentelemetry/api-logs@0.220.0`                   | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@opentelemetry/context-async-hooks@2.8.0`          | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@opentelemetry/core@2.12.2`                        | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@opentelemetry/core@2.12.2`                        | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@opentelemetry/core@2.8.0`                         | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@opentelemetry/exporter-logs-otlp-http@0.219.0`    | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@opentelemetry/exporter-metrics-otlp-http@0.219.0` | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@opentelemetry/exporter-trace-otlp-http@0.219.0`   | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@opentelemetry/host-metrics@0.38.3`                | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@opentelemetry/instrumentation@0.219.0`            | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@opentelemetry/instrumentation@0.220.0`            | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@opentelemetry/otlp-exporter-base@0.219.0`         | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@opentelemetry/otlp-transformer@0.219.0`           | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@opentelemetry/resources@2.12.2`                   | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@opentelemetry/resources@2.12.2`                   | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@opentelemetry/resources@2.8.0`                    | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@opentelemetry/sdk-logs@0.219.0`                   | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@opentelemetry/sdk-metrics@2.8.0`                  | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@opentelemetry/sdk-trace@2.12.2`                   | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@opentelemetry/sdk-trace-base@2.12.2`              | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@opentelemetry/sdk-trace-base@2.8.0`               | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@opentelemetry/sdk-trace-base@2.8.0`               | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@opentelemetry/sdk-trace-base@2.8.0`               | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@opentelemetry/sdk-trace-base@2.8.0`               | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@opentelemetry/sdk-trace-node@2.8.0`               | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@opentelemetry/semantic-conventions@1.41.1`        | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@playwright/test@1.65.2`                           | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@protobuf-ts/runtime@2.11.1`                       | `(Apache-2.0 AND BSD-3-Clause)`       | `Apache-2.0 AND BSD-3-Clause` | allowlist | Apache-2.0 notice in package LICENSE         |
| `@swc/helpers@0.5.24`                               | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@typescript/typescript-aix-ppc64@7.0.2`            | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@typescript/typescript-darwin-arm64@7.0.2`         | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@typescript/typescript-darwin-x64@7.0.2`           | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@typescript/typescript-freebsd-arm64@7.0.2`        | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@typescript/typescript-freebsd-x64@7.0.2`          | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@typescript/typescript-linux-arm@7.0.2`            | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@typescript/typescript-linux-arm64@7.0.2`          | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@typescript/typescript-linux-loong64@7.0.2`        | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@typescript/typescript-linux-mips64el@7.0.2`       | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@typescript/typescript-linux-ppc64@7.0.2`          | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@typescript/typescript-linux-riscv64@7.0.2`        | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@typescript/typescript-linux-s390x@7.0.2`          | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@typescript/typescript-linux-x64@7.0.2`            | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@typescript/typescript-netbsd-arm64@7.0.2`         | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@typescript/typescript-netbsd-x64@7.0.2`           | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@typescript/typescript-openbsd-arm64@7.0.2`        | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@typescript/typescript-openbsd-x64@7.0.2`          | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@typescript/typescript-sunos-x64@7.0.2`            | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@typescript/typescript-win32-arm64@7.0.2`          | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@typescript/typescript-win32-x64@7.0.2`            | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@ui-sdk/core@0.1.0-beta.26`                        | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@ui-sdk/react@0.1.0-beta.26`                       | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@vercel/oidc@3.2.0`                                | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@workflow/serde@4.1.0`                             | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `ai@7.0.187`                                        | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `axe-core@4.14.1`                                   | `MPL-2.0`                             | `MPL-2.0`                     | allowlist | Unmodified MPL-2.0 source                    |
| `baseline-browser-mapping@2.11.42`                  | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `caniuse-lite@1.0.30001830`                         | `CC-BY-4.0`                           | `CC-BY-4.0`                   | exception | https://creativecommons.org/licenses/by/4.0/ |
| `class-variance-authority@0.7.1`                    | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `detect-libc@2.1.2`                                 | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `drizzle-orm@0.45.4`                                | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `geist@1.10.0`                                      | `OFL-1.1`                             | `OFL-1.1`                     | allowlist | SIL Open Font License 1.1                    |
| `import-in-the-middle@3.7.1`                        | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `json-schema@0.4.0`                                 | `(AFL-2.1 OR BSD-3-Clause)`           | `BSD-3-Clause`                | allowlist | Selected BSD-3-Clause from dual license      |
| `lightningcss@1.33.0`                               | `MPL-2.0`                             | `MPL-2.0`                     | allowlist | Unmodified MPL-2.0 source                    |
| `lightningcss-android-arm64@1.33.0`                 | `MPL-2.0`                             | `MPL-2.0`                     | allowlist | Unmodified MPL-2.0 source                    |
| `lightningcss-darwin-arm64@1.33.0`                  | `MPL-2.0`                             | `MPL-2.0`                     | allowlist | Unmodified MPL-2.0 source                    |
| `lightningcss-darwin-x64@1.33.0`                    | `MPL-2.0`                             | `MPL-2.0`                     | allowlist | Unmodified MPL-2.0 source                    |
| `lightningcss-freebsd-x64@1.33.0`                   | `MPL-2.0`                             | `MPL-2.0`                     | allowlist | Unmodified MPL-2.0 source                    |
| `lightningcss-linux-arm-gnueabihf@1.33.0`           | `MPL-2.0`                             | `MPL-2.0`                     | allowlist | Unmodified MPL-2.0 source                    |
| `lightningcss-linux-arm64-gnu@1.33.0`               | `MPL-2.0`                             | `MPL-2.0`                     | allowlist | Unmodified MPL-2.0 source                    |
| `lightningcss-linux-arm64-musl@1.33.0`              | `MPL-2.0`                             | `MPL-2.0`                     | allowlist | Unmodified MPL-2.0 source                    |
| `lightningcss-linux-x64-gnu@1.33.0`                 | `MPL-2.0`                             | `MPL-2.0`                     | allowlist | Unmodified MPL-2.0 source                    |
| `lightningcss-linux-x64-musl@1.33.0`                | `MPL-2.0`                             | `MPL-2.0`                     | allowlist | Unmodified MPL-2.0 source                    |
| `lightningcss-win32-arm64-msvc@1.33.0`              | `MPL-2.0`                             | `MPL-2.0`                     | allowlist | Unmodified MPL-2.0 source                    |
| `lightningcss-win32-x64-msvc@1.33.0`                | `MPL-2.0`                             | `MPL-2.0`                     | allowlist | Unmodified MPL-2.0 source                    |
| `playwright@1.65.2`                                 | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `playwright-core@1.65.2`                            | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `prom-client@15.1.3`                                | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `rc@1.2.8`                                          | `(BSD-2-Clause OR MIT OR Apache-2.0)` | `BSD-2-Clause`                | allowlist | Selected BSD-2-Clause from dual license      |
| `typescript@7.0.2`                                  | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |

<!-- licenses:end -->
