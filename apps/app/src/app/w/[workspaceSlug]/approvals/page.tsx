import { notFound, redirect } from "next/navigation";
import { ApprovalsClient } from "../../../../components/approvals-client";
import { WorkspaceUnavailable } from "../../../../components/workspace-unavailable";
import { workspaceTarget } from "../../../../lib/return-url";
import { loadWorkspaceChrome } from "../../../../lib/workspace-shell";
import { listApprovals } from "../../../../lib/api-client";
import { statuses, toApprovalCard } from "../../../../lib/approvals-model";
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
    "/w/" + workspaceSlug + "/approvals",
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
  const status = statuses.find((s) => s === query.get("status")),
    conversationId = query.get("conversationId");
  const result = await listApprovals({
    ctx,
    signal,
    input: {
      limit: 50,
      ...(status ? { status } : {}),
      ...(conversationId ? { conversationId } : {}),
    },
  });
  if (!result.ok) return <WorkspaceUnavailable message={result.message} />;
  return (
    <ApprovalsClient
      workspaceSlug={workspaceSlug}
      query={query.toString()}
      viewer={view.viewer.participantId}
      channels={view.channels}
      items={result.data.items.map((row) => toApprovalCard(row, 0))}
    />
  );
}
