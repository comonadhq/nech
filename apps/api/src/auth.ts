import {
  authenticateBearerToken,
  authenticateHumanJwt,
  authenticateMcpOAuthToken,
  isMcpAccessToken,
  isStreamTicket,
  listWorkspacesForHumanJwt,
  parseUserId,
  parseWorkspaceId,
  verifyHumanJwtSession,
  type AuthFailure,
  type CredentialLookupStore,
  type HumanJwtVerifier,
  type HumanWorkspaceMembership,
  type ParticipantPrincipal,
  type Result,
  verifiedEmailClaims,
  type VerifiedHumanJwtClaims,
  type WorkspaceId,
} from "@nech/auth";
import { isRecord } from "@nech/runtime";
import {
  createLocalJWKSet,
  createRemoteJWKSet,
  jwtVerify,
  type JSONWebKeySet,
} from "jose";

export type JoseJwtVerifierConfig =
  | {
      readonly mode: "jwks";
      readonly jwks: JSONWebKeySet;
      readonly issuer: string;
      readonly audience: string;
      readonly algorithms?: readonly string[];
    }
  | {
      readonly mode: "jwks-url";
      readonly jwksUrl: string;
      readonly issuer: string;
      readonly audience: string;
      readonly algorithms?: readonly string[];
    }
  | {
      readonly mode: "hs256";
      readonly hs256Secret: string;
      readonly issuer: string;
      readonly audience: string;
    };

const JOSE_UNAUTHENTICATED_CODES: ReadonlySet<string> = new Set([
  "ERR_JWT_EXPIRED",
  "ERR_JWT_CLAIM_VALIDATION_FAILED",
  "ERR_JWT_INVALID",
  "ERR_JWS_INVALID",
  "ERR_JWS_SIGNATURE_VERIFICATION_FAILED",
  "ERR_JWKS_NO_MATCHING_KEY",
  "ERR_JWKS_MULTIPLE_MATCHING_KEYS",
]);

function readErrorCode(error: unknown): string | undefined {
  if (isRecord(error) && typeof error.code === "string") {
    return error.code;
  }
  return undefined;
}

function buildKeySource(config: JoseJwtVerifierConfig): {
  readonly keySource:
    | ReturnType<typeof createLocalJWKSet>
    | ReturnType<typeof createRemoteJWKSet>
    | Uint8Array;
  readonly algorithms: string[];
} {
  switch (config.mode) {
    case "jwks":
      return {
        keySource: createLocalJWKSet(config.jwks),
        algorithms: [...(config.algorithms ?? ["ES256"])],
      };
    case "jwks-url":
      return {
        keySource: createRemoteJWKSet(new URL(config.jwksUrl)),
        algorithms: [...(config.algorithms ?? ["ES256"])],
      };
    case "hs256":
      return {
        keySource: new TextEncoder().encode(config.hs256Secret),
        algorithms: ["HS256"],
      };
    default: {
      const unhandled: never = config;
      return unhandled;
    }
  }
}

export function createJoseJwtVerifier(
  config: JoseJwtVerifierConfig,
): HumanJwtVerifier {
  const { keySource, algorithms } = buildKeySource(config);

  return {
    async verify(
      rawJwt: string,
      now: Date,
    ): Promise<Result<VerifiedHumanJwtClaims, AuthFailure>> {
      const trimmed = rawJwt.trim();
      if (trimmed.split(".").length !== 3) {
        return {
          ok: false,
          error: { _tag: "Unauthenticated", reason: "malformed jwt token" },
        };
      }
      try {
        const verified = await jwtVerify(trimmed, keySource, {
          issuer: config.issuer,
          audience: config.audience,
          algorithms,
          requiredClaims: ["exp", "sub"],
          currentDate: now,
        });
        if (
          typeof verified.payload.exp !== "number" ||
          !Number.isFinite(verified.payload.exp)
        ) {
          return {
            ok: false,
            error: { _tag: "Unauthenticated", reason: "jwt missing exp" },
          };
        }
        const sub = verified.payload.sub;
        if (typeof sub !== "string") {
          return {
            ok: false,
            error: { _tag: "Unauthenticated", reason: "jwt missing sub" },
          };
        }
        const parsedUser = parseUserId(sub);
        if (!parsedUser.ok) {
          return {
            ok: false,
            error: { _tag: "Unauthenticated", reason: "jwt invalid sub" },
          };
        }
        return {
          ok: true,
          value: {
            userId: parsedUser.value,
            ...verifiedEmailClaims(verified.payload),
            expiresAt: new Date(verified.payload.exp * 1000),
          },
        };
      } catch (error) {
        const code = readErrorCode(error);
        if (code !== undefined && JOSE_UNAUTHENTICATED_CODES.has(code)) {
          return {
            ok: false,
            error: { _tag: "Unauthenticated", reason: "invalid jwt token" },
          };
        }
        return {
          ok: false,
          error: {
            _tag: "AuthUnavailable",
            reason: "jwt verification key service unavailable",
          },
        };
      }
    },
  };
}

export interface RequestAuthDeps {
  readonly lookupStore: CredentialLookupStore;
  readonly jwtVerifier: HumanJwtVerifier;
  readonly now?: () => Date;
}

export function parseBearerHeader(
  headerValue: string | null,
): string | undefined {
  if (headerValue === null) return undefined;
  const match = /^Bearer\s+(\S+)$/i.exec(headerValue.trim());
  return match?.[1];
}

