import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import type { Result } from "./result";

export type { Result } from "./result";

export const REPO_ROOT = resolve(import.meta.dir, "..");

export const ALLOWED_LICENSES: readonly string[] = [
  "MIT",
  "Apache-2.0",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "ISC",
  "0BSD",
  "CC0-1.0",
  "Unlicense",
];

export const ALLOWED_SPDX_EXCEPTIONS: readonly string[] = [
  "LLVM-exception",
  "Font-exception-2.0",
  "Swift-exception",
  "Universal-FOSS-exception-1.0",
];

const REFUSED_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  [/gpl|general[\s-]*public[\s-]*licen[cs]e/i, "GPL family"],
  [/sspl|server[\s-]*side[\s-]*public/i, "SSPL"],
  [/busl|business[\s-]*source/i, "BUSL"],
  [/cc-by-nc|non[\s-]?commercial/i, "non-commercial"],
  [/elastic(?:-2\.0|[\s-]licen[cs]e)|\belv2\b/i, "Elastic-2.0"],
  [/commons[\s-]*clause/i, "Commons Clause"],
  [
    /source[\s-]*available|\brsal(?:v?\d|\b)|\bfsl-\d|functional[\s-]*source[\s-]*licen[cs]e|\bpolyform\b|sustainable[\s-]*use[\s-]*licen[cs]e/i,
    "source-available",
  ],
];

export interface LicenseException {
  readonly package: string;
  readonly license: string;
  readonly reason: string;
}

export interface LicensePolicy {
  readonly fontPackages: readonly string[];
  readonly exceptions: readonly LicenseException[];
}

export const DEFAULT_POLICY: LicensePolicy = {
  fontPackages: ["geist"],
  exceptions: [
    {
      package: "caniuse-lite",
      license: "CC-BY-4.0",
      reason:
        "Transitive browser-support data table used by dev tooling; LICENSE is Creative Commons Attribution 4.0 International.",
    },
    {
      package: "minimatch",
      license: "BlueOak-1.0.0",
      reason:
        "Transitive devDependency of eslint via react-doctor; LICENSE.md is Blue Oak Model License 1.0.0 (permissive with notice).",
    },
    {
      package: "@isaacs/nonrecursive-glob-match",
      license: "BlueOak-1.0.0",
      reason:
        "Transitive devDependency of minimatch; LICENSE.md is Blue Oak Model License 1.0.0 (permissive with notice).",
    },
    {
      package: "react-doctor@0.9.23",
      license: "SEE LICENSE IN LICENSE",
      reason:
        "Pinned dev-only React linter CLI (never shipped in app bundles); LICENSE is Million Software Modified MIT (MIT plus no-AI-training clause).",
    },
    {
      package: "oxlint-plugin-react-doctor@0.9.23",
      license: "SEE LICENSE IN LICENSE",
      reason:
        "Pinned dev-only oxlint plugin for react-doctor (never shipped in app bundles); LICENSE is Million Software Modified MIT.",
    },
  ],
};

export type SpdxEvaluation =
  | {
      readonly ok: true;
      readonly selected: string;
      readonly source: "allowlist" | "exception";
    }
  | { readonly ok: false; readonly reason: string };

export interface EvaluatedPackage {
  readonly key: string;
  readonly name: string;
  readonly version: string;
  readonly declared: string;
  readonly selected: string;
  readonly source: "allowlist" | "exception";
  readonly patched: boolean;
}

export interface LicenseFailure {
  readonly key: string;
  readonly name: string;
  readonly version: string;
  readonly declared: string;
  readonly reason: string;
}

export interface LicenseAuditPass {
  readonly packages: readonly EvaluatedPackage[];
}

export interface LicenseAuditFailure {
  readonly packages: readonly EvaluatedPackage[];
  readonly failures: readonly LicenseFailure[];
}

export type LicenseReport = Result<LicenseAuditPass, LicenseAuditFailure>;

export type TarballLicenseResolver = (
  name: string,
  version: string,
  integrity: string,
) => Promise<string | undefined>;

export interface CheckLicensesOptions {
  readonly repoRoot: string;
  readonly policy?: LicensePolicy;
  readonly checkNotice?: boolean;
  readonly nodeModulesRoot?: string;
  readonly resolveUninstalled?: TarballLicenseResolver;
}

