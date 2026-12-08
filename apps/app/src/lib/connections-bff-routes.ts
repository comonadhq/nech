import type {
  RevokeCredentialInputDto,
  RotateCredentialInputDto,
} from "@nech/contracts";
import type { NextRequest, NextResponse } from "next/server";
import {
  listConnectionCredentials,
  listConnectionSigningSecrets,
  revokeConnectionCredential,
  revokeConnectionSigningSecret,
  rotateConnectionCredential,
  type ApiCallResult,
} from "./api-client";
import { UUID_PATTERN } from "./return-url";
import {
  jsonError,
  readOptionalJsonBody,
  relayApiResult,
  requireSameOrigin,
  resolveWorkspaceAdminRouteContext,
} from "./route-helpers";
import { isRecord } from "./shared";

const SECRET_RESPONSE_HEADERS: Readonly<Record<string, string>> = {
  "Referrer-Policy": "no-referrer",
};

export interface ConnectionsBffDeps {
  readonly resolveAdmin: typeof resolveWorkspaceAdminRouteContext;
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
}

const DEFAULT_DEPS: ConnectionsBffDeps = {
  resolveAdmin: resolveWorkspaceAdminRouteContext,
  listCredentials: listConnectionCredentials,
  listSigningSecrets: listConnectionSigningSecrets,
  rotateCredential: rotateConnectionCredential,
  revokeCredential: revokeConnectionCredential,
  revokeSigningSecret: revokeConnectionSigningSecret,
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

  const resolved = await deps.resolveAdmin(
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

  const resolved = await deps.resolveAdmin(workspaceSlug, request.signal);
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

  const resolved = await deps.resolveAdmin(workspaceSlug, request.signal);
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
