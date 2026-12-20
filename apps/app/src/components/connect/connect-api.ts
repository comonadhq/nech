import type {
  RedeemInvitationInputDto,
  RedeemInvitationResponseDto,
} from "@nech/contracts";
import { parseRedemption } from "../../lib/contacts-model";
import { withGuestCookieLock } from "../../lib/guest-cookie-lock";
import { isRecord, readApiError, readJsonSafe } from "../../lib/shared";

export interface ConnectRedeemRequestOptions {
  readonly guestSession?: boolean | undefined;
  readonly includeApiToken?: boolean | undefined;
}

export type ConnectRedeemData =
  | (RedeemInvitationResponseDto & {
      readonly guestSessionEstablished?: boolean | undefined;
    })
  | {
      readonly status: "redeemed";
      readonly contact: Extract<
        RedeemInvitationResponseDto,
        { readonly status: "redeemed" }
      >["contact"];
      readonly credential: {
        readonly expiresAt: string | null;
        readonly token: null;
      };
      readonly domainVerification: Extract<
        RedeemInvitationResponseDto,
        { readonly status: "redeemed" }
      >["domainVerification"];
      readonly guestSessionEstablished: true;
    };

export type ConnectRedeemOutcome =
  | { readonly ok: true; readonly data: ConnectRedeemData }
  | { readonly ok: false; readonly error: string };

function parseConnectRedeemData(raw: unknown): ConnectRedeemData | undefined {
  const full = parseRedemption(raw);
  if (full !== undefined) {
    const guestSessionEstablished =
      isRecord(raw) && raw.guestSessionEstablished === true;
    return guestSessionEstablished
      ? { ...full, guestSessionEstablished: true }
      : full;
  }
  if (
    !isRecord(raw) ||
    raw.status !== "redeemed" ||
    raw.guestSessionEstablished !== true ||
    !isRecord(raw.credential) ||
    raw.credential.token !== null ||
    (raw.credential.expiresAt !== null &&
      typeof raw.credential.expiresAt !== "string")
  ) {
    return undefined;
  }
  const validated = parseRedemption({
    ...raw,
    credential: {
      expiresAt: raw.credential.expiresAt,
      token: "redacted_in_httponly_cookie",
    },
  });
  if (validated === undefined || validated.status !== "redeemed") {
    return undefined;
  }
  return {
    status: "redeemed",
    contact: validated.contact,
    credential: {
      expiresAt: validated.credential.expiresAt,
      token: null,
    },
    domainVerification: validated.domainVerification,
    guestSessionEstablished: true,
  };
}

export function redeemConnectInvitation(
  segment: string,
  input: RedeemInvitationInputDto,
  options?: ConnectRedeemRequestOptions,
): Promise<ConnectRedeemOutcome> {
  return withGuestCookieLock(async () => {
    try {
      const payload: Record<string, unknown> = {
        ...input,
        ...(options?.guestSession ? { guestSession: true } : {}),
        ...(options?.includeApiToken ? { includeApiToken: true } : {}),
      };
      const response = await fetch(
        "/api/connect/" + encodeURIComponent(segment) + "/redeem",
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            accept: "application/json",
          },
          body: JSON.stringify(payload),
        },
      );
      const raw = await readJsonSafe(response);
      if (!response.ok) {
        const seconds =
          response.status === 429 ? response.headers.get("Retry-After") : null;
        return {
          ok: false,
          error:
            readApiError(raw, "Could not redeem the invitation.") +
            (seconds ? " Try again in " + seconds + " seconds." : ""),
        };
      }
      const result = parseConnectRedeemData(raw);
      if (!result) {
        return {
          ok: false,
          error: "Invalid redemption receipt. Try again with the same details.",
        };
      }
      return { ok: true, data: result };
    } catch {
      return {
        ok: false,
        error: "Network error. Try again with the same details.",
      };
    }
  });
}
