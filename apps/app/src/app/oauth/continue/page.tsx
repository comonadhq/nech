import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { OAuthConsentClient } from "../../../components/oauth-consent-client";
import { activeWorkspaceCookieNameForOrigin } from "../../../lib/active-workspace";
import { validateOAuthAuthorize } from "../../../lib/api-client";
import { extractOriginalClientIp } from "../../../lib/client-ip-attestation";
import {
  computePendingOAuthRequestFingerprint,
  decodePendingOAuthCookie,
  getPendingOAuthCookieName,
} from "../../../lib/oauth-cookie";
import { loadOAuthWorkspaces } from "../../../lib/oauth-workspaces";
import { getCanonicalWebOrigin } from "../../../lib/origin";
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
          nextStep: "sign_in_again",
          title:
            decoded.reason === "expired"
              ? "Authorization session expired"
              : "No pending authorization request",
          message:
            decoded.reason === "expired"
              ? "You have 10 minutes to sign in, and that time is over."
              : "Nech has no sign-in to continue.",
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
          nextStep: "load_again",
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
          nextStep: "sign_in_again",
          title: "Invalid authorization request",
          message: validated.data.errorDescription,
        }}
      />
    );
  }

  const workspaces = await loadOAuthWorkspaces({
    accessToken: session.accessToken,
    client: validated.data,
    activeWorkspaceCookie: cookieStore.get(
      activeWorkspaceCookieNameForOrigin(getCanonicalWebOrigin()),
    )?.value,
  });
  if (workspaces === null) {
    return (
      <OAuthConsentClient
        state={{
          kind: "invalid",
          nextStep: "load_again",
          title: "Unable to load workspaces",
          message: "Nech cannot read your Workspaces now.",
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
