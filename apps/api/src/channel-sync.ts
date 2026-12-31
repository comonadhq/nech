import { parseAdapterId } from "@nech/auth";
import { applyChannelSyncEvent, channelSyncIntake } from "@nech/db";
import { verifyChannelEvent } from "@nech/protocols";
import type { Hono } from "hono";
import { readBoundedRequestBody } from "./artefacts";
import { routeLimit, resolveClientIp } from "./ip-limit";
import type { ApiAppDeps } from "./main";

export function mountChannelSync(app: Hono, deps: ApiAppDeps) {
  const limit = routeLimit(deps.sharedLimiter, "channel-sync-ip", {
    maxRequests: 240,
    windowMs: 60000,
  });
  app.post("/v1/channel-syncs/:syncId/webhook", async (c) => {
    c.header("Cache-Control", "no-store");
    const now = (deps.now?.() ?? new Date()).getTime();
    if (await limit(resolveClientIp(c, deps.trustProxy ?? false), now))
      return c.body(null, 429);
    const id = parseAdapterId(c.req.param("syncId"));
    if (!id.ok) return c.body(null, 401);
    const { adapterDb: db, secretCipher: cipher } = deps;
    if (!db || !cipher) return c.body(null, 503);
    const body = await readBoundedRequestBody(c.req.raw, 262144);
    if (!body.ok) return c.body(null, body.kind === "too_large" ? 413 : 400);
    let raw: string;
    try {
      raw = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(
        body.bytes,
      );
    } catch {
      return c.body(null, 400);
    }
    try {
      const target = await channelSyncIntake(db, id.value, cipher);
      if (!target) return c.body(null, 401);
      const event = verifyChannelEvent(
        target,
        target.secret,
        c.req.raw.headers,
        raw,
        now,
      );
      switch (event.kind) {
        case "invalid":
          return c.body(null, 401);
        case "challenge":
          return c.json({ challenge: event.challenge });
        case "ignore":
          return c.json({ ok: true });
        case "post": {
          const result = await applyChannelSyncEvent(
            db,
            id.value,
            target.key,
            event,
          );
          switch (result) {
            case "inactive":
              return c.body(null, 401);
            case "conversation_archived":
              return c.body(null, 409);
            case "posted":
            case "duplicate":
            case "ignored":
              return c.json({ ok: true });
            default: {
              const unhandled: never = result;
              return unhandled;
            }
          }
        }
      }
    } catch {
      return c.body(null, 503);
    }
  });
}
