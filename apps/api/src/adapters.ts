import { createHash } from "node:crypto";
import {
  authenticateAdapterSender,
  parseAdapterId,
  type AdapterLookupStore,
  type SecretCipher,
  type AdapterId,
  type AdapterSender,
} from "@nech/auth";
import {
  createPgAdapterLookupStore,
  consumeAdapterLinkCode,
  lookupAdapterDeliveryForIntake,
  lookupAdapterDeliveryByTelegramMessage,
  type RlsDb,
} from "@nech/db";
import {
  verifyResendWebhook,
  parseReceivedEmail,
  parseReplyAddress,
  replyTokenMatches,
  parseEmailCommand,
  stripQuotedReply,
  secretTokenMatches,
  parseTelegramUpdate,
  parseTelegramCommand,
  parseCallbackData,
  callbackMatches,
  buildAnswerCallbackBody,
  type EmailCommand,
} from "@nech/protocols";
import {
  MAX_PROVIDER_RESPONSE_BYTES,
  openAdapterSecrets,
  isRecord,
  ResponseBodyTooLarge,
  sendAdapterRequest,
  type ProviderSend,
} from "@nech/runtime";
import type { Hono } from "hono";
import { readBoundedRequestBody } from "./artefacts";
import { routeLimit, resolveClientIp } from "./ip-limit";
import type { ApiAppDeps } from "./main";
export interface AdapterRouteDeps {
  adapterDb?: RlsDb;
  adapterLookupStore?: AdapterLookupStore;
  secretCipher?: SecretCipher;
  providerSend?: ProviderSend;
  resendOriginOverride?: string;
  telegramOriginOverride?: string;
  providerCa?: Buffer;
}
function json(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}
type Target = NonNullable<
  Awaited<ReturnType<typeof lookupAdapterDeliveryForIntake>>
