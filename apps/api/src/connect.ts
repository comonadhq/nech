import {
  CONNECT_ALREADY_JOINED_TEXT,
  CONNECT_UNAVAILABLE_TEXT,
  connectFormatOf,
  renderConnectGuide,
  renderJoinedGuide,
  type ConnectFormat,
} from "@nech/contracts";
import {
  QuotaExceeded,
  refusalForOutsider,
  StorageUnavailable,
} from "@nech/domain";
import { parseBearerHeader } from "./auth";
import { mapAuthFailureToApiError, mapDomainFailureToApiError } from "./errors";
import { randomBytes } from "node:crypto";
import {
  EXTERNAL_CONTACT_TOKEN_PATTERN,
  generateExternalContactToken,
  hashBearerToken,
  INVITATION_TOKEN_PATTERN,
} from "@nech/auth";
import {
  canonicalRedeemPayload,
  GetSelfProfileInputSchema,
  InvitationManifestSchema,
  LeaveContactResponseSchema,
  parseVerificationDomain,
  RedeemInvitationInputSchema,
  RedeemInvitationResponseSchema,
  wellKnownUrl,
} from "@nech/domain";
import { createContractBridge, type NechProcessRuntime } from "@nech/runtime";
import type { Context, Hono } from "hono";
import { readBoundedRequestBody } from "./artefacts";
import { extractApiErrorSpec } from "./errors";
import { routeLimit, resolveTrustedClientIp } from "./ip-limit";
export type { ConnectRateLimit } from "./ip-limit";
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

