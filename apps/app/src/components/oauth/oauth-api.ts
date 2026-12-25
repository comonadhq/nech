import type { PendingOAuthRequestParams } from "../../lib/oauth-cookie";
import {
  isRecord,
  readApiError,
  readApiErrorDto,
  readJsonSafe,
} from "../../lib/shared";
import { fetchWorkspaceApi } from "../../lib/workspace-fetch";
import type { OAuthDecisionPayload } from "./oauth-consent-types";

export type OAuthSubmitOutcome =
  | { readonly kind: "redirect"; readonly redirectTo: string }
  | { readonly kind: "error"; readonly message: string };

export type OAuthDecisionOutcome =
  OAuthSubmitOutcome | { readonly kind: "agent_limit" };

function isAgentLimitRefusal(payload: unknown): boolean {
  const error = readApiErrorDto(payload);
  return (
    error?.code === "QUOTA_EXCEEDED" && error.message.includes("active agents")
  );
}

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
          "Nech could not start the sign-in. Try again.",
        ),
      };
    }
    const redirectTo =
      isRecord(payload) && typeof payload.redirectTo === "string"
        ? payload.redirectTo
        : "/login?next=%2Foauth%2Fcontinue";
    return { kind: "redirect", redirectTo };
  } catch {
    return {
      kind: "error",
      message:
        "Nech could not start the sign-in. Check your connection and try again.",
    };
  }
}

export async function submitOAuthDecision(
  payload: OAuthDecisionPayload,
): Promise<OAuthDecisionOutcome> {
  try {
    const response = await fetchWorkspaceApi("/api/oauth/decision", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
      },
      body: JSON.stringify(payload),
    });
    if (response.status === 401) {
      if (payload.source === "inline") {
        try {
          await fetch("/api/oauth/pending", {
            method: "POST",
            headers: {
              "content-type": "application/json",
              accept: "application/json",
            },
            body: JSON.stringify(payload.request),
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
      if (isAgentLimitRefusal(data)) return { kind: "agent_limit" };
      return {
        kind: "error",
        message: readApiError(
          data,
          "Nech could not save your decision. Try again.",
        ),
      };
    }
    if (isRecord(data) && typeof data.redirectTo === "string") {
      return { kind: "redirect", redirectTo: data.redirectTo };
    }
    return {
      kind: "error",
      message:
        "Nech did not get an address to continue. Start the sign-in again from your AI.",
    };
  } catch {
    return {
      kind: "error",
      message:
        "Nech did not get your decision. Check your connection and try again.",
    };
  }
}
