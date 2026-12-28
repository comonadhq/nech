import type { QuotaExceeded } from "./billing";
import {
  computeSha256Hex,
  parseArtefactId,
  parseConversationId,
  parseIdempotencyKey,
  parseMessageId,
  parseRequestId,
  type ArtefactId,
  type ArtefactVersionId,
  type ConversationId,
  type IdempotencyKey,
  type MessageId,
  type ParticipantId,
  type RequestId,
  type UploadAddressId,
  type Result,
  type WorkspaceId,
} from "@nech/auth";
import { photoLocation, photoLocationProblem } from "@nech/contracts";
import { Data, Effect, Schema } from "effect";
import {
  ArtefactRefBlockSchema,
  Conflict,
  ConversationUnavailable,
  Forbidden,
  IdempotencyConflict,
  InvalidInput,
  IsoUtcTimestampSchema,
  MAX_INT4,
  MessageUnavailable,
  OutputEncodingFailure,
  StorageUnavailable,
  Unauthenticated,
  UuidStringSchema,
  type SharedFileState,
} from "./messaging";
import { readPictureShape, type PictureShape } from "./pictures";
import { isFilmWithNoBrand, removePrivateFileData } from "./private-file-data";
import type { RequestUnavailable } from "./requests";
import type { UploadAddressOwner } from "./uploads";

export const ARTEFACT_BUCKET = "artefacts" as const;
export const MAX_ARTEFACT_UPLOAD_BYTES = 26_214_400;
export const MAX_ARTEFACT_STORAGE_BYTES = 104_857_600;
export const MAX_ARTEFACT_JSON_PUBLISH_BYTES = 1_048_576;
export const MAX_ARTEFACT_PREVIEW_BYTES = 65_536;
export const MAX_ARTEFACT_TITLE_CODE_POINTS = 200;
export const MAX_ARTEFACT_DESCRIPTION_CODE_POINTS = 2_000;
export const MAX_ARTEFACT_FILENAME_CODE_POINTS = 255;
export const MAX_ARTEFACT_MIME_LENGTH = 128;
export const MAX_ARTEFACT_REVOKE_REASON_CODE_POINTS = 500;
export const MAX_ARTEFACT_SCAN_ATTEMPTS = 5;
export const ARTEFACT_SCAN_LEASE_SECONDS = 90;
export const MIN_ARTEFACT_SCAN_LEASE_SECONDS = 30;
export const MAX_ARTEFACT_SCAN_LEASE_SECONDS = 600;
export const ARTEFACT_SCAN_SWEEP_PAGE_SIZE = 200;
export const ARTEFACT_SCAN_SWEEP_BUDGET_MS = 45_000;
export const DEFAULT_ARTEFACT_LIST_LIMIT = 50;
export const MAX_ARTEFACT_LIST_LIMIT = 100;
export const ARTEFACT_RETRY_BACKOFF_SECONDS = [15, 60, 180, 600] as const;
export const LOCAL_MALWARE_SCANNER_ENGINE = "nech-local-v1" as const;

export const EICAR_STANDARD_TEST_STRING =
  "X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*";

export const SAFE_ARTEFACT_PREVIEW_MIMES = [
  "text/plain",
  "text/markdown",
  "text/csv",
  "application/json",
] as const;
export type SafeArtefactPreviewMime =
  (typeof SAFE_ARTEFACT_PREVIEW_MIMES)[number];

export const ARTEFACT_SCAN_STATUS_VALUES = [
  "pending",
  "scanning",
  "clean",
  "quarantined",
  "scan_failed",
] as const;
export const ArtefactScanStatusSchema = Schema.Literals([
  ...ARTEFACT_SCAN_STATUS_VALUES,
]);
export type ArtefactScanStatus = (typeof ARTEFACT_SCAN_STATUS_VALUES)[number];

export const ARTEFACT_TERMINAL_SCAN_STATUSES = [
  "clean",
  "quarantined",
  "scan_failed",
] as const;
export type TerminalArtefactScanStatus =
  (typeof ARTEFACT_TERMINAL_SCAN_STATUSES)[number];

export const ARTEFACT_SCAN_RESULT_STATUS_VALUES = [
  "clean",
  "quarantined",
  "scan_failed",
  "retry",
] as const;
export type ArtefactScanResultStatus =
  (typeof ARTEFACT_SCAN_RESULT_STATUS_VALUES)[number];

export const ARTEFACT_CONTENT_ENCODING_VALUES = ["utf8", "base64"] as const;
export const ArtefactContentEncodingSchema = Schema.Literals([
  ...ARTEFACT_CONTENT_ENCODING_VALUES,
]);
export type ArtefactContentEncoding =
  (typeof ARTEFACT_CONTENT_ENCODING_VALUES)[number];

export const ARTEFACT_PREVIEW_UNAVAILABLE_REASONS = [
  "not_ready",
  "quarantined",
  "scan_failed",
  "revoked",
  "unsupported_mime",
  "invalid_utf8",
  "integrity_mismatch",
  "storage_unavailable",
] as const;
export const ArtefactPreviewUnavailableReasonSchema = Schema.Literals([
  ...ARTEFACT_PREVIEW_UNAVAILABLE_REASONS,
]);
export type ArtefactPreviewUnavailableReason =
  (typeof ARTEFACT_PREVIEW_UNAVAILABLE_REASONS)[number];

export interface ArtefactVersionAggregate {
  readonly id: ArtefactVersionId;
  readonly workspaceId: WorkspaceId;
  readonly conversationId: ConversationId;
  readonly artefactId: ArtefactId;
  readonly versionNumber: number;
  readonly uploadedByParticipantId: ParticipantId;
  readonly filename: string;
  readonly declaredMimeType: string;
  readonly detectedMimeType: string;
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly scanStatus: ArtefactScanStatus;
  readonly scanVerdict: string | null;
  readonly scanEngine: string | null;
  readonly scanAttempt: number;
  readonly scannedAt: Date | null;
  readonly storageDeletedAt: Date | null;
  readonly revokedAt: Date | null;
  readonly revokedByParticipantId: ParticipantId | null;
  readonly revokeReason: string | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface ArtefactAggregate {
  readonly id: ArtefactId;
  readonly workspaceId: WorkspaceId;
  readonly conversationId: ConversationId;
  readonly requestId: RequestId | null;
  readonly sourceMessageId: MessageId | null;
  readonly createdByParticipantId: ParticipantId;
  readonly title: string;
  readonly description: string | null;
  readonly latestVersionNumber: number;
  readonly revokedAt: Date | null;
  readonly revokedByParticipantId: ParticipantId | null;
  readonly revokeReason: string | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly versions: readonly ArtefactVersionAggregate[];
}

export type ArtefactScanCheck =
  | {
      readonly op: "claim";
      readonly scanStatus: ArtefactScanStatus;
      readonly scanAttempt: number;
      readonly nextScanAt: Date;
      readonly leaseExpiresAt: Date | null;
      readonly now: Date;
    }
  | {
      readonly op: "complete";
      readonly scanStatus: ArtefactScanStatus;
      readonly scanAttempt: number;
      readonly activeLeaseToken: string | null;
      readonly presentedLeaseToken: string;
      readonly resultStatus: ArtefactScanResultStatus;
    };

export type ArtefactScanVerdict =
  | {
      readonly allowed: true;
      readonly toStatus: ArtefactScanStatus;
      readonly nextAttempt: number;
      readonly outcome: "claimed" | "committed" | "requeued" | "exhausted";
      readonly retryDelaySeconds: number | null;
    }
  | {
      readonly allowed: false;
      readonly reason: "already_terminal" | "not_due" | "busy" | "stale_lease";
    };

export function isArtefactScanTerminal(status: ArtefactScanStatus): boolean {
  switch (status) {
    case "clean":
    case "quarantined":
    case "scan_failed":
      return true;
    case "pending":
    case "scanning":
      return false;
    default: {
      const unhandled: never = status;
      return unhandled;
    }
  }
}

export function computeArtefactScanRetryDelaySeconds(attempt: number): number {
  const index = Math.min(
    Math.max(0, Math.floor(attempt) - 1),
    ARTEFACT_RETRY_BACKOFF_SECONDS.length - 1,
  );
  return ARTEFACT_RETRY_BACKOFF_SECONDS[index] ?? 600;
}

export function nextArtefactScanState(
  check: ArtefactScanCheck,
): ArtefactScanVerdict {
  switch (check.op) {
    case "claim": {
      if (isArtefactScanTerminal(check.scanStatus)) {
        return { allowed: false, reason: "already_terminal" };
      }
      if (
        check.scanStatus === "pending" &&
        check.nextScanAt.getTime() > check.now.getTime()
      ) {
        return { allowed: false, reason: "not_due" };
      }
      if (
        check.scanStatus === "scanning" &&
        (check.leaseExpiresAt === null ||
          check.leaseExpiresAt.getTime() > check.now.getTime())
      ) {
        return { allowed: false, reason: "busy" };
      }
      if (check.scanAttempt >= MAX_ARTEFACT_SCAN_ATTEMPTS) {
        return {
          allowed: true,
          toStatus: "scan_failed",
          nextAttempt: check.scanAttempt,
          outcome: "exhausted",
          retryDelaySeconds: null,
        };
      }
      return {
        allowed: true,
        toStatus: "scanning",
        nextAttempt: check.scanAttempt + 1,
        outcome: "claimed",
        retryDelaySeconds: null,
      };
    }
    case "complete": {
      if (
        check.scanStatus !== "scanning" ||
        check.activeLeaseToken === null ||
        check.activeLeaseToken !== check.presentedLeaseToken
      ) {
        return { allowed: false, reason: "stale_lease" };
      }
      switch (check.resultStatus) {
        case "retry":
          if (check.scanAttempt < MAX_ARTEFACT_SCAN_ATTEMPTS) {
            return {
              allowed: true,
              toStatus: "pending",
              nextAttempt: check.scanAttempt,
              outcome: "requeued",
              retryDelaySeconds: computeArtefactScanRetryDelaySeconds(
                check.scanAttempt,
              ),
            };
          }
          return {
            allowed: true,
            toStatus: "scan_failed",
            nextAttempt: check.scanAttempt,
            outcome: "committed",
            retryDelaySeconds: null,
          };
        case "clean":
        case "quarantined":
        case "scan_failed":
          return {
            allowed: true,
            toStatus: check.resultStatus,
            nextAttempt: check.scanAttempt,
            outcome: "committed",
            retryDelaySeconds: null,
          };
        default: {
          const unhandledResult: never = check.resultStatus;
          return unhandledResult;
        }
      }
    }
    default: {
      const unhandledOp: never = check;
      return unhandledOp;
    }
  }
}

export type ArtefactDownloadEligibility =
  | { readonly downloadable: true }
  | {
      readonly downloadable: false;
      readonly code:
        | "ARTEFACT_REVOKED"
        | "ARTEFACT_NOT_READY"
        | "ARTEFACT_QUARANTINED"
        | "ARTEFACT_SCAN_FAILED";
    };

export function isArtefactVersionDownloadable(
  artefactRevokedAt: Date | null,
  version: {
    readonly scanStatus: ArtefactScanStatus;
    readonly revokedAt: Date | null;
    readonly storageDeletedAt?: Date | null | undefined;
  },
): ArtefactDownloadEligibility {
  if (artefactRevokedAt !== null || version.revokedAt !== null) {
    return { downloadable: false, code: "ARTEFACT_REVOKED" };
  }
  switch (version.scanStatus) {
    case "pending":
    case "scanning":
      return { downloadable: false, code: "ARTEFACT_NOT_READY" };
    case "quarantined":
      return { downloadable: false, code: "ARTEFACT_QUARANTINED" };
    case "scan_failed":
      return { downloadable: false, code: "ARTEFACT_SCAN_FAILED" };
    case "clean":
      if (
        version.storageDeletedAt !== undefined &&
        version.storageDeletedAt !== null
      ) {
        return { downloadable: false, code: "ARTEFACT_REVOKED" };
      }
      return { downloadable: true };
    default: {
      const unhandled: never = version.scanStatus;
      return unhandled;
    }
  }
}

export function isSafePreviewMimeType(
  mime: string,
): mime is SafeArtefactPreviewMime {
  for (const allowed of SAFE_ARTEFACT_PREVIEW_MIMES) {
    if (allowed === mime) return true;
  }
  return false;
}

export function buildArtefactStorageObjectKey(
  workspaceId: WorkspaceId,
  artefactId: ArtefactId,
  versionId: ArtefactVersionId,
): string {
  return `${workspaceId}/${artefactId}/${versionId}`;
}

const MIME_TYPE_PATTERN =
  /^[a-z0-9][a-z0-9.+-]{0,63}\/[a-z0-9][a-z0-9.+-]{0,63}$/;
const SHA256_HEX_PATTERN = /^[0-9a-f]{64}$/i;

function isBase64AlphabetCode(code: number): boolean {
  return (
    (code >= 0x41 && code <= 0x5a) ||
    (code >= 0x61 && code <= 0x7a) ||
    (code >= 0x30 && code <= 0x39) ||
    code === 0x2b ||
    code === 0x2f
  );
}

function isStrictBase64Syntax(raw: string): boolean {
  const len = raw.length;
  if (len === 0 || len % 4 !== 0) {
    return false;
  }
  const pad = raw.endsWith("==") ? 2 : raw.endsWith("=") ? 1 : 0;
  const dataEnd = len - pad;
  for (let i = 0; i < dataEnd; i += 1) {
    if (!isBase64AlphabetCode(raw.charCodeAt(i))) {
      return false;
    }
  }
  return true;
}

function hasForbiddenFilenameChar(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (
      code <= 0x1f ||
      code === 0x7f ||
      code === 0x2f ||
      code === 0x5c ||
      code === 0x061c ||
      code === 0x200e ||
      code === 0x200f ||
      (code >= 0x202a && code <= 0x202e) ||
      (code >= 0x2066 && code <= 0x2069)
    ) {
      return true;
    }
  }
  return false;
}

