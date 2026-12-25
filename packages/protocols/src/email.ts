import { createHmac, timingSafeEqual } from "node:crypto";
import type { Result } from "@nech/auth";
import type { ApprovalDecision } from "@nech/domain";
import {
  verifyStandardWebhookHeaders,
  type VerifiedWebhookHeaders,
  type WebhookVerificationError,
} from "./webhook";
export type VerifiedResendEvent = VerifiedWebhookHeaders;
export function verifyResendWebhook(
  headers: Headers,
  rawBody: string,
  secret: string,
  nowMs: number,
): Result<VerifiedResendEvent, WebhookVerificationError> {
  const mapped = new Headers();
  for (const suffix of ["id", "timestamp", "signature"]) {
    const value = headers.get("svix-" + suffix);
    if (value !== null) mapped.set("webhook-" + suffix, value);
  }
  return verifyStandardWebhookHeaders(mapped, rawBody, secret, nowMs);
}
export type EmailParseError = {
  readonly _tag: "InvalidEmail";
  readonly reason: string;
};
export interface ReceivedEmail {
  readonly from: string;
  readonly to: readonly string[];
  readonly text: string;
  readonly mailId: string;
  readonly dmarc: "pass";
}
function invalid(reason: string): Result<never, EmailParseError> {
  return { ok: false, error: { _tag: "InvalidEmail", reason } };
}
function extractAddress(value: string): string | null {
  const address = value
    .trim()
    .replace(/^(?:"[^"\r\n]*"|[^<>@,\r\n]*)\s*<([^<>]+)>$/, "$1")
    .trim()
    .toLowerCase();
  return /^[^@\s<>,]+@[^@\s<>,]+$/.test(address) ? address : null;
}
function isMailId(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.trim() !== "" &&
    value.includes("\0") === false &&
    value.isWellFormed()
  );
}
export function parseReceivedEmail(
  raw: unknown,
): Result<ReceivedEmail, EmailParseError> {
  if (
    typeof raw !== "object" ||
    raw === null ||
    !("from" in raw) ||
    typeof raw.from !== "string" ||
    raw.from.includes("\0") ||
    raw.from.isWellFormed() === false ||
    !("to" in raw) ||
    !Array.isArray(raw.to) ||
    raw.to.length === 0 ||
    !("text" in raw) ||
    typeof raw.text !== "string" ||
    raw.text.includes("\0") ||
    raw.text.isWellFormed() === false ||
    !("authentication" in raw) ||
    typeof raw.authentication !== "object" ||
    raw.authentication === null ||
    !("dmarc" in raw.authentication) ||
    raw.authentication.dmarc !== "pass" ||
    !("id" in raw) ||
    !isMailId(raw.id)
  )
    return invalid("Invalid received email or missing DMARC pass");
  const from = extractAddress(raw.from);
  if (from === null) return invalid("Invalid sender");
  const to: string[] = [];
  for (const recipient of raw.to) {
    if (
      typeof recipient !== "string" ||
      recipient.includes("\0") ||
      recipient.isWellFormed() === false
    )
      return invalid("Invalid recipient");
    const normalized = extractAddress(recipient);
    if (normalized === null) return invalid("Invalid recipient");
    to.push(normalized);
  }
  const mailId =
    "message_id" in raw && isMailId(raw.message_id) ? raw.message_id : raw.id;
  return {
    ok: true,
    value: { from, to, text: raw.text, mailId: mailId.trim(), dmarc: "pass" },
  };
}
export const NECH_REPLY_MARKER = "--- Reply above this line (Nech) ---";
export function stripQuotedReply(text: string): string {
  const lines: string[] = [];
  for (const line of text.split(/\r\n?|\n/)) {
    if (
      line.trim() === NECH_REPLY_MARKER ||
      /^\s*(?:>|On .+ wrote:\s*$)/i.test(line)
    )
      break;
    lines.push(line);
  }
  return lines.join("\n").trim();
}
export type EmailCommand =
  | { kind: "reply"; text: string }
  | { kind: "decide"; decision: ApprovalDecision; note: string };
