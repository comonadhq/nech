import type {
  RevokeCredentialInputDto,
  RotateCredentialInputDto,
  SetSigningSecretInputDto,
} from "@nech/contracts";
import type { NextRequest, NextResponse } from "next/server";
import {
  listConnectionCredentials,
  listConnectionSigningSecrets,
  revokeConnectionCredential,
  revokeConnectionSigningSecret,
  rotateConnectionCredential,
  setConnectionSigningSecret,
  type ApiCallResult,
} from "./api-client";
import { UUID_PATTERN } from "./return-url";
import {
  jsonError,
  readJsonBody,
  readOptionalJsonBody,
  relayApiResult,
  requireSameOrigin,
  resolveWorkspaceAdminRouteContext,
  resolveWorkspaceRouteContext,
} from "./route-helpers";
import { isRecord } from "./shared";

const SECRET_RESPONSE_HEADERS: Readonly<Record<string, string>> = {
  "Referrer-Policy": "no-referrer",
};

export interface ConnectionsBffDeps {
  readonly resolveAdmin: typeof resolveWorkspaceAdminRouteContext;
  readonly resolveMember?: typeof resolveWorkspaceRouteContext;
  readonly listCredentials: (
    accessToken: string,
    workspaceId: string,
    connectionId: string,
    options?: { readonly signal?: AbortSignal },
  ) => Promise<
    ApiCallResult<{
      readonly credentials: readonly { readonly credentialId: string }[];
    }>
  >;
  readonly listSigningSecrets: (
    accessToken: string,
    workspaceId: string,
    connectionId: string,
    options?: { readonly signal?: AbortSignal },
  ) => Promise<
    ApiCallResult<{
      readonly secrets: readonly { readonly secretId: string }[];
    }>
  >;
  readonly rotateCredential: (
    accessToken: string,
    workspaceId: string,
    input: RotateCredentialInputDto,
    options?: { readonly signal?: AbortSignal },
  ) => Promise<ApiCallResult<unknown>>;
  readonly revokeCredential: (
    accessToken: string,
    workspaceId: string,
    input: RevokeCredentialInputDto,
    options?: { readonly signal?: AbortSignal },
  ) => Promise<ApiCallResult<unknown>>;
  readonly revokeSigningSecret: (
    accessToken: string,
    workspaceId: string,
    secretId: string,
    options?: { readonly signal?: AbortSignal },
  ) => Promise<ApiCallResult<unknown>>;
  readonly setSigningSecret?: (
    accessToken: string,
    workspaceId: string,
    input: SetSigningSecretInputDto,
    options?: { readonly signal?: AbortSignal },
  ) => Promise<ApiCallResult<unknown>>;
}

const DEFAULT_DEPS: ConnectionsBffDeps = {
  resolveAdmin: resolveWorkspaceAdminRouteContext,
  resolveMember: resolveWorkspaceRouteContext,
  listCredentials: listConnectionCredentials,
  listSigningSecrets: listConnectionSigningSecrets,
  rotateCredential: rotateConnectionCredential,
  revokeCredential: revokeConnectionCredential,
  revokeSigningSecret: revokeConnectionSigningSecret,
  setSigningSecret: setConnectionSigningSecret,
};

