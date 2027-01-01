import { notFound, redirect } from "next/navigation";
import {
  getConnectLimits,
  getRequestStatus,
  listPolicies,
  getEffectivePolicy,
  listRequests,
} from "./api-client";
import {
  findPolicyAcrossPages,
  resolvePolicyTarget,
  policyTargetKey,
} from "./governance-model";
import { workspaceTarget } from "./return-url";
import { loadWorkspaceChrome } from "./workspace-shell";

export interface RulesPageProps {
  params: Promise<{ workspaceSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

const denied = (status?: number) => status === 403 || status === 404;

export async function loadRulesPage(
  { params, searchParams }: RulesPageProps,
  route: "settings" | "governance",
) {
  const { workspaceSlug } = await params;
  const path = workspaceTarget(
    `/w/${workspaceSlug}/${route}`,
    await searchParams,
  );
  const signIn = "/login?next=" + encodeURIComponent(path);
  const outcome = await loadWorkspaceChrome(workspaceSlug);
  if (outcome.kind === "unauthenticated") redirect(signIn);
  if (outcome.kind === "not_found") notFound();
  if (outcome.kind === "unavailable") return outcome;
  const { view, accessToken, viewerRole: role } = outcome;
  const ctx = { accessToken, workspaceId: view.workspace.id },
    signal = new AbortController().signal;
  const query = new URL(path, "http://nech.local").searchParams;
  const scope = query.get("scope") ?? "workspace";
  const requestId = scope === "request" ? query.get("requestId") : null;
  const target = resolvePolicyTarget(scope, {
    conversationId: query.get("conversationId"),
    participantId: query.get("participantId"),
    requestId,
  });
  const [request, requests, guestLimits, policies] = await Promise.all([
    requestId
      ? getRequestStatus(accessToken, ctx.workspaceId, requestId)
      : null,
    scope === "request" && !requestId
      ? listRequests(accessToken, ctx.workspaceId, { role: "any", limit: 50 })
      : null,
    view.viewer.canManageWorkspace ? getConnectLimits(ctx, signal) : null,
    target
      ? findPolicyAcrossPages(target, async (cursor) => {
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
            : { ok: false, error: page.status };
        })
      : null,
  ]);
  const chat = query.get("conversationId");
  const conversationId =
    scope === "request"
      ? request?.ok
        ? request.data.request.conversationId
        : null
      : scope === "channel"
        ? chat
        : (chat ??
          view.channels[0]?.conversationId ??
          view.directMessages[0]?.conversationId ??
          null);
  const effective = conversationId
    ? await getEffectivePolicy({
        ctx,
        signal,
        input: { conversationId, ...(requestId ? { requestId } : {}) },
      })
    : null;
  const failure = policies?.ok === false ? policies.error : undefined;
  if (
    [
      failure,
      request?.status,
      requests?.status,
      guestLimits?.status,
      effective?.status,
    ].includes(401)
  )
    redirect(signIn);
  const absent = denied(failure),
    noChat = denied(effective?.status);
  const participants =
    role === "member"
      ? view.participants.filter(
          (p) => p.participantId === view.viewer.participantId,
        )
      : view.participants;
  const gone =
    target?.scope === "channel" &&
    (absent ||
      noChat ||
      !view.channels.some((c) => c.conversationId === target.conversationId))
      ? "Nech cannot find this channel, or you cannot read it."
      : target?.scope === "request" &&
          (absent || noChat || denied(request?.status))
        ? "Nech cannot find this request, or you cannot read it."
        : target?.scope === "participant" &&
            (absent ||
              !participants.some(
                (p) => p.participantId === target.participantId,
              ))
          ? "Nech cannot find this person or AI, or you cannot read their rules."
          : null;
  return {
    kind: "ok" as const,
    key: [
      view.workspace.id,
      view.viewer.participantId,
      scope,
      target && policyTargetKey(target),
    ].join(":"),
    props: {
      workspaceSlug,
      query: query.toString(),
      role,
      channels: view.channels,
      direct: view.directMessages,
      participants,
      policies: policies?.ok && policies.policy ? [policies.policy] : [],
      conversationId,
      gone,
      problem:
        !gone &&
        (request?.ok === false ||
          policies?.ok === false ||
          requests?.ok === false)
          ? "Nech could not load the rules."
          : null,
      effective: effective?.ok ? effective.data.rules : null,
      effectiveProblem: noChat
        ? "You cannot read the result for this chat."
        : effective?.ok === false
          ? "Nech could not load the result for this chat."
          : null,
      initialGuestLimits: guestLimits?.ok ? guestLimits.data : null,
      requestTitle: request?.ok ? request.data.request.title : null,
      requests: requests?.ok
        ? requests.data.requests.map(({ id, title, conversationId }) => ({
            id,
            title,
            conversationId,
          }))
        : [],
    },
  };
}
