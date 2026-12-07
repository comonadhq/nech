import type { Result } from "@nech/auth";
import { Data } from "effect";

export const MAX_DESTINATION_URL_LENGTH = 2048;
export const MAX_HOSTNAME_LENGTH = 253;

export const RESERVED_DESTINATION_SUFFIXES: readonly string[] = [
  "localhost",
  "local",
  "internal",
  "home.arpa",
  "localdomain",
  "lan",
  "test",
  "example",
  "invalid",
  "onion",
  "alt",
  "arpa",
] as const;

export type DestinationRejectionReason = "syntax" | "address";

export class DestinationRejected extends Data.TaggedError(
  "DestinationRejected",
)<{
  readonly reason: DestinationRejectionReason;
  readonly message: string;
}> {}

export interface CanonicalDestinationUrl {
  readonly canonicalUrl: string;
  readonly hostname: string;
  readonly port: number;
  readonly pathname: string;
  readonly search: string;
}

export interface DestinationPolicyOptions {
  readonly allowLoopback?: boolean | undefined;
}

export type IpClassification =
  | {
      readonly allowed: true;
      readonly family: 4 | 6;
      readonly normalizedIp: string;
      readonly rule: string;
    }
  | {
      readonly allowed: false;
      readonly family: 4 | 6 | null;
      readonly rule: string;
    };

const DNS_LABEL_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const ALL_DIGITS_PATTERN = /^\d+$/;
const IPV4_LITERAL_PATTERN = /^\d{1,3}(?:\.\d{1,3}){3}$/;
const STRICT_IPV4_OCTET_PATTERN = /^(?:0|[1-9]\d{0,2})$/;
const HEX_GROUP_PATTERN = /^[0-9a-f]{1,4}$/i;

function hasControlOrWhitespace(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) return true;
  }
  return /\s/.test(value);
}

function rejectSyntax(message: string): Result<never, DestinationRejected> {
  return {
    ok: false,
    error: new DestinationRejected({ reason: "syntax", message }),
  };
}

function isReservedSuffix(hostname: string): boolean {
  for (const suffix of RESERVED_DESTINATION_SUFFIXES) {
    if (hostname === suffix || hostname.endsWith(`.${suffix}`)) {
      return true;
    }
  }
  return false;
}

