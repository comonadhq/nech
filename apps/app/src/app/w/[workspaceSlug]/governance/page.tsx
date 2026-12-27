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

const NOT_NOW = "Nech could not load the rules.";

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
  const scope = query.get("scope") ?? "workspace";
  const requestId = scope === "request" ? query.get("requestId") : null;
  const request = requestId
    ? await getRequestStatus(accessToken, ctx.workspaceId, requestId)
    : null;
  const signIn = "/login?next=" + encodeURIComponent(path);
  if (request?.ok === false && request.status === 401) redirect(signIn);
  const [firstChat] =
    scope === "channel" ? [] : [...view.channels, ...view.directMessages];
  const conversationId =
    (request === null
      ? (query.get("conversationId") ?? firstChat?.conversationId)
      : request.ok && request.data.request.conversationId) || null;
  const target = resolvePolicyTarget(scope, {
    conversationId: query.get("conversationId"),
    participantId: query.get("participantId"),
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
  if (!policies.ok && policies.error.status === 401) redirect(signIn);
  if (effective?.ok === false && effective.status === 401) redirect(signIn);
  const denied = (status?: number) => status === 403 || status === 404;
  const noChat = denied(effective?.status);
  const gone =
    target?.scope === "channel" &&
    (noChat ||
      !view.channels.some((c) => c.conversationId === target.conversationId))
      ? "Nech cannot find this channel, or you cannot read it."
      : target?.scope === "request" && (noChat || denied(request?.status))
        ? "Nech cannot find this request, or you cannot read it."
        : target?.scope === "participant" &&
            !view.participants.some(
              (one) => one.participantId === target.participantId,
            )
          ? "Nech cannot find this person or AI."
          : null;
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
        policies={policies.ok ? policies.items : []}
        gone={gone}
        problem={
          !gone && (request?.ok === false || !policies.ok) ? NOT_NOW : null
        }
        conversationId={conversationId}
        effective={effective?.ok === true ? effective.data.rules : null}
        effectiveProblem={
          noChat
            ? "You cannot read the result for this chat."
            : effective?.ok === false
              ? "Nech could not load the result for this chat."
              : null
        }
      />
    </GovernancePage>
  );
}
