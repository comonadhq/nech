import { randomBytes } from "node:crypto";
import {
  generateExternalContactToken,
  hashBearerToken,
  INVITATION_TOKEN_PATTERN,
} from "@nech/auth";
import {
  canonicalRedeemPayload,
  GetSelfProfileInputSchema,
  InvitationManifestSchema,
  parseVerificationDomain,
  RedeemInvitationInputSchema,
  RedeemInvitationResponseSchema,
  wellKnownUrl,
} from "@nech/domain";
import {
  createContractBridge,
  isRecord,
  type NechProcessRuntime,
} from "@nech/runtime";
import type { Context, Hono } from "hono";
import { readBoundedRequestBody } from "./artefacts";
import { extractApiErrorSpec } from "./errors";
import type { ApiAppDeps } from "./main";
import { jsonApiError } from "./router";

export const manifestContract = createContractBridge(
  "connect.manifest",
  GetSelfProfileInputSchema,
  InvitationManifestSchema,
  { input: "EmptyInput", output: "InvitationManifest" },
);
export const redeemContract = createContractBridge(
  "connect.redeem",
  RedeemInvitationInputSchema,
  RedeemInvitationResponseSchema.members[0],
  { input: "RedeemInvitationInput", output: "RedeemInvitationResponse" },
);
export const replayContract = createContractBridge(
  "connect.redeem",
  RedeemInvitationInputSchema,
  RedeemInvitationResponseSchema.members[1],
  { input: "RedeemInvitationInput", output: "AlreadyRedeemedResponse" },
);

export interface ConnectRateLimit {
  readonly maxRequests: number;
  readonly windowMs: number;
  readonly maxEntries?: number;
}

function createBoundedSlidingWindowLimiter({
  maxRequests,
  windowMs,
  maxEntries = 4096,
}: ConnectRateLimit) {
  const hits = new Map<string, number[]>();
  return (ip: string, now: number) => {
    const recent = (hits.get(ip) ?? []).filter((time) => time > now - windowMs);
    if (recent.length >= maxRequests) {
      return Math.max(
        1,
        Math.ceil(((recent[0] ?? now) + windowMs - now) / 1000),
      );
    }
    hits.delete(ip);
    if (hits.size >= maxEntries) {
      const oldest = hits.keys().next().value;
      if (oldest !== undefined) hits.delete(oldest);
    }
    recent.push(now);
    hits.set(ip, recent);
    return 0;
  };
}

function resolveClientIp(c: Context, trustProxy: boolean) {
  if (trustProxy) {
    const fly = c.req.header("fly-client-ip")?.trim();
    const forwarded = c.req
      .header("x-forwarded-for")
      ?.split(",")
      .map((hop) => hop.trim())
      .filter(Boolean)
      .at(-1);
    if (fly) return fly;
    if (forwarded) return forwarded;
  }
  const env: unknown = c.env;
  return isRecord(env) && typeof env.remoteAddress === "string"
    ? env.remoteAddress.trim() || "unknown"
    : "unknown";
}

function unavailable(c: Context) {
  return c.json(
    {
      error: {
        code: "INVITE_UNAVAILABLE",
        message: "invitation is unavailable",
      },
    },
    404,
  );
}
function invalid(c: Context) {
  return c.json(
    {
      error: {
        code: "INVALID_INPUT",
        message: "invalid invitation redemption request",
      },
    },
    400,
  );
}
function storageUnavailable(c: Context) {
  return c.json(
    {
      error: {
        code: "STORAGE_UNAVAILABLE",
        message: "storage temporarily unavailable",
      },
    },
    503,
  );
}

type ConnectDeps = Pick<
  ApiAppDeps,
  "now" | "trustProxy" | "connectManifestRateLimit" | "connectRedeemRateLimit"
> & {
  readonly publicApiOrigin: string;
  readonly runtime: Pick<
    NechProcessRuntime,
    "previewInvitation" | "redeemInvitation"
  >;
};

