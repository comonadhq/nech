import { createHash } from "node:crypto";
import { afterEach, describe, expect, test } from "bun:test";
import {
  readFileSync,
  mkdtempSync,
  mkdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  checkLicenses,
  checkSdkPackages,
  evaluateSpdxExpression,
  extractPackageJsonFromTarball,
  renderNoticeSection,
  type LicensePolicy,
} from "../tooling/licenses";

const tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

const DEFAULT_POLICY: LicensePolicy = {
  fontPackages: ["geist"],
  exceptions: [
    {
      package: "caniuse-lite",
      license: "CC-BY-4.0",
      reason: "Permissive browser-support data table attribution license",
    },
    {
      package: "custom-data@1.0.0",
      license: "LicenseRef-Permissive-Data",
      reason: "Audited permissive data license fixture",
    },
  ],
};

interface FixturePackage {
  readonly key: string;
  readonly spec: string;
  readonly license?: string | null;
  readonly installed?: boolean;
  readonly meta?: Readonly<Record<string, unknown>>;
}

function createLockfileFixture(options: {
  readonly packages: readonly FixturePackage[];
  readonly patchedDependencies?: Readonly<Record<string, string>>;
  readonly noticeOverride?: string;
}): string {
  const dir = mkdtempSync(join(tmpdir(), "nech-licenses-"));
  tempDirs.push(dir);
  const lockPackages: Record<string, unknown> = {};

  for (const pkg of options.packages) {
    lockPackages[pkg.key] = [pkg.spec, "", pkg.meta ?? {}, "sha512-test"];
    if (pkg.installed !== false) {
      const targetDir = join(dir, "node_modules", pkg.key);
      mkdirSync(targetDir, { recursive: true });
      const manifest: Record<string, unknown> = {
        name: pkg.spec.slice(0, pkg.spec.lastIndexOf("@")),
        version: pkg.spec.slice(pkg.spec.lastIndexOf("@") + 1),
      };
      if (pkg.license !== undefined && pkg.license !== null) {
        manifest.license = pkg.license;
      }
      writeFileSync(
        join(targetDir, "package.json"),
        JSON.stringify(manifest, null, 2),
      );
    }
  }

  const lockfile: Record<string, unknown> = {
    lockfileVersion: 2,
    workspaces: { "": { name: "fixture-repo" } },
    packages: lockPackages,
  };
  if (options.patchedDependencies !== undefined) {
    lockfile.patchedDependencies = options.patchedDependencies;
  }

  writeFileSync(join(dir, "bun.lock"), JSON.stringify(lockfile, null, 2));

  if (options.noticeOverride !== undefined) {
    writeFileSync(join(dir, "NOTICE.md"), options.noticeOverride);
  }
  return dir;
}