const NOTICE_START = "<!-- licenses:start -->";
const NOTICE_END = "<!-- licenses:end -->";

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function parseJsonSafe(raw: string): Result<unknown, string> {
  try {
    return { ok: true, value: JSON.parse(raw) };
  } catch (error) {
    return { ok: false, error: errorMessage(error) };
  }
}

function parseJsoncSafe(raw: string): Result<unknown, string> {
  try {
    return { ok: true, value: Bun.JSONC.parse(raw) };
  } catch (error) {
    return { ok: false, error: errorMessage(error) };
  }
}

function matchRefused(value: string): string | undefined {
  for (const [pattern, label] of REFUSED_PATTERNS) {
    if (pattern.test(value)) return label;
  }
  return undefined;
}

type Token =
  | { readonly kind: "lparen" }
  | { readonly kind: "rparen" }
  | { readonly kind: "and" }
  | { readonly kind: "or" }
  | { readonly kind: "with" }
  | { readonly kind: "id"; readonly value: string };

type TokenizeResult =
  | { readonly ok: true; readonly tokens: readonly Token[] }
  | { readonly ok: false; readonly error: string };

function tokenizeSpdx(raw: string): TokenizeResult {
  const tokens: Token[] = [];
  let index = 0;
  while (index < raw.length) {
    const ch = raw[index];
    if (ch === undefined) break;
    if (/\s/.test(ch)) {
      index += 1;
      continue;
    }
    if (ch === "(") {
      tokens.push({ kind: "lparen" });
      index += 1;
      continue;
    }
    if (ch === ")") {
      tokens.push({ kind: "rparen" });
      index += 1;
      continue;
    }
    let end = index;
    while (end < raw.length) {
      const next = raw[end];
      if (next === undefined || /[\s()]/.test(next)) break;
      end += 1;
    }
    const word = raw.slice(index, end);
    index = end;
    if (word === "AND") {
      tokens.push({ kind: "and" });
    } else if (word === "OR") {
      tokens.push({ kind: "or" });
    } else if (word === "WITH") {
      tokens.push({ kind: "with" });
    } else if (/^[A-Za-z0-9._+-]+$/.test(word)) {
      tokens.push({ kind: "id", value: word });
    } else {
      return { ok: false, error: `invalid SPDX token "${word}"` };
    }
  }
  return { ok: true, tokens };
}

type SpdxNode =
  | {
      readonly kind: "atom";
      readonly id: string;
      readonly exception: string | undefined;
    }
  | { readonly kind: "and"; readonly left: SpdxNode; readonly right: SpdxNode }
  | { readonly kind: "or"; readonly left: SpdxNode; readonly right: SpdxNode };

function parseSpdx(
  raw: string,
):
  | { readonly ok: true; readonly node: SpdxNode }
  | { readonly ok: false; readonly error: string } {
  const tokenized = tokenizeSpdx(raw.trim());
  if (!tokenized.ok) {
    return { ok: false, error: tokenized.error };
  }
  const { tokens } = tokenized;
  if (tokens.length === 0) {
    return { ok: false, error: "empty SPDX expression" };
  }

  let cursor = 0;

  function peek(): Token | undefined {
    return tokens[cursor];
  }

  function parseOr():
    | { readonly ok: true; readonly node: SpdxNode }
    | { readonly ok: false; readonly error: string } {
    let left = parseAnd();
    if (!left.ok) return left;
    while (peek()?.kind === "or") {
      cursor += 1;
      const right = parseAnd();
      if (!right.ok) return right;
      left = {
        ok: true,
        node: { kind: "or", left: left.node, right: right.node },
      };
    }
    return left;
  }

  function parseAnd():
    | { readonly ok: true; readonly node: SpdxNode }
    | { readonly ok: false; readonly error: string } {
    let left = parsePrimary();
    if (!left.ok) return left;
    while (peek()?.kind === "and") {
      cursor += 1;
      const right = parsePrimary();
      if (!right.ok) return right;
      left = {
        ok: true,
        node: { kind: "and", left: left.node, right: right.node },
      };
    }
    return left;
  }

  function parsePrimary():
    | { readonly ok: true; readonly node: SpdxNode }
    | { readonly ok: false; readonly error: string } {
    const token = peek();
    if (token === undefined) {
      return { ok: false, error: "unexpected end of SPDX expression" };
    }
    if (token.kind === "lparen") {
      cursor += 1;
      const inner = parseOr();
      if (!inner.ok) return inner;
      if (peek()?.kind !== "rparen") {
        return { ok: false, error: "missing closing parenthesis" };
      }
      cursor += 1;
      return inner;
    }
    if (token.kind === "id") {
      cursor += 1;
      let exception: string | undefined;
      if (peek()?.kind === "with") {
        cursor += 1;
        const excToken = peek();
        if (excToken === undefined || excToken.kind !== "id") {
          return {
            ok: false,
            error: "expected exception identifier after WITH",
          };
        }
        cursor += 1;
        exception = excToken.value;
      }
      return { ok: true, node: { kind: "atom", id: token.value, exception } };
    }
    return { ok: false, error: `unexpected token "${token.kind}"` };
  }

  const parsed = parseOr();
  if (!parsed.ok) return parsed;
  if (cursor !== tokens.length) {
    return {
      ok: false,
      error: "unexpected trailing tokens in SPDX expression",
    };
  }
  return parsed;
}