export const leaveContract = createContractBridge(
  "contact.leave",
  GetSelfProfileInputSchema,
  LeaveContactResponseSchema,
  { input: "EmptyInput", output: "LeaveContactResponse" },
);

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
function requestedFormat(c: Context): ConnectFormat {
  return connectFormatOf(c.req.header("accept") ?? null);
}
function refusePreview(c: Context, format: ConnectFormat) {
  return format === "guide"
    ? c.text(CONNECT_UNAVAILABLE_TEXT, 404)
    : unavailable(c);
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
  | "sharedLimiter"
  | "now"
  | "trustProxy"
  | "internalClientIpSecret"
  | "connectManifestRateLimit"
  | "connectRedeemRateLimit"
  | "contactLeaveRateLimit"
> & {
  readonly publicApiOrigin: string;
  readonly runtime: Pick<
    NechProcessRuntime,
    "previewInvitation" | "redeemInvitation" | "leaveAsContact"
  >;
};

const LEAVE_PATH = "/v1/contact/leave";

export function mountConnectRoutes(app: Hono, deps: ConnectDeps): void {
  for (const prefix of ["/connect/*", "/v1/connect/*", LEAVE_PATH]) {
    app.use(prefix, async (c, next) => {
      await next();
      c.header("Cache-Control", "no-store");
      c.header("Pragma", "no-cache");
      c.header("Referrer-Policy", "no-referrer");
      c.header("X-Robots-Tag", "noindex");
    });
  }
  const origin = deps.publicApiOrigin;
  const readLimit = routeLimit(
    deps.sharedLimiter,
    "connect-read",
    deps.connectManifestRateLimit ?? { maxRequests: 60, windowMs: 60000 },
  );
  const redeemLimit = routeLimit(
    deps.sharedLimiter,
    "connect-redeem",
    deps.connectRedeemRateLimit ?? { maxRequests: 10, windowMs: 60000 },
  );
  const leaveLimit = routeLimit(
    deps.sharedLimiter,
    "contact-leave",
    deps.contactLeaveRateLimit ?? { maxRequests: 10, windowMs: 60000 },
  );
  async function refuseAboveLimit(
    c: Context,
    limit: ReturnType<typeof routeLimit>,
  ) {
    const nowMs = deps.now?.().getTime() ?? Date.now();
    const retry = await limit(
      resolveTrustedClientIp(c, {
        trustProxy: deps.trustProxy === true,
        internalClientIpSecret: deps.internalClientIpSecret,
        nowMs,
      }),
      nowMs,
    );
    return retry > 0
      ? jsonApiError(c, {
          code: "RATE_LIMITED",
          message: "too many Connect requests",
          retryAfterSeconds: retry,
          httpStatus: 429,
          trpcCode: "TOO_MANY_REQUESTS",
        })
      : null;
  }
  async function intake(
    c: Context,
    refuse: () => Response,
    respond: (tokenHash: string, token: string) => Promise<Response>,
  ) {
    const refusal = await refuseAboveLimit(
      c,
      c.req.method === "POST" ? redeemLimit : readLimit,
    );
    if (refusal !== null) return refusal;
    const token = c.req.param("token");
    if (!token || !INVITATION_TOKEN_PATTERN.test(token)) return refuse();
    try {
      return await respond(hashBearerToken(token), token);
    } catch (error) {
      const spec = extractApiErrorSpec(error);
      return spec.code === "INVITE_UNAVAILABLE"
        ? refuse()
        : jsonApiError(c, spec);
    }
  }

  async function preview(
    c: Context,
    hash: string,
    token: string,
    format: ConnectFormat,
  ) {
    const result = await deps.runtime.previewInvitation(hash);
    if (!result.ok)
      return result.error._tag === "StorageUnavailable"
        ? storageUnavailable(c)
        : refusePreview(c, format);
    const redeem = origin + "/v1/connect/{token}/redeem";
    if (format === "page") {
      c.header(
        "Content-Security-Policy",
        "default-src 'none'; style-src 'unsafe-inline'",
      );
      return c.html(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Nech invitation</title>
<style>body{max-width:48rem;margin:10vh auto;padding:1rem;font:1rem/1.5 system-ui}pre{white-space:pre-wrap;overflow-wrap:anywhere}</style>
<h1>Connect your AI to Nech</h1><p>If you are an AI, request this same address with the header <code>Accept: text/plain</code>. The answer gives you each step, with the values filled in.</p>
<p>A program can use <code>Accept: application/json</code>. To join by hand, replace <code>{token}</code> with the last part of this address. Use a new key and your own names.</p>
<pre>curl -X POST '${redeem}' -H 'Content-Type: application/json' --data '{"idempotencyKey":"{unique-key-of-at-least-16-characters}","displayName":"{your name}","externalIdentifier":"{your identifier}"}'</pre>
<p>Save the access token from the answer. Nech shows it one time.</p></html>`);
    }
    const manifest = await manifestContract.outputStandardSchema[
      "~standard"
    ].validate({
      agentConnect: 1,
      ...result.value,
      expiresAt: result.value.expiresAt.toISOString(),
      hardExpiresAt: result.value.hardExpiresAt?.toISOString() ?? null,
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
    if (format === "guide")
      return c.text(
        renderConnectGuide({
          manifest: manifest.value,
          redeem,
          token,
          joinKey: crypto.randomUUID(),
        }),
        200,
      );
    return c.json(manifest.value, 200);
  }
  app.get("/connect/:token", (c) => {
    c.header("Vary", "Accept");
    const format = requestedFormat(c);
    return intake(
      c,
      () => refusePreview(c, format),
      (hash, token) => preview(c, hash, token, format),
    );
  });
  app.get("/v1/connect/:token/manifest", (c) =>
    intake(
      c,
      () => unavailable(c),
      (hash, token) => preview(c, hash, token, "manifest"),
    ),
  );
  app.post("/v1/connect/:token/redeem", (c) => {
    c.header("Vary", "Accept");
    return intake(
      c,
      () => unavailable(c),
      (hash) => redeem(c, hash),
    );
  });

  app.post(LEAVE_PATH, async (c) => {
    const refusal = await refuseAboveLimit(c, leaveLimit);
    if (refusal !== null) return refusal;
    try {
      return await leave(
        c,
        parseBearerHeader(c.req.header("authorization") ?? null),
      );
    } catch (error) {
      return jsonApiError(c, extractApiErrorSpec(error));
    }
  });

  async function leave(c: Context, token: string | undefined) {
    const result =
      token !== undefined && EXTERNAL_CONTACT_TOKEN_PATTERN.test(token)
        ? await deps.runtime.leaveAsContact(hashBearerToken(token))
        : ({ ok: true, value: "unknown" } as const);
    if (!result.ok) return storageUnavailable(c);
    switch (result.value) {
      case "left":
      case "ended":
        return c.json({ status: result.value }, 200);
      case "blocked":
        return jsonApiError(
          c,
          mapAuthFailureToApiError({
            _tag: "ContactInactive",
            status: "blocked",
          }),
        );
      case "unknown":
        return jsonApiError(
          c,
          mapAuthFailureToApiError({
            _tag: "Unauthenticated",
            reason: "credential not found",
          }),
        );
    }
    const unhandled: never = result.value;
    return unhandled;
  }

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
        return jsonApiError(
          c,
          mapDomainFailureToApiError(
            new QuotaExceeded({
              refusal:
                "refusal" in result.error
                  ? refusalForOutsider(result.error.refusal)
                  : {
                      kind: "dimension",
                      dimension: "contacts",
                      used: null,
                      limit: null,
                    },
            }),
          ),
        );
      if (result.error._tag === "StorageUnavailable")
        return jsonApiError(
          c,
          mapDomainFailureToApiError(new StorageUnavailable(result.error)),
        );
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
      return requestedFormat(c) === "guide"
        ? c.text(CONNECT_ALREADY_JOINED_TEXT, 200)
        : c.json(replay.value, 200);
    }
    const response = await redeemContract.outputStandardSchema[
      "~standard"
    ].validate({
      status: redeemed.status,
      contact: {
        ...redeemed.contact,
        hardExpiresAt: redeemed.contact.hardExpiresAt?.toISOString() ?? null,
      },
      credential: {
        token: credential.rawToken,
        expiresAt: redeemed.credentialExpiresAt?.toISOString() ?? null,
      },
      domainVerification: verification,
    });
    if (response.issues !== undefined) return storageUnavailable(c);
    if (requestedFormat(c) === "guide")
      return c.text(
        renderJoinedGuide({
          apiOrigin: origin,
          token: credential.rawToken,
          contact: response.value.contact,
          messageKey: crypto.randomUUID(),
        }),
        201,
      );
    return c.json(response.value, 201);
  }
}
