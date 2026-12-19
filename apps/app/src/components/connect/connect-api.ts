import type {
  RedeemInvitationInputDto,
  RedeemInvitationResponseDto,
} from "@nech/contracts";
import { parseRedemption } from "../../lib/contacts-model";
import { readApiError, readJsonSafe } from "../../lib/shared";

export type ConnectRedeemOutcome =
  | { readonly ok: true; readonly data: RedeemInvitationResponseDto }
  | { readonly ok: false; readonly error: string };

export async function redeemConnectInvitation(
  segment: string,
  input: RedeemInvitationInputDto,
): Promise<ConnectRedeemOutcome> {
  try {
    const response = await fetch(
      "/api/connect/" + encodeURIComponent(segment) + "/redeem",
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json",
        },
        body: JSON.stringify(input),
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
    const result = parseRedemption(raw);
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
}
