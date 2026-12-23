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

Inventory digest: `sha256:b7904999a6ff7ae1179ed7a18a613a55c2bbd331394a6bdac2e6ced0fb43d912` (403 resolved packages)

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
| `Unlicense`                   | 2        |

### Attribution and exception inventory

| Package                                             | Declared                              | Selected                      | Source    | Notice                                       |
| --------------------------------------------------- | ------------------------------------- | ----------------------------- | --------- | -------------------------------------------- |
| `@ai-sdk/gateway@4.0.160`                           | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@ai-sdk/provider@4.0.40`                           | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@ai-sdk/provider-utils@5.0.87`                     | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
| `@axe-core/playwright@4.14.1`                       | `MPL-2.0`                             | `MPL-2.0`                     | allowlist | Unmodified MPL-2.0 source                    |
| `@electric-sql/client@1.3.0`                        | `Apache-2.0`                          | `Apache-2.0`                  | allowlist | Apache-2.0 notice in package LICENSE         |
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

## Bundled icon artwork

Monochrome `currentColor` agent and harness SVG vectors bundled in `packages/ui/src/components/harness-icons/` originate from permissive upstream sources and Comonad Limited. Third-party product names and marks belong to their respective owners and identify third-party agent harnesses without implying affiliation or endorsement.

| Source                                                                            | License            | Scope                                                                                                                                        |
| --------------------------------------------------------------------------------- | ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| [`agentclientprotocol/registry`](https://github.com/agentclientprotocol/registry) | `Apache-2.0`       | 44 official ACP Registry agent icons                                                                                                         |
| [`lobehub/lobe-icons`](https://github.com/lobehub/lobe-icons)                     | `MIT`              | 33 monochrome AI harness, model, and framework icons                                                                                         |
| [`simple-icons/simple-icons`](https://github.com/simple-icons/simple-icons)       | `CC0-1.0`          | 30 monochrome developer tool and web site icons (`bolt`, `jetbrains`, `ollama`, `openrouter`, `warp`, `zed`, and 24 bundled link site marks) |
| [`continuedev/continue`](https://github.com/continuedev/continue)                 | `Apache-2.0`       | `continue` icon                                                                                                                              |
| [`Aider-AI/aider`](https://github.com/Aider-AI/aider)                             | `Apache-2.0`       | `aider` icon (`code-tags.svg`)                                                                                                               |
| Comonad Limited (`comonadhq/cocode`, `comonadhq/nech`)                            | `MIT` / `AGPL-3.0` | `cocode`, `fx`, `acp`, and original geometric vectors for `vscode`, `t3-code`, and `custom`                                                  |

### `lobehub/lobe-icons` MIT License

```text
MIT License

Copyright (c) 2023 LobeHub

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
