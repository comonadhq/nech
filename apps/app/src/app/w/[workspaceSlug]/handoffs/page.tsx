import { notFound, redirect } from "next/navigation";
import { M4HandoffsClient } from "../../../../components/m4-handoffs-client";
import { WorkspaceUnavailable } from "../../../../components/workspace-unavailable";
import {
  listArtefacts,
  listHandoffs,
  listRequests,
} from "../../../../lib/api-client";
import { loadM4WorkspaceContext } from "../../../../lib/m4-page-context";
import { sanitizeReturnUrl, UUID_PATTERN } from "../../../../lib/return-url";
import { readFirst } from "../../../../lib/shared";

export const dynamic = "force-dynamic";

interface HandoffsPageProps {
  readonly params: Promise<{ readonly workspaceSlug: string }>;
  readonly searchParams: Promise<{
    readonly handoffId?: string | readonly string[] | undefined;
  }>;
}

export default async function WorkspaceHandoffsPage({
  params,
  searchParams,
}: HandoffsPageProps) {
  const { workspaceSlug } = await params;
  const query = await searchParams;
  const rawHandoffId = readFirst(query.handoffId)?.trim();
  const initialSelectedHandoffId =
    rawHandoffId !== undefined && UUID_PATTERN.test(rawHandoffId)
      ? rawHandoffId.toLowerCase()
      : null;

  const outcome = await loadM4WorkspaceContext(workspaceSlug);
  switch (outcome.kind) {
    case "unauthenticated": {
      const target = sanitizeReturnUrl(
        `/w/${workspaceSlug}/handoffs${initialSelectedHandoffId !== null ? `?handoffId=${encodeURIComponent(initialSelectedHandoffId)}` : ""}`,
      );
      redirect(`/login?next=${encodeURIComponent(target)}`);
    }
    case "not_found":
      notFound();
    case "unavailable":
      return <WorkspaceUnavailable message={outcome.message} />;
    case "ok": {
      const ctx = outcome.context;
      const [listedHandoffs, listedRequests, listedArtefacts] =
        await Promise.all([
          listHandoffs(ctx.accessToken, ctx.workspaceId, {
            role: "any",
            limit: 50,
          }),
          listRequests(ctx.accessToken, ctx.workspaceId, {
            role: "any",
            limit: 50,
          }),
          listArtefacts(ctx.accessToken, ctx.workspaceId, { limit: 50 }),
        ]);
      if (!listedHandoffs.ok) {
        if (listedHandoffs.status === 401) {
          redirect(
            `/login?next=${encodeURIComponent(sanitizeReturnUrl(`/w/${workspaceSlug}/handoffs`))}`,
          );
        }
        return <WorkspaceUnavailable message={listedHandoffs.message} />;
      }
      return (
        <M4HandoffsClient
          workspaceSlug={ctx.workspaceSlug}
          workspaceName={ctx.workspaceName}
          viewerParticipantId={ctx.viewerParticipantId}
          canManageWorkspace={ctx.canManageWorkspace}
          conversations={ctx.conversations}
          participants={ctx.participants}
          initialHandoffs={listedHandoffs.data.handoffs}
          initialHasMore={listedHandoffs.data.hasMore}
          initialNextCursor={listedHandoffs.data.nextCursor}
          initialRequests={
            listedRequests.ok ? listedRequests.data.requests : []
          }
          initialArtefacts={
            listedArtefacts.ok ? listedArtefacts.data.artefacts : []
          }
          initialSelectedHandoffId={initialSelectedHandoffId}
        />
      );
    }
    default: {
      const unhandled: never = outcome;
      return unhandled;
    }
  }
}
