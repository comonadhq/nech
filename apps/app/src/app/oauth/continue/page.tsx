import { cookies } from "next/headers";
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
import {
  computePendingOAuthRequestFingerprint,
  decodePendingOAuthCookie,
  getPendingOAuthCookieName,
} from "../../../lib/oauth-cookie";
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

  const validated = await validateOAuthAuthorize(decoded.value);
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

  const discovered = await listWorkspaces(session.accessToken);
  if (!discovered.ok) {
    return (
      <OAuthConsentClient
        state={{
          kind: "invalid",
          title: "Unable to load workspaces",
          message: discovered.message,
        }}
      />
    );
  }

  const admins = discovered.data.workspaces.filter(
    (ws): ws is typeof ws & { readonly role: "owner" | "admin" } =>
      ws.role === "owner" || ws.role === "admin",
  );
  const adminWorkspaces: OAuthAdminWorkspaceOption[] = [];
  for (const ws of admins) {
    const listed = await listConnections(session.accessToken, ws.workspaceId);
    const mcpConnections = listed.ok
      ? listed.data.connections.filter(
          (conn) => conn.status === "active" && conn.transport === "mcp",
        )
      : [];
    adminWorkspaces.push({
      workspaceId: ws.workspaceId,
      workspaceSlug: ws.workspaceSlug,
      workspaceName: ws.workspaceName,
      role: ws.role,
      mcpConnections,
    });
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
        adminWorkspaces,
      }}
    />
  );
}