export function normalizeMimeType(raw: string): Result<string, string> {
  const semi = raw.indexOf(";");
  const base = (semi >= 0 ? raw.slice(0, semi) : raw).trim().toLowerCase();
  if (
    base.length < 1 ||
    base.length > MAX_ARTEFACT_MIME_LENGTH ||
    !MIME_TYPE_PATTERN.test(base)
  ) {
    return { ok: false, error: "invalid mimeType" };
  }
  return { ok: true, value: base };
}

export function validateArtefactFilename(raw: string): Result<string, string> {
  if (hasForbiddenFilenameChar(raw)) {
    return {
      ok: false,
      error:
        "filename contains forbidden control, directional, or path characters",
    };
  }
  const trimmed = raw.trim();
  const codePointLength = Array.from(trimmed).length;
  if (
    codePointLength < 1 ||
    codePointLength > MAX_ARTEFACT_FILENAME_CODE_POINTS
  ) {
    return {
      ok: false,
      error: `filename must be between 1 and ${MAX_ARTEFACT_FILENAME_CODE_POINTS} characters`,
    };
  }
  if (trimmed === "." || trimmed === "..") {
    return { ok: false, error: "filename must not be a relative path segment" };
  }
  return { ok: true, value: trimmed };
}

function isRfc5987AttrChar(byte: number): boolean {
  return (
    (byte >= 0x41 && byte <= 0x5a) ||
    (byte >= 0x61 && byte <= 0x7a) ||
    (byte >= 0x30 && byte <= 0x39) ||
    byte === 0x21 ||
    byte === 0x23 ||
    byte === 0x24 ||
    byte === 0x26 ||
    byte === 0x2b ||
    byte === 0x2d ||
    byte === 0x2e ||
    byte === 0x5e ||
    byte === 0x5f ||
    byte === 0x60 ||
    byte === 0x7c ||
    byte === 0x7e
  );
}

export function buildContentDispositionAttachment(filename: string): string {
  let ascii = "";
  for (const ch of filename) {
    const code = ch.charCodeAt(0);
    if (
      code < 0x20 ||
      code > 0x7e ||
      ch === '"' ||
      ch === "\\" ||
      ch === ";" ||
      ch === "/"
    ) {
      ascii += "_";
    } else {
      ascii += ch;
    }
  }
  const fallback =
    ascii.length === 0 || /^[._]+$/.test(ascii) ? "artefact" : ascii;

  const utf8Bytes = Buffer.from(filename, "utf8");
  let encoded = "";
  for (const byte of utf8Bytes) {
    if (isRfc5987AttrChar(byte)) {
      encoded += String.fromCharCode(byte);
    } else {
      encoded += `%${byte.toString(16).toUpperCase().padStart(2, "0")}`;
    }
  }
  return `attachment; filename="${fallback}"; filename*=UTF-8''${encoded}`;
}

export function validateExpectedSha256(raw: string): Result<string, string> {
  const trimmed = raw.trim().toLowerCase();
  if (!SHA256_HEX_PATTERN.test(trimmed)) {
    return {
      ok: false,
      error:
        "expectedSha256 must be a 64-character lowercase hex SHA-256 digest",
    };
  }
  return { ok: true, value: trimmed };
}

export type DecodedContentError =
  | { readonly kind: "invalid"; readonly reason: string }
  | {
      readonly kind: "too_large";
      readonly reason: string;
      readonly maxBytes: number;
    };

export function decodeStrictBase64(
  raw: string,
  maxBytes: number,
): Result<Uint8Array, DecodedContentError> {
  if (raw.length === 0) {
    return {
      ok: false,
      error: { kind: "invalid", reason: "base64 content must not be empty" },
    };
  }
  const maxEncodedLength = Math.ceil(maxBytes / 3) * 4;
  if (raw.length > maxEncodedLength) {
    return {
      ok: false,
      error: {
        kind: "too_large",
        reason: `decoded content exceeds ${maxBytes} byte limit`,
        maxBytes,
      },
    };
  }
  if (!isStrictBase64Syntax(raw)) {
    return {
      ok: false,
      error: {
        kind: "invalid",
        reason: "content must be canonical RFC 4648 base64",
      },
    };
  }
  const paddingBytes = raw.endsWith("==") ? 2 : raw.endsWith("=") ? 1 : 0;
  const decodedByteEstimate = (raw.length / 4) * 3 - paddingBytes;
  if (decodedByteEstimate < 1) {
    return {
      ok: false,
      error: { kind: "invalid", reason: "content must not be empty" },
    };
  }
  if (decodedByteEstimate > maxBytes) {
    return {
      ok: false,
      error: {
        kind: "too_large",
        reason: `decoded content exceeds ${maxBytes} byte limit`,
        maxBytes,
      },
    };
  }
  const decoded = Buffer.from(raw, "base64");
  if (decoded.length === 0) {
    return {
      ok: false,
      error: { kind: "invalid", reason: "content must not be empty" },
    };
  }
  if (decoded.toString("base64") !== raw) {
    return {
      ok: false,
      error: {
        kind: "invalid",
        reason: "content must be canonical RFC 4648 base64",
      },
    };
  }
  if (decoded.length > maxBytes) {
    return {
      ok: false,
      error: {
        kind: "too_large",
        reason: `decoded content exceeds ${maxBytes} byte limit`,
        maxBytes,
      },
    };
  }
  return { ok: true, value: decoded };
}

export function decodeUtf8ArtefactContent(
  raw: string,
  maxBytes: number,
): Result<Uint8Array, DecodedContentError> {
  if (raw.length === 0) {
    return {
      ok: false,
      error: { kind: "invalid", reason: "content must not be empty" },
    };
  }
  if (raw.length > maxBytes) {
    return {
      ok: false,
      error: {
        kind: "too_large",
        reason: `content exceeds ${maxBytes} byte limit`,
        maxBytes,
      },
    };
  }
  const bytes = Buffer.from(raw, "utf8");
  if (bytes.length < 1) {
    return {
      ok: false,
      error: { kind: "invalid", reason: "content must not be empty" },
    };
  }
  if (bytes.length > maxBytes) {
    return {
      ok: false,
      error: {
        kind: "too_large",
        reason: `content exceeds ${maxBytes} byte limit`,
        maxBytes,
      },
    };
  }
  return { ok: true, value: bytes };
}

export interface BoundedUtf8Preview {
  readonly content: string;
  readonly truncated: boolean;
}