export async function authenticateHumanBootstrapRequest(
  headers: Headers,
  deps: RequestAuthDeps,
): Promise<Result<VerifiedHumanJwtClaims, AuthFailure>> {
  const token = parseBearerHeader(headers.get("authorization"));
  if (token === undefined) {
    return {
      ok: false,
      error: {
        _tag: "Unauthenticated",
        reason: "missing or malformed bearer authorization",
      },
    };
  }
  if (isStreamTicket(token)) {
    return {
      ok: false,
      error: {
        _tag: "Unauthenticated",
        reason: "stream tickets are valid only on GET /v1/realtime/events",
      },
    };
  }
  if (!isHumanToken(token)) {
    return {
      ok: false,
      error: {
        _tag: "Unauthenticated",
        reason: "human bearer jwt required",
      },
    };
  }
  const now = deps.now ?? (() => new Date());
  return verifyHumanJwtSession(deps.jwtVerifier, token, now);
}

const isHumanToken = (token: string) => token.split(".").length === 3;

export function isHumanRequest(headers: Headers): boolean {
  const token = parseBearerHeader(headers.get("authorization"));
  return token !== undefined && isHumanToken(token);
}

export async function discoverHumanWorkspacesRequest(
  headers: Headers,
  deps: RequestAuthDeps,
): Promise<Result<readonly HumanWorkspaceMembership[], AuthFailure>> {
  const token = parseBearerHeader(headers.get("authorization"));
  if (token === undefined) {
    return {
      ok: false,
      error: {
        _tag: "Unauthenticated",
        reason: "missing or malformed bearer authorization",
      },
    };
  }
  if (isStreamTicket(token)) {
    return {
      ok: false,
      error: {
        _tag: "Unauthenticated",
        reason: "stream tickets are valid only on GET /v1/realtime/events",
      },
    };
  }
  if (!isHumanToken(token)) {
    return {
      ok: false,
      error: {
        _tag: "Unauthenticated",
        reason: "human bearer jwt required",
      },
    };
  }
  const now = deps.now ?? (() => new Date());
  return listWorkspacesForHumanJwt(
    deps.jwtVerifier,
    deps.lookupStore,
    token,
    now,
  );
}

export async function authenticateHttpRequest(
  headers: Headers,
  deps: RequestAuthDeps,
): Promise<Result<ParticipantPrincipal, AuthFailure>> {
  const token = parseBearerHeader(headers.get("authorization"));
  if (token === undefined) {
    return {
      ok: false,
      error: {
        _tag: "Unauthenticated",
        reason: "missing or malformed bearer authorization",
      },
    };
  }
  if (isStreamTicket(token)) {
    return {
      ok: false,
      error: {
        _tag: "Unauthenticated",
        reason: "stream tickets are valid only on GET /v1/realtime/events",
      },
    };
  }
  const rawWorkspaceId = headers.get("x-nech-workspace-id");
  if (rawWorkspaceId === null || rawWorkspaceId.trim() === "") {
    return {
      ok: false,
      error: {
        _tag: "Unauthenticated",
        reason: "missing x-nech-workspace-id header",
      },
    };
  }
  const parsedWorkspace = parseWorkspaceId(rawWorkspaceId);
  if (!parsedWorkspace.ok) {
    return {
      ok: false,
      error: {
        _tag: "Unauthenticated",
        reason: "invalid x-nech-workspace-id header",
      },
    };
  }

  const now = deps.now ?? (() => new Date());
  if (isHumanToken(token)) {
    return authenticateHumanJwt(
      deps.jwtVerifier,
      deps.lookupStore,
      token,
      parsedWorkspace.value,
      now,
    );
  }
  return authenticateBearerToken(
    deps.lookupStore,
    token,
    parsedWorkspace.value,
    now,
  );
}

export async function authenticateMcpHttpRequest(
  headers: Headers,
  deps: RequestAuthDeps,
  expectedResource: string,
): Promise<Result<ParticipantPrincipal, AuthFailure>> {
  const token = parseBearerHeader(headers.get("authorization"));
  if (token === undefined) {
    return {
      ok: false,
      error: {
        _tag: "Unauthenticated",
        reason: "missing or malformed bearer authorization",
      },
    };
  }
  if (isStreamTicket(token)) {
    return {
      ok: false,
      error: {
        _tag: "Unauthenticated",
        reason: "stream tickets are valid only on GET /v1/realtime/events",
      },
    };
  }
  if (isMcpAccessToken(token)) {
    const rawWorkspaceId = headers.get("x-nech-workspace-id");
    let optionalExpectedWorkspaceId: WorkspaceId | undefined;
    if (rawWorkspaceId !== null) {
      const parsedWorkspace = parseWorkspaceId(rawWorkspaceId);
      if (!parsedWorkspace.ok) {
        return {
          ok: false,
          error: {
            _tag: "Unauthenticated",
            reason: "invalid x-nech-workspace-id header",
          },
        };
      }
      optionalExpectedWorkspaceId = parsedWorkspace.value;
    }
    const now = deps.now ?? (() => new Date());
    return authenticateMcpOAuthToken(
      deps.lookupStore,
      token,
      expectedResource,
      optionalExpectedWorkspaceId,
      now,
    );
  }
  return authenticateHttpRequest(headers, deps);
}