export async function handleRotateCredentialPost(
  request: NextRequest,
  params: {
    readonly workspaceSlug: string;
    readonly connectionId: string;
    readonly credentialId: string;
  },
  deps: ConnectionsBffDeps = DEFAULT_DEPS,
): Promise<NextResponse> {
  const originDenied = requireSameOrigin(request, SECRET_RESPONSE_HEADERS);
  if (originDenied !== null) return originDenied;

  const { workspaceSlug, connectionId, credentialId } = params;
  if (!UUID_PATTERN.test(connectionId) || !UUID_PATTERN.test(credentialId)) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "invalid connectionId or credentialId",
      SECRET_RESPONSE_HEADERS,
    );
  }

  const resolveCaller = deps.resolveMember ?? deps.resolveAdmin;
  const resolved = await resolveCaller(
    workspaceSlug,
    request.signal,
    SECRET_RESPONSE_HEADERS,
  );
  if (!resolved.ok) return resolved.response;

  let overlapSeconds: number | undefined;
  const parsed = await readOptionalJsonBody(request, SECRET_RESPONSE_HEADERS);
  if (!parsed.ok) return parsed.response;
  if (parsed.body !== undefined) {
    if (!isRecord(parsed.body)) {
      return jsonError(
        400,
        "INVALID_INPUT",
        "request body must be a JSON object",
        SECRET_RESPONSE_HEADERS,
      );
    }
    if (parsed.body.overlapSeconds !== undefined) {
      if (
        typeof parsed.body.overlapSeconds !== "number" ||
        !Number.isSafeInteger(parsed.body.overlapSeconds)
      ) {
        return jsonError(
          400,
          "INVALID_INPUT",
          "overlapSeconds must be an integer",
          SECRET_RESPONSE_HEADERS,
        );
      }
      overlapSeconds = parsed.body.overlapSeconds;
    }
  }

  const listed = await deps.listCredentials(
    resolved.accessToken,
    resolved.workspaceId,
    connectionId,
    { signal: request.signal },
  );
  if (!listed.ok) {
    return relayApiResult(listed, SECRET_RESPONSE_HEADERS);
  }
  if (
    !listed.data.credentials.some((item) => item.credentialId === credentialId)
  ) {
    return jsonError(
      404,
      "CONVERSATION_UNAVAILABLE",
      "credential not found for connection",
      SECRET_RESPONSE_HEADERS,
    );
  }

  const result = await deps.rotateCredential(
    resolved.accessToken,
    resolved.workspaceId,
    {
      credentialId,
      ...(overlapSeconds !== undefined ? { overlapSeconds } : {}),
    },
    { signal: request.signal },
  );
  return relayApiResult(result, SECRET_RESPONSE_HEADERS);
}

export async function handleRevokeCredentialPost(
  request: NextRequest,
  params: {
    readonly workspaceSlug: string;
    readonly connectionId: string;
    readonly credentialId: string;
  },
  deps: ConnectionsBffDeps = DEFAULT_DEPS,
): Promise<NextResponse> {
  const originDenied = requireSameOrigin(request);
  if (originDenied !== null) return originDenied;

  const { workspaceSlug, connectionId, credentialId } = params;
  if (!UUID_PATTERN.test(connectionId) || !UUID_PATTERN.test(credentialId)) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "invalid connectionId or credentialId",
    );
  }

  const resolveCaller = deps.resolveMember ?? deps.resolveAdmin;
  const resolved = await resolveCaller(workspaceSlug, request.signal);
  if (!resolved.ok) return resolved.response;

  let reason: string | undefined;
  const parsed = await readOptionalJsonBody(request);
  if (!parsed.ok) return parsed.response;
  if (parsed.body !== undefined) {
    if (!isRecord(parsed.body)) {
      return jsonError(
        400,
        "INVALID_INPUT",
        "request body must be a JSON object",
      );
    }
    if (parsed.body.reason !== undefined) {
      if (typeof parsed.body.reason !== "string") {
        return jsonError(400, "INVALID_INPUT", "reason must be a string");
      }
      if (parsed.body.reason.trim() !== "") {
        reason = parsed.body.reason.trim();
      }
    }
  }

  const listed = await deps.listCredentials(
    resolved.accessToken,
    resolved.workspaceId,
    connectionId,
    { signal: request.signal },
  );
  if (!listed.ok) {
    return relayApiResult(listed);
  }
  if (
    !listed.data.credentials.some((item) => item.credentialId === credentialId)
  ) {
    return jsonError(
      404,
      "CONVERSATION_UNAVAILABLE",
      "credential not found for connection",
    );
  }

  const result = await deps.revokeCredential(
    resolved.accessToken,
    resolved.workspaceId,
    {
      credentialId,
      ...(reason !== undefined ? { reason } : {}),
    },
    { signal: request.signal },
  );
  return relayApiResult(result);
}