export function extractBoundedUtf8Preview(
  bytes: Uint8Array,
  maxBytes: number = MAX_ARTEFACT_PREVIEW_BYTES,
): Result<BoundedUtf8Preview, "invalid_utf8"> {
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let fullText: string;
  try {
    fullText = decoder.decode(bytes);
  } catch {
    return { ok: false, error: "invalid_utf8" };
  }
  if (bytes.length <= maxBytes) {
    return {
      ok: true,
      value: {
        content: fullText,
        truncated: false,
      },
    };
  }
  let end = maxBytes;
  while (end > 0) {
    const nextByte = bytes[end];
    if (nextByte === undefined || (nextByte & 0xc0) !== 0x80) {
      break;
    }
    end -= 1;
  }
  try {
    return {
      ok: true,
      value: {
        content: decoder.decode(bytes.subarray(0, end)),
        truncated: true,
      },
    };
  } catch {
    return { ok: false, error: "invalid_utf8" };
  }
}

export type ExecutableKind = "PE" | "ELF" | "MACH_O";

function startsWithBytes(
  bytes: Uint8Array,
  prefix: readonly number[],
): boolean {
  if (bytes.length < prefix.length) return false;
  for (let i = 0; i < prefix.length; i += 1) {
    if (bytes[i] !== prefix[i]) return false;
  }
  return true;
}

function hasBinaryControlByte(bytes: Uint8Array, limit: number): boolean {
  const end = Math.min(bytes.length, limit);
  for (let i = 0; i < end; i += 1) {
    const value = bytes[i];
    if (value === undefined) continue;
    if (
      value === 0x00 ||
      (value < 0x20 &&
        value !== 0x09 &&
        value !== 0x0a &&
        value !== 0x0c &&
        value !== 0x0d)
    ) {
      return true;
    }
  }
  return false;
}

function hasPeHeaderSignature(bytes: Uint8Array): boolean {
  if (bytes.length < 64) return false;
  const b0 = bytes[60] ?? 0;
  const b1 = bytes[61] ?? 0;
  const b2 = bytes[62] ?? 0;
  const b3 = bytes[63] ?? 0;
  const offset = (b0 | (b1 << 8) | (b2 << 16) | (b3 << 24)) >>> 0;
  if (offset + 4 > bytes.length) return false;
  return (
    bytes[offset] === 0x50 &&
    bytes[offset + 1] === 0x45 &&
    bytes[offset + 2] === 0x00 &&
    bytes[offset + 3] === 0x00
  );
}

export function detectExecutableKind(bytes: Uint8Array): ExecutableKind | null {
  if (startsWithBytes(bytes, [0x7f, 0x45, 0x4c, 0x46])) {
    return "ELF";
  }
  if (
    startsWithBytes(bytes, [0xfe, 0xed, 0xfa, 0xce]) ||
    startsWithBytes(bytes, [0xce, 0xfa, 0xed, 0xfe]) ||
    startsWithBytes(bytes, [0xfe, 0xed, 0xfa, 0xcf]) ||
    startsWithBytes(bytes, [0xcf, 0xfa, 0xed, 0xfe]) ||
    startsWithBytes(bytes, [0xca, 0xfe, 0xba, 0xbe]) ||
    startsWithBytes(bytes, [0xbe, 0xba, 0xfe, 0xca]) ||
    startsWithBytes(bytes, [0xca, 0xfe, 0xba, 0xbf]) ||
    startsWithBytes(bytes, [0xbf, 0xba, 0xfe, 0xca])
  ) {
    return "MACH_O";
  }
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x4d &&
    bytes[1] === 0x5a &&
    (hasPeHeaderSignature(bytes) || hasBinaryControlByte(bytes, 64))
  ) {
    return "PE";
  }
  return null;
}

const HTML_LEADING_TAG_PATTERN =
  /^(?:<!doctype\s+html\b|<html[\s>/]|<head[\s>/]|<body[\s>/]|<script[\s>/]|<iframe[\s>/]|<style[\s>/]|<meta[\s>/]|<object[\s>/]|<embed[\s>/])/i;
const XHTML_LEADING_TAG_PATTERN =
  /^(?:<!doctype\s+html\b|<(?:\w+:)?html[\s>/])/i;
const SVG_LEADING_TAG_PATTERN = /^(?:<!doctype\s+svg\b|<svg(?:[\s>/]|$))/i;
const SVG_INNER_TAG_PATTERN = /<svg(?:[\s>/]|$)/i;
const MAX_LEADING_MARKUP_COMMENTS = 64;

function stripLeadingMarkupComments(
  input: string,
): { readonly ok: true; readonly remainder: string } | { readonly ok: false } {
  let cursor = input;
  let count = 0;
  while (cursor.startsWith("<!--")) {
    count += 1;
    if (count > MAX_LEADING_MARKUP_COMMENTS) {
      return { ok: false };
    }
    const closeIdx = cursor.indexOf("-->", 4);
    if (closeIdx < 0) {
      return { ok: false };
    }
    cursor = cursor.slice(closeIdx + 3).trimStart();
  }
  return { ok: true, remainder: cursor };
}

function isValidJsonText(input: string): boolean {
  try {
    JSON.parse(input);
    return true;
  } catch {
    return false;
  }
}

const HEIC_BRANDS: ReadonlySet<string> = new Set([
  "heic",
  "heix",
  "heim",
  "heis",
  "hevc",
  "hevx",
  "hevm",
  "hevs",
  "avci",
  "mif1",
  "mif2",
  "msf1",
]);
const AVIF_BRANDS: ReadonlySet<string> = new Set(["avif", "avis"]);
const FILM_BRAND_PATTERN =
  /^(?:iso[0-9a-m]|mp4[0-9v]|avc1|M4V.|dash|MSNV|3g[2p]\w|f4v )$/;
const MAX_BRAND_BYTES = 256;

function asciiAt(bytes: Uint8Array, offset: number, length: number): string {
  return String.fromCharCode(...bytes.subarray(offset, offset + length));
}

function detectBrandedMime(bytes: Uint8Array): string | null {
  if (isFilmWithNoBrand(bytes)) return "video/quicktime";
  if (bytes[0] !== 0 || asciiAt(bytes, 4, 4) !== "ftyp") return null;
  const majorBrand = asciiAt(bytes, 8, 4);
  const listEnd = (bytes[2] ?? 0) * 256 + (bytes[3] ?? 0);
  const otherBrands = asciiAt(
    bytes,
    16,
    Math.max(0, Math.min(listEnd - 16, MAX_BRAND_BYTES)),
  );
  const brands = [majorBrand, ...(otherBrands.match(/.{4}/gs) ?? [])];
  if (majorBrand === "qt  ") return "video/quicktime";
  if (majorBrand === "crx ") return "image/x-canon-cr3";
  if (majorBrand.startsWith("M4A") || majorBrand.startsWith("M4B")) {
    return "audio/mp4";
  }
  if (brands.some((brand) => AVIF_BRANDS.has(brand))) return "image/avif";
  if (brands.some((brand) => HEIC_BRANDS.has(brand))) return "image/heic";
  return brands.some((brand) => FILM_BRAND_PATTERN.test(brand))
    ? "video/mp4"
    : "application/octet-stream";
}

function isMp3Frame(bytes: Uint8Array): boolean {
  const [sync, version, rate] = bytes;
  return (
    sync === 0xff &&
    version !== undefined &&
    rate !== undefined &&
    (version & 0xe6) === 0xe2 &&
    rate >> 4 !== 0xf &&
    ((rate >> 2) & 3) !== 3
  );
}

function detectMediaMime(bytes: Uint8Array): string | null {
  const start = asciiAt(bytes, 0, 4);
  if (start === "RIFF" && asciiAt(bytes, 8, 4) === "WAVE") return "audio/wav";
  if (start === "II*\0" || start === "MM\0*") return "image/tiff";
  if (start.startsWith("BM") && asciiAt(bytes, 6, 4) === "\0\0\0\0") {
    return "image/bmp";
  }
  const isMp3Title = start.startsWith("ID3") && (bytes[3] ?? 0xff) < 0x10;
  if (isMp3Title || isMp3Frame(bytes)) return "audio/mpeg";
  return detectBrandedMime(bytes);
}

const PDF_START_SEARCH_BYTES = 1024;

function hasLatePdfStart(
  bytes: Uint8Array,
  declaredMimeType: string | undefined,
): boolean {
  const head = asciiAt(bytes, 0, PDF_START_SEARCH_BYTES);
  const before = head.slice(0, Math.max(0, head.indexOf("%PDF-")));
  return declaredMimeType === "application/pdf"
    ? head.includes("%PDF-") && !before.includes("<")
    : /^(?:\xef\xbb\xbf)?\s*%PDF-/.test(head);
}

