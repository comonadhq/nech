import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { OAuthConsentClient } from "../../../components/oauth-consent-client";
import { validateOAuthAuthorize } from "../../../lib/api-client";
import { extractOriginalClientIp } from "../../../lib/client-ip-attestation";
import {
  computePendingOAuthRequestFingerprint,
  decodePendingOAuthCookie,
  getPendingOAuthCookieName,
} from "../../../lib/oauth-cookie";
import { loadOAuthWorkspaces } from "../../../lib/oauth-workspaces";
import { getAccessToken } from "../../../lib/supabase-server";

export const dynamic = "force-dynamic";

export default async function OAuthContinuePage() {
  const session = await getAccessToken();
  if (!session.authenticated) {
    redirect("/login?next=%2Foauth%2Fcontinue");
  }

  const cookieStore = await cookies();
  const rawCookie = cookieStore.get(getPendingOAuthCookieName())?.value;
  const decoded = decodePendingOAuthCookie(rawCookie);
  if (!decoded.ok) {
    return (
      <OAuthConsentClient
        state={{
          kind: "invalid",
          title:
            decoded.reason === "expired"
              ? "Authorization session expired"
              : "No pending authorization request",
          message:
            decoded.reason === "expired"
              ? "Your sign-in continuation expired after 10 minutes. Restart authorization from your MCP client."
              : "There is no active OAuth authorization session to continue. Restart authorization from your MCP client.",
        }}
      />
    );
  }

  const clientIp = extractOriginalClientIp(await headers());
  const validated = await validateOAuthAuthorize(
    decoded.value,
    ...(clientIp !== undefined ? [{ clientIp }] : []),
  );
  if (!validated.ok) {
    return (
      <OAuthConsentClient
        state={{
          kind: "invalid",
          title: "Authorization service unavailable",
          message: validated.message,
        }}
      />
    );
  }
  if (!validated.data.valid) {
    if (validated.data.redirectAllowed) {
      redirect(validated.data.redirectTo);
    }
    return (
      <OAuthConsentClient
        state={{
          kind: "invalid",
          title: "Invalid authorization request",
          message: validated.data.errorDescription,
        }}
      />
    );
  }

  const workspaces = await loadOAuthWorkspaces(session.accessToken);
  if (workspaces === null) {
    return (
      <OAuthConsentClient
        state={{
          kind: "invalid",
          title: "Unable to load workspaces",
          message:
            "Workspace lookup is temporarily unavailable. Try again shortly.",
        }}
      />
    );
  }

  return (
    <OAuthConsentClient
      state={{
        kind: "ready",
        source: "cookie",
        requestFingerprint: computePendingOAuthRequestFingerprint(
          decoded.value,
        ),
        summary: validated.data,
        workspaces,
      }}
    />
  );
}