function stripBaseLicense(id: string): string {
  if (id.endsWith("-or-later")) return id.slice(0, -"-or-later".length);
  if (id.endsWith("+")) return id.slice(0, -1);
  return id;
}

function findException(
  policy: LicensePolicy,
  pkgName: string,
  version: string,
  declared: string,
): LicenseException | undefined {
  const pinned = `${pkgName}@${version}`;
  return policy.exceptions.find(
    (row) =>
      (row.package === pinned || row.package === pkgName) &&
      row.license === declared,
  );
}

function evaluateAtom(
  id: string,
  exception: string | undefined,
  pkgName: string,
  version: string,
  patched: boolean,
  policy: LicensePolicy,
): SpdxEvaluation {
  const label = exception !== undefined ? `${id} WITH ${exception}` : id;
  const refusedId = matchRefused(id);
  if (refusedId !== undefined) {
    return { ok: false, reason: `refused license "${label}" (${refusedId})` };
  }
  if (exception !== undefined) {
    const refusedException = matchRefused(exception);
    if (refusedException !== undefined) {
      return {
        ok: false,
        reason: `refused exception "${label}" (${refusedException})`,
      };
    }
    if (!ALLOWED_SPDX_EXCEPTIONS.includes(exception)) {
      const matchedWithException = findException(
        policy,
        pkgName,
        version,
        label,
      );
      if (matchedWithException !== undefined) {
        return { ok: true, selected: label, source: "exception" };
      }
      return {
        ok: false,
        reason: `unapproved SPDX WITH exception "${label}"`,
      };
    }
  }

  const base = stripBaseLicense(id);
  if (ALLOWED_LICENSES.includes(base)) {
    return { ok: true, selected: label, source: "allowlist" };
  }
  if (base === "MPL-2.0") {
    if (patched) {
      return {
        ok: false,
        reason: `patched MPL-2.0 package "${pkgName}@${version}" is disallowed`,
      };
    }
    return { ok: true, selected: label, source: "allowlist" };
  }
  if (base === "OFL-1.1") {
    if (policy.fontPackages.includes(pkgName)) {
      return { ok: true, selected: label, source: "allowlist" };
    }
    return {
      ok: false,
      reason: `OFL-1.1 is allowed only for font packages ("${pkgName}" excluded)`,
    };
  }

  const matchedException = findException(policy, pkgName, version, label);
  if (matchedException !== undefined) {
    return { ok: true, selected: label, source: "exception" };
  }
  return { ok: false, reason: `unapproved license "${label}"` };
}