export function detectMimeFromBytes(
  bytes: Uint8Array,
  declaredMimeType?: string,
): string {
  const executableKind = detectExecutableKind(bytes);
  if (executableKind === "ELF") return "application/x-elf";
  if (executableKind === "MACH_O") return "application/x-mach-binary";
  if (executableKind === "PE") {
    return "application/vnd.microsoft.portable-executable";
  }

  if (
    startsWithBytes(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  ) {
    return "image/png";
  }
  if (startsWithBytes(bytes, [0xff, 0xd8, 0xff])) {
    return "image/jpeg";
  }
  if (
    startsWithBytes(bytes, [0x47, 0x49, 0x46, 0x38, 0x37, 0x61]) ||
    startsWithBytes(bytes, [0x47, 0x49, 0x46, 0x38, 0x39, 0x61])
  ) {
    return "image/gif";
  }
  if (
    bytes.length >= 12 &&
    startsWithBytes(bytes, [0x52, 0x49, 0x46, 0x46]) &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return "image/webp";
  }
  if (startsWithBytes(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) {
    return "application/pdf";
  }
  if (
    startsWithBytes(bytes, [0x50, 0x4b, 0x03, 0x04]) ||
    startsWithBytes(bytes, [0x50, 0x4b, 0x05, 0x06]) ||
    startsWithBytes(bytes, [0x50, 0x4b, 0x07, 0x08])
  ) {
    return "application/zip";
  }
  if (startsWithBytes(bytes, [0x1f, 0x8b, 0x08])) {
    return "application/gzip";
  }
  const mediaMime = detectMediaMime(bytes);
  if (mediaMime !== null) return mediaMime;
  if (hasLatePdfStart(bytes, declaredMimeType)) return "application/pdf";

  if (hasBinaryControlByte(bytes, bytes.length)) {
    return "application/octet-stream";
  }

  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return "application/octet-stream";
  }

  const trimmed = text.replace(/^\uFEFF/, "").trimStart();
  const stripped = stripLeadingMarkupComments(trimmed);
  if (!stripped.ok) {
    return "text/html";
  }
  const sample = stripped.remainder.slice(0, 4096);

  if (SVG_LEADING_TAG_PATTERN.test(sample)) {
    return "image/svg+xml";
  }
  if (sample.toLowerCase().startsWith("<?xml")) {
    const xmlDeclEnd = stripped.remainder.indexOf("?>");
    if (xmlDeclEnd >= 0) {
      const afterXml = stripLeadingMarkupComments(
        stripped.remainder.slice(xmlDeclEnd + 2).trimStart(),
      );
      if (!afterXml.ok) {
        return "image/svg+xml";
      }
      const afterXmlSample = afterXml.remainder.slice(0, 4096);
      if (
        SVG_LEADING_TAG_PATTERN.test(afterXmlSample) ||
        SVG_INNER_TAG_PATTERN.test(afterXmlSample)
      ) {
        return "image/svg+xml";
      }
      if (XHTML_LEADING_TAG_PATTERN.test(afterXmlSample)) return "text/html";
    } else if (SVG_INNER_TAG_PATTERN.test(sample)) {
      return "image/svg+xml";
    }
    return "application/xml";
  }
  if (HTML_LEADING_TAG_PATTERN.test(sample)) {
    return "text/html";
  }

  const normalizedDeclared =
    declaredMimeType !== undefined
      ? (() => {
          const parsed = normalizeMimeType(declaredMimeType);
          return parsed.ok ? parsed.value : undefined;
        })()
      : undefined;

  if (normalizedDeclared === "application/json") {
    if (isValidJsonText(trimmed)) {
      return "application/json";
    }
  } else if (
    (normalizedDeclared === undefined ||
      normalizedDeclared === "application/octet-stream") &&
    (trimmed.startsWith("{") || trimmed.startsWith("[")) &&
    isValidJsonText(trimmed)
  ) {
    return "application/json";
  }

  if (
    normalizedDeclared === "text/markdown" ||
    normalizedDeclared === "text/x-markdown"
  ) {
    return "text/markdown";
  }
  if (normalizedDeclared === "text/csv") {
    return "text/csv";
  }

  return "text/plain";
}

const PROGRAM_MIMES: ReadonlySet<string> = new Set([
  "application/x-elf",
  "application/x-mach-binary",
  "application/vnd.microsoft.portable-executable",
]);
const PAGE_MIMES: ReadonlySet<string> = new Set([
  "text/html",
  "application/xhtml+xml",
  "image/svg+xml",
]);
const PICTURES_WITH_A_FIXED_START: ReadonlySet<string> = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/gif",
  "image/webp",
]);
const OTHER_MIMES_WITH_A_FIXED_START: ReadonlySet<string> = new Set([
  "application/pdf",
  "application/zip",
  "application/gzip",
]);
const TEXT_OR_UNKNOWN_PATTERN =
  /^(?:text\/|application\/(?:json|xml|octet-stream)$)/;

export function isDeclaredMimeCompatible(
  declaredMimeType: string,
  detectedMimeType: string,
): boolean {
  const normalizedDeclared = normalizeMimeType(declaredMimeType);
  const normalizedDetected = normalizeMimeType(detectedMimeType);
  if (!normalizedDeclared.ok || !normalizedDetected.ok) {
    return false;
  }
  const declared = normalizedDeclared.value;
  const detected = normalizedDetected.value;

  if (PROGRAM_MIMES.has(detected)) return false;
  if (declared === "application/octet-stream" || declared === detected) {
    return true;
  }
  if (PAGE_MIMES.has(detected)) return PAGE_MIMES.has(declared);
  if (PICTURES_WITH_A_FIXED_START.has(declared)) {
    return detected.startsWith("image/");
  }
  if (OTHER_MIMES_WITH_A_FIXED_START.has(declared)) return false;
  if (declared.startsWith("text/") || declared === "application/json") {
    return TEXT_OR_UNKNOWN_PATTERN.test(detected);
  }
  return true;
}

export interface MalwareScanInput {
  readonly bytes: Uint8Array;
  readonly filename: string;
  readonly declaredMimeType: string;
  readonly detectedMimeType: string;
}

export type MalwareScanOutcome =
  | {
      readonly kind: "clean";
      readonly engine: string;
      readonly verdict: string;
    }
  | {
      readonly kind: "quarantined";
      readonly engine: string;
      readonly verdict: string;
    }
  | {
      readonly kind: "retry";
      readonly engine: string;
      readonly verdict: string;
    }
  | {
      readonly kind: "scan_failed";
      readonly engine: string;
      readonly verdict: string;
    };

export interface LocalMalwareScanner {
  readonly engine: string;
  scan(input: MalwareScanInput): MalwareScanOutcome;
}

const WRONG_TYPE_VERDICT = "MIME_SPOOFING_DETECTED";
const PROGRAM_VERDICT = "MALWARE_EXECUTABLE";

const EICAR_BYTES = Buffer.from(EICAR_STANDARD_TEST_STRING, "ascii");

function containsBytes(haystack: Uint8Array, needle: Uint8Array): boolean {
  return Buffer.from(
    haystack.buffer,
    haystack.byteOffset,
    haystack.byteLength,
  ).includes(needle);
}

export function scanBytesWithLocalScanner(
  input: MalwareScanInput,
): MalwareScanOutcome {
  if (containsBytes(input.bytes, EICAR_BYTES)) {
    return {
      kind: "quarantined",
      engine: LOCAL_MALWARE_SCANNER_ENGINE,
      verdict: "MALWARE_EICAR_TEST_SIGNATURE",
    };
  }

  const executableKind = detectExecutableKind(input.bytes);
  if (executableKind !== null) {
    let code: string;
    switch (executableKind) {
      case "PE":
        code = `${PROGRAM_VERDICT}_PE`;
        break;
      case "ELF":
        code = `${PROGRAM_VERDICT}_ELF`;
        break;
      case "MACH_O":
        code = `${PROGRAM_VERDICT}_MACHO`;
        break;
      default: {
        const unhandled: never = executableKind;
        return unhandled;
      }
    }
    return {
      kind: "quarantined",
      engine: LOCAL_MALWARE_SCANNER_ENGINE,
      verdict: code,
    };
  }

  const reDetectedMime = detectMimeFromBytes(
    input.bytes,
    input.declaredMimeType,
  );
  if (!isDeclaredMimeCompatible(input.declaredMimeType, reDetectedMime)) {
    return {
      kind: "quarantined",
      engine: LOCAL_MALWARE_SCANNER_ENGINE,
      verdict: `${WRONG_TYPE_VERDICT}:${input.declaredMimeType}!=${reDetectedMime}`,
    };
  }

  return {
    kind: "clean",
    engine: LOCAL_MALWARE_SCANNER_ENGINE,
    verdict: "clean",
  };
}

export function createLocalMalwareScanner(): LocalMalwareScanner {
  return Object.freeze({
    engine: LOCAL_MALWARE_SCANNER_ENGINE,
    scan: scanBytesWithLocalScanner,
  });
}

export function sharedFileState(input: {
  readonly scanStatus: ArtefactScanStatus;
  readonly scanVerdict: string | null;
  readonly revoked: boolean;
}): SharedFileState {
  if (input.revoked) return "revoked";
  switch (input.scanStatus) {
    case "pending":
    case "scanning":
      return "checking";
    case "clean":
      return "ready";
    case "scan_failed":
      return "check_failed";
    case "quarantined":
      if (input.scanVerdict?.startsWith(WRONG_TYPE_VERDICT) === true) {
        return "wrong_type";
      }
      return input.scanVerdict?.startsWith(PROGRAM_VERDICT) === true
        ? "program"
        : "virus";
    default: {
      const unhandled: never = input.scanStatus;
      return unhandled;
    }
  }
}

export class ArtefactUnavailable extends Data.TaggedError(
  "ArtefactUnavailable",
)<{
  readonly reason: string;
}> {}

export class ArtefactNotAPicture extends Data.TaggedError(
  "ArtefactNotAPicture",
)<{
  readonly reason: string;
}> {}

export class ArtefactNotReady extends Data.TaggedError("ArtefactNotReady")<{
  readonly reason: string;
  readonly scanStatus?: ArtefactScanStatus | undefined;
}> {}

export class ArtefactQuarantined extends Data.TaggedError(
  "ArtefactQuarantined",
)<{
  readonly reason: string;
}> {}

export class ArtefactScanFailed extends Data.TaggedError("ArtefactScanFailed")<{
  readonly reason: string;
}> {}

export class ArtefactRevoked extends Data.TaggedError("ArtefactRevoked")<{
  readonly reason: string;
}> {}

export class PayloadTooLarge extends Data.TaggedError("PayloadTooLarge")<{
  readonly reason: string;
  readonly maxBytes: number;
}> {}

export type ArtefactOperationFailure =
  | QuotaExceeded
  | InvalidInput
  | Unauthenticated
  | Forbidden
  | ConversationUnavailable
  | MessageUnavailable
  | RequestUnavailable
  | ArtefactUnavailable
  | ArtefactNotReady
  | ArtefactQuarantined
  | ArtefactScanFailed
  | ArtefactRevoked
  | PayloadTooLarge
  | IdempotencyConflict
  | Conflict
  | OutputEncodingFailure
  | StorageUnavailable;

const NON_BLANK_PATTERN = /^\s*\S[\s\S]*$/;

const PositiveIntSchema = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(1),
  Schema.isLessThanOrEqualTo(MAX_INT4),
);

const NonNegativeIntSchema = Schema.Int.check(
  Schema.isGreaterThanOrEqualTo(0),
  Schema.isLessThanOrEqualTo(MAX_INT4),
);

const ArtefactIdempotencyKeySchema = Schema.String.check(
  Schema.isMinCodePoints(1),
  Schema.isMaxCodePoints(256),
  Schema.isPattern(NON_BLANK_PATTERN, {
    toJsonSchema: () => ({ pattern: "^\\s*\\S[\\s\\S]*$" }),
  }),
);