export async function handleRevokeSigningSecretPost(
  request: NextRequest,
  params: {
    readonly workspaceSlug: string;
    readonly connectionId: string;
    readonly secretId: string;
  },
  deps: ConnectionsBffDeps = DEFAULT_DEPS,
): Promise<NextResponse> {
  const originDenied = requireSameOrigin(request);
  if (originDenied !== null) return originDenied;

  const { workspaceSlug, connectionId, secretId } = params;
  if (!UUID_PATTERN.test(connectionId) || !UUID_PATTERN.test(secretId)) {
    return jsonError(400, "INVALID_INPUT", "invalid connectionId or secretId");
  }

  const resolveCaller = deps.resolveMember ?? deps.resolveAdmin;
  const resolved = await resolveCaller(workspaceSlug, request.signal);
  if (!resolved.ok) return resolved.response;

  const listed = await deps.listSigningSecrets(
    resolved.accessToken,
    resolved.workspaceId,
    connectionId,
    { signal: request.signal },
  );
  if (!listed.ok) {
    return relayApiResult(listed);
  }
  if (!listed.data.secrets.some((item) => item.secretId === secretId)) {
    return jsonError(
      404,
      "CONVERSATION_UNAVAILABLE",
      "signing secret not found for connection",
    );
  }

  const result = await deps.revokeSigningSecret(
    resolved.accessToken,
    resolved.workspaceId,
    secretId,
    { signal: request.signal },
  );
  return relayApiResult(result);
}

export async function handleSetSigningSecretPost(
  request: NextRequest,
  params: {
    readonly workspaceSlug: string;
    readonly connectionId: string;
  },
  deps: ConnectionsBffDeps = DEFAULT_DEPS,
): Promise<NextResponse> {
  const originDenied = requireSameOrigin(request, SECRET_RESPONSE_HEADERS);
  if (originDenied !== null) return originDenied;

  const { workspaceSlug, connectionId } = params;
  if (!UUID_PATTERN.test(connectionId)) {
    return jsonError(
      400,
      "INVALID_INPUT",
      "invalid connectionId",
      SECRET_RESPONSE_HEADERS,
    );
  }

  const resolveCaller = deps.resolveMember ?? deps.resolveAdmin;
  const resolved = await resolveCaller(
    workspaceSlug,
    request.signal,
    SECRET_RESPONSE_HEADERS,
  );
  if (!resolved.ok) return resolved.response;

  const parsed = await readJsonBody(request, SECRET_RESPONSE_HEADERS);
  if (!parsed.ok) return parsed.response;
  const body = parsed.body;
  if (
    !isRecord(body) ||
    (body.purpose !== "inbound_verify" && body.purpose !== "outbound_sign")
  ) {
    return jsonError(
      400,
      "INVALID_INPUT",
      'purpose must be "inbound_verify" or "outbound_sign"',
      SECRET_RESPONSE_HEADERS,
    );
  }

  let overlapSeconds: number | undefined;
  if (body.overlapSeconds !== undefined) {
    if (
      typeof body.overlapSeconds !== "number" ||
      !Number.isSafeInteger(body.overlapSeconds)
    ) {
      return jsonError(
        400,
        "INVALID_INPUT",
        "overlapSeconds must be an integer",
        SECRET_RESPONSE_HEADERS,
      );
    }
    overlapSeconds = body.overlapSeconds;
  }

  let secret: string | undefined;
  if (body.purpose === "inbound_verify") {
    if (typeof body.secret !== "string" || body.secret.trim() === "") {
      return jsonError(
        400,
        "INVALID_INPUT",
        "secret is required for inbound_verify signing secrets",
        SECRET_RESPONSE_HEADERS,
      );
    }
    secret = body.secret.trim();
  } else if (body.secret !== undefined) {
    if (typeof body.secret !== "string") {
      return jsonError(
        400,
        "INVALID_INPUT",
        "outbound_sign secret must be a whsec_ string",
        SECRET_RESPONSE_HEADERS,
      );
    }
    const trimmed = body.secret.trim();
    if (trimmed === "" || !trimmed.startsWith("whsec_") || /\s/.test(trimmed)) {
      return jsonError(
        400,
        "INVALID_INPUT",
        "outbound_sign secret must start with whsec_",
        SECRET_RESPONSE_HEADERS,
      );
    }
    secret = trimmed;
  }

  const submit = deps.setSigningSecret ?? setConnectionSigningSecret;
  const result = await submit(
    resolved.accessToken,
    resolved.workspaceId,
    {
      connectionId,
      purpose: body.purpose,
      ...(secret !== undefined ? { secret } : {}),
      ...(overlapSeconds !== undefined ? { overlapSeconds } : {}),
    },
    { signal: request.signal },
  );
  return relayApiResult(result, SECRET_RESPONSE_HEADERS);
}