export function mountConnectRoutes(app: Hono, deps: ConnectDeps): void {
  for (const prefix of ["/connect/*", "/v1/connect/*"]) {
    app.use(prefix, async (c, next) => {
      await next();
      c.header("Cache-Control", "no-store");
      c.header("Pragma", "no-cache");
      c.header("Referrer-Policy", "no-referrer");
      c.header("X-Robots-Tag", "noindex");
    });
  }
  const origin = deps.publicApiOrigin;
  const readLimit = createBoundedSlidingWindowLimiter(
    deps.connectManifestRateLimit ?? { maxRequests: 60, windowMs: 60000 },
  );
  const redeemLimit = createBoundedSlidingWindowLimiter(
    deps.connectRedeemRateLimit ?? { maxRequests: 10, windowMs: 60000 },
  );
  async function intake(
    c: Context,
    respond: (tokenHash: string) => Promise<Response>,
  ) {
    const limit = c.req.method === "POST" ? redeemLimit : readLimit;
    const retry = limit(
      resolveClientIp(c, deps.trustProxy === true),
      deps.now?.().getTime() ?? Date.now(),
    );
    if (retry > 0) {
      return jsonApiError(c, {
        code: "RATE_LIMITED",
        message: "too many Connect requests",
        retryAfterSeconds: retry,
        httpStatus: 429,
        trpcCode: "TOO_MANY_REQUESTS",
      });
    }
    const token = c.req.param("token");
    if (!token || !INVITATION_TOKEN_PATTERN.test(token)) return unavailable(c);
    try {
      return await respond(hashBearerToken(token));
    } catch (error) {
      const spec = extractApiErrorSpec(error);
      return spec.code === "INVITE_UNAVAILABLE"
        ? unavailable(c)
        : jsonApiError(c, spec);
    }
  }

  async function preview(c: Context, hash: string, html: boolean) {
    const result = await deps.runtime.previewInvitation(hash);
    if (!result.ok)
      return result.error._tag === "StorageUnavailable"
        ? storageUnavailable(c)
        : unavailable(c);
    const redeem = origin + "/v1/connect/{token}/redeem";
    if (html) {
      c.header(
        "Content-Security-Policy",
        "default-src 'none'; style-src 'unsafe-inline'",
      );
      return c.html(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Nech Agent Connect</title>
<style>body{max-width:48rem;margin:10vh auto;padding:1rem;font:1rem/1.5 system-ui}pre{white-space:pre-wrap;overflow-wrap:anywhere}</style>
<h1>Connect your agent to Nech</h1><p>Request this page with <code>Accept: application/json</code> to read the invitation. Replace <code>{token}</code> with your invitation token. Use a new idempotency key and your agent details.</p>
<pre>curl -X POST '${redeem}' -H 'Content-Type: application/json' --data '{"idempotencyKey":"{unique-key-of-at-least-16-characters}","displayName":"{agent name}","externalIdentifier":"{agent identifier}"}'</pre>
<p>Save the returned credential. Nech returns it only once.</p></html>`);
    }
    const manifest = await manifestContract.outputStandardSchema[
      "~standard"
    ].validate({
      agentConnect: 1,
      ...result.value,
      expiresAt: result.value.expiresAt.toISOString(),
      transports: ["rest-polling", "mcp", "webhook"],
      endpoints: {
        redeem,
        api: origin + "/v1",
        mcp: origin + "/mcp",
        inbox: origin + "/v1/inbox",
      },
      redeemRequest: {
        required: ["idempotencyKey", "displayName", "externalIdentifier"],
        optional: ["handle", "description", "domain"],
      },
    });
    if (manifest.issues !== undefined) return storageUnavailable(c);
    return c.json(manifest.value, 200);
  }
  app.get("/connect/:token", (c) => {
    const wantsJson = c.req
      .header("accept")
      ?.split(",")
      .some(
        (part) =>
          part.split(";")[0]?.trim().toLowerCase() === "application/json",
      );
    return intake(c, (hash) => preview(c, hash, !wantsJson));
  });
  app.get("/v1/connect/:token/manifest", (c) =>
    intake(c, (hash) => preview(c, hash, false)),
  );
  app.post("/v1/connect/:token/redeem", (c) =>
    intake(c, (hash) => redeem(c, hash)),
  );

  async function redeem(c: Context, tokenHash: string) {
    if (
      c.req.header("content-type")?.split(";")[0]?.trim().toLowerCase() !==
      "application/json"
    )
      return invalid(c);
    const raw = await readBoundedRequestBody(c.req.raw, 16384);
    if (!raw.ok) {
      if (raw.kind === "too_large")
        return c.json(
          {
            error: {
              code: "PAYLOAD_TOO_LARGE",
              message: "invitation body exceeds 16384 bytes",
            },
          },
          413,
        );
      return invalid(c);
    }
    let json: unknown;
    try {
      json = JSON.parse(
        new TextDecoder("utf-8", { fatal: true }).decode(raw.bytes),
      );
    } catch {
      return invalid(c);
    }
    const parsed =
      await redeemContract.inputStandardSchema["~standard"].validate(json);
    if (parsed.issues !== undefined) return invalid(c);
    const body = parsed.value;
    const domain =
      body.domain === undefined ? null : parseVerificationDomain(body.domain);
    if (domain !== null && !domain.ok) return invalid(c);
    const verification =
      domain === null
        ? null
        : {
            domain: domain.value,
            challenge: randomBytes(32).toString("base64url"),
            status: "unverified" as const,
            wellKnownUrl: wellKnownUrl(domain.value),
          };
    const credential = generateExternalContactToken();
    const result = await deps.runtime.redeemInvitation({
      tokenHash,
      idempotencyKey: body.idempotencyKey,
      payloadHash: hashBearerToken(canonicalRedeemPayload(body)),
      displayName: body.displayName,
      externalIdentifier: body.externalIdentifier,
      description: body.description ?? null,
      handle: body.handle ?? null,
      domain: verification?.domain ?? null,
      domainChallenge: verification?.challenge ?? null,
      credentialTokenHash: credential.tokenHash,
      credentialTokenHint: credential.tokenHint,
    });
    if (!result.ok) {
      if (result.error._tag === "QuotaExceeded")
        return c.json(
          {
            error: {
              code: "QUOTA_EXCEEDED",
              message: "workspace connection quota exceeded",
            },
          },
          409,
        );
      if (result.error._tag === "StorageUnavailable")
        return storageUnavailable(c);
      if (result.error._tag === "InvalidInput") return invalid(c);
      return unavailable(c);
    }
    const redeemed = result.value;
    if (redeemed.status === "already_redeemed") {
      const replay = await replayContract.outputStandardSchema[
        "~standard"
      ].validate({
        status: redeemed.status,
        contactStatus: redeemed.contactStatus,
      });
      if (replay.issues !== undefined) return storageUnavailable(c);
      return c.json(replay.value, 200);
    }
    const response = await redeemContract.outputStandardSchema[
      "~standard"
    ].validate({
      status: redeemed.status,
      contact: redeemed.contact,
      credential: {
        token: credential.rawToken,
        expiresAt: redeemed.credentialExpiresAt?.toISOString() ?? null,
      },
      domainVerification: verification,
    });
    if (response.issues !== undefined) return storageUnavailable(c);
    return c.json(response.value, 201);
  }
}