export function parseDestinationUrl(
  raw: string,
  options?: DestinationPolicyOptions,
): Result<CanonicalDestinationUrl, DestinationRejected> {
  if (raw.length === 0 || raw.length > MAX_DESTINATION_URL_LENGTH) {
    return rejectSyntax("destination URL length out of range");
  }
  if (hasControlOrWhitespace(raw)) {
    return rejectSyntax(
      "destination URL must not contain whitespace or control characters",
    );
  }
  if (raw.includes("\\")) {
    return rejectSyntax("destination URL must not contain backslashes");
  }
  if (raw.includes("#")) {
    return rejectSyntax("destination URL must not contain fragments");
  }
  if (!/^https:\/\/[^/]/i.test(raw)) {
    return rejectSyntax("destination URL must start with https:// and a host");
  }
  const afterScheme = raw.slice(8);
  const slashIdx = afterScheme.indexOf("/");
  const queryIdx = afterScheme.indexOf("?");
  const authorityEnd =
    slashIdx === -1
      ? queryIdx === -1
        ? afterScheme.length
        : queryIdx
      : queryIdx === -1
        ? slashIdx
        : Math.min(slashIdx, queryIdx);
  if (afterScheme.slice(0, authorityEnd).includes("@")) {
    return rejectSyntax("destination URL must not contain userinfo");
  }

  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return rejectSyntax("destination URL is malformed");
  }

  if (parsed.protocol !== "https:") {
    return rejectSyntax("destination URL must use https");
  }
  if (parsed.username !== "" || parsed.password !== "") {
    return rejectSyntax("destination URL must not contain userinfo");
  }
  if (parsed.hash !== "") {
    return rejectSyntax("destination URL must not contain fragments");
  }

  const rawHost = parsed.hostname.toLowerCase();
  if (rawHost === "") {
    return rejectSyntax("destination URL missing hostname");
  }
  if (
    rawHost.startsWith("[") ||
    rawHost.includes(":") ||
    IPV4_LITERAL_PATTERN.test(rawHost)
  ) {
    return rejectSyntax("destination URL must not use an IP literal");
  }

  const host = rawHost;
  if (
    host.length === 0 ||
    host.length > MAX_HOSTNAME_LENGTH ||
    host.startsWith(".") ||
    host.endsWith(".") ||
    host.includes("..")
  ) {
    return rejectSyntax("destination URL hostname is invalid");
  }

  const labels = host.split(".");
  for (const label of labels) {
    if (!DNS_LABEL_PATTERN.test(label)) {
      return rejectSyntax("destination URL hostname contains invalid label");
    }
  }

  const allowLoopback = options?.allowLoopback === true;
  const isAllowedLoopbackHost = allowLoopback && host === "localhost";

  let port = 443;
  if (parsed.port !== "") {
    if (!isAllowedLoopbackHost) {
      return rejectSyntax("destination URL must use default HTTPS port 443");
    }
    if (!ALL_DIGITS_PATTERN.test(parsed.port)) {
      return rejectSyntax("destination URL port is invalid");
    }
    const numericPort = Number.parseInt(parsed.port, 10);
    if (
      !Number.isSafeInteger(numericPort) ||
      numericPort < 1 ||
      numericPort > 65535
    ) {
      return rejectSyntax("destination URL port out of range");
    }
    port = numericPort;
  }

  if (!isAllowedLoopbackHost) {
    if (labels.length < 2) {
      return rejectSyntax(
        "destination URL hostname must have at least 2 labels",
      );
    }
    const tld = labels[labels.length - 1];
    if (tld === undefined || ALL_DIGITS_PATTERN.test(tld)) {
      return rejectSyntax("destination URL TLD must not be all-numeric");
    }
    if (isReservedSuffix(host)) {
      return rejectSyntax("destination URL uses a reserved hostname suffix");
    }
  }

  parsed.hostname = host;
  const canonicalUrl = parsed.href;
  if (canonicalUrl.length > MAX_DESTINATION_URL_LENGTH) {
    return rejectSyntax("canonical destination URL exceeds length limit");
  }

  return {
    ok: true,
    value: {
      canonicalUrl,
      hostname: host,
      port,
      pathname: parsed.pathname,
      search: parsed.search,
    },
  };
}

function parseStrictIpv4ToBigInt(raw: string): bigint | undefined {
  const parts = raw.split(".");
  if (parts.length !== 4) return undefined;
  let value = 0n;
  for (const part of parts) {
    if (!STRICT_IPV4_OCTET_PATTERN.test(part)) return undefined;
    const octet = Number.parseInt(part, 10);
    if (octet < 0 || octet > 255) return undefined;
    value = (value << 8n) | BigInt(octet);
  }
  return value;
}

function formatIpv4FromBigInt(value: bigint): string {
  return [
    Number((value >> 24n) & 0xffn),
    Number((value >> 16n) & 0xffn),
    Number((value >> 8n) & 0xffn),
    Number(value & 0xffn),
  ].join(".");
}

function parseStrictIpv6ToBigInt(raw: string): bigint | undefined {
  if (raw.includes("%") || !raw.includes(":")) return undefined;
  const doubleColonParts = raw.split("::");
  if (doubleColonParts.length > 2) return undefined;

  const parseSegmentList = (segment: string): readonly number[] | undefined => {
    if (segment === "") return [];
    const tokens = segment.split(":");
    const groups: number[] = [];
    for (let i = 0; i < tokens.length; i += 1) {
      const token = tokens[i];
      if (token === undefined || token === "") return undefined;
      if (token.includes(".")) {
        if (i !== tokens.length - 1) return undefined;
        const v4 = parseStrictIpv4ToBigInt(token);
        if (v4 === undefined) return undefined;
        groups.push(Number((v4 >> 16n) & 0xffffn), Number(v4 & 0xffffn));
      } else {
        if (!HEX_GROUP_PATTERN.test(token)) return undefined;
        groups.push(Number.parseInt(token, 16));
      }
    }
    return groups;
  };

  let allGroups: number[];
  if (doubleColonParts.length === 1) {
    const groups = parseSegmentList(doubleColonParts[0] ?? "");
    if (groups === undefined || groups.length !== 8) return undefined;
    allGroups = [...groups];
  } else {
    const leftRaw = doubleColonParts[0] ?? "";
    const rightRaw = doubleColonParts[1] ?? "";
    if (leftRaw.includes(".")) return undefined;
    const left = parseSegmentList(leftRaw);
    const right = parseSegmentList(rightRaw);
    if (left === undefined || right === undefined) return undefined;
    const missing = 8 - (left.length + right.length);
    if (missing < 1) return undefined;
    allGroups = [...left, ...Array<number>(missing).fill(0), ...right];
  }

  if (allGroups.length !== 8) return undefined;
  let value = 0n;
  for (const group of allGroups) {
    value = (value << 16n) | BigInt(group);
  }
  return value;
}

