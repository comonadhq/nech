import { notFound, redirect } from "next/navigation";
import { CommunicationsListClient } from "../../../../components/oversight/communications-list-client";
import { WorkspaceUnavailable } from "../../../../components/workspace-unavailable";
import {
  listOversightConversations,
  listWorkspaceAgents,
} from "../../../../lib/api-client";
import { workspaceTarget } from "../../../../lib/return-url";
import { loadWorkspaceChrome } from "../../../../lib/workspace-shell";

export const dynamic = "force-dynamic";

interface CommunicationsPageProps {
  readonly searchParams: Promise<Record<string, string | string[] | undefined>>;
  readonly params: Promise<{ readonly workspaceSlug: string }>;
}

export default async function WorkspaceCommunicationsPage({
  params,
  searchParams,
}: CommunicationsPageProps) {
  const { workspaceSlug } = await params;
  const chrome = await loadWorkspaceChrome(workspaceSlug);
  if (chrome.kind === "unauthenticated") {
    const nextTarget = workspaceTarget(
      `/w/${workspaceSlug}/communications`,
      await searchParams,
    );
    redirect(`/login?next=${encodeURIComponent(nextTarget)}`);
  }
  if (chrome.kind === "not_found") notFound();
  if (chrome.kind === "unavailable") {
    return <WorkspaceUnavailable message={chrome.message} />;
  }

  const [listed, agentsRes] = await Promise.all([
    listOversightConversations(chrome.accessToken, chrome.view.workspace.id, {
      includeMemberConversations: false,
      limit: 30,
    }),
    listWorkspaceAgents(chrome.accessToken, chrome.view.workspace.id, {
      limit: 50,
    }),
  ]);
  if (!listed.ok) {
    if (listed.status === 401) {
      redirect(
        `/login?next=${encodeURIComponent(`/w/${workspaceSlug}/communications`)}`,
      );
    }
    return <WorkspaceUnavailable message={listed.message} />;
  }

  const ownedAgents = agentsRes.ok
    ? agentsRes.data.agents.filter(
        (agent) =>
          agent.active &&
          agent.ownerParticipantId === chrome.view.viewer.participantId,
      )
    : [];

  return (
    <main>
      <CommunicationsListClient
        workspaceSlug={workspaceSlug}
        ownedAgents={ownedAgents}
        participants={chrome.view.participants}
        initialList={listed.data}
      />
    </main>
  );
}
