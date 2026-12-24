import { timingSafeEqual } from "node:crypto";
import type { ApproveOAuthInputDto } from "@nech/contracts";
import { NextResponse, type NextRequest } from "next/server";
import {
  approveOAuthAuthorization,
  validateOAuthAuthorize,
  type ParticipantScopeDto,
} from "./api-client";
import { extractOriginalClientIp } from "./client-ip-attestation";
import { isParticipantScopeDto } from "./connections-model";
import { buildOAuthDenyDescription } from "./oauth-consent-model";
import {
  buildClearPendingOAuthCookieOptions,
  computePendingOAuthRequestFingerprint,
  decodePendingOAuthCookie,
  getPendingOAuthCookieName,
  OAUTH_SECURITY_HEADERS,
  type PendingOAuthRequestParams,
} from "./oauth-cookie";
import { UUID_PATTERN } from "./return-url";
import { jsonError, readJsonBody, requireSameOrigin } from "./route-helpers";
import { isRecord } from "./shared";
import { getAccessToken } from "./supabase-server";

export interface OAuthDecisionRouteDeps {
  readonly getAccessToken: typeof getAccessToken;
  readonly validateOAuthAuthorize: typeof validateOAuthAuthorize;
  readonly approveOAuthAuthorization: typeof approveOAuthAuthorization;
}

const DEFAULT_DEPS: OAuthDecisionRouteDeps = {
  getAccessToken,
  validateOAuthAuthorize,
  approveOAuthAuthorization,
};

function readStrictOptionalString(
  record: Readonly<Record<string, unknown>>,
  key: string,
):
  | { readonly ok: true; readonly value: string | undefined }
  | { readonly ok: false } {
  const value = record[key];
  if (value === undefined) {
    return { ok: true, value: undefined };
  }
  if (typeof value !== "string" || value === "") {
    return { ok: false };
  }
  return { ok: true, value };
}

function readRequiredString(
  record: Readonly<Record<string, unknown>>,
  key: string,
): string | undefined {
  const value = record[key];
  return typeof value === "string" && value !== "" ? value : undefined;
}

function withClearedOAuthCookie(response: NextResponse): NextResponse {
  response.cookies.set(
    getPendingOAuthCookieName(),
    "",
    buildClearPendingOAuthCookieOptions(),
  );
  return response;
}

function parseInlineOAuthParams(
  raw: unknown,
): PendingOAuthRequestParams | undefined {
  if (!isRecord(raw)) return undefined;
  const clientId = readRequiredString(raw, "client_id");
  const redirectUri = readRequiredString(raw, "redirect_uri");
  const responseType = readRequiredString(raw, "response_type");
  const codeChallenge = readRequiredString(raw, "code_challenge");
  const codeChallengeMethod = readRequiredString(raw, "code_challenge_method");
  const scope = readStrictOptionalString(raw, "scope");
  const resource = readStrictOptionalString(raw, "resource");
  const state = readStrictOptionalString(raw, "state");
  if (
    clientId === undefined ||
    redirectUri === undefined ||
    responseType === undefined ||
    codeChallenge === undefined ||
    codeChallengeMethod === undefined ||
    !scope.ok ||
    !resource.ok ||
    !state.ok
  ) {
    return undefined;
  }
  return {
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: responseType,
    code_challenge: codeChallenge,
    code_challenge_method: codeChallengeMethod,
    ...(scope.value !== undefined ? { scope: scope.value } : {}),
    ...(resource.value !== undefined ? { resource: resource.value } : {}),
    ...(state.value !== undefined ? { state: state.value } : {}),
  };
}