describe("SPDX expression evaluation", () => {
  test("[control:license-spdx-expressions] enforces AND, OR, WITH, -or-later, malformed, and LicenseRef rules", () => {
    const dualOr = evaluateSpdxExpression(
      "GPL-3.0-only OR MIT",
      "pkg-a",
      "1.0.0",
      false,
      DEFAULT_POLICY,
    );
    expect(dualOr).toEqual({
      ok: true,
      value: { selected: "MIT", source: "allowlist" },
    });

    const dualAnd = evaluateSpdxExpression(
      "MIT AND GPL-3.0-only",
      "pkg-b",
      "1.0.0",
      false,
      DEFAULT_POLICY,
    );
    expect(dualAnd).toEqual({
      ok: false,
      error: 'refused license "GPL-3.0-only" (GPL family)',
    });

    const withAllowed = evaluateSpdxExpression(
      "Apache-2.0 WITH LLVM-exception",
      "pkg-c",
      "1.0.0",
      false,
      DEFAULT_POLICY,
    );
    expect(withAllowed).toEqual({
      ok: true,
      value: {
        selected: "Apache-2.0 WITH LLVM-exception",
        source: "allowlist",
      },
    });

    const withRefused = evaluateSpdxExpression(
      "MIT WITH GPL-exception",
      "pkg-d",
      "1.0.0",
      false,
      DEFAULT_POLICY,
    );
    expect(withRefused).toEqual({
      ok: false,
      error: 'refused exception "MIT WITH GPL-exception" (GPL family)',
    });

    const withUnknown = evaluateSpdxExpression(
      "MIT WITH MadeUp",
      "pkg-d2",
      "1.0.0",
      false,
      DEFAULT_POLICY,
    );
    expect(withUnknown).toEqual({
      ok: false,
      error: 'unapproved SPDX WITH exception "MIT WITH MadeUp"',
    });

    const orLater = evaluateSpdxExpression(
      "Apache-2.0+",
      "pkg-e",
      "1.0.0",
      false,
      DEFAULT_POLICY,
    );
    expect(orLater).toEqual({
      ok: true,
      value: { selected: "Apache-2.0+", source: "allowlist" },
    });

    const malformed = evaluateSpdxExpression(
      "(MIT OR",
      "pkg-f",
      "1.0.0",
      false,
      DEFAULT_POLICY,
    );
    expect(malformed).toEqual({
      ok: false,
      error:
        'malformed or non-SPDX license "(MIT OR": unexpected end of SPDX expression',
    });

    const unapprovedRef = evaluateSpdxExpression(
      "LicenseRef-Proprietary",
      "pkg-g",
      "1.0.0",
      false,
      DEFAULT_POLICY,
    );
    expect(unapprovedRef).toEqual({
      ok: false,
      error: 'unapproved license "LicenseRef-Proprietary"',
    });

    const approvedRef = evaluateSpdxExpression(
      "LicenseRef-Permissive-Data",
      "custom-data",
      "1.0.0",
      false,
      DEFAULT_POLICY,
    );
    expect(approvedRef).toEqual({
      ok: true,
      value: { selected: "LicenseRef-Permissive-Data", source: "exception" },
    });

    const refusedOverridesException = evaluateSpdxExpression(
      "AGPL-3.0",
      "bad-pkg",
      "1.0.0",
      false,
      {
        fontPackages: [],
        exceptions: [
          { package: "bad-pkg", license: "AGPL-3.0", reason: "never allowed" },
        ],
      },
    );
    expect(refusedOverridesException).toEqual({
      ok: false,
      error: 'refused license "AGPL-3.0" (GPL family)',
    });
  });
});

