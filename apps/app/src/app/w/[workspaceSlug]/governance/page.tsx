import { notFound, redirect } from "next/navigation";
import {
  GovernanceClient,
  GovernancePage,
} from "../../../../components/governance-client";
import { WorkspaceUnavailable } from "../../../../components/workspace-unavailable";
import { workspaceTarget } from "../../../../lib/return-url";
import { loadWorkspaceChrome } from "../../../../lib/workspace-shell";
import {
  getConnectLimits,
  getRequestStatus,
  listPolicies,
  getEffectivePolicy,
} from "../../../../lib/api-client";
import {
  findPolicyAcrossPages,
  resolvePolicyTarget,
} from "../../../../lib/governance-model";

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
  const scope = query.get("scope") ?? "workspace";
  const participantId =
    query.get("participantId") ?? view.participants[0]?.participantId ?? null;
  const target = resolvePolicyTarget(scope, {
    conversationId: conversationId ?? null,
    participantId,
    requestId,
  });
  const policies = target
    ? await findPolicyAcrossPages(target, async (cursor) => {
        const page = await listPolicies({
          ctx,
          signal,
          input: {
            scope: target.scope,
            ...(target.scope === "channel"
              ? { conversationId: target.conversationId }
              : {}),
            limit: 200,
            ...(cursor ? { cursor } : {}),
          },
        });
        return page.ok
          ? { ok: true, data: page.data }
          : {
              ok: false,
              error: { status: page.status, message: page.message },
            };
      })
    : { ok: true as const, policy: null, items: [] };
  const [effective, guestLimits] = await Promise.all([
    conversationId
      ? getEffectivePolicy({
          ctx,
          signal,
          input: { conversationId, ...(requestId ? { requestId } : {}) },
        })
      : null,
    view.viewer.canManageWorkspace ? getConnectLimits(ctx, signal) : null,
  ]);
  if (!policies.ok) {
    if (policies.error.status === 401)
      redirect("/login?next=" + encodeURIComponent(path));
    return <WorkspaceUnavailable message={policies.error.message} />;
  }
  if (effective && !effective.ok) {
    if (effective.status === 401)
      redirect("/login?next=" + encodeURIComponent(path));
    return <WorkspaceUnavailable message={effective.message} />;
  }
  return (
    <GovernancePage
      workspaceSlug={workspaceSlug}
      initialGuestLimits={guestLimits?.ok === true ? guestLimits.data : null}
    >
      <GovernanceClient
        key={path}
        workspaceSlug={workspaceSlug}
        query={query.toString()}
        role={outcome.viewerRole}
        channels={view.channels}
        direct={view.directMessages}
        participants={view.participants}
        policies={policies.items}
        conversationId={conversationId ?? null}
        effective={effective?.data.rules ?? null}
      />
    </GovernancePage>
  );
}