function evaluateNode(
  node: SpdxNode,
  pkgName: string,
  version: string,
  patched: boolean,
  policy: LicensePolicy,
): SpdxEvaluation {
  switch (node.kind) {
    case "atom":
      return evaluateAtom(
        node.id,
        node.exception,
        pkgName,
        version,
        patched,
        policy,
      );
    case "or": {
      const left = evaluateNode(node.left, pkgName, version, patched, policy);
      if (left.ok) return left;
      const right = evaluateNode(node.right, pkgName, version, patched, policy);
      if (right.ok) return right;
      return {
        ok: false,
        reason: `no permitted OR branch (${left.reason}; ${right.reason})`,
      };
    }
    case "and": {
      const left = evaluateNode(node.left, pkgName, version, patched, policy);
      if (!left.ok) return left;
      const right = evaluateNode(node.right, pkgName, version, patched, policy);
      if (!right.ok) return right;
      return {
        ok: true,
        selected: `${left.selected} AND ${right.selected}`,
        source:
          left.source === "exception" || right.source === "exception"
            ? "exception"
            : "allowlist",
      };
    }
    default: {
      const unhandled: never = node;
      return unhandled;
    }
  }
}

export function evaluateSpdxExpression(
  rawExpression: string,
  pkgName: string,
  version: string,
  patched: boolean,
  policy: LicensePolicy,
): SpdxEvaluation {
  const trimmed = rawExpression.trim();
  if (trimmed === "") {
    return { ok: false, reason: "missing license metadata" };
  }

  const parsed = parseSpdx(trimmed);
  if (!parsed.ok) {
    const refusedRaw = matchRefused(trimmed);
    if (refusedRaw !== undefined) {
      return {
        ok: false,
        reason: `refused non-SPDX license "${trimmed}" (${refusedRaw})`,
      };
    }
    const matchedException = findException(policy, pkgName, version, trimmed);
    if (matchedException !== undefined) {
      return { ok: true, selected: trimmed, source: "exception" };
    }
    return {
      ok: false,
      reason: `malformed or non-SPDX license "${trimmed}": ${parsed.error}`,
    };
  }

  return evaluateNode(parsed.node, pkgName, version, patched, policy);
}

function splitSpec(spec: string): {
  readonly name: string;
  readonly version: string;
} {
  const at = spec.lastIndexOf("@");
  if (at <= 0) {
    return { name: spec, version: "" };
  }
  return { name: spec.slice(0, at), version: spec.slice(at + 1) };
}

function extractDeclaredLicense(parsed: unknown): string | undefined {
  if (!isRecord(parsed)) return undefined;
  const field = parsed.license;
  if (typeof field === "string") return field;
  if (isRecord(field) && typeof field.type === "string") return field.type;
  const licenses = parsed.licenses;
  if (Array.isArray(licenses)) {
    const types: string[] = [];
    for (const item of licenses) {
      if (isRecord(item) && typeof item.type === "string") {
        types.push(item.type);
      }
    }
    if (types.length === 1) return types[0];
    if (types.length > 1) return types.join(" OR ");
  }
  return undefined;
}

function readVerifiedManifestLicense(
  manifestPath: string,
  expectedName: string,
  expectedVersion: string,
): string | undefined {
  if (!existsSync(manifestPath)) return undefined;
  const parsedResult = parseJsonSafe(readFileSync(manifestPath, "utf8"));
  if (!parsedResult.ok) return undefined;
  const parsed = parsedResult.value;
  if (!isRecord(parsed)) return undefined;
  if (parsed.name !== expectedName) return undefined;
  if (expectedVersion !== "" && parsed.version !== expectedVersion) {
    return undefined;
  }
  return extractDeclaredLicense(parsed);
}

