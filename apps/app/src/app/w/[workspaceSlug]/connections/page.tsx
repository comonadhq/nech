import { forbidden, notFound, redirect } from "next/navigation";
import { ConnectionsAdminClient } from "../../../../components/connections-admin-client";
import { MemberConnectionsClient } from "../../../../components/member-connections-client";
import { WorkspaceUnavailable } from "../../../../components/workspace-unavailable";
import { listConnections } from "../../../../lib/api-client";
import {
  resolveDocsOrigin,
  resolvePublicSnippetApiOrigin,
} from "../../../../lib/env";
import { workspaceTarget } from "../../../../lib/return-url";
import { loadWorkspaceChrome } from "../../../../lib/workspace-shell";

export const dynamic = "force-dynamic";

interface ConnectionsPageProps {
  readonly searchParams?: Promise<
    Readonly<Record<string, string | readonly string[] | undefined>>
  >;
  readonly params: Promise<{ readonly workspaceSlug: string }>;
}

export default async function WorkspaceConnectionsPage({
  params,
  searchParams,
}: ConnectionsPageProps) {
  const query = (await searchParams) ?? {};
  const { workspaceSlug } = await params;
  const outcome = await loadWorkspaceChrome(workspaceSlug);
  if (outcome.kind === "unauthenticated")
    redirect(
      "/login?next=" +
        encodeURIComponent(
          workspaceTarget("/w/" + workspaceSlug + "/connections", query),
        ),
    );
  if (outcome.kind === "not_found") notFound();
  if (outcome.kind === "unavailable")
    return <WorkspaceUnavailable message={outcome.message} />;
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

  const apiOrigin = resolvePublicSnippetApiOrigin();
  const docsOrigin = resolveDocsOrigin();
  const people = outcome.view.participants.map(
    ({ participantId, displayName }) => ({ participantId, displayName }),
  );
  const { tab } = query;
  const resolvedTab =
    tab === "held" || tab === "deliveries" ? tab : "connections";

  if (outcome.viewerRole === "member") {
    return (
      <MemberConnectionsClient
        workspaceSlug={workspaceSlug}
        viewerParticipantId={outcome.view.viewer.participantId}
        people={people}
        initialTab={resolvedTab}
        initialConnections={listed.data.connections}
        channels={outcome.view.channels}
        apiOrigin={apiOrigin}
        docsOrigin={docsOrigin}
      />
    );
  }

  return (
    <ConnectionsAdminClient
      workspaceSlug={workspaceSlug}
      viewerParticipantId={outcome.view.viewer.participantId}
      people={people}
      initialTab={resolvedTab}
      initialConnections={listed.data.connections}
      channels={outcome.view.channels}
      apiOrigin={apiOrigin}
      docsOrigin={docsOrigin}
    />
  );
}
