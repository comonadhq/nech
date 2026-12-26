import { forbidden, notFound, redirect } from "next/navigation";
import { ActivityClient } from "../../../../components/activity-client";
import { WorkspaceUnavailable } from "../../../../components/workspace-unavailable";
import { workspaceTarget } from "../../../../lib/return-url";
import { loadWorkspaceChrome } from "../../../../lib/workspace-shell";
import { getRetention, listExports } from "../../../../lib/api-client";
export const dynamic = "force-dynamic";
export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ workspaceSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { workspaceSlug } = await params;
  const path = workspaceTarget(
    "/w/" + workspaceSlug + "/activity",
    await searchParams,
  );
  const outcome = await loadWorkspaceChrome(workspaceSlug);
  if (outcome.kind === "unauthenticated")
    redirect("/login?next=" + encodeURIComponent(path));
  if (outcome.kind === "not_found") notFound();
  if (outcome.kind === "unavailable")
    return <WorkspaceUnavailable message={outcome.message} />;
  const { view, accessToken } = outcome;
  const ctx = { accessToken, workspaceId: view.workspace.id },
    signal = new AbortController().signal;
  const query = new URL(path, "http://nech.local").searchParams;
  if (outcome.viewerRole === "member") forbidden();
  const [retention, exports] = await Promise.all([
    getRetention(ctx, signal),
    outcome.viewerRole === "owner" ? listExports(ctx, signal, {}) : null,
  ]);
  if (!retention.ok)
    return (
      <WorkspaceUnavailable message="Activity is temporarily unavailable." />
    );
  const tab = query.get("tab") ?? "audit";
  query.delete("tab");
  query.delete("auditEventId");
  return (
    <ActivityClient
      workspaceSlug={workspaceSlug}
      workspaceName={view.workspace.name}
      viewerParticipantId={view.viewer.participantId}
      retention={retention.data}
      initialExports={
        exports === null
          ? "owner_only"
          : exports.ok
            ? exports.data
            : "not_loaded"
      }
      initialTab={tab}
      auditQuery={query.toString()}
    />
  );
}
