import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { OAuthConsentClient } from "../../../components/oauth-consent-client";
import { activeWorkspaceCookieNameForOrigin } from "../../../lib/active-workspace";
import { validateOAuthAuthorize } from "../../../lib/api-client";
import { extractOriginalClientIp } from "../../../lib/client-ip-attestation";
import type { PendingOAuthRequestParams } from "../../../lib/oauth-cookie";
import { loadOAuthWorkspaces } from "../../../lib/oauth-workspaces";
import { getCanonicalWebOrigin } from "../../../lib/origin";
import { getAccessToken } from "../../../lib/supabase-server";

export const dynamic = "force-dynamic";

type RawQueryValue = string | readonly string[] | undefined;

interface AuthorizePageProps {
  readonly searchParams: Promise<Readonly<Record<string, RawQueryValue>>>;
}

function readUniqueParam(
  params: Readonly<Record<string, RawQueryValue>>,
  key: string,
):
  | { readonly ok: true; readonly value: string | undefined }
  | { readonly ok: false } {
  const raw = params[key];
  if (Array.isArray(raw)) {
    return { ok: false };
  }
  if (typeof raw !== "string") {
    return { ok: true, value: undefined };
  }
  return { ok: true, value: raw };
}

export default async function OAuthAuthorizePage({
  searchParams,
}: AuthorizePageProps) {
  const rawParams = await searchParams;
  const clientId = readUniqueParam(rawParams, "client_id");
  const redirectUri = readUniqueParam(rawParams, "redirect_uri");
  const responseType = readUniqueParam(rawParams, "response_type");
  const codeChallenge = readUniqueParam(rawParams, "code_challenge");
  const codeChallengeMethod = readUniqueParam(
    rawParams,
    "code_challenge_method",
  );
  const scope = readUniqueParam(rawParams, "scope");
  const resource = readUniqueParam(rawParams, "resource");
  const state = readUniqueParam(rawParams, "state");

  if (
    !clientId.ok ||
    !redirectUri.ok ||
    !responseType.ok ||
    !codeChallenge.ok ||
    !codeChallengeMethod.ok ||
    !scope.ok ||
    !resource.ok ||
    !state.ok
  ) {
    return (
      <OAuthConsentClient
        state={{
          kind: "invalid",
          nextStep: "sign_in_again",
          title: "Invalid authorization request",
          message: "Duplicate OAuth query parameters are not allowed.",
        }}
      />
    );
  }

  const clientIp = extractOriginalClientIp(await headers());
  const validated = await validateOAuthAuthorize(
    {
      client_id: clientId.value,
      redirect_uri: redirectUri.value,
      response_type: responseType.value,
      code_challenge: codeChallenge.value,
      code_challenge_method: codeChallengeMethod.value,
      scope: scope.value,
      resource: resource.value,
      state: state.value,
    },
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

  const pendingParams: PendingOAuthRequestParams = {
    client_id: clientId.value ?? validated.data.clientId,
    redirect_uri: redirectUri.value ?? validated.data.redirectUri,
    response_type: responseType.value ?? "code",
    code_challenge: codeChallenge.value ?? validated.data.codeChallenge,
    code_challenge_method: codeChallengeMethod.value ?? "S256",
    ...(scope.value !== undefined ? { scope: scope.value } : {}),
    ...(resource.value !== undefined ? { resource: resource.value } : {}),
    ...(state.value !== undefined ? { state: state.value } : {}),
  };

  const session = await getAccessToken();
  if (!session.authenticated) {
    return (
      <OAuthConsentClient
        state={{
          kind: "signed_out",
          summary: validated.data,
          rawParams: pendingParams,
        }}
      />
    );
  }

  const cookieStore = await cookies();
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
        source: "inline",
        summary: validated.data,
        rawParams: pendingParams,
        workspaces,
      }}
    />
  );
}