describe("lockfile license coverage and NOTICE.md verification", () => {
  test("[control:license-gate-blocks-copyleft] blocks copyleft, aliases, optional missing, patched MPL, non-font OFL, missing metadata, and stale notices", async () => {
    const dir = createLockfileFixture({
      packages: [
        { key: "ok-mit", spec: "ok-mit@1.0.0", license: "MIT" },
        { key: "ok-mpl", spec: "ok-mpl@1.0.0", license: "MPL-2.0" },
        { key: "geist", spec: "geist@1.7.0", license: "OFL-1.1" },
        { key: "safe-alias", spec: "evil-gpl@2.0.0", license: "GPL-3.0-only" },
        {
          key: "parent/nested-bad",
          spec: "nested-bad@0.1.0",
          license: "BUSL-1.1",
        },
        {
          key: "win-only-opt",
          spec: "win-only-opt@1.0.0",
          installed: false,
          meta: { os: "win32" },
        },
        { key: "no-license", spec: "no-license@1.0.0", license: null },
        { key: "patched-mpl", spec: "patched-mpl@1.0.0", license: "MPL-2.0" },
        { key: "not-a-font", spec: "not-a-font@1.0.0", license: "OFL-1.1" },
        { key: "shared", spec: "shared@1.0.0", license: "MIT" },
        {
          key: "parent/shared",
          spec: "shared@2.0.0",
          installed: false,
        },
      ],
      patchedDependencies: {
        "patched-mpl@1.0.0": "patches/patched-mpl@1.0.0.patch",
      },
      noticeOverride:
        "# NOTICE\n\n<!-- licenses:start -->\nstale\n<!-- licenses:end -->\n",
    });

    const report = await checkLicenses({
      repoRoot: dir,
      policy: DEFAULT_POLICY,
      checkNotice: true,
    });

    expect(report.ok).toBe(false);
    if (report.ok) return;

    const failureReasons = [...report.error.failures]
      .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
      .map((item) => ({ key: item.key, reason: item.reason }));
    expect(failureReasons).toEqual([
      {
        key: "NOTICE.md",
        reason:
          "NOTICE.md license inventory is stale; run bun run licenses:write",
      },
      {
        key: "no-license",
        reason:
          'unable to resolve license metadata for "no-license@1.0.0" (key "no-license")',
      },
      {
        key: "not-a-font",
        reason:
          'OFL-1.1 is allowed only for font packages ("not-a-font" excluded)',
      },
      {
        key: "parent/nested-bad",
        reason: 'refused license "BUSL-1.1" (BUSL)',
      },
      {
        key: "parent/shared",
        reason:
          'unable to resolve license metadata for "shared@2.0.0" (key "parent/shared")',
      },
      {
        key: "patched-mpl",
        reason: 'patched MPL-2.0 package "patched-mpl@1.0.0" is disallowed',
      },
      {
        key: "safe-alias",
        reason: 'refused license "GPL-3.0-only" (GPL family)',
      },
      {
        key: "win-only-opt",
        reason:
          'unable to resolve license metadata for "win-only-opt@1.0.0" (key "win-only-opt")',
      },
    ]);

    const payload = new TextEncoder().encode(
      JSON.stringify({
        name: "win-only-opt",
        version: "1.0.0",
        license: "MIT",
      }),
    );
    const header = new Uint8Array(512);
    header.set(new TextEncoder().encode("package/package.json"), 0);
    header.set(
      new TextEncoder().encode(payload.length.toString(8).padStart(11, "0")),
      124,
    );
    const tar = new Uint8Array(
      512 + Math.ceil(payload.length / 512) * 512 + 1024,
    );
    tar.set(header, 0);
    tar.set(payload, 512);
    const tarGz = Bun.gzipSync(tar);
    const integrity = `sha512-${createHash("sha512").update(tarGz).digest("base64")}`;

    expect(extractPackageJsonFromTarball(tarGz, integrity)).toContain('"MIT"');
    const tampered = new Uint8Array(tarGz);
    tampered[0] = (tampered[0] ?? 0) ^ 0xff;
    expect(extractPackageJsonFromTarball(tampered, integrity)).toBeUndefined();

    const optDir = createLockfileFixture({
      packages: [
        {
          key: "win-only-opt",
          spec: "win-only-opt@1.0.0",
          installed: false,
          meta: { os: "win32" },
        },
      ],
    });
    const resolvedReport = await checkLicenses({
      repoRoot: optDir,
      policy: DEFAULT_POLICY,
      checkNotice: false,
      resolveUninstalled: async () => "MIT",
    });
    expect(resolvedReport.ok).toBe(true);
  });

  test("[control:license-notice-freshness] records OR choices and fails NOTICE.md freshness when one MIT package replaces another", async () => {
    const dir = createLockfileFixture({
      packages: [
        { key: "alpha", spec: "alpha@1.2.3", license: "MIT" },
        {
          key: "beta",
          spec: "beta@2.0.0",
          license: "GPL-3.0-only OR MIT",
        },
        { key: "geist", spec: "geist@1.7.0", license: "OFL-1.1" },
        {
          key: "unmodified-mpl",
          spec: "unmodified-mpl@1.0.0",
          license: "MPL-2.0",
        },
        {
          key: "caniuse-lite",
          spec: "caniuse-lite@1.0.3000",
          license: "CC-BY-4.0",
        },
      ],
    });

    const initial = await checkLicenses({
      repoRoot: dir,
      policy: DEFAULT_POLICY,
      checkNotice: false,
    });
    expect(initial.ok).toBe(true);
    if (!initial.ok) return;

    const section = renderNoticeSection(initial.value.packages);
    expect(section).toContain("beta@2.0.0");
    expect(section).toContain("GPL-3.0-only OR MIT");
    expect(section).toContain("Inventory digest: `sha256:");

    const rendered = `# NOTICE\n\n<!-- licenses:start -->\n${section}\n<!-- licenses:end -->\n`;
    writeFileSync(join(dir, "NOTICE.md"), rendered);

    const verified = await checkLicenses({
      repoRoot: dir,
      policy: DEFAULT_POLICY,
      checkNotice: true,
    });
    expect(verified.ok).toBe(true);

    const swappedDir = createLockfileFixture({
      packages: [
        { key: "gamma", spec: "gamma@1.2.3", license: "MIT" },
        {
          key: "beta",
          spec: "beta@2.0.0",
          license: "GPL-3.0-only OR MIT",
        },
        { key: "geist", spec: "geist@1.7.0", license: "OFL-1.1" },
        {
          key: "unmodified-mpl",
          spec: "unmodified-mpl@1.0.0",
          license: "MPL-2.0",
        },
        {
          key: "caniuse-lite",
          spec: "caniuse-lite@1.0.3000",
          license: "CC-BY-4.0",
        },
      ],
      noticeOverride: rendered,
    });
    const swappedCheck = await checkLicenses({
      repoRoot: swappedDir,
      policy: DEFAULT_POLICY,
      checkNotice: true,
    });
    expect(swappedCheck.ok).toBe(false);
    if (swappedCheck.ok) return;
    expect(swappedCheck.error.failures).toEqual([
      {
        key: "NOTICE.md",
        name: "NOTICE.md",
        version: "",
        declared: "",
        reason:
          "NOTICE.md license inventory is stale; run bun run licenses:write",
      },
    ]);
  });

  test("[control:license-edge-fail-closed] fails closed on malformed bun.lock, malformed package entries, @file: copyleft deps, and corrupt manifests", async () => {
    const badLockDir = mkdtempSync(join(tmpdir(), "nech-bad-lock-"));
    tempDirs.push(badLockDir);
    writeFileSync(join(badLockDir, "bun.lock"), "{ not valid jsonc");

    const badLockReport = await checkLicenses({
      repoRoot: badLockDir,
      policy: DEFAULT_POLICY,
      checkNotice: false,
    });
    expect(badLockReport.ok).toBe(false);
    if (!badLockReport.ok) {
      expect(badLockReport.error.failures[0]?.key).toBe("bun.lock");
      expect(badLockReport.error.failures[0]?.reason).toContain(
        "failed to parse bun.lock",
      );
    }

    const edgeDir = createLockfileFixture({
      packages: [
        {
          key: "vendored-gpl",
          spec: "vendored-gpl@file:./vendor/vendored-gpl",
          license: "GPL-3.0-only",
        },
        { key: "corrupt-pkg", spec: "corrupt-pkg@1.0.0", license: "MIT" },
        {
          key: "short-registry",
          spec: "short-registry@1.0.0",
          license: "MIT",
        },
      ],
    });
    writeFileSync(
      join(edgeDir, "node_modules", "corrupt-pkg", "package.json"),
      "{ corrupt json",
    );
    writeFileSync(
      join(edgeDir, "bun.lock"),
      JSON.stringify(
        {
          lockfileVersion: 2,
          workspaces: { "": { name: "fixture-repo" } },
          packages: {
            "vendored-gpl": ["vendored-gpl@file:./vendor/vendored-gpl", {}],
            "corrupt-pkg": ["corrupt-pkg@1.0.0", "", {}, "sha512-test"],
            "short-registry": ["short-registry@1.0.0"],
            "malformed-entry": { not: "an-array" },
            "bad-spec": [123],
          },
        },
        null,
        2,
      ),
    );

    const edgeReport = await checkLicenses({
      repoRoot: edgeDir,
      policy: DEFAULT_POLICY,
      checkNotice: false,
    });
    expect(edgeReport.ok).toBe(false);
    if (!edgeReport.ok) {
      const sortedFailures = [...edgeReport.error.failures].sort((a, b) =>
        a.key < b.key ? -1 : a.key > b.key ? 1 : 0,
      );
      expect(sortedFailures).toEqual([
        {
          key: "bad-spec",
          name: "bad-spec",
          version: "",
          declared: "(malformed)",
          reason: 'malformed bun.lock spec for "bad-spec"',
        },
        {
          key: "corrupt-pkg",
          name: "corrupt-pkg",
          version: "1.0.0",
          declared: "(missing)",
          reason:
            'unable to resolve license metadata for "corrupt-pkg@1.0.0" (key "corrupt-pkg")',
        },
        {
          key: "malformed-entry",
          name: "malformed-entry",
          version: "",
          declared: "(malformed)",
          reason: 'malformed bun.lock entry for "malformed-entry"',
        },
        {
          key: "short-registry",
          name: "short-registry",
          version: "",
          declared: "(malformed)",
          reason: 'malformed bun.lock entry for "short-registry"',
        },
        {
          key: "vendored-gpl",
          name: "vendored-gpl",
          version: "file:./vendor/vendored-gpl",
          declared: "GPL-3.0-only",
          reason: 'refused license "GPL-3.0-only" (GPL family)',
        },
      ]);
    }
  });

  test("resolves valid MIT file: dependencies whose path contains @", async () => {
    const dir = mkdtempSync(join(tmpdir(), "nech-at-file-"));
    tempDirs.push(dir);

    mkdirSync(join(dir, "node_modules", "at-file-dep"), { recursive: true });
    writeFileSync(
      join(dir, "node_modules", "at-file-dep", "package.json"),
      JSON.stringify({ name: "at-file-dep", version: "1.0.0", license: "MIT" }),
    );
    mkdirSync(join(dir, "node_modules", "@scope", "at-dep"), {
      recursive: true,
    });
    writeFileSync(
      join(dir, "node_modules", "@scope", "at-dep", "package.json"),
      JSON.stringify({
        name: "@scope/at-dep",
        version: "1.0.0",
        license: "MIT",
      }),
    );
    writeFileSync(
      join(dir, "bun.lock"),
      JSON.stringify(
        {
          lockfileVersion: 2,
          workspaces: { "": { name: "fixture-repo" } },
          packages: {
            "at-file-dep": ["at-file-dep@file:vendor/@local/dep", {}],
            "@scope/at-dep": ["@scope/at-dep@file:vendor/@other/dep", {}],
          },
        },
        null,
        2,
      ),
    );

    const report = await checkLicenses({
      repoRoot: dir,
      policy: DEFAULT_POLICY,
      checkNotice: false,
    });
    expect(report.ok).toBe(true);
    if (!report.ok) return;
    expect(report.value.packages.map((pkg) => pkg.name).sort()).toEqual([
      "@scope/at-dep",
      "at-file-dep",
    ]);
  });
});

