import { createHmac, timingSafeEqual } from "node:crypto";
import type { Result } from "@nech/auth";
import type { ApprovalDecision } from "@nech/domain";
import { encodeDeliveryToken, decodeDeliveryToken } from "./email";
export function secretTokenMatches(
  header: string | null,
  expected: string,
): boolean {
  if (!header || !expected) return false;
  const a = Buffer.from(header),
    b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
export type TelegramParseError = { readonly _tag: "InvalidTelegramUpdate" };
const invalid = {
  ok: false,
  error: { _tag: "InvalidTelegramUpdate" },
} as const;
type TelegramSource = {
  readonly userId: number;
  readonly chatId: number;
  readonly messageId: number;
};
export type TelegramUpdate = { readonly updateId: number } & (
  | { kind: "ignore" }
  | (TelegramSource &
      (
        | { kind: "message"; text: string; replyTo: number | undefined }
        | { kind: "callback"; data: string; callbackQueryId: string }
      ))
);
function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function positive(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}
export function parseTelegramUpdate(
  raw: unknown,
): Result<TelegramUpdate, TelegramParseError> {
  if (
    !record(raw) ||
    typeof raw.update_id !== "number" ||
    !Number.isSafeInteger(raw.update_id) ||
    raw.update_id < 0
  )
    return invalid;
  const updateId = raw.update_id;
  const callback = raw.callback_query;
  const ignore = { ok: true, value: { kind: "ignore", updateId } } as const;
  if (callback === undefined && raw.message === undefined) return ignore;
  if (
    callback !== undefined &&
    (!record(callback) || raw.message !== undefined)
  )
    return invalid;
  const message = callback?.message ?? raw.message;
  if (
    !record(message) ||
    !positive(message.message_id) ||
    !record(message.chat) ||
    typeof message.chat.id !== "number" ||
    !Number.isSafeInteger(message.chat.id) ||
    message.chat.id === 0
  )
    return invalid;
  if (
    message.chat.id < 0 ||
    (message.chat.type !== undefined && message.chat.type !== "private")
  )
    return ignore;
  const from = callback === undefined ? message.from : callback.from;
  if (!record(from) || !positive(from.id)) return invalid;
  if (from.is_bot === true) return ignore;
  const source = {
    updateId,
    userId: from.id,
    chatId: message.chat.id,
    messageId: message.message_id,
  };
  if (callback !== undefined) {
    if (
      typeof callback.id !== "string" ||
      callback.id.includes("\0") ||
      callback.id.isWellFormed() === false ||
      !callback.id ||
      typeof callback.data !== "string" ||
      callback.data.includes("\0") ||
      callback.data.isWellFormed() === false ||
      !callback.data ||
      Buffer.byteLength(callback.data) > 64
    )
      return invalid;
    return {
      ok: true,
      value: {
        ...source,
        kind: "callback",
        data: callback.data,
        callbackQueryId: callback.id,
      },
    };
  }
  if (message.text === undefined) return ignore;
  if (
    typeof message.text !== "string" ||
    message.text.includes("\0") ||
    message.text.isWellFormed() === false ||
    Array.from(message.text).length > 4096
  )
    return invalid;
  const reply = message.reply_to_message;
  const replyTo = record(reply) ? reply.message_id : undefined;
  if (reply !== undefined && !positive(replyTo)) return invalid;
  return {
    ok: true,
    value: {
      ...source,
      kind: "message",
      text: message.text,
      replyTo: positive(replyTo) ? replyTo : undefined,
    },
  };
}
export type TelegramCommand =
  | { kind: "start"; code: string }
  | { kind: "reply"; text: string; replyTo: number }
  | {
      kind: "decide";
      decision: ApprovalDecision;
      note: string;
      replyTo: number;
    }
  | { kind: "callback"; data: string; callbackQueryId: string }
  | { kind: "ignore" };
export function parseTelegramCommand(update: TelegramUpdate): TelegramCommand {
  if (update.kind === "ignore") return { kind: "ignore" };
  if (update.kind === "callback")
    return {
      kind: "callback",
      data: update.data,
      callbackQueryId: update.callbackQueryId,
    };
  const text = update.text.trim();
  const code = /^\/start\s+([\w-]+)$/.exec(text)?.[1];
  if (code) return { kind: "start", code };
  const command = /^\/(reply|approve|decline|clarify)(?:\s+([\s\S]+))?$/i.exec(
    text,
  );
  let replyTo = update.replyTo;
  let note = command?.[2] ?? "";
  if (command && replyTo === undefined) {
    const target = /^(\d+)(?:\s+([\s\S]+))?$/.exec(note);
    replyTo = Number(target?.[1]);
    note = target?.[2] ?? "";
  }
  if (!positive(replyTo) || !text) return { kind: "ignore" };
  if (!command)
    return text.startsWith("/")
      ? { kind: "ignore" }
      : { kind: "reply", text, replyTo };
  const verb = command[1]?.toLowerCase();
  if (verb === "reply")
    return note ? { kind: "reply", text: note, replyTo } : { kind: "ignore" };
  return {
    kind: "decide",
    decision:
      verb === "approve"
        ? "approve"
        : verb === "decline"
          ? "decline"
          : "request_clarification",
    replyTo,
    note,
  };
}
type CallbackDecision = "a" | "d" | "c";
export interface ParsedCallback {
  readonly deliveryId: string;
  readonly mac10: Uint8Array;
  readonly decision: CallbackDecision;
}
export function buildCallbackData(
  decision: CallbackDecision,
  deliveryId: string,
  mac10: Uint8Array,
): string {
  return decision + "." + encodeDeliveryToken(deliveryId, mac10);
}
export function parseCallbackData(
  data: string,
): Result<ParsedCallback, TelegramParseError> {
  const decision = data[0];
  if (
    data.length !== 45 ||
    data[1] !== "." ||
    !(decision === "a" || decision === "d" || decision === "c")
  )
    return invalid;
  const token = decodeDeliveryToken(data.slice(2));
  return token.ok ? { ok: true, value: { ...token.value, decision } } : invalid;
}
export function callbackMac(
  key: Uint8Array,
  deliveryId: string,
  decision: CallbackDecision,
): Uint8Array {
  return createHmac("sha256", key)
    .update("nech/adapter-callback/v1|" + deliveryId + "|" + decision)
    .digest()
    .subarray(0, 10);
}
export function callbackMatches(
  key: Uint8Array,
  callback: ParsedCallback,
): boolean {
  return (
    callback.mac10.length === 10 &&
    timingSafeEqual(
      callbackMac(key, callback.deliveryId, callback.decision),
      callback.mac10,
    )
  );
}
export interface TelegramNotice {
  readonly chatId: number;
  readonly text: string;
  readonly callbacks?: Readonly<Record<CallbackDecision, string>>;
}
export function buildSendMessageBody(input: TelegramNotice): string {
  const buttons = input.callbacks;
  if (
    buttons &&
    Object.values(buttons).some((data) => Buffer.byteLength(data) > 64)
  )
    throw new RangeError("Callback too large");
  return JSON.stringify({
    chat_id: input.chatId,
    text: Array.from(input.text).slice(0, 4096).join(""),
    reply_markup: buttons
      ? {
          inline_keyboard: [
            [
              { text: "Approve", callback_data: buttons.a },
              { text: "Decline", callback_data: buttons.d },
              { text: "Clarify", callback_data: buttons.c },
            ],
          ],
        }
      : undefined,
  });
}
export function buildAnswerCallbackBody(
  callbackQueryId: string,
  text: string,
): string {
  return JSON.stringify({
    callback_query_id: callbackQueryId,
    text: Array.from(text).slice(0, 200).join(""),
  });
}
