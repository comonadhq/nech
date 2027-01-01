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

## Bundled icon artwork

Monochrome `currentColor` agent and harness SVG vectors bundled in `packages/ui/src/components/harness-icons/` originate from permissive upstream sources and Comonad Limited. Upstream Apache-2.0, MIT, and CC0-1.0 SVG sources were adapted into monochrome `currentColor` TypeScript vector definitions with static elements only. Third-party product names and marks belong to their respective owners and identify third-party agent harnesses without implying affiliation or endorsement.

| Source                                                                            | License            | Scope                                                                                                                                        |
| --------------------------------------------------------------------------------- | ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- |
| [`agentclientprotocol/registry`](https://github.com/agentclientprotocol/registry) | `Apache-2.0`       | 43 official ACP Registry agent icons                                                                                                         |
| [`lobehub/lobe-icons`](https://github.com/lobehub/lobe-icons)                     | `MIT`              | 33 monochrome AI harness, model, and framework icons                                                                                         |
| [`simple-icons/simple-icons`](https://github.com/simple-icons/simple-icons)       | `CC0-1.0`          | 30 monochrome developer tool and web site icons (`bolt`, `jetbrains`, `ollama`, `openrouter`, `warp`, `zed`, and 24 bundled link site marks) |
| [`continuedev/continue`](https://github.com/continuedev/continue)                 | `Apache-2.0`       | `continue` icon                                                                                                                              |
| [`Aider-AI/aider`](https://github.com/Aider-AI/aider)                             | `Apache-2.0`       | `aider` icon (`code-tags.svg`)                                                                                                               |
| Comonad Limited (`comonadhq/cocode`, `comonadhq/nech`)                            | `MIT` / `AGPL-3.0` | `cocode`, `fx`, `acp`, and original geometric vectors for `codex`, `vscode`, `t3-code`, and `custom`                                         |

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

### Apache License, Version 2.0

```text

                                 Apache License
                           Version 2.0, January 2004
                        http://www.apache.org/licenses/

   TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION

   1. Definitions.

      "License" shall mean the terms and conditions for use, reproduction,
      and distribution as defined by Sections 1 through 9 of this document.

      "Licensor" shall mean the copyright owner or entity authorized by
      the copyright owner that is granting the License.

      "Legal Entity" shall mean the union of the acting entity and all
      other entities that control, are controlled by, or are under common
      control with that entity. For the purposes of this definition,
      "control" means (i) the power, direct or indirect, to cause the
      direction or management of such entity, whether by contract or
      otherwise, or (ii) ownership of fifty percent (50%) or more of the
      outstanding shares, or (iii) beneficial ownership of such entity.

      "You" (or "Your") shall mean an individual or Legal Entity
      exercising permissions granted by this License.

      "Source" form shall mean the preferred form for making modifications,
      including but not limited to software source code, documentation
      source, and configuration files.

      "Object" form shall mean any form resulting from mechanical
      transformation or translation of a Source form, including but
      not limited to compiled object code, generated documentation,
      and conversions to other media types.

      "Work" shall mean the work of authorship, whether in Source or
      Object form, made available under the License, as indicated by a
      copyright notice that is included in or attached to the work
      (an example is provided in the Appendix below).

      "Derivative Works" shall mean any work, whether in Source or Object
      form, that is based on (or derived from) the Work and for which the
      editorial revisions, annotations, elaborations, or other modifications
      represent, as a whole, an original work of authorship. For the purposes
      of this License, Derivative Works shall not include works that remain
      separable from, or merely link (or bind by name) to the interfaces of,
      the Work and Derivative Works thereof.

      "Contribution" shall mean any work of authorship, including
      the original version of the Work and any modifications or additions
      to that Work or Derivative Works thereof, that is intentionally
      submitted to Licensor for inclusion in the Work by the copyright owner
      or by an individual or Legal Entity authorized to submit on behalf of
      the copyright owner. For the purposes of this definition, "submitted"
      means any form of electronic, verbal, or written communication sent
      to the Licensor or its representatives, including but not limited to
      communication on electronic mailing lists, source code control systems,
      and issue tracking systems that are managed by, or on behalf of, the
      Licensor for the purpose of discussing and improving the Work, but
      excluding communication that is conspicuously marked or otherwise
      designated in writing by the copyright owner as "Not a Contribution."

      "Contributor" shall mean Licensor and any individual or Legal Entity
      on behalf of whom a Contribution has been received by Licensor and
      subsequently incorporated within the Work.

   2. Grant of Copyright License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      copyright license to reproduce, prepare Derivative Works of,
      publicly display, publicly perform, sublicense, and distribute the
      Work and such Derivative Works in Source or Object form.

   3. Grant of Patent License. Subject to the terms and conditions of
      this License, each Contributor hereby grants to You a perpetual,
      worldwide, non-exclusive, no-charge, royalty-free, irrevocable
      (except as stated in this section) patent license to make, have made,
      use, offer to sell, sell, import, and otherwise transfer the Work,
      where such license applies only to those patent claims licensable
      by such Contributor that are necessarily infringed by their
      Contribution(s) alone or by combination of their Contribution(s)
      with the Work to which such Contribution(s) was submitted. If You
      institute patent litigation against any entity (including a
      cross-claim or counterclaim in a lawsuit) alleging that the Work
      or a Contribution incorporated within the Work constitutes direct
      or contributory patent infringement, then any patent licenses
      granted to You under this License for that Work shall terminate
      as of the date such litigation is filed.

   4. Redistribution. You may reproduce and distribute copies of the
      Work or Derivative Works thereof in any medium, with or without
      modifications, and in Source or Object form, provided that You
      meet the following conditions:

      (a) You must give any other recipients of the Work or
          Derivative Works a copy of this License; and

      (b) You must cause any modified files to carry prominent notices
          stating that You changed the files; and

      (c) You must retain, in the Source form of any Derivative Works
          that You distribute, all copyright, patent, trademark, and
          attribution notices from the Source form of the Work,
          excluding those notices that do not pertain to any part of
          the Derivative Works; and

      (d) If the Work includes a "NOTICE" text file as part of its
          distribution, then any Derivative Works that You distribute must
          include a readable copy of the attribution notices contained
          within such NOTICE file, excluding those notices that do not
          pertain to any part of the Derivative Works, in at least one
          of the following places: within a NOTICE text file distributed
          as part of the Derivative Works; within the Source form or
          documentation, if provided along with the Derivative Works; or,
          within a display generated by the Derivative Works, if and
          wherever such third-party notices normally appear. The contents
          of the NOTICE file are for informational purposes only and
          do not modify the License. You may add Your own attribution
          notices within Derivative Works that You distribute, alongside
          or as an addendum to the NOTICE text from the Work, provided
          that such additional attribution notices cannot be construed
          as modifying the License.

      You may add Your own copyright statement to Your modifications and
      may provide additional or different license terms and conditions
      for use, reproduction, or distribution of Your modifications, or
      for any such Derivative Works as a whole, provided Your use,
      reproduction, and distribution of the Work otherwise complies with
      the conditions stated in this License.

   5. Submission of Contributions. Unless You explicitly state otherwise,
      any Contribution intentionally submitted for inclusion in the Work
      by You to the Licensor shall be under the terms and conditions of
      this License, without any additional terms or conditions.
      Notwithstanding the above, nothing herein shall supersede or modify
      the terms of any separate license agreement you may have executed
      with Licensor regarding such Contributions.

   6. Trademarks. This License does not grant permission to use the trade
      names, trademarks, service marks, or product names of the Licensor,
      except as required for reasonable and customary use in describing the
      origin of the Work and reproducing the content of the NOTICE file.

   7. Disclaimer of Warranty. Unless required by applicable law or
      agreed to in writing, Licensor provides the Work (and each
      Contributor provides its Contributions) on an "AS IS" BASIS,
      WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or
      implied, including, without limitation, any warranties or conditions
      of TITLE, NON-INFRINGEMENT, MERCHANTABILITY, or FITNESS FOR A
      PARTICULAR PURPOSE. You are solely responsible for determining the
      appropriateness of using or redistributing the Work and assume any
      risks associated with Your exercise of permissions under this License.

   8. Limitation of Liability. In no event and under no legal theory,
      whether in tort (including negligence), contract, or otherwise,
      unless required by applicable law (such as deliberate and grossly
      negligent acts) or agreed to in writing, shall any Contributor be
      liable to You for damages, including any direct, indirect, special,
      incidental, or consequential damages of any character arising as a
      result of this License or out of the use or inability to use the
      Work (including but not limited to damages for loss of goodwill,
      work stoppage, computer failure or malfunction, or any and all
      other commercial damages or losses), even if such Contributor
      has been advised of the possibility of such damages.

   9. Accepting Warranty or Additional Liability. While redistributing
      the Work or Derivative Works thereof, You may choose to offer,
      and charge a fee for, acceptance of support, warranty, indemnity,
      or other liability obligations and/or rights consistent with this
      License. However, in accepting such obligations, You may act only
      on Your own behalf and on Your sole responsibility, not on behalf
      of any other Contributor, and only if You agree to indemnify,
      defend, and hold each Contributor harmless for any liability
      incurred by, or claims asserted against, such Contributor by reason
      of your accepting any such warranty or additional liability.

   END OF TERMS AND CONDITIONS

   APPENDIX: How to apply the Apache License to your work.

      To apply the Apache License to your work, attach the following
      boilerplate notice, with the fields enclosed by brackets "[]"
      replaced with your own identifying information. (Don't include
      the brackets!)  The text should be enclosed in the appropriate
      comment syntax for the file format. We also recommend that a
      file or class name and description of purpose be included on the
      same "printed page" as the copyright notice for easier
      identification within third-party archives.

   Copyright [yyyy] [name of copyright owner]

   Licensed under the Apache License, Version 2.0 (the "License");
   you may not use this file except in compliance with the License.
   You may obtain a copy of the License at

       http://www.apache.org/licenses/LICENSE-2.0

   Unless required by applicable law or agreed to in writing, software
   distributed under the License is distributed on an "AS IS" BASIS,
   WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
   See the License for the specific language governing permissions and
   limitations under the License.
```
