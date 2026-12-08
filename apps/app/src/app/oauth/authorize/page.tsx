import { redirect } from "next/navigation";
import {
  OAuthConsentClient,
  type OAuthAdminWorkspaceOption,
} from "../../../components/oauth-consent-client";
import {
  listConnections,
  listWorkspaces,
  validateOAuthAuthorize,
} from "../../../lib/api-client";
import type { PendingOAuthRequestParams } from "../../../lib/oauth-cookie";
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

async function loadAdminWorkspaces(
  accessToken: string,
): Promise<readonly OAuthAdminWorkspaceOption[] | null> {
  const discovered = await listWorkspaces(accessToken);
  if (!discovered.ok) {
    return null;
  }
  const admins = discovered.data.workspaces.filter(
    (ws): ws is typeof ws & { readonly role: "owner" | "admin" } =>
      ws.role === "owner" || ws.role === "admin",
  );
  const options: OAuthAdminWorkspaceOption[] = [];
  for (const ws of admins) {
    const listed = await listConnections(accessToken, ws.workspaceId);
    const mcpConnections = listed.ok
      ? listed.data.connections.filter(
          (conn) => conn.status === "active" && conn.transport === "mcp",
        )
      : [];
    options.push({
      workspaceId: ws.workspaceId,
      workspaceSlug: ws.workspaceSlug,
      workspaceName: ws.workspaceName,
      role: ws.role,
      mcpConnections,
    });
  }
  return options;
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
          title: "Invalid authorization request",
          message: "Duplicate OAuth query parameters are not allowed.",
        }}
      />
    );
  }

  const validated = await validateOAuthAuthorize({
    client_id: clientId.value,
    redirect_uri: redirectUri.value,
    response_type: responseType.value,
    code_challenge: codeChallenge.value,
    code_challenge_method: codeChallengeMethod.value,
    scope: scope.value,
    resource: resource.value,
    state: state.value,
  });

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

  const adminWorkspaces = await loadAdminWorkspaces(session.accessToken);
  if (adminWorkspaces === null) {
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
        source: "inline",
        summary: validated.data,
        rawParams: pendingParams,
        adminWorkspaces,
      }}
    />
  );
}
