import { notFound, redirect } from "next/navigation";
import { GovernanceClient } from "../../../../components/governance-client";
import { WorkspaceUnavailable } from "../../../../components/workspace-unavailable";
import { workspaceTarget } from "../../../../lib/return-url";
import { loadWorkspaceChrome } from "../../../../lib/workspace-shell";
import {
  getRequestStatus,
  listPolicies,
  getEffectivePolicy,
} from "../../../../lib/api-client";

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
    "/w/" + workspaceSlug + "/governance",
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
  const requestId = query.get("requestId");
  const request = requestId
    ? await getRequestStatus(accessToken, ctx.workspaceId, requestId)
    : null;
  if (request && !request.ok)
    return <WorkspaceUnavailable message={request.message} />;
  const conversationId =
    request?.data.request.conversationId ??
    query.get("conversationId") ??
    view.channels[0]?.conversationId ??
    view.directMessages[0]?.conversationId;
  const policies = await listPolicies({ ctx, signal, input: { limit: 200 } });
  const effective = conversationId
    ? await getEffectivePolicy({
        ctx,
        signal,
        input: { conversationId, ...(requestId ? { requestId } : {}) },
      })
    : null;
  if (!policies.ok) return <WorkspaceUnavailable message={policies.message} />;
  if (effective && !effective.ok)
    return <WorkspaceUnavailable message={effective.message} />;
  return (
    <GovernanceClient
      key={path}
      workspaceSlug={workspaceSlug}
      query={query.toString()}
      role={outcome.viewerRole}
      channels={view.channels}
      direct={view.directMessages}
      participants={view.participants}
      policies={policies.data.items}
      conversationId={conversationId ?? null}
      effective={effective?.data.rules ?? null}
    />
  );
}