function parseApproveTarget(
  raw: unknown,
): ApproveOAuthInputDto["target"] | undefined {
  if (!isRecord(raw) || typeof raw.mode !== "string") return undefined;
  switch (raw.mode) {
    case "existing": {
      if (
        typeof raw.connectionId !== "string" ||
        !UUID_PATTERN.test(raw.connectionId)
      ) {
        return undefined;
      }
      return { mode: "existing", connectionId: raw.connectionId };
    }
    case "create": {
      if (
        typeof raw.displayName !== "string" ||
        raw.displayName.trim().length === 0 ||
        (raw.participantKind !== "agent" && raw.participantKind !== "service")
      ) {
        return undefined;
      }
      const provider =
        typeof raw.provider === "string" && raw.provider.trim() !== ""
          ? raw.provider.trim()
          : undefined;
      return {
        mode: "create",
        displayName: raw.displayName.trim(),
        participantKind: raw.participantKind,
        ...(provider !== undefined ? { provider } : {}),
      };
    }
    case "existing-participant": {
      if (
        typeof raw.participantId !== "string" ||
        !UUID_PATTERN.test(raw.participantId)
      ) {
        return undefined;
      }
      const provider =
        typeof raw.provider === "string" && raw.provider.trim() !== ""
          ? raw.provider.trim()
          : undefined;
      return {
        mode: "existing-participant",
        participantId: raw.participantId,
        ...(provider !== undefined ? { provider } : {}),
      };
    }
    default:
      return undefined;
  }
}

