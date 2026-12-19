import type { PendingOAuthRequestParams } from "../../lib/oauth-cookie";
import { isRecord, readApiError, readJsonSafe } from "../../lib/shared";
import type { OAuthDecisionPayload } from "./oauth-consent-types";

export type OAuthSubmitOutcome =
  | { readonly kind: "redirect"; readonly redirectTo: string }
  | { readonly kind: "error"; readonly message: string };

export async function submitOAuthPending(
  rawParams: PendingOAuthRequestParams,
): Promise<OAuthSubmitOutcome> {
  try {
    const response = await fetch("/api/oauth/pending", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify(rawParams),
    });
    const payload = await readJsonSafe(response);
    if (!response.ok) {
      return {
        kind: "error",
        message: readApiError(
          payload,
          "Unable to prepare sign-in continuation.",
        ),
      };
    }
    const redirectTo =
      isRecord(payload) && typeof payload.redirectTo === "string"
        ? payload.redirectTo
        : "/login?next=%2Foauth%2Fcontinue";
    return { kind: "redirect", redirectTo };
  } catch {
    return { kind: "error", message: "Network error while preparing sign-in." };
  }
}

export async function submitOAuthDecision(
  payload: OAuthDecisionPayload,
  inlineParams?: PendingOAuthRequestParams,
): Promise<OAuthSubmitOutcome> {
  try {
    const response = await fetch("/api/oauth/decision", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify(payload),
    });
    if (response.status === 401) {
      if (payload.source === "inline" && inlineParams !== undefined) {
        try {
          await fetch("/api/oauth/pending", {
            method: "POST",
            headers: {
              "content-type": "application/json",
              accept: "application/json",
            },
            body: JSON.stringify(inlineParams),
          });
        } catch {
          void 0;
        }
      }
      return {
        kind: "redirect",
        redirectTo: "/login?next=%2Foauth%2Fcontinue",
      };
    }
    const data = await readJsonSafe(response);
    if (!response.ok) {
      return {
        kind: "error",
        message: readApiError(data, "Unable to complete OAuth authorization."),
      };
    }
    if (isRecord(data) && typeof data.redirectTo === "string") {
      return { kind: "redirect", redirectTo: data.redirectTo };
    }
    return {
      kind: "error",
      message: "Missing redirect target from authorization server.",
    };
  } catch {
    return {
      kind: "error",
      message: "Network error while submitting authorization decision.",
    };
  }
}