test("[control:b16-sdk-mit-licenses] rejects dependencies, incomplete grants and unpublished targets", async () => {
  const root = createLockfileFixture({ packages: [] });
  const dir = join(root, "packages/sdk/example");
  mkdirSync(dir, { recursive: true });
  const license = readFileSync(
    join(import.meta.dir, "../packages/sdk/cli/LICENSE"),
    "utf8",
  );
  const manifest = {
    name: "example",
    license: "MIT",
    files: ["dist", "LICENSE", "README.md"],
    exports: { "./operations": { default: "./dist/operations.js" } },
    bin: { example: "./dist/nech.js" },
  };
  const write = (fields: object) =>
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ ...manifest, ...fields }),
    );
  write({});
  expect(checkSdkPackages(root).map((x) => x.reason)).toEqual([
    "missing LICENSE",
  ]);
  for (const text of [
    license.split("Permission")[0] ?? "",
    license.replace("Comonad", "Other"),
  ]) {
    writeFileSync(join(dir, "LICENSE"), text);
    expect(checkSdkPackages(root).map((x) => x.reason)).toEqual([
      "incorrect MIT text",
    ]);
  }
  writeFileSync(join(dir, "LICENSE"), license);
  expect(checkSdkPackages(root)).toEqual([]);
  for (const fields of [
    { license: undefined },
    { license: "AGPL-3.0" },
    { private: true },
    { dependencies: { a: "1" } },
    { peerDependencies: { a: "1" } },
    { optionalDependencies: { a: "1" } },
    { bundledDependencies: ["a"] },
    { devDependencies: { "@nech/contracts": "workspace:*" } },
    { files: ["src"] },
    { exports: { ".": { types: "./src/operations.ts" } } },
    { exports: { "./package.json": "./package.json" } },
    { exports: ["./dist/../src/root.js"] },
    { bin: "./src/main.ts" },
  ]) {
    write(fields);
    expect(checkSdkPackages(root).map((x) => x.reason)).toEqual([
      "forbidden " + Object.keys(fields)[0],
    ]);
  }
  const report = await checkLicenses({ repoRoot: root });
  expect(report.ok ? [] : report.error.failures.map((x) => x.reason)).toEqual([
    "forbidden bin",
  ]);
});
