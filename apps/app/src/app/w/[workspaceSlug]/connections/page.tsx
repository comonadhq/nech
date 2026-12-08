import { forbidden, notFound, redirect } from "next/navigation";
import { ConnectionsAdminClient } from "../../../../components/connections-admin-client";
import { WorkspaceUnavailable } from "../../../../components/workspace-unavailable";
import { listConnections, listWorkspaces } from "../../../../lib/api-client";
import { sanitizeReturnUrl } from "../../../../lib/return-url";
import { getAccessToken } from "../../../../lib/supabase-server";

export const dynamic = "force-dynamic";

interface ConnectionsPageProps {
  readonly params: Promise<{ readonly workspaceSlug: string }>;
}

export default async function WorkspaceConnectionsPage({
  params,
}: ConnectionsPageProps) {
  const { workspaceSlug } = await params;
  const session = await getAccessToken();
  if (!session.authenticated) {
    if (session.reason === "auth_unavailable") {
      return (
        <WorkspaceUnavailable message="Authentication service is temporarily unavailable." />
      );
    }
    const nextPath = sanitizeReturnUrl(`/w/${workspaceSlug}/connections`);
    redirect(`/login?next=${encodeURIComponent(nextPath)}`);
  }

  const discovered = await listWorkspaces(session.accessToken);
  if (!discovered.ok) {
    if (discovered.status === 401) {
      const nextPath = sanitizeReturnUrl(`/w/${workspaceSlug}/connections`);
      redirect(`/login?next=${encodeURIComponent(nextPath)}`);
    }
    return <WorkspaceUnavailable message={discovered.message} />;
  }

  const membership = discovered.data.workspaces.find(
    (item) => item.workspaceSlug === workspaceSlug,
  );
  if (membership === undefined) {
    notFound();
  }
  if (membership.role !== "owner" && membership.role !== "admin") {
    forbidden();
  }

  const listed = await listConnections(
    session.accessToken,
    membership.workspaceId,
  );
  if (!listed.ok) {
    if (listed.status === 403) {
      forbidden();
    }
    return <WorkspaceUnavailable message={listed.message} />;
  }

  return (
    <ConnectionsAdminClient
      workspaceSlug={membership.workspaceSlug}
      workspaceName={membership.workspaceName}
      viewerRole={membership.role}
      initialConnections={listed.data.connections}
    />
  );
}