const ArtefactTitleSchema = Schema.String.check(
  Schema.isMinCodePoints(1),
  Schema.isMaxCodePoints(MAX_ARTEFACT_TITLE_CODE_POINTS),
  Schema.isPattern(NON_BLANK_PATTERN, {
    toJsonSchema: () => ({ pattern: "^\\s*\\S[\\s\\S]*$" }),
  }),
);

const ArtefactDescriptionSchema = Schema.String.check(
  Schema.isMinCodePoints(1),
  Schema.isMaxCodePoints(MAX_ARTEFACT_DESCRIPTION_CODE_POINTS),
  Schema.isPattern(NON_BLANK_PATTERN, {
    toJsonSchema: () => ({ pattern: "^\\s*\\S[\\s\\S]*$" }),
  }),
);

const ArtefactFilenameSchema = Schema.String.check(
  Schema.isMinCodePoints(1),
  Schema.isMaxCodePoints(MAX_ARTEFACT_FILENAME_CODE_POINTS),
  Schema.isPattern(NON_BLANK_PATTERN, {
    toJsonSchema: () => ({ pattern: "^\\s*\\S[\\s\\S]*$" }),
  }),
);

const ArtefactMimeSchema = Schema.String.check(
  Schema.isMinLength(1),
  Schema.isMaxLength(MAX_ARTEFACT_MIME_LENGTH),
  Schema.isPattern(NON_BLANK_PATTERN, {
    toJsonSchema: () => ({ pattern: "^\\s*\\S[\\s\\S]*$" }),
  }),
);

const Sha256HexSchema = Schema.String.check(
  Schema.isPattern(SHA256_HEX_PATTERN, {
    toJsonSchema: () => ({ pattern: "^[0-9a-fA-F]{64}$" }),
  }),
);

const ArtefactRevokeReasonSchema = Schema.String.check(
  Schema.isMinCodePoints(1),
  Schema.isMaxCodePoints(MAX_ARTEFACT_REVOKE_REASON_CODE_POINTS),
  Schema.isPattern(NON_BLANK_PATTERN, {
    toJsonSchema: () => ({ pattern: "^\\s*\\S[\\s\\S]*$" }),
  }),
);

export const ArtefactVersionWireSchema = Schema.Struct({
  id: UuidStringSchema,
  artefactId: UuidStringSchema,
  versionNumber: PositiveIntSchema,
  uploadedByParticipantId: UuidStringSchema,
  filename: Schema.String,
  declaredMimeType: Schema.String,
  detectedMimeType: Schema.String,
  sizeBytes: Schema.Int.check(
    Schema.isGreaterThanOrEqualTo(1),
    Schema.isLessThanOrEqualTo(MAX_ARTEFACT_STORAGE_BYTES),
  ),
  sha256: Sha256HexSchema,
  scanStatus: ArtefactScanStatusSchema,
  scanVerdict: Schema.NullOr(Schema.String),
  scanEngine: Schema.NullOr(Schema.String),
  scannedAt: Schema.NullOr(IsoUtcTimestampSchema),
  revokedAt: Schema.NullOr(IsoUtcTimestampSchema),
  revokedByParticipantId: Schema.NullOr(UuidStringSchema),
  revokeReason: Schema.NullOr(Schema.String),
  createdAt: IsoUtcTimestampSchema,
  updatedAt: IsoUtcTimestampSchema,
});

const UploadAddressOwnerWireSchema = Schema.Struct({
  name: Schema.String,
  kind: Schema.NullOr(Schema.Literals(["person", "ai", "guest"])),
});

export const ArtefactSummaryWireSchema = Schema.Struct({
  id: UuidStringSchema,
  conversationId: UuidStringSchema,
  requestId: Schema.NullOr(UuidStringSchema),
  sourceMessageId: Schema.NullOr(UuidStringSchema),
  createdByParticipantId: UuidStringSchema,
  title: Schema.String,
  description: Schema.NullOr(Schema.String),
  latestVersionNumber: NonNegativeIntSchema,
  revokedAt: Schema.NullOr(IsoUtcTimestampSchema),
  revokedByParticipantId: Schema.NullOr(UuidStringSchema),
  revokeReason: Schema.NullOr(Schema.String),
  isRestricted: Schema.Boolean,
  createdAt: IsoUtcTimestampSchema,
  updatedAt: IsoUtcTimestampSchema,
  uploadAddressOwner: Schema.optionalKey(UploadAddressOwnerWireSchema),
});

export const ArtefactListItemWireSchema = Schema.Struct({
  id: UuidStringSchema,
  conversationId: UuidStringSchema,
  requestId: Schema.NullOr(UuidStringSchema),
  sourceMessageId: Schema.NullOr(UuidStringSchema),
  createdByParticipantId: UuidStringSchema,
  title: Schema.String,
  description: Schema.NullOr(Schema.String),
  latestVersionNumber: NonNegativeIntSchema,
  revokedAt: Schema.NullOr(IsoUtcTimestampSchema),
  revokedByParticipantId: Schema.NullOr(UuidStringSchema),
  revokeReason: Schema.NullOr(Schema.String),
  isRestricted: Schema.Boolean,
  createdAt: IsoUtcTimestampSchema,
  updatedAt: IsoUtcTimestampSchema,
  latestVersion: Schema.NullOr(ArtefactVersionWireSchema),
  isInUse: Schema.optionalKey(Schema.Boolean),
  uploadAddressOwner: Schema.optionalKey(UploadAddressOwnerWireSchema),
});

export const PublishArtefactInputSchema = Schema.Struct({
  conversationId: UuidStringSchema,
  artefactId: Schema.optionalKey(UuidStringSchema),
  requestId: Schema.optionalKey(UuidStringSchema),
  sourceMessageId: Schema.optionalKey(UuidStringSchema),
  title: Schema.optionalKey(ArtefactTitleSchema),
  description: Schema.optionalKey(ArtefactDescriptionSchema),
  filename: ArtefactFilenameSchema,
  mimeType: Schema.optionalKey(ArtefactMimeSchema),
  encoding: ArtefactContentEncodingSchema,
  content: Schema.String.check(Schema.isMinLength(1)),
  expectedSha256: Schema.optionalKey(Sha256HexSchema),
  idempotencyKey: ArtefactIdempotencyKeySchema,
});

export const PublishArtefactResponseSchema = Schema.Struct({
  artefact: ArtefactSummaryWireSchema,
  version: ArtefactVersionWireSchema,
  replayed: Schema.Boolean,
});

export const ListArtefactsInputSchema = Schema.Struct({
  conversationId: Schema.optionalKey(UuidStringSchema),
  requestId: Schema.optionalKey(UuidStringSchema),
  includeRevoked: Schema.optionalKey(Schema.Boolean),
  cursor: Schema.optionalKey(
    Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(512)),
  ),
  limit: Schema.optionalKey(
    Schema.Int.check(
      Schema.isGreaterThanOrEqualTo(1),
      Schema.isLessThanOrEqualTo(MAX_ARTEFACT_LIST_LIMIT),
    ),
  ),
});

export const ListArtefactsResponseSchema = Schema.Struct({
  artefacts: Schema.Array(ArtefactListItemWireSchema),
  hasMore: Schema.Boolean,
  nextCursor: Schema.NullOr(Schema.String),
});

export const GetArtefactInputSchema = Schema.Struct({
  artefactId: UuidStringSchema,
  versionNumber: Schema.optionalKey(PositiveIntSchema),
  includeContent: Schema.optionalKey(Schema.Boolean),
});

export const GetArtefactResponseSchema = Schema.Struct({
  artefact: ArtefactSummaryWireSchema,
  versions: Schema.Array(ArtefactVersionWireSchema),
  picture: ArtefactRefBlockSchema.fields.picture,
  content: Schema.NullOr(Schema.String),
  contentEncoding: Schema.NullOr(Schema.Literal("utf8")),
  contentTruncated: Schema.Boolean,
  contentVersionNumber: Schema.NullOr(PositiveIntSchema),
  previewUnavailableReason: Schema.NullOr(
    ArtefactPreviewUnavailableReasonSchema,
  ),
});

export const RevokeArtefactInputSchema = Schema.Struct({
  artefactId: UuidStringSchema,
  versionNumber: Schema.optionalKey(PositiveIntSchema),
  reason: Schema.optionalKey(ArtefactRevokeReasonSchema),
});

export const RevokeArtefactResponseSchema = Schema.Struct({
  artefactId: UuidStringSchema,
  versionId: Schema.NullOr(UuidStringSchema),
  versionNumber: Schema.NullOr(PositiveIntSchema),
  revokedAt: IsoUtcTimestampSchema,
  replayed: Schema.Boolean,
});

export const AdminRevokeArtefactInputSchema = Schema.Struct({
  artefactId: UuidStringSchema,
  versionNumber: Schema.optionalKey(PositiveIntSchema),
  reason: Schema.optionalKey(ArtefactRevokeReasonSchema),
});

export const AdminRevokeArtefactResponseSchema = RevokeArtefactResponseSchema;

export const CreateUploadAddressInputSchema = Schema.Struct({
  conversationId: UuidStringSchema,
  filename: ArtefactFilenameSchema,
  title: Schema.optionalKey(ArtefactTitleSchema),
});

export const CreateUploadAddressResponseSchema = Schema.Struct({
  artefactId: UuidStringSchema,
  title: Schema.String,
  expiresAt: IsoUtcTimestampSchema,
  maxBytes: PositiveIntSchema,
  command: Schema.String,
  link: Schema.String,
  nextSteps: Schema.String,
});

export const StartUploadInputSchema = Schema.Struct({
  conversationId: UuidStringSchema,
  idempotencyKey: ArtefactIdempotencyKeySchema,
  title: ArtefactTitleSchema,
  description: Schema.optionalKey(ArtefactDescriptionSchema),
  filename: ArtefactFilenameSchema,
  mimeType: Schema.optionalKey(ArtefactMimeSchema),
  sizeBytes: Schema.Int.check(
    Schema.isGreaterThanOrEqualTo(1),
    Schema.isLessThanOrEqualTo(MAX_ARTEFACT_UPLOAD_BYTES),
  ),
});