function formatIpv6Full(value: bigint): string {
  const groups: string[] = [];
  for (let shift = 112n; shift >= 0n; shift -= 16n) {
    groups.push(Number((value >> shift) & 0xffffn).toString(16));
  }
  return groups.join(":");
}

interface CidrRule {
  readonly name: string;
  readonly network: bigint;
  readonly mask: bigint;
}

function ipv4Cidr(
  name: string,
  a: number,
  b: number,
  c: number,
  d: number,
  prefixBits: number,
): CidrRule {
  const parsed =
    (BigInt(a) << 24n) | (BigInt(b) << 16n) | (BigInt(c) << 8n) | BigInt(d);
  const mask =
    prefixBits === 0
      ? 0n
      : ((1n << BigInt(prefixBits)) - 1n) << BigInt(32 - prefixBits);
  return { name, network: parsed & mask, mask };
}

function ipv6Cidr(name: string, parsed: bigint, prefixBits: number): CidrRule {
  const mask =
    prefixBits === 0
      ? 0n
      : ((1n << BigInt(prefixBits)) - 1n) << BigInt(128 - prefixBits);
  return { name, network: parsed & mask, mask };
}

function matchesCidr(ip: bigint, rule: CidrRule): boolean {
  return (ip & rule.mask) === rule.network;
}

const IPV4_LOOPBACK_RULE = ipv4Cidr("loopback_v4", 127, 0, 0, 0, 8);

const IPV4_DENY_RULES: readonly CidrRule[] = [
  ipv4Cidr("this_network_v4", 0, 0, 0, 0, 8),
  ipv4Cidr("rfc1918_10", 10, 0, 0, 0, 8),
  ipv4Cidr("cgnat_v4", 100, 64, 0, 0, 10),
  IPV4_LOOPBACK_RULE,
  ipv4Cidr("link_local_v4", 169, 254, 0, 0, 16),
  ipv4Cidr("rfc1918_172", 172, 16, 0, 0, 12),
  ipv4Cidr("ietf_protocol_v4", 192, 0, 0, 0, 24),
  ipv4Cidr("test_net_1_v4", 192, 0, 2, 0, 24),
  ipv4Cidr("deprecated_6to4_relay_v4", 192, 88, 99, 0, 24),
  ipv4Cidr("rfc1918_192", 192, 168, 0, 0, 16),
  ipv4Cidr("benchmark_v4", 198, 18, 0, 0, 15),
  ipv4Cidr("test_net_2_v4", 198, 51, 100, 0, 24),
  ipv4Cidr("test_net_3_v4", 203, 0, 113, 0, 24),
  ipv4Cidr("multicast_v4", 224, 0, 0, 0, 4),
  ipv4Cidr("reserved_v4", 240, 0, 0, 0, 4),
];

const IPV6_GLOBAL_UNICAST_RULE = ipv6Cidr(
  "global_unicast_v6",
  0x2000_0000_0000_0000_0000_0000_0000_0000n,
  3,
);
const IPV6_LOOPBACK_RULE = ipv6Cidr("loopback_v6", 1n, 128);