export async function handleOAuthDecisionPost(
  request: NextRequest,
  deps: OAuthDecisionRouteDeps = DEFAULT_DEPS,
): Promise<NextResponse> {
  const originDenied = requireSameOrigin(request, OAUTH_SECURITY_HEADERS);
  if (originDenied !== null) return originDenied;

  const session = await deps.getAccessToken();
  if (!session.authenticated) {
    if (session.reason === "auth_unavailable") {
      return jsonError(
        503,
        "STORAGE_UNAVAILABLE",
        "authentication service temporarily unavailable",
        OAUTH_SECURITY_HEADERS,
      );
    }
    return jsonError(
      401,
      "UNAUTHENTICATED",
      "authentication required",
      OAUTH_SECURITY_HEADERS,
    );
  }

  const parsedBody = await readJsonBody(request, OAUTH_SECURITY_HEADERS);
  if (!parsedBody.ok) return parsedBody.response;
  const body = parsedBody.body;
  if (!isRecord(body)) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "OAuth decision payload must be a JSON object",
      OAUTH_SECURITY_HEADERS,
    );
  }

  const decision = body.decision;
  if (decision !== "approve" && decision !== "deny") {
    return jsonError(
      400,
      "INVALID_INPUT",
      'decision must be "approve" or "deny"',
      OAUTH_SECURITY_HEADERS,
    );
  }

  const source = body.source === "cookie" ? "cookie" : "inline";
  let oauthParams: PendingOAuthRequestParams;
  if (source === "cookie") {
    const providedFingerprint =
      typeof body.requestFingerprint === "string"
        ? body.requestFingerprint.trim()
        : "";
    if (providedFingerprint === "") {
      return jsonError(
        400,
        "INVALID_INPUT",
        "missing requestFingerprint for cookie-backed OAuth decision",
        OAUTH_SECURITY_HEADERS,
      );
    }
    const rawCookie = request.cookies.get(getPendingOAuthCookieName())?.value;
    const decoded = decodePendingOAuthCookie(rawCookie);
    if (!decoded.ok) {
      return withClearedOAuthCookie(
        jsonError(
          400,
          "INVALID_INPUT",
          decoded.reason === "expired"
            ? "This sign-in expired. Start the sign-in again from your AI."
            : "Nech has no sign-in to continue. Start the sign-in again from your AI.",
          OAUTH_SECURITY_HEADERS,
        ),
      );
    }
    const expectedFingerprint = computePendingOAuthRequestFingerprint(
      decoded.value,
    );
    const providedBuf = Buffer.from(providedFingerprint, "utf8");
    const expectedBuf = Buffer.from(expectedFingerprint, "utf8");
    if (
      providedBuf.length !== expectedBuf.length ||
      !timingSafeEqual(providedBuf, expectedBuf)
    ) {
      return jsonError(
        409,
        "CONFLICT",
        "Pending authorization request changed in another tab. Refresh this page to review the current client.",
        OAUTH_SECURITY_HEADERS,
      );
    }
    oauthParams = decoded.value;
  } else {
    const inlineParams = parseInlineOAuthParams(body.request);
    if (inlineParams === undefined) {
      return jsonError(
        400,
        "INVALID_INPUT",
        "missing required OAuth authorization parameters",
        OAUTH_SECURITY_HEADERS,
      );
    }
    oauthParams = inlineParams;
  }

  const maybeClearOAuthCookie = (response: NextResponse): NextResponse =>
    source === "cookie" ? withClearedOAuthCookie(response) : response;

  const clientIp = extractOriginalClientIp(request.headers);
  const requestOptions = {
    signal: request.signal,
    ...(clientIp !== undefined ? { clientIp } : {}),
  };

  const validated = await deps.validateOAuthAuthorize(
    oauthParams,
    requestOptions,
  );
  if (!validated.ok) {
    return jsonError(
      validated.status,
      validated.code,
      validated.message,
      OAUTH_SECURITY_HEADERS,
    );
  }
  if (!validated.data.valid) {
    if (validated.data.redirectAllowed) {
      return maybeClearOAuthCookie(
        NextResponse.json(
          { ok: true, redirectTo: validated.data.redirectTo },
          { status: 200, headers: OAUTH_SECURITY_HEADERS },
        ),
      );
    }
    return maybeClearOAuthCookie(
      jsonError(
        400,
        "INVALID_INPUT",
        validated.data.errorDescription,
        OAUTH_SECURITY_HEADERS,
      ),
    );
  }

  if (decision === "deny") {
    const denyUrl = new URL(validated.data.redirectUri);
    denyUrl.searchParams.set("error", "access_denied");
    denyUrl.searchParams.set("error_description", buildOAuthDenyDescription());
    if (validated.data.state !== undefined) {
      denyUrl.searchParams.set("state", validated.data.state);
    }
    return maybeClearOAuthCookie(
      NextResponse.json(
        { ok: true, redirectTo: denyUrl.toString() },
        { status: 200, headers: OAUTH_SECURITY_HEADERS },
      ),
    );
  }

  const workspaceId =
    typeof body.workspaceId === "string" ? body.workspaceId.trim() : "";
  if (!UUID_PATTERN.test(workspaceId)) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "a valid workspaceId is required",
      OAUTH_SECURITY_HEADERS,
    );
  }

  const rawScopes = body.scopes;
  if (!Array.isArray(rawScopes) || rawScopes.length === 0) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "select at least one scope to approve",
      OAUTH_SECURITY_HEADERS,
    );
  }
  const chosenScopes: ParticipantScopeDto[] = [];
  for (const item of rawScopes) {
    if (!isParticipantScopeDto(item) || !validated.data.scopes.includes(item)) {
      return jsonError(
        400,
        "INVALID_INPUT",
        "selected scopes must be within the requested scopes",
        OAUTH_SECURITY_HEADERS,
      );
    }
    if (!chosenScopes.includes(item)) {
      chosenScopes.push(item);
    }
  }
  const firstScope = chosenScopes[0];
  if (firstScope === undefined) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "select at least one scope to approve",
      OAUTH_SECURITY_HEADERS,
    );
  }
  const scopesTuple: readonly [ParticipantScopeDto, ...ParticipantScopeDto[]] =
    [firstScope, ...chosenScopes.slice(1)];

  const target = parseApproveTarget(body.target);
  if (target === undefined) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "select a valid existing MCP connection or new connection target",
      OAUTH_SECURITY_HEADERS,
    );
  }

  const approved = await deps.approveOAuthAuthorization(
    session.accessToken,
    workspaceId,
    {
      clientId: validated.data.clientId,
      redirectUri: validated.data.redirectUri,
      codeChallenge: validated.data.codeChallenge,
      codeChallengeMethod: "S256",
      resource: validated.data.resource,
      scopes: scopesTuple,
      ...(validated.data.state !== undefined
        ? { state: validated.data.state }
        : {}),
      target,
    },
    requestOptions,
  );
  if (!approved.ok) {
    return jsonError(
      approved.status,
      approved.code,
      approved.message,
      OAUTH_SECURITY_HEADERS,
    );
  }

  return maybeClearOAuthCookie(
    NextResponse.json(
      { ok: true, redirectTo: approved.data.redirectTo },
      { status: 200, headers: OAUTH_SECURITY_HEADERS },
    ),
  );
}
