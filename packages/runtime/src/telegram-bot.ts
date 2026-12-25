import { sendAdapterRequest, type ProviderSend } from "./adapter-worker";
import type { SendPinnedOptions } from "./egress";
import { isRecord } from "./redaction";

const ORIGIN = "https://api.telegram.org";
const CALL_LIMIT_MS = 3_000;
const UPDATE_KINDS = ["message", "callback_query"];
const USERNAME = /^[A-Za-z][A-Za-z0-9_]{3,31}$/;

export interface TelegramProviderOptions {
  readonly providerSend?: ProviderSend | undefined;
  readonly telegramOriginOverride?: string | undefined;
  readonly providerCa?: SendPinnedOptions["ca"];
}

interface TelegramAnswer {
  readonly status: number;
  readonly result: unknown;
}

function readResult(body: string): unknown {
  try {
    const answer: unknown = JSON.parse(body);
    return isRecord(answer) && answer.ok === true ? answer.result : null;
  } catch {
    return null;
  }
}

async function callTelegram(
  options: TelegramProviderOptions,
  token: string,
  method: string,
  input: object,
): Promise<TelegramAnswer | null> {
  const send = options.providerSend ?? sendAdapterRequest;
  const originOverride = options.telegramOriginOverride;
  try {
    const { status, body } = await send(
      ORIGIN,
      {
        method: "POST",
        path: "/bot" + token + "/" + method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      },
      {
        ca: options.providerCa,
        deadlineMs: Date.now() + CALL_LIMIT_MS,
        ...(originOverride ? { originOverride, allowLoopback: true } : {}),
      },
    );
    return { status, result: readResult(body.toString()) };
  } catch {
    return null;
  }
}

export type TelegramBot =
  | { readonly kind: "found"; readonly username: string }
  | { readonly kind: "unknown_token" }
  | { readonly kind: "unavailable" };

export async function readTelegramBot(
  options: TelegramProviderOptions,
  token: string,
  account: string,
): Promise<TelegramBot> {
  const answer = await callTelegram(options, token, "getMe", {});
  if (answer?.status === 401 || answer?.status === 404)
    return { kind: "unknown_token" };
  const bot = answer?.status === 200 ? answer.result : null;
  return isRecord(bot) &&
    bot.is_bot === true &&
    String(bot.id) === account &&
    typeof bot.username === "string" &&
    USERNAME.test(bot.username)
    ? { kind: "found", username: bot.username }
    : { kind: "unavailable" };
}

export async function setTelegramWebhook(
  options: TelegramProviderOptions,
  token: string,
  webhook: { readonly url: string; readonly secret: string },
): Promise<boolean> {
  const answer = await callTelegram(options, token, "setWebhook", {
    url: webhook.url,
    secret_token: webhook.secret,
    allowed_updates: UPDATE_KINDS,
  });
  return answer?.status === 200 && answer.result === true;
}