export function extractPackageJsonFromTarball(
  tarGzBytes: Uint8Array<ArrayBuffer>,
  expectedIntegrity: string,
): string | undefined {
  if (!expectedIntegrity.startsWith("sha512-")) return undefined;
  const actualIntegrity = `sha512-${createHash("sha512").update(tarGzBytes).digest("base64")}`;
  if (actualIntegrity !== expectedIntegrity) return undefined;

  let tar: Uint8Array;
  try {
    tar = Bun.gunzipSync(tarGzBytes);
  } catch {
    return undefined;
  }
  const decoder = new TextDecoder("utf8");
  let offset = 0;

  while (offset + 512 <= tar.length) {
    const header = tar.subarray(offset, offset + 512);
    if (header.every((byte) => byte === 0)) break;

    const rawName = decoder
      .decode(header.subarray(0, 100))
      .replace(/\0.*$/, "");
    const rawPrefix = decoder
      .decode(header.subarray(345, 500))
      .replace(/\0.*$/, "");
    const fullName = rawPrefix !== "" ? `${rawPrefix}/${rawName}` : rawName;
    const rawSize = decoder
      .decode(header.subarray(124, 136))
      .replace(/\0.*$/, "")
      .trim();
    const size = rawSize === "" ? 0 : Number.parseInt(rawSize, 8);
    if (!Number.isFinite(size) || size < 0) return undefined;

    const dataStart = offset + 512;
    const dataEnd = dataStart + size;
    if (dataEnd > tar.length) return undefined;

    const normalized = fullName.replace(/^\.\//, "");
    if (
      normalized === "package/package.json" ||
      normalized === "package.json"
    ) {
      return decoder.decode(tar.subarray(dataStart, dataEnd));
    }

    offset = dataStart + Math.ceil(size / 512) * 512;
  }

  return undefined;
}

function resolveDeclaredLicenseFromDisk(
  nodeModulesRoot: string,
  key: string,
  pkgName: string,
  version: string,
): string | undefined {
  const segments = key.split("/");
  const nestedParts: string[] = [];
  let index = 0;
  while (index < segments.length) {
    const current = segments[index];
    if (current === undefined) break;
    if (current.startsWith("@") && index + 1 < segments.length) {
      const next = segments[index + 1];
      if (next !== undefined) {
        nestedParts.push(`${current}/${next}`);
        index += 2;
        continue;
      }
    }
    nestedParts.push(current);
    index += 1;
  }

  const isFileSpec = version.startsWith("file:");
  const expectedVersion = isFileSpec ? "" : version;
  const candidates = [
    join(nodeModulesRoot, nestedParts.join("/node_modules/"), "package.json"),
    join(nodeModulesRoot, key, "package.json"),
  ];
  if (!isFileSpec || !key.includes("/")) {
    candidates.push(join(nodeModulesRoot, pkgName, "package.json"));
  }

  for (const candidate of candidates) {
    const license = readVerifiedManifestLicense(
      candidate,
      pkgName,
      expectedVersion,
    );
    if (license !== undefined) return license;
  }
  return undefined;
}

function registryTarballUrl(name: string, version: string): string {
  const shortName = name.startsWith("@") ? (name.split("/")[1] ?? name) : name;
  return `https://registry.npmjs.org/${name}/-/${shortName}-${version}.tgz`;
}

function createCachedTarballResolver(repoRoot: string): TarballLicenseResolver {
  const cacheRoot = join(
    repoRoot,
    "node_modules",
    ".cache",
    "nech-licenses",
    "tarballs",
  );
  mkdirSync(cacheRoot, { recursive: true });

  return async (
    name: string,
    version: string,
    integrity: string,
  ): Promise<string | undefined> => {
    if (version === "" || !integrity.startsWith("sha512-")) return undefined;
    const cacheKey = createHash("sha256")
      .update(`${name}@${version}:${integrity}`)
      .digest("hex")
      .slice(0, 24);
    const cachePath = join(cacheRoot, `${cacheKey}.tgz`);

    let tarGzBytes: Uint8Array<ArrayBuffer>;
    if (existsSync(cachePath)) {
      const buf = readFileSync(cachePath);
      const copy = new Uint8Array(buf.byteLength);
      copy.set(buf);
      tarGzBytes = copy;
    } else {
      const response = await fetch(registryTarballUrl(name, version));
      if (!response.ok) return undefined;
      tarGzBytes = new Uint8Array(await response.arrayBuffer());
      writeFileSync(cachePath, tarGzBytes);
    }

    const manifestText = extractPackageJsonFromTarball(tarGzBytes, integrity);
    if (manifestText === undefined) return undefined;

    const parsedResult = parseJsonSafe(manifestText);
    if (!parsedResult.ok) return undefined;
    const parsed = parsedResult.value;
    if (!isRecord(parsed)) return undefined;
    if (parsed.name !== name || parsed.version !== version) return undefined;
    return extractDeclaredLicense(parsed);
  };
}

function formatMarkdownTable(
  headers: readonly string[],
  rows: ReadonlyArray<readonly string[]>,
): readonly string[] {
  const widths = headers.map((header, columnIndex) => {
    let max = Math.max(header.length, 3);
    for (const row of rows) {
      const cell = row[columnIndex] ?? "";
      if (cell.length > max) max = cell.length;
    }
    return max;
  });

  const renderRow = (cells: readonly string[]): string =>
    `| ${cells.map((cell, columnIndex) => cell.padEnd(widths[columnIndex] ?? 3)).join(" | ")} |`;

  const separator = `| ${widths.map((width) => "-".repeat(width)).join(" | ")} |`;
  return [renderRow(headers), separator, ...rows.map(renderRow)];
}

function compareAscii(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function noticeReferenceFor(pkg: EvaluatedPackage): string {
  if (pkg.selected.includes("BlueOak-1.0.0")) {
    return "https://blueoakcouncil.org/license/1.0.0";
  }
  if (pkg.selected.includes("CC-BY-4.0")) {
    return "https://creativecommons.org/licenses/by/4.0/";
  }
  if (pkg.selected.includes("Apache-2.0")) {
    return "Apache-2.0 notice in package LICENSE";
  }
  if (pkg.selected.includes("MPL-2.0")) {
    return "Unmodified MPL-2.0 source";
  }
  if (pkg.selected.includes("OFL-1.1")) {
    return "SIL Open Font License 1.1";
  }
  if (pkg.declared !== pkg.selected) {
    return `Selected ${pkg.selected} from dual license`;
  }
  return "See package LICENSE";
}

export function renderNoticeSection(
  packages: readonly EvaluatedPackage[],
): string {
  const sorted = [...packages].sort((a, b) =>
    a.name === b.name
      ? a.version === b.version
        ? compareAscii(a.key, b.key)
        : compareAscii(a.version, b.version)
      : compareAscii(a.name, b.name),
  );
  const digestPayload = sorted
    .map((pkg) => `${pkg.key}|${pkg.name}@${pkg.version}|${pkg.selected}`)
    .join("\n");
  const digest = createHash("sha256").update(digestPayload).digest("hex");

  const byLicense = new Map<string, number>();
  for (const pkg of sorted) {
    byLicense.set(pkg.selected, (byLicense.get(pkg.selected) ?? 0) + 1);
  }

  const summaryRows = [...byLicense.entries()]
    .sort((a, b) => compareAscii(a[0], b[0]))
    .map(([license, count]) => [`\`${license}\``, String(count)]);

  const nonTrivial = sorted.filter(
    (pkg) =>
      pkg.source === "exception" ||
      pkg.declared !== pkg.selected ||
      pkg.selected.includes("Apache") ||
      pkg.selected.includes("MPL") ||
      pkg.selected.includes("OFL"),
  );

  const lines: string[] = [
    `Inventory digest: \`sha256:${digest}\` (${sorted.length} resolved packages)`,
    "",
    "### License counts",
    "",
    ...formatMarkdownTable(["License", "Packages"], summaryRows),
  ];

  if (nonTrivial.length > 0) {
    const detailRows = nonTrivial.map((pkg) => [
      `\`${pkg.name}@${pkg.version}\``,
      `\`${pkg.declared}\``,
      `\`${pkg.selected}\``,
      pkg.source,
      noticeReferenceFor(pkg),
    ]);
    lines.push(
      "",
      "### Attribution and exception inventory",
      "",
      ...formatMarkdownTable(
        ["Package", "Declared", "Selected", "Source", "Notice"],
        detailRows,
      ),
    );
  }

  return lines.join("\n");
}

function extractNoticeBlock(noticeContent: string): string | undefined {
  const startIndex = noticeContent.indexOf(NOTICE_START);
  const endIndex = noticeContent.indexOf(NOTICE_END);
  if (startIndex === -1 || endIndex === -1 || endIndex < startIndex)
    return undefined;
  return noticeContent.slice(startIndex + NOTICE_START.length, endIndex).trim();
}

export async function checkLicenses(
  options: CheckLicensesOptions,
): Promise<LicenseReport> {
  const policy = options.policy ?? DEFAULT_POLICY;
  const lockfilePath = join(options.repoRoot, "bun.lock");
  if (!existsSync(lockfilePath)) {
    return {
      ok: false,
      error: {
        packages: [],
        failures: [
          {
            key: "bun.lock",
            name: "bun.lock",
            version: "",
            declared: "",
            reason: "bun.lock not found",
          },
        ],
      },
    };
  }

  const parsedLockResult = parseJsoncSafe(readFileSync(lockfilePath, "utf8"));
  if (!parsedLockResult.ok) {
    return {
      ok: false,
      error: {
        packages: [],
        failures: [
          {
            key: "bun.lock",
            name: "bun.lock",
            version: "",
            declared: "",
            reason: `failed to parse bun.lock: ${parsedLockResult.error}`,
          },
        ],
      },
    };
  }
  const parsedLock = parsedLockResult.value;
  if (!isRecord(parsedLock) || !isRecord(parsedLock.packages)) {
    return {
      ok: false,
      error: {
        packages: [],
        failures: [
          {
            key: "bun.lock",
            name: "bun.lock",
            version: "",
            declared: "",
            reason: "invalid bun.lock packages map",
          },
        ],
      },
    };
  }

  const patchedKeys = new Set<string>();
  if (isRecord(parsedLock.patchedDependencies)) {
    for (const patchedSpec of Object.keys(parsedLock.patchedDependencies)) {
      patchedKeys.add(patchedSpec);
    }
  }

  const nodeModulesRoot =
    options.nodeModulesRoot ?? join(options.repoRoot, "node_modules");
  const evaluated: EvaluatedPackage[] = [];
  const failures: LicenseFailure[] = [];

  for (const [key, rawEntry] of Object.entries(parsedLock.packages)) {
    if (!Array.isArray(rawEntry) || rawEntry.length === 0) {
      failures.push({
        key,
        name: key,
        version: "",
        declared: "(malformed)",
        reason: `malformed bun.lock entry for "${key}"`,
      });
      continue;
    }
    const spec = rawEntry[0];
    if (typeof spec !== "string" || spec.trim() === "") {
      failures.push({
        key,
        name: key,
        version: "",
        declared: "(malformed)",
        reason: `malformed bun.lock spec for "${key}"`,
      });
      continue;
    }
    if (spec.includes("@workspace:")) continue;

    const { name, version } = splitSpec(spec);
    const integrity = typeof rawEntry[3] === "string" ? rawEntry[3] : "";
    const patched = patchedKeys.has(spec) || patchedKeys.has(name);
    let declared = resolveDeclaredLicenseFromDisk(
      nodeModulesRoot,
      key,
      name,
      version,
    );

    if (
      declared === undefined &&
      options.resolveUninstalled !== undefined &&
      integrity !== ""
    ) {
      declared = await options.resolveUninstalled(name, version, integrity);
    }

    if (declared === undefined) {
      failures.push({
        key,
        name,
        version,
        declared: "(missing)",
        reason: `unable to resolve license metadata for "${spec}" (key "${key}")`,
      });
      continue;
    }

    const verdict = evaluateSpdxExpression(
      declared,
      name,
      version,
      patched,
      policy,
    );
    if (!verdict.ok) {
      failures.push({
        key,
        name,
        version,
        declared,
        reason: verdict.reason,
      });
      continue;
    }

    evaluated.push({
      key,
      name,
      version,
      declared,
      selected: verdict.selected,
      source: verdict.source,
      patched,
    });
  }

  if (options.checkNotice) {
    const noticePath = join(options.repoRoot, "NOTICE.md");
    const expected = renderNoticeSection(evaluated);
    if (!existsSync(noticePath)) {
      failures.push({
        key: "NOTICE.md",
        name: "NOTICE.md",
        version: "",
        declared: "",
        reason: "NOTICE.md does not exist",
      });
    } else {
      const existing = extractNoticeBlock(readFileSync(noticePath, "utf8"));
      if (existing !== expected) {
        failures.push({
          key: "NOTICE.md",
          name: "NOTICE.md",
          version: "",
          declared: "",
          reason:
            "NOTICE.md license inventory is stale; run bun run licenses:write",
        });
      }
    }
  }

  if (failures.length > 0) {
    return { ok: false, error: { packages: evaluated, failures } };
  }
  return { ok: true, value: { packages: evaluated } };
}

function prepareAllPlatformNodeModules(
  repoRoot: string,
): Result<string, string> {
  const lockBytes = readFileSync(join(repoRoot, "bun.lock"));
  const hash = createHash("sha256")
    .update(lockBytes)
    .digest("hex")
    .slice(0, 16);
  const cacheDir = join(
    repoRoot,
    "node_modules",
    ".cache",
    "nech-licenses",
    hash,
  );
  const markerPath = join(cacheDir, ".complete");
  if (existsSync(markerPath)) {
    return { ok: true, value: join(cacheDir, "node_modules") };
  }

  rmSync(cacheDir, { recursive: true, force: true });
  mkdirSync(cacheDir, { recursive: true });
  cpSync(join(repoRoot, "package.json"), join(cacheDir, "package.json"));
  cpSync(join(repoRoot, "bun.lock"), join(cacheDir, "bun.lock"));
  if (existsSync(join(repoRoot, "bunfig.toml"))) {
    cpSync(join(repoRoot, "bunfig.toml"), join(cacheDir, "bunfig.toml"));
  }
  if (existsSync(join(repoRoot, "patches"))) {
    cpSync(join(repoRoot, "patches"), join(cacheDir, "patches"), {
      recursive: true,
    });
  }

  const proc = Bun.spawnSync(
    [
      "bun",
      "install",
      "--frozen-lockfile",
      "--os=*",
      "--cpu=*",
      "--ignore-scripts",
    ],
    {
      cwd: cacheDir,
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  if (proc.exitCode !== 0) {
    return {
      ok: false,
      error: `all-platform install failed: ${proc.stderr.toString("utf8")}`,
    };
  }
  writeFileSync(markerPath, hash);
  return { ok: true, value: join(cacheDir, "node_modules") };
}

function updateNoticeFile(
  repoRoot: string,
  rendered: string,
): Result<void, string> {
  const noticePath = join(repoRoot, "NOTICE.md");
  if (!existsSync(noticePath)) {
    return { ok: false, error: "NOTICE.md does not exist" };
  }
  const current = readFileSync(noticePath, "utf8");
  const startIndex = current.indexOf(NOTICE_START);
  const endIndex = current.indexOf(NOTICE_END);
  if (startIndex === -1 || endIndex === -1 || endIndex < startIndex) {
    return {
      ok: false,
      error: `NOTICE.md must contain ${NOTICE_START} and ${NOTICE_END} markers`,
    };
  }
  const updated = `${current.slice(0, startIndex + NOTICE_START.length)}\n${rendered}\n${current.slice(endIndex)}`;
  writeFileSync(noticePath, updated);
  return { ok: true, value: undefined };
}

async function runCli(args: readonly string[]): Promise<number> {
  const writeMode = args.includes("--write");
  const checkMode = args.includes("--check");
  const localOnly = args.includes("--local");

  let nodeModulesRoot: string;
  if (localOnly) {
    nodeModulesRoot = join(REPO_ROOT, "node_modules");
  } else {
    const prepared = prepareAllPlatformNodeModules(REPO_ROOT);
    if (!prepared.ok) {
      process.stderr.write(`FAIL licenses: ${prepared.error}\n`);
      return 1;
    }
    nodeModulesRoot = prepared.value;
  }

  const options: CheckLicensesOptions = localOnly
    ? {
        repoRoot: REPO_ROOT,
        policy: DEFAULT_POLICY,
        checkNotice: checkMode && !writeMode,
        nodeModulesRoot,
      }
    : {
        repoRoot: REPO_ROOT,
        policy: DEFAULT_POLICY,
        checkNotice: checkMode && !writeMode,
        nodeModulesRoot,
        resolveUninstalled: createCachedTarballResolver(REPO_ROOT),
      };

  const report = await checkLicenses(options);

  if (!report.ok) {
    for (const failure of report.error.failures) {
      process.stderr.write(
        `FAIL ${failure.key} (${failure.declared}): ${failure.reason}\n`,
      );
    }
    return 1;
  }

  const rendered = renderNoticeSection(report.value.packages);
  if (writeMode) {
    const updated = updateNoticeFile(REPO_ROOT, rendered);
    if (!updated.ok) {
      process.stderr.write(`FAIL NOTICE.md: ${updated.error}\n`);
      return 1;
    }
    process.stdout.write(
      `Updated NOTICE.md (${report.value.packages.length} resolved packages).\n`,
    );
    return 0;
  }

  process.stdout.write(
    `PASS licenses (${report.value.packages.length} resolved packages verified).\n`,
  );
  return 0;
}

if (import.meta.main) {
  process.exit(await runCli(Bun.argv.slice(2)));
}
