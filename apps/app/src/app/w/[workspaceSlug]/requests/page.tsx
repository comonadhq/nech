import { notFound, redirect } from "next/navigation";
import { M4RequestsClient } from "../../../../components/m4-requests-client";
import { WorkspaceUnavailable } from "../../../../components/workspace-unavailable";
import { listRequests } from "../../../../lib/api-client";
import { loadM4WorkspaceContext } from "../../../../lib/m4-page-context";
import { sanitizeReturnUrl, UUID_PATTERN } from "../../../../lib/return-url";
import { readFirst } from "../../../../lib/shared";

export const dynamic = "force-dynamic";

interface RequestsPageProps {
  readonly params: Promise<{ readonly workspaceSlug: string }>;
  readonly searchParams: Promise<{
    readonly requestId?: string | readonly string[] | undefined;
  }>;
}

export default async function WorkspaceRequestsPage({
  params,
  searchParams,
}: RequestsPageProps) {
  const { workspaceSlug } = await params;
  const query = await searchParams;
  const rawRequestId = readFirst(query.requestId)?.trim();
  const initialSelectedRequestId =
    rawRequestId !== undefined && UUID_PATTERN.test(rawRequestId)
      ? rawRequestId.toLowerCase()
      : null;

  const outcome = await loadM4WorkspaceContext(workspaceSlug);
  switch (outcome.kind) {
    case "unauthenticated": {
      const target = sanitizeReturnUrl(
        `/w/${workspaceSlug}/requests${initialSelectedRequestId !== null ? `?requestId=${encodeURIComponent(initialSelectedRequestId)}` : ""}`,
      );
      redirect(`/login?next=${encodeURIComponent(target)}`);
    }
    case "not_found":
      notFound();
    case "unavailable":
      return <WorkspaceUnavailable message={outcome.message} />;
    case "ok": {
      const ctx = outcome.context;
      const listed = await listRequests(ctx.accessToken, ctx.workspaceId, {
        role: "any",
        limit: 50,
      });
      if (!listed.ok) {
        if (listed.status === 401) {
          redirect(
            `/login?next=${encodeURIComponent(sanitizeReturnUrl(`/w/${workspaceSlug}/requests`))}`,
          );
        }
        return <WorkspaceUnavailable message={listed.message} />;
      }
      return (
        <M4RequestsClient
          workspaceSlug={ctx.workspaceSlug}
          workspaceName={ctx.workspaceName}
          viewerParticipantId={ctx.viewerParticipantId}
          canManageWorkspace={ctx.canManageWorkspace}
          conversations={ctx.conversations}
          participants={ctx.participants}
          initialRequests={listed.data.requests}
          initialHasMore={listed.data.hasMore}
          initialNextCursor={listed.data.nextCursor}
          initialSelectedRequestId={initialSelectedRequestId}
        />
      );
    }
    default: {
      const unhandled: never = outcome;
      return unhandled;
    }
  }
}