export const StartUploadResponseSchema = Schema.Union([
  Schema.Struct({
    state: Schema.Literal("open"),
    secret: Schema.String,
    uploadUrl: Schema.String,
    expiresAt: IsoUtcTimestampSchema,
  }),
  Schema.Struct({
    state: Schema.Literal("stored"),
    artefactId: UuidStringSchema,
    versionId: UuidStringSchema,
    filename: Schema.String,
    sizeBytes: PositiveIntSchema,
    scanStatus: ArtefactScanStatusSchema,
  }),
]);

export const CloseUploadInputSchema = Schema.Struct({
  conversationId: UuidStringSchema,
  idempotencyKey: ArtefactIdempotencyKeySchema,
});

export const CloseUploadResponseSchema = Schema.Struct({
  storedArtefactId: Schema.NullOr(UuidStringSchema),
  isMember: Schema.Boolean,
});

export type StartUploadInput = Schema.Schema.Type<
  typeof StartUploadInputSchema
>;
export type StartUploadResponse = Schema.Schema.Type<
  typeof StartUploadResponseSchema
>;
export type CloseUploadInput = Schema.Schema.Type<
  typeof CloseUploadInputSchema
>;
export type CloseUploadResponse = Schema.Schema.Type<
  typeof CloseUploadResponseSchema
>;

export type CreateUploadAddressInput = Schema.Schema.Type<
  typeof CreateUploadAddressInputSchema
>;
export type CreateUploadAddressResponse = Schema.Schema.Type<
  typeof CreateUploadAddressResponseSchema
>;

export type ArtefactVersionWire = Schema.Schema.Type<
  typeof ArtefactVersionWireSchema
>;
export type ArtefactSummaryWire = Schema.Schema.Type<
  typeof ArtefactSummaryWireSchema
>;
export type ArtefactListItemWire = Schema.Schema.Type<
  typeof ArtefactListItemWireSchema
>;
export type PublishArtefactInput = Schema.Schema.Type<
  typeof PublishArtefactInputSchema
>;
export type PublishArtefactResponse = Schema.Schema.Type<
  typeof PublishArtefactResponseSchema
>;
export type ListArtefactsInput = Schema.Schema.Type<
  typeof ListArtefactsInputSchema
>;
export type ListArtefactsResponse = Schema.Schema.Type<
  typeof ListArtefactsResponseSchema
>;
export type GetArtefactInput = Schema.Schema.Type<
  typeof GetArtefactInputSchema
>;
export type GetArtefactResponse = Schema.Schema.Type<
  typeof GetArtefactResponseSchema
>;
export type RevokeArtefactInput = Schema.Schema.Type<
  typeof RevokeArtefactInputSchema
>;
export type RevokeArtefactResponse = Schema.Schema.Type<
  typeof RevokeArtefactResponseSchema
>;
export type AdminRevokeArtefactInput = Schema.Schema.Type<
  typeof AdminRevokeArtefactInputSchema
>;
export type AdminRevokeArtefactResponse = Schema.Schema.Type<
  typeof AdminRevokeArtefactResponseSchema
>;

export interface ArtefactListCursor {
  readonly createdAt: string;
  readonly id: ArtefactId;
}

const BASE64URL_CURSOR_PATTERN = /^[A-Za-z0-9_-]{1,512}$/;
const ISO_UTC_TIMESTAMP_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,9})?Z$/;

function isValidIsoUtcTimestamp(value: string): boolean {
  const match = ISO_UTC_TIMESTAMP_PATTERN.exec(value);
  if (match === null) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  if (hour > 23 || minute > 59 || second > 59) {
    return false;
  }
  const date = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  date.setUTCFullYear(year);
  return (
    !Number.isNaN(date.getTime()) &&
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day &&
    date.getUTCHours() === hour &&
    date.getUTCMinutes() === minute &&
    date.getUTCSeconds() === second
  );
}

function isPlainObject(
  value: unknown,
): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function encodeArtefactListCursor(cursor: ArtefactListCursor): string {
  return Buffer.from(
    JSON.stringify({
      createdAt: cursor.createdAt,
      id: cursor.id,
    }),
    "utf8",
  ).toString("base64url");
}

export function decodeArtefactListCursor(
  raw: string,
): Result<ArtefactListCursor, string> {
  if (!BASE64URL_CURSOR_PATTERN.test(raw)) {
    return { ok: false, error: "invalid artefact list cursor" };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
  } catch {
    return { ok: false, error: "invalid artefact list cursor" };
  }
  if (!isPlainObject(parsed) || Object.keys(parsed).length !== 2) {
    return { ok: false, error: "invalid artefact list cursor" };
  }
  const rawCreatedAt = parsed.createdAt;
  const rawId = parsed.id;
  if (
    typeof rawCreatedAt !== "string" ||
    !isValidIsoUtcTimestamp(rawCreatedAt) ||
    typeof rawId !== "string"
  ) {
    return { ok: false, error: "invalid artefact list cursor" };
  }
  const id = parseArtefactId(rawId);
  if (!id.ok) {
    return { ok: false, error: "invalid artefact list cursor" };
  }
  return { ok: true, value: { createdAt: rawCreatedAt, id: id.value } };
}

export interface UploadArtefactMetadataInput {
  readonly conversationId: string;
  readonly artefactId?: string | undefined;
  readonly requestId?: string | undefined;
  readonly sourceMessageId?: string | undefined;
  readonly title?: string | undefined;
  readonly description?: string | undefined;
  readonly filename: string;
  readonly mimeType?: string | undefined;
  readonly expectedSha256?: string | undefined;
  readonly idempotencyKey: string;
}

export interface PublishArtefactCommand {
  readonly _tag: "PublishArtefactCommand";
  readonly conversationId: ConversationId;
  readonly artefactId: ArtefactId | null;
  readonly isNewArtefact: boolean;
  readonly requestId: RequestId | null;
  readonly sourceMessageId: MessageId | null;
  readonly title: string | null;
  readonly description: string | null;
  readonly filename: string;
  readonly declaredMimeType: string;
  readonly detectedMimeType: string;
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly bytes: Uint8Array;
  readonly picture: PictureShape | null;
  readonly idempotencyKey: IdempotencyKey;
  readonly uploadAddress: UploadAddressPlace | null;
}

export type UploadPurpose = "link" | "app";

export interface UploadAddressPlace {
  readonly purpose: UploadPurpose;
  readonly addressId: UploadAddressId;
  readonly artefactId: ArtefactId;
}

export interface CreateUploadAddressCommand {
  readonly conversationId: ConversationId;
  readonly title: string;
  readonly filename: string;
  readonly declaredMimeType: string;
}

export interface CloseUploadCommand {
  readonly conversationId: ConversationId;
  readonly requestKey: IdempotencyKey;
}

export interface StartUploadCommand extends CloseUploadCommand {
  readonly title: string;
  readonly description: string | null;
  readonly filename: string;
  readonly declaredMimeType: string;
  readonly sizeBytes: number;
}

export type StartedUploadSnapshot =
  | { readonly _tag: "Started"; readonly expiresAt: Date }
  | { readonly _tag: "Stored"; readonly version: ArtefactVersionSnapshot };

export interface ClosedUploadSnapshot {
  readonly storedArtefactId: ArtefactId | null;
  readonly isMember: boolean;
}

export interface CreatedUploadAddressSnapshot {
  readonly addressId: UploadAddressId;
  readonly artefactId: ArtefactId;
  readonly expiresAt: Date;
  readonly certainUntil: Date;
}

export interface ListArtefactsQuery {
  readonly _tag: "ListArtefactsQuery";
  readonly conversationId: ConversationId | undefined;
  readonly requestId: RequestId | undefined;
  readonly includeRevoked: boolean;
  readonly cursor: ArtefactListCursor | undefined;
  readonly limit: number;
}

export interface GetArtefactQuery {
  readonly _tag: "GetArtefactQuery";
  readonly artefactId: ArtefactId;
  readonly versionNumber: number | null;
  readonly includeContent: boolean;
}

export interface RevokeArtefactCommand {
  readonly _tag: "RevokeArtefactCommand";
  readonly artefactId: ArtefactId;
  readonly versionNumber: number | null;
  readonly reason: string | null;
}

export interface AdminRevokeArtefactCommand {
  readonly _tag: "AdminRevokeArtefactCommand";
  readonly artefactId: ArtefactId;
  readonly versionNumber: number | null;
  readonly reason: string | null;
}