export function parseEmailCommand(
  text: string,
  target: "thread" | "approval",
): EmailCommand {
  const [line, ...rest] = text.trim().split(/\r?\n/);
  if (target === "approval") {
    const verb = line?.trim().toUpperCase();
    if (verb === "APPROVE" || verb === "DECLINE" || verb === "CLARIFY")
      return {
        kind: "decide",
        decision:
          verb === "APPROVE"
            ? "approve"
            : verb === "DECLINE"
              ? "decline"
              : "request_clarification",
        note: rest.join("\n").trim(),
      };
  }
  return { kind: "reply", text: text.trim() };
}
const alphabet = "abcdefghijklmnopqrstuvwxyz234567";
function base32(bytes: Uint8Array): string {
  let bits = 0,
    buffer = 0,
    out = "";
  for (const byte of bytes) {
    buffer = (buffer << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += alphabet.charAt((buffer >>> bits) & 31);
    }
  }
  if (bits) out += alphabet.charAt((buffer << (5 - bits)) & 31);
  return out;
}
function decode(encoded: string): Buffer {
  let bits = 0,
    buffer = 0;
  const bytes: number[] = [];
  for (const ch of encoded) {
    buffer = (buffer << 5) | alphabet.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >>> bits) & 255);
    }
  }
  return Buffer.from(bytes);
}
export function encodeDeliveryToken(
  deliveryId: string,
  mac10: Uint8Array,
): string {
  if (
    !/^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/.test(deliveryId) ||
    mac10.length !== 10
  )
    throw new TypeError("Invalid delivery token");
  return (
    base32(Buffer.from(deliveryId.replaceAll("-", ""), "hex")) +
    "." +
    base32(mac10)
  );
}
export function decodeDeliveryToken(
  token: string,
): Result<{ deliveryId: string; mac10: Uint8Array }, EmailParseError> {
  if (!/^[a-z2-7]{26}\.[a-z2-7]{16}$/.test(token))
    return invalid("Invalid token");
  const id = decode(token.slice(0, 26));
  if (base32(id) !== token.slice(0, 26)) return invalid("Noncanonical token");
  const deliveryId = id
    .toString("hex")
    .replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
  return { ok: true, value: { deliveryId, mac10: decode(token.slice(27)) } };
}
export function buildReplyAddress(
  deliveryId: string,
  mac10: Uint8Array,
  domain: string,
): string {
  return "reply+" + encodeDeliveryToken(deliveryId, mac10) + "@" + domain;
}
export function parseReplyAddress(
  address: string,
  domain: string,
): Result<{ deliveryId: string; mac10: Uint8Array }, EmailParseError> {
  if (
    !address.startsWith("reply+") ||
    address.slice(49).toLowerCase() !== "@" + domain.toLowerCase()
  )
    return invalid("Invalid reply address");
  return decodeDeliveryToken(address.slice(6, 49));
}
export function replyTokenMac(key: Uint8Array, deliveryId: string): Uint8Array {
  return createHmac("sha256", key)
    .update("nech/adapter-reply/v1|" + deliveryId)
    .digest()
    .subarray(0, 10);
}
export function replyTokenMatches(
  key: Uint8Array,
  deliveryId: string,
  mac10: Uint8Array,
): boolean {
  return (
    mac10.length === 10 &&
    timingSafeEqual(replyTokenMac(key, deliveryId), mac10)
  );
}
export interface EmailNotice {
  readonly from: string;
  readonly to: string;
  readonly replyTo: string;
  readonly subject: string;
  readonly text: string;
}
export const MAX_RESEND_EMAIL_BODY_BYTES = 524_288;
function serializeResendEmail(input: EmailNotice, text: string): string {
  return JSON.stringify({
    from: input.from,
    to: [input.to],
    reply_to: input.replyTo,
    subject: input.subject,
    text: NECH_REPLY_MARKER + "\n" + text,
  });
}
function safePrefixEnd(text: string, index: number): number {
  if (index <= 0 || index >= text.length) return index;
  const code = text.charCodeAt(index - 1);
  return code >= 0xd800 && code <= 0xdbff ? index - 1 : index;
}
export function buildResendEmailBody(input: EmailNotice): string {
  const full = serializeResendEmail(input, input.text);
  if (Buffer.byteLength(full) <= MAX_RESEND_EMAIL_BODY_BYTES) return full;
  let low = 0;
  let high = input.text.length;
  let best = serializeResendEmail(input, "");
  while (low <= high) {
    const mid = (low + high) >>> 1;
    const cut = safePrefixEnd(input.text, mid);
    const candidate = serializeResendEmail(
      input,
      input.text.slice(0, cut) + "...",
    );
    if (Buffer.byteLength(candidate) <= MAX_RESEND_EMAIL_BODY_BYTES) {
      best = candidate;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return best;
}