>;
function boundedEventId(eventId: string) {
  return eventId.length > 180
    ? "sha256:" + createHash("sha256").update(eventId).digest("hex")
    : eventId;
}
type IntakeResult = "replayed" | "applied" | "rejected" | "retryable";
function commandFailure(error: { readonly _tag: string }): IntakeResult {
  if (
    error._tag === "IdempotencyConflict" &&
    "replayed" in error &&
    error.replayed === true
  )
    return "replayed";
  return error._tag === "AuthUnavailable" || error._tag === "StorageUnavailable"
    ? "retryable"
    : "rejected";
}
async function applyCommand(
  deps: ApiAppDeps,
  db: RlsDb,
  id: AdapterId,
  rawEventId: string,
  sender: AdapterSender,
  target: Target,
  command: EmailCommand,
): Promise<IntakeResult> {
  const auth = await authenticateAdapterSender(
    deps.adapterLookupStore ?? createPgAdapterLookupStore(db),
    id,
    sender,
  );
  if (auth.ok === false) return commandFailure(auth.error);
  const actor = auth.value;
  if (
    actor.bindingId !== target.bindingId ||
    actor.workspaceId !== target.workspaceId ||
    actor.participantId !== target.participantId ||
    !(target.expiresAt.getTime() > (deps.now?.() ?? new Date()).getTime())
  )
    return "rejected";
  const eventId = boundedEventId(rawEventId);
  const options = {
    adapterEvent: { adapterId: id, bindingId: actor.bindingId, eventId },
  };
  const idempotencyKey = "adapter:" + sender.kind + ":" + id + ":" + eventId;
  if (command.kind === "decide") {
    if (target.approvalId === null || target.purpose !== "approval_request")
      return "rejected";
    const result = await deps.runtime.runDecideApproval(
      actor,
      {
        approvalId: target.approvalId,
        decision: command.decision,
        ...(command.note ? { note: command.note } : {}),
        idempotencyKey,
      },
      options,
    );
    if (!result.ok) return commandFailure(result.error);
    return result.value.replayed ? "replayed" : "applied";
  }
  if (!command.text) return "rejected";
  const result = await deps.runtime.runPostMessage(
    actor,
    {
      conversationId: target.conversationId,
      threadRootMessageId: target.threadRootMessageId,
      blocks: [{ type: "text", text: command.text }],
      idempotencyKey,
    },
    options,
  );
  return result.ok ? "applied" : commandFailure(result.error);
}
export function mountAdapterRoutes(app: Hono, deps: ApiAppDeps) {
  const limitIp = routeLimit(deps.sharedLimiter, "adapter-ip", {
    maxRequests: 240,
    windowMs: 60000,
  });
  const inFlightIp = new Map<string, number>();
  const knownVerified = new Map<string, number>();
  for (const kind of ["email", "telegram"] as const) {
    const verifiedLimit = routeLimit(deps.sharedLimiter, kind + "-verified", {
      maxRequests: 120,
      windowMs: 60000,
    });
    const probeLimit = routeLimit(deps.sharedLimiter, kind + "-probe", {
      maxRequests: 120,
      windowMs: 60000,
    });
    const inFlightAdapter = new Map<string, number>();
    app.post("/adapters/" + kind + "/:adapterId", async (c) => {
      c.header("Cache-Control", "no-store");
      const now = (deps.now?.() ?? new Date()).getTime();
      const ip = resolveClientIp(c, deps.trustProxy ?? false);
      const adapterKey =
        (c.req.param("adapterId") ?? "").toLowerCase() + ":" + ip;
      const verifiedKey = kind + ":" + adapterKey;
      const verifiedAt = knownVerified.get(verifiedKey);
      const isKnownVerified =
        verifiedAt !== undefined && verifiedAt > now - 600000;
      const adapterInFlight = inFlightAdapter.get(adapterKey) ?? 0;
      const ipInFlight = isKnownVerified ? 0 : (inFlightIp.get(ip) ?? 0);
      inFlightAdapter.set(adapterKey, adapterInFlight + 1);
      if (!isKnownVerified) inFlightIp.set(ip, ipInFlight + 1);
      let reserved = true;
      const release = () => {
        if (!reserved) return;
        reserved = false;
        const nextAdapter = (inFlightAdapter.get(adapterKey) ?? 1) - 1;
        if (nextAdapter <= 0) inFlightAdapter.delete(adapterKey);
        else inFlightAdapter.set(adapterKey, nextAdapter);
        if (!isKnownVerified) {
          const nextIp = (inFlightIp.get(ip) ?? 1) - 1;
          if (nextIp <= 0) inFlightIp.delete(ip);
          else inFlightIp.set(ip, nextIp);
        }
      };
      const reject = async () => {
        const ipRetry = await limitIp(ip, now);
        const adapterRetry = await probeLimit(adapterKey, now);
        release();
        const retry = ipRetry || adapterRetry;
        if (!retry) return;
        c.header("Retry-After", String(retry));
        return c.body(null, 429);
      };
      const acceptVerified = async () => {
        const retry = await verifiedLimit(adapterKey, now);
        release();
        if (retry) {
          c.header("Retry-After", String(retry));
          return c.body(null, 429);
        }
        knownVerified.delete(verifiedKey);
        if (knownVerified.size >= 4096) {
          const oldest = knownVerified.keys().next().value;
          if (oldest !== undefined) knownVerified.delete(oldest);
        }
        knownVerified.set(verifiedKey, now);
        return;
      };
      try {
        const preRetry =
          (await verifiedLimit(adapterKey, now, adapterInFlight)) ||
          (await probeLimit(adapterKey, now, adapterInFlight)) ||
          (isKnownVerified ? 0 : await limitIp(ip, now, ipInFlight));
        if (preRetry) {
          c.header("Retry-After", String(preRetry));
          return c.body(null, 429);
        }
        const body = await readBoundedRequestBody(c.req.raw, 65536);
        if (body.ok === false)
          return (
            (await reject()) ??
            c.body(null, body.kind === "too_large" ? 413 : 400)
          );
        let raw: string;
        try {
          raw = new TextDecoder("utf-8", { fatal: true }).decode(body.bytes);
        } catch {
          return (await reject()) ?? c.body(null, 400);
        }
        const unavailable = async () =>
          (await reject()) ??
          c.json(
            {
              error: {
                code: "ADAPTER_UNAVAILABLE",
                message: "adapter unavailable",
              },
            },
            404,
          );
        const done = () => c.json({ ok: true }, 200);
        const parsed = parseAdapterId(c.req.param("adapterId") ?? "");
        const { adapterDb: db, secretCipher: cipher } = deps;
        if (parsed.ok === false || !db || !cipher) return await unavailable();
        const id = parsed.value;
        try {
          const { secrets, emailReplyDomain, unreadable } =
            await openAdapterSecrets(db, cipher, id, kind);
          if (unreadable) return c.body(null, 503);
          const key = secrets.get("reply_token_key");
          const token = secrets
            .get(kind === "email" ? "resend_api_key" : "telegram_bot_token")
            ?.toString();
          const secret = secrets
            .get(
              kind === "email"
                ? "resend_webhook_secret"
                : "telegram_secret_token",
            )
            ?.toString();
          if (
            !key ||
            !token ||
            !secret ||
            (kind === "email" && !emailReplyDomain)
          )
            return await unavailable();
          const send = deps.providerSend ?? sendAdapterRequest;
          const override =
            kind === "email"
              ? deps.resendOriginOverride
              : deps.telegramOriginOverride;
          const config = {
            ca: deps.providerCa,
            ...(override
              ? { originOverride: override, allowLoopback: true }
              : {}),
          };
          if (kind === "email") {
            const verified = verifyResendWebhook(
              c.req.raw.headers,
              raw,
              secret,
              now,
            );
            if (verified.ok === false) return await unavailable();
            const verifiedDenied = await acceptVerified();
            if (verifiedDenied) return verifiedDenied;
            const event = json(raw);
            if (
              !isRecord(event) ||
              event.type !== "email.received" ||
              !isRecord(event.data) ||
              typeof event.data.email_id !== "string" ||
              !/^[\w-]{1,200}$/.test(event.data.email_id)
            )
              return done();
            let response: Awaited<ReturnType<ProviderSend>>;
            try {
              response = await send(
                "https://api.resend.com",
                {
                  method: "GET",
                  path:
                    "/emails/receiving/" +
                    encodeURIComponent(event.data.email_id) +
                    "?html_format=cid",
                  headers: { Authorization: "Bearer " + token },
                },
                { ...config, maxResponseBytes: MAX_PROVIDER_RESPONSE_BYTES },
              );
            } catch (error) {
              if (error instanceof ResponseBodyTooLarge) return done();
              return c.body(null, 503);
            }
            if (response.status !== 200) return c.body(null, 503);
            const mail = parseReceivedEmail(json(response.body.toString()));
            if (mail.ok === false) return done();
            for (const address of mail.value.to) {
              if (!emailReplyDomain) break;
              const reply = parseReplyAddress(address, emailReplyDomain);
              if (
                reply.ok === false ||
                !replyTokenMatches(
                  key,
                  reply.value.deliveryId,
                  reply.value.mac10,
                )
              )
                continue;
              const target = await lookupAdapterDeliveryForIntake(
                db,
                id,
                reply.value.deliveryId,
              );
              if (!target) continue;
              const result = await applyCommand(
                deps,
                db,
                id,
                verified.value.webhookId,
                { kind: "email", email: mail.value.from },
                target,
                parseEmailCommand(
                  stripQuotedReply(mail.value.text),
                  target.approvalId ? "approval" : "thread",
                ),
              );
              if (result === "retryable") return c.body(null, 503);
              break;
            }
            return done();
          }
          if (
            !secretTokenMatches(
              c.req.raw.headers.get("X-Telegram-Bot-Api-Secret-Token"),
              secret,
            )
          )
            return await unavailable();
          const verifiedDenied = await acceptVerified();
          if (verifiedDenied) return verifiedDenied;
          const update = parseTelegramUpdate(json(raw));
          if (update.ok === false || update.value.kind === "ignore")
            return done();
          const source = update.value;
          const command = parseTelegramCommand(source);
          const eventId = String(source.updateId);
          const sender = {
            kind: "telegram",
            telegramUserId: source.userId,
          } as const;
          switch (command.kind) {
            case "ignore":
              break;
            case "start":
              await consumeAdapterLinkCode(
                db,
                id,
                createHash("sha256").update(command.code).digest("hex"),
                source.userId,
                source.chatId,
                boundedEventId(eventId),
              );
              break;
            case "callback": {
              const decide = async () => {
                const callback = parseCallbackData(command.data);
                if (
                  callback.ok === false ||
                  !callbackMatches(key, callback.value)
                )
                  return false;
                const target = await lookupAdapterDeliveryByTelegramMessage(
                  db,
                  id,
                  source.chatId,
                  String(source.messageId),
                );
                if (!target || target.deliveryId !== callback.value.deliveryId)
                  return false;
                const decision = (
                  {
                    a: "approve",
                    d: "decline",
                    c: "request_clarification",
                  } as const
                )[callback.value.decision];
                return await applyCommand(
                  deps,
                  db,
                  id,
                  eventId,
                  sender,
                  target,
                  {
                    kind: "decide",
                    decision,
                    note: "",
                  },
                );
              };
              const ok = await decide();
              if (ok === "retryable") return c.body(null, 503);
              const answer = await send(
                "https://api.telegram.org",
                {
                  method: "POST",
                  path: "/bot" + token + "/answerCallbackQuery",
                  headers: { "Content-Type": "application/json" },
                  body: buildAnswerCallbackBody(
                    command.callbackQueryId,
                    ok === "applied"
                      ? "Decision recorded"
                      : ok === "replayed"
                        ? "Decision already recorded"
                        : "Decision unavailable",
                  ),
                },
                config,
              ).catch(() => undefined);
              if (!answer || answer.status !== 200) return done();
              break;
            }
            case "reply":
            case "decide": {
              const target = await lookupAdapterDeliveryByTelegramMessage(
                db,
                id,
                source.chatId,
                String(command.replyTo),
              );
              if (
                target &&
                (await applyCommand(
                  deps,
                  db,
                  id,
                  eventId,
                  sender,
                  target,
                  command,
                )) === "retryable"
              )
                return c.body(null, 503);
              break;
            }
            default: {
              const unreachable: never = command;
              return unreachable;
            }
          }
          return done();
        } catch {
          return c.body(null, 503);
        }
      } finally {
        release();
      }
    });
  }
}
