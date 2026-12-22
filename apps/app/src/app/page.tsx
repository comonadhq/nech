import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { WorkspaceUnavailable } from "../components/workspace-unavailable";
import {
  activeWorkspaceCookieNameForOrigin,
  parseActiveWorkspaceCookie,
  resolveWorkspaceEntry,
} from "../lib/active-workspace";
import { listWorkspaces } from "../lib/api-client";
import { getCanonicalWebOrigin } from "../lib/origin";
import { getAccessToken } from "../lib/supabase-server";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const session = await getAccessToken();
  if (!session.authenticated) {
    const decision = resolveWorkspaceEntry(
      session.reason === "auth_unavailable"
        ? {
            status: "unavailable",
            message: "Authentication service is temporarily unavailable.",
          }
        : { status: "unauthenticated" },
      [],
    );
    if (decision.kind === "redirect") {
      redirect(decision.location);
    }
    return <WorkspaceUnavailable message={decision.message} />;
  }

  const discovered = await listWorkspaces(session.accessToken);
  if (!discovered.ok) {
    const decision = resolveWorkspaceEntry(
      discovered.status === 401
        ? { status: "unauthenticated" }
        : { status: "unavailable", message: discovered.message },
      [],
    );
    if (decision.kind === "redirect") {
      redirect(decision.location);
    }
    return <WorkspaceUnavailable message={decision.message} />;
  }

  const cookieStore = await cookies();
  const cookieName = activeWorkspaceCookieNameForOrigin(
    getCanonicalWebOrigin(),
  );
  const entries = parseActiveWorkspaceCookie(
    cookieStore.get(cookieName)?.value,
  );
  const decision = resolveWorkspaceEntry(
    { status: "authenticated", memberships: discovered.data.workspaces },
    entries,
  );
  if (decision.kind === "redirect") {
    redirect(decision.location);
  }
  return <WorkspaceUnavailable message={decision.message} />;
}
