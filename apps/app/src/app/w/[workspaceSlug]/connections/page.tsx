import { forbidden, notFound, redirect } from "next/navigation";
import { ConnectionsAdminClient } from "../../../../components/connections-admin-client";
import { WorkspaceUnavailable } from "../../../../components/workspace-unavailable";
import { listConnections } from "../../../../lib/api-client";
import { sanitizeReturnUrl } from "../../../../lib/return-url";
import { loadWorkspaceChrome } from "../../../../lib/workspace-shell";

export const dynamic = "force-dynamic";

interface ConnectionsPageProps {
  readonly params: Promise<{ readonly workspaceSlug: string }>;
}

export default async function WorkspaceConnectionsPage({
  params,
}: ConnectionsPageProps) {
  const { workspaceSlug } = await params;
  const outcome = await loadWorkspaceChrome(workspaceSlug);
  if (outcome.kind === "unauthenticated")
    redirect(
      "/login?next=" +
        encodeURIComponent(
          sanitizeReturnUrl("/w/" + workspaceSlug + "/connections"),
        ),
    );
  if (outcome.kind === "not_found") notFound();
  if (outcome.kind === "unavailable")
    return <WorkspaceUnavailable message={outcome.message} />;
  if (outcome.viewerRole === "member") forbidden();
  const listed = await listConnections(
    outcome.accessToken,
    outcome.view.workspace.id,
  );
  if (!listed.ok) {
    if (listed.status === 403) {
      forbidden();
    }
    return <WorkspaceUnavailable message={listed.message} />;
  }

  return (
    <ConnectionsAdminClient
      workspaceSlug={workspaceSlug}
      initialConnections={listed.data.connections}
    />
  );
}
