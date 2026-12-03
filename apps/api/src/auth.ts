import {
  authenticateBearerToken,
  authenticateHumanJwt,
  parseUserId,
  parseWorkspaceId,
  type AuthFailure,
  type CredentialLookupStore,
  type HumanJwtVerifier,
  type ParticipantPrincipal,
  type Result,
  type VerifiedHumanJwtClaims,
} from "@nech/auth";
import {
  createLocalJWKSet,
  createRemoteJWKSet,
  jwtVerify,
  type JSONWebKeySet,
} from "jose";

export type JoseJwtVerifierConfig =
  | {
      readonly jwks: JSONWebKeySet;
      readonly issuer: string;
      readonly audience: string;
      readonly algorithms?: readonly string[];
    }
  | {
      readonly jwksUrl: string;
      readonly issuer: string;
      readonly audience: string;
      readonly algorithms?: readonly string[];
    }
  | {
      readonly hs256Secret: string;
      readonly issuer: string;
      readonly audience: string;
    };

export function createJoseJwtVerifier(
  config: JoseJwtVerifierConfig,
): HumanJwtVerifier {
  const keySource =
    "jwks" in config
      ? createLocalJWKSet(config.jwks)
      : "jwksUrl" in config
        ? createRemoteJWKSet(new URL(config.jwksUrl))
        : new TextEncoder().encode(config.hs256Secret);

  const algorithms =
    "hs256Secret" in config ? ["HS256"] : [...(config.algorithms ?? ["ES256"])];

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
          currentDate: now,
        });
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
        return { ok: true, value: { userId: parsedUser.value } };
      } catch {
        return {
          ok: false,
          error: { _tag: "Unauthenticated", reason: "invalid jwt token" },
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

function parseBearerHeader(headerValue: string | null): string | undefined {
  if (headerValue === null) return undefined;
  const match = /^Bearer\s+(\S+)$/i.exec(headerValue.trim());
  return match?.[1];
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
  if (token.split(".").length === 3) {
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