export interface ArtefactVersionSnapshot {
  readonly picture?: PictureShape;
  readonly id: ArtefactVersionId;
  readonly artefactId: ArtefactId;
  readonly versionNumber: number;
  readonly uploadedByParticipantId: ParticipantId;
  readonly filename: string;
  readonly declaredMimeType: string;
  readonly detectedMimeType: string;
  readonly sizeBytes: number;
  readonly sha256: string;
  readonly scanStatus: ArtefactScanStatus;
  readonly scanVerdict: string | null;
  readonly scanEngine: string | null;
  readonly scannedAt: Date | null;
  readonly revokedAt: Date | null;
  readonly revokedByParticipantId: ParticipantId | null;
  readonly revokeReason: string | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface ArtefactSummarySnapshot {
  readonly id: ArtefactId;
  readonly conversationId: ConversationId;
  readonly requestId: RequestId | null;
  readonly sourceMessageId: MessageId | null;
  readonly createdByParticipantId: ParticipantId;
  readonly title: string;
  readonly description: string | null;
  readonly latestVersionNumber: number;
  readonly revokedAt: Date | null;
  readonly revokedByParticipantId: ParticipantId | null;
  readonly revokeReason: string | null;
  readonly isRestricted: boolean;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly uploadAddressOwner?: UploadAddressOwner;
}

export interface ArtefactListItemSnapshot extends ArtefactSummarySnapshot {
  readonly latestVersion: ArtefactVersionSnapshot | null;
  readonly isInUse?: boolean;
}

export interface PublishedArtefactSnapshot {
  readonly artefact: ArtefactSummarySnapshot;
  readonly version: ArtefactVersionSnapshot;
  readonly replayed: boolean;
}

export interface ListArtefactsSnapshot {
  readonly artefacts: readonly ArtefactListItemSnapshot[];
  readonly hasMore: boolean;
  readonly nextCursor: ArtefactListCursor | null;
}

export interface GetArtefactSnapshot {
  readonly picture?: PictureShape;
  readonly artefact: ArtefactSummarySnapshot;
  readonly versions: readonly ArtefactVersionSnapshot[];
  readonly content: string | null;
  readonly contentEncoding: "utf8" | null;
  readonly contentTruncated: boolean;
  readonly contentVersionNumber: number | null;
  readonly previewUnavailableReason: ArtefactPreviewUnavailableReason | null;
}

export interface RevokedArtefactSnapshot {
  readonly artefactId: ArtefactId;
  readonly versionId: ArtefactVersionId | null;
  readonly versionNumber: number | null;
  readonly revokedAt: Date;
  readonly replayed: boolean;
}

export interface ArtefactDueWorkItem {
  readonly workKind: "scan" | "purge";
  readonly workspaceId: WorkspaceId;
  readonly artefactVersionId: ArtefactVersionId;
  readonly dueAt: Date;
  readonly dueAtCursor: string;
}

export interface ScanArtefactVersionInput {
  readonly workspaceId: WorkspaceId;
  readonly artefactVersionId: ArtefactVersionId;
}

export type ArtefactScanDecision =
  | {
      readonly kind: "noop";
      readonly outcome:
        "already_terminal" | "not_due" | "busy" | "not_found" | "exhausted";
    }
  | {
      readonly kind: "commit";
      readonly workspaceId: WorkspaceId;
      readonly artefactVersionId: ArtefactVersionId;
      readonly leaseToken: string;
      readonly storageBucket: string;
      readonly storageObjectKey: string;
      readonly resultStatus: ArtefactScanResultStatus;
      readonly scanEngine: string;
      readonly scanVerdict: string;
      readonly retryDelaySeconds: number;
    };

export interface ScanArtefactVersionResult {
  readonly outcome:
    | "committed"
    | "requeued"
    | "stale_lease"
    | "exhausted"
    | "already_terminal"
    | "not_due"
    | "busy"
    | "not_found";
  readonly scanStatus: ArtefactScanStatus | null;
  readonly purgedQuarantinedBlob: boolean;
}

export interface ArtefactSweepResult {
  readonly scanned: number;
  readonly clean: number;
  readonly quarantined: number;
  readonly scanFailed: number;
  readonly requeued: number;
  readonly purged: number;
  readonly busy: number;
  readonly skipped: number;
  readonly stoppedBy: "drained" | "deadline";
}

function failInvalid(reason: string): Effect.Effect<never, InvalidInput> {
  return Effect.fail(new InvalidInput({ reason, issues: [reason] }));
}

const KEY_NOT_STORED = "the key has a character that Nech cannot store";
const TEXT_NOT_STORED =
  "the title or the description has a character that Nech cannot store";

const canBeStored = (...texts: readonly (string | undefined)[]): boolean =>
  texts.every((text) => text?.includes("\0") !== true);

export function buildPublishArtefactCommand(
  metadata: UploadArtefactMetadataInput,
  bytes: Uint8Array,
  maxBytes: number,
): Effect.Effect<PublishArtefactCommand, InvalidInput | PayloadTooLarge> {
  const conversationId = parseConversationId(metadata.conversationId);
  if (!conversationId.ok) {
    return failInvalid("invalid conversationId");
  }
  const idempotencyKey = parseIdempotencyKey(metadata.idempotencyKey);
  if (!idempotencyKey.ok) {
    return failInvalid(idempotencyKey.error);
  }
  if (!canBeStored(idempotencyKey.value)) return failInvalid(KEY_NOT_STORED);
  if (!canBeStored(metadata.title, metadata.description))
    return failInvalid(TEXT_NOT_STORED);
  const filename = validateArtefactFilename(metadata.filename);
  if (!filename.ok) {
    return failInvalid(filename.error);
  }

  let declaredMimeType = "application/octet-stream";
  if (metadata.mimeType !== undefined) {
    const parsedMime = normalizeMimeType(metadata.mimeType);
    if (!parsedMime.ok) {
      return failInvalid(parsedMime.error);
    }
    declaredMimeType = parsedMime.value;
  }

  let artefactId: ArtefactId | null = null;
  let isNewArtefact = true;
  let requestId: RequestId | null = null;
  let sourceMessageId: MessageId | null = null;
  let title: string | null = null;
  let description: string | null = null;

  if (metadata.artefactId !== undefined) {
    const parsedArt = parseArtefactId(metadata.artefactId);
    if (!parsedArt.ok) {
      return failInvalid("invalid artefactId");
    }
    artefactId = parsedArt.value;
    isNewArtefact = false;
    if (
      metadata.title !== undefined ||
      metadata.description !== undefined ||
      metadata.requestId !== undefined ||
      metadata.sourceMessageId !== undefined
    ) {
      return failInvalid(
        "title, description, requestId, and sourceMessageId cannot be set when appending a version",
      );
    }
  } else {
    if (metadata.title === undefined) {
      return failInvalid("title is required when creating a new artefact");
    }
    const trimmedTitle = metadata.title.trim();
    const titleLen = Array.from(trimmedTitle).length;
    if (titleLen < 1 || titleLen > MAX_ARTEFACT_TITLE_CODE_POINTS) {
      return failInvalid(
        `title must be between 1 and ${MAX_ARTEFACT_TITLE_CODE_POINTS} characters`,
      );
    }
    title = trimmedTitle;

    if (metadata.description !== undefined) {
      const trimmedDesc = metadata.description.trim();
      const descLen = Array.from(trimmedDesc).length;
      if (descLen < 1 || descLen > MAX_ARTEFACT_DESCRIPTION_CODE_POINTS) {
        return failInvalid(
          `description must be between 1 and ${MAX_ARTEFACT_DESCRIPTION_CODE_POINTS} characters`,
        );
      }
      description = trimmedDesc;
    }

    if (metadata.requestId !== undefined) {
      const parsedReq = parseRequestId(metadata.requestId);
      if (!parsedReq.ok) return failInvalid("invalid requestId");
      requestId = parsedReq.value;
    }

    if (metadata.sourceMessageId !== undefined) {
      const parsedMsg = parseMessageId(metadata.sourceMessageId);
      if (!parsedMsg.ok) return failInvalid("invalid sourceMessageId");
      sourceMessageId = parsedMsg.value;
    }
  }

  if (bytes.length < 1) {
    return failInvalid("artefact content must not be empty");
  }
  if (bytes.length > maxBytes) {
    return Effect.fail(
      new PayloadTooLarge({
        reason: `artefact content exceeds ${maxBytes} byte limit`,
        maxBytes,
      }),
    );
  }

  if (metadata.expectedSha256 !== undefined) {
    const parsedExpected = validateExpectedSha256(metadata.expectedSha256);
    if (!parsedExpected.ok) {
      return failInvalid(parsedExpected.error);
    }
    if (parsedExpected.value !== computeSha256Hex(bytes)) {
      return failInvalid("expectedSha256 does not match uploaded content");
    }
  }

  const detectedMimeType = detectMimeFromBytes(bytes, declaredMimeType);
  const problem = photoLocationProblem(photoLocation(bytes));
  if (problem !== null) return failInvalid(problem);
  const shared = removePrivateFileData(bytes, detectedMimeType);
  if (shared.kind === "unreadable") {
    return failInvalid(
      "Nech cannot remove the private data from this file, because it cannot read the structure. Save the file again and upload it",
    );
  }

  return Effect.succeed({
    _tag: "PublishArtefactCommand",
    conversationId: conversationId.value,
    artefactId,
    isNewArtefact,
    requestId,
    sourceMessageId,
    title,
    description,
    filename: filename.value,
    declaredMimeType,
    detectedMimeType,
    sizeBytes: shared.bytes.length,
    sha256: computeSha256Hex(shared.bytes),
    bytes: shared.bytes,
    picture: readPictureShape(shared.bytes, detectedMimeType),
    idempotencyKey: idempotencyKey.value,
    uploadAddress: null,
  });
}

const DECLARED_TYPE_BY_ENDING: ReadonlyMap<string, string> = new Map([
  ["csv", "text/csv"],
  ["json", "application/json"],
  ["markdown", "text/markdown"],
  ["md", "text/markdown"],
]);

export function declaredTypeOfFilename(filename: string): string {
  const ending = filename.slice(filename.lastIndexOf(".") + 1).toLowerCase();
  return DECLARED_TYPE_BY_ENDING.get(ending) ?? "application/octet-stream";
}

export function parseCreateUploadAddressCommand(
  input: CreateUploadAddressInput,
): Effect.Effect<CreateUploadAddressCommand, InvalidInput> {
  const conversationId = parseConversationId(input.conversationId);
  if (!conversationId.ok) return failInvalid("invalid conversationId");
  const filename = validateArtefactFilename(input.filename);
  if (!filename.ok) return failInvalid(filename.error);
  if (!canBeStored(input.title)) return failInvalid(TEXT_NOT_STORED);
  return Effect.succeed({
    conversationId: conversationId.value,
    title:
      input.title?.trim() ??
      Array.from(filename.value)
        .slice(0, MAX_ARTEFACT_TITLE_CODE_POINTS)
        .join(""),
    filename: filename.value,
    declaredMimeType: declaredTypeOfFilename(filename.value),
  });
}

export function parseCloseUploadCommand(
  input: CloseUploadInput,
): Effect.Effect<CloseUploadCommand, InvalidInput> {
  const conversationId = parseConversationId(input.conversationId);
  if (!conversationId.ok) return failInvalid("invalid conversationId");
  const requestKey = parseIdempotencyKey(input.idempotencyKey);
  if (!requestKey.ok) return failInvalid(requestKey.error);
  if (!canBeStored(requestKey.value)) return failInvalid(KEY_NOT_STORED);
  return Effect.succeed({
    conversationId: conversationId.value,
    requestKey: requestKey.value,
  });
}

export function parseStartUploadCommand(
  input: StartUploadInput,
): Effect.Effect<StartUploadCommand, InvalidInput> {
  const filename = validateArtefactFilename(input.filename);
  if (!filename.ok) return failInvalid(filename.error);
  if (!canBeStored(input.title, input.description))
    return failInvalid(TEXT_NOT_STORED);
  const declaredMimeType = normalizeMimeType(
    input.mimeType ?? declaredTypeOfFilename(filename.value),
  );
  if (!declaredMimeType.ok) return failInvalid(declaredMimeType.error);
  return parseCloseUploadCommand(input).pipe(
    Effect.map((command) => ({
      ...command,
      title: input.title.trim(),
      description: input.description?.trim() ?? null,
      filename: filename.value,
      declaredMimeType: declaredMimeType.value,
      sizeBytes: input.sizeBytes,
    })),
  );
}

export function parsePublishArtefactCommand(
  input: PublishArtefactInput,
): Effect.Effect<PublishArtefactCommand, InvalidInput | PayloadTooLarge> {
  const decoded =
    input.encoding === "base64"
      ? decodeStrictBase64(input.content, MAX_ARTEFACT_JSON_PUBLISH_BYTES)
      : decodeUtf8ArtefactContent(
          input.content,
          MAX_ARTEFACT_JSON_PUBLISH_BYTES,
        );
  if (!decoded.ok) {
    switch (decoded.error.kind) {
      case "too_large":
        return Effect.fail(
          new PayloadTooLarge({
            reason: decoded.error.reason,
            maxBytes: decoded.error.maxBytes,
          }),
        );
      case "invalid":
        return failInvalid(decoded.error.reason);
      default: {
        const unhandled: never = decoded.error;
        return unhandled;
      }
    }
  }

  return buildPublishArtefactCommand(
    {
      conversationId: input.conversationId,
      artefactId: input.artefactId,
      requestId: input.requestId,
      sourceMessageId: input.sourceMessageId,
      title: input.title,
      description: input.description,
      filename: input.filename,
      mimeType: input.mimeType,
      expectedSha256: input.expectedSha256,
      idempotencyKey: input.idempotencyKey,
    },
    decoded.value,
    MAX_ARTEFACT_JSON_PUBLISH_BYTES,
  );
}

export function parseListArtefactsQuery(
  input: ListArtefactsInput,
): Effect.Effect<ListArtefactsQuery, InvalidInput> {
  let conversationId: ConversationId | undefined;
  if (input.conversationId !== undefined) {
    const parsed = parseConversationId(input.conversationId);
    if (!parsed.ok) return failInvalid("invalid conversationId");
    conversationId = parsed.value;
  }
  let requestId: RequestId | undefined;
  if (input.requestId !== undefined) {
    const parsed = parseRequestId(input.requestId);
    if (!parsed.ok) return failInvalid("invalid requestId");
    requestId = parsed.value;
  }
  let cursor: ArtefactListCursor | undefined;
  if (input.cursor !== undefined) {
    const parsed = decodeArtefactListCursor(input.cursor);
    if (!parsed.ok) return failInvalid(parsed.error);
    cursor = parsed.value;
  }
  const limit = input.limit ?? DEFAULT_ARTEFACT_LIST_LIMIT;
  if (
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > MAX_ARTEFACT_LIST_LIMIT
  ) {
    return failInvalid(
      `limit must be between 1 and ${MAX_ARTEFACT_LIST_LIMIT}`,
    );
  }
  return Effect.succeed({
    _tag: "ListArtefactsQuery",
    conversationId,
    requestId,
    includeRevoked: input.includeRevoked ?? false,
    cursor,
    limit,
  });
}

export function parseGetArtefactQuery(
  input: GetArtefactInput,
): Effect.Effect<GetArtefactQuery, InvalidInput> {
  const artefactId = parseArtefactId(input.artefactId);
  if (!artefactId.ok) return failInvalid("invalid artefactId");
  let versionNumber: number | null = null;
  if (input.versionNumber !== undefined) {
    if (
      !Number.isSafeInteger(input.versionNumber) ||
      input.versionNumber < 1 ||
      input.versionNumber > MAX_INT4
    ) {
      return failInvalid("versionNumber must be a positive integer");
    }
    versionNumber = input.versionNumber;
  }
  return Effect.succeed({
    _tag: "GetArtefactQuery",
    artefactId: artefactId.value,
    versionNumber,
    includeContent: input.includeContent ?? false,
  });
}

function validateOptionalRevokeReason(
  raw: string | undefined,
): Result<string | null, string> {
  if (raw === undefined) return { ok: true, value: null };
  const trimmed = raw.trim();
  const len = Array.from(trimmed).length;
  if (len < 1 || len > MAX_ARTEFACT_REVOKE_REASON_CODE_POINTS) {
    return {
      ok: false,
      error: `reason must be between 1 and ${MAX_ARTEFACT_REVOKE_REASON_CODE_POINTS} characters`,
    };
  }
  return { ok: true, value: trimmed };
}

export function parseRevokeArtefactCommand(
  input: RevokeArtefactInput,
): Effect.Effect<RevokeArtefactCommand, InvalidInput> {
  const artefactId = parseArtefactId(input.artefactId);
  if (!artefactId.ok) return failInvalid("invalid artefactId");
  let versionNumber: number | null = null;
  if (input.versionNumber !== undefined) {
    if (
      !Number.isSafeInteger(input.versionNumber) ||
      input.versionNumber < 1 ||
      input.versionNumber > MAX_INT4
    ) {
      return failInvalid("versionNumber must be a positive integer");
    }
    versionNumber = input.versionNumber;
  }
  const reason = validateOptionalRevokeReason(input.reason);
  if (!reason.ok) return failInvalid(reason.error);
  return Effect.succeed({
    _tag: "RevokeArtefactCommand",
    artefactId: artefactId.value,
    versionNumber,
    reason: reason.value,
  });
}

export function parseAdminRevokeArtefactCommand(
  input: AdminRevokeArtefactInput,
): Effect.Effect<AdminRevokeArtefactCommand, InvalidInput> {
  const artefactId = parseArtefactId(input.artefactId);
  if (!artefactId.ok) return failInvalid("invalid artefactId");
  let versionNumber: number | null = null;
  if (input.versionNumber !== undefined) {
    if (
      !Number.isSafeInteger(input.versionNumber) ||
      input.versionNumber < 1 ||
      input.versionNumber > MAX_INT4
    ) {
      return failInvalid("versionNumber must be a positive integer");
    }
    versionNumber = input.versionNumber;
  }
  const reason = validateOptionalRevokeReason(input.reason);
  if (!reason.ok) return failInvalid(reason.error);
  return Effect.succeed({
    _tag: "AdminRevokeArtefactCommand",
    artefactId: artefactId.value,
    versionNumber,
    reason: reason.value,
  });
}

export function toArtefactVersionWireRecord(
  version: ArtefactVersionSnapshot,
): ArtefactVersionWire {
  return {
    id: version.id,
    artefactId: version.artefactId,
    versionNumber: version.versionNumber,
    uploadedByParticipantId: version.uploadedByParticipantId,
    filename: version.filename,
    declaredMimeType: version.declaredMimeType,
    detectedMimeType: version.detectedMimeType,
    sizeBytes: version.sizeBytes,
    sha256: version.sha256,
    scanStatus: version.scanStatus,
    scanVerdict: version.scanVerdict,
    scanEngine: version.scanEngine,
    scannedAt:
      version.scannedAt === null ? null : version.scannedAt.toISOString(),
    revokedAt:
      version.revokedAt === null ? null : version.revokedAt.toISOString(),
    revokedByParticipantId: version.revokedByParticipantId,
    revokeReason: version.revokeReason,
    createdAt: version.createdAt.toISOString(),
    updatedAt: version.updatedAt.toISOString(),
  };
}

export function toArtefactSummaryWireRecord(
  summary: ArtefactSummarySnapshot,
): ArtefactSummaryWire {
  return {
    id: summary.id,
    conversationId: summary.conversationId,
    requestId: summary.requestId,
    sourceMessageId: summary.sourceMessageId,
    createdByParticipantId: summary.createdByParticipantId,
    title: summary.title,
    description: summary.description,
    latestVersionNumber: summary.latestVersionNumber,
    revokedAt:
      summary.revokedAt === null ? null : summary.revokedAt.toISOString(),
    revokedByParticipantId: summary.revokedByParticipantId,
    revokeReason: summary.revokeReason,
    isRestricted: summary.isRestricted,
    createdAt: summary.createdAt.toISOString(),
    updatedAt: summary.updatedAt.toISOString(),
    ...(summary.uploadAddressOwner === undefined
      ? {}
      : { uploadAddressOwner: summary.uploadAddressOwner }),
  };
}

export function toArtefactListItemWireRecord(
  item: ArtefactListItemSnapshot,
): ArtefactListItemWire {
  return {
    ...toArtefactSummaryWireRecord(item),
    latestVersion:
      item.latestVersion === null
        ? null
        : toArtefactVersionWireRecord(item.latestVersion),
    ...(item.isInUse === undefined ? {} : { isInUse: item.isInUse }),
  };
}

export function toPublishArtefactWireRecord(
  published: PublishedArtefactSnapshot,
): PublishArtefactResponse {
  return {
    artefact: toArtefactSummaryWireRecord(published.artefact),
    version: toArtefactVersionWireRecord(published.version),
    replayed: published.replayed,
  };
}

export function toListArtefactsWireRecord(
  list: ListArtefactsSnapshot,
): ListArtefactsResponse {
  return {
    artefacts: list.artefacts.map(toArtefactListItemWireRecord),
    hasMore: list.hasMore,
    nextCursor:
      list.nextCursor === null
        ? null
        : encodeArtefactListCursor(list.nextCursor),
  };
}

export function toGetArtefactWireRecord(
  snapshot: GetArtefactSnapshot,
): GetArtefactResponse {
  return {
    artefact: toArtefactSummaryWireRecord(snapshot.artefact),
    versions: snapshot.versions.map(toArtefactVersionWireRecord),
    ...(snapshot.picture === undefined ? {} : { picture: snapshot.picture }),
    content: snapshot.content,
    contentEncoding: snapshot.contentEncoding,
    contentTruncated: snapshot.contentTruncated,
    contentVersionNumber: snapshot.contentVersionNumber,
    previewUnavailableReason: snapshot.previewUnavailableReason,
  };
}

export function toRevokeArtefactWireRecord(
  revoked: RevokedArtefactSnapshot,
): RevokeArtefactResponse {
  return {
    artefactId: revoked.artefactId,
    versionId: revoked.versionId,
    versionNumber: revoked.versionNumber,
    revokedAt: revoked.revokedAt.toISOString(),
    replayed: revoked.replayed,
  };
}