const IPV6_NAMED_NON_GLOBAL_RULES: readonly CidrRule[] = [
  ipv6Cidr("unspecified_v6", 0n, 128),
  IPV6_LOOPBACK_RULE,
  ipv6Cidr("ipv4_mapped_v6", 0x0000_0000_0000_0000_0000_ffff_0000_0000n, 96),
  ipv6Cidr("ipv4_compatible_v6", 0n, 96),
  ipv6Cidr(
    "nat64_well_known_v6",
    0x0064_ff9b_0000_0000_0000_0000_0000_0000n,
    96,
  ),
  ipv6Cidr("nat64_local_v6", 0x0064_ff9b_0001_0000_0000_0000_0000_0000n, 48),
  ipv6Cidr("discard_v6", 0x0100_0000_0000_0000_0000_0000_0000_0000n, 64),
  ipv6Cidr("unique_local_v6", 0xfc00_0000_0000_0000_0000_0000_0000_0000n, 7),
  ipv6Cidr("link_local_v6", 0xfe80_0000_0000_0000_0000_0000_0000_0000n, 10),
  ipv6Cidr("site_local_v6", 0xfec0_0000_0000_0000_0000_0000_0000_0000n, 10),
  ipv6Cidr("multicast_v6", 0xff00_0000_0000_0000_0000_0000_0000_0000n, 8),
];

const IPV6_GLOBAL_DENY_RULES: readonly CidrRule[] = [
  ipv6Cidr(
    "ietf_special_and_teredo_v6",
    0x2001_0000_0000_0000_0000_0000_0000_0000n,
    23,
  ),
  ipv6Cidr("documentation_v6", 0x2001_0db8_0000_0000_0000_0000_0000_0000n, 32),
  ipv6Cidr("six_to_four_v6", 0x2002_0000_0000_0000_0000_0000_0000_0000n, 16),
  ipv6Cidr(
    "documentation_rfc9637_v6",
    0x3fff_0000_0000_0000_0000_0000_0000_0000n,
    20,
  ),
];

export function classifyIpAddress(
  rawIp: string,
  options?: DestinationPolicyOptions,
): IpClassification {
  if (
    rawIp.length === 0 ||
    hasControlOrWhitespace(rawIp) ||
    rawIp.includes("%")
  ) {
    return { allowed: false, family: null, rule: "invalid_ip" };
  }
  const allowLoopback = options?.allowLoopback === true;

  if (!rawIp.includes(":")) {
    const v4 = parseStrictIpv4ToBigInt(rawIp);
    if (v4 === undefined) {
      return { allowed: false, family: null, rule: "invalid_ip" };
    }
    const normalizedIp = formatIpv4FromBigInt(v4);
    if (allowLoopback && matchesCidr(v4, IPV4_LOOPBACK_RULE)) {
      return {
        allowed: true,
        family: 4,
        normalizedIp,
        rule: "loopback_test_override",
      };
    }
    for (const rule of IPV4_DENY_RULES) {
      if (matchesCidr(v4, rule)) {
        return { allowed: false, family: 4, rule: rule.name };
      }
    }
    return {
      allowed: true,
      family: 4,
      normalizedIp,
      rule: "global_unicast_v4",
    };
  }

  const v6 = parseStrictIpv6ToBigInt(rawIp);
  if (v6 === undefined) {
    return { allowed: false, family: null, rule: "invalid_ip" };
  }
  if (allowLoopback && matchesCidr(v6, IPV6_LOOPBACK_RULE)) {
    return {
      allowed: true,
      family: 6,
      normalizedIp: "::1",
      rule: "loopback_test_override",
    };
  }
  for (const rule of IPV6_NAMED_NON_GLOBAL_RULES) {
    if (matchesCidr(v6, rule)) {
      return { allowed: false, family: 6, rule: rule.name };
    }
  }
  if (!matchesCidr(v6, IPV6_GLOBAL_UNICAST_RULE)) {
    return { allowed: false, family: 6, rule: "non_global_unicast_v6" };
  }
  for (const rule of IPV6_GLOBAL_DENY_RULES) {
    if (matchesCidr(v6, rule)) {
      return { allowed: false, family: 6, rule: rule.name };
    }
  }
  return {
    allowed: true,
    family: 6,
    normalizedIp: formatIpv6Full(v6),
    rule: "global_unicast_v6",
  };
}
