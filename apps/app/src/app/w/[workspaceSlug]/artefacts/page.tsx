import { notFound, redirect } from "next/navigation";
import { M4ArtefactsClient } from "../../../../components/m4-artefacts-client";
import { WorkspaceUnavailable } from "../../../../components/workspace-unavailable";
import { listArtefacts } from "../../../../lib/api-client";
import { loadM4WorkspaceContext } from "../../../../lib/m4-page-context";
import { sanitizeReturnUrl, UUID_PATTERN } from "../../../../lib/return-url";
import { readFirst } from "../../../../lib/shared";
import {
  chatFilesAddressOf,
  libraryAddressOf,
} from "../../../../lib/shared-files";

export const dynamic = "force-dynamic";

interface ArtefactsPageProps {
  readonly params: Promise<{ readonly workspaceSlug: string }>;
  readonly searchParams: Promise<{
    readonly artefactId?: string | readonly string[] | undefined;
    readonly conversationId?: string | readonly string[] | undefined;
  }>;
}

export default async function WorkspaceArtefactsPage({
  params,
  searchParams,
}: ArtefactsPageProps) {
  const { workspaceSlug } = await params;
  const query = await searchParams;
  const rawArtefactId = readFirst(query.artefactId)?.trim();
  const initialSelectedArtefactId =
    rawArtefactId !== undefined && UUID_PATTERN.test(rawArtefactId)
      ? rawArtefactId.toLowerCase()
      : null;
  const askedConversationId = readFirst(query.conversationId)?.trim();
  const ownAddress =
    initialSelectedArtefactId !== null
      ? libraryAddressOf(workspaceSlug, initialSelectedArtefactId)
      : askedConversationId !== undefined &&
          UUID_PATTERN.test(askedConversationId)
        ? chatFilesAddressOf(workspaceSlug, askedConversationId)
        : `/w/${workspaceSlug}/artefacts`;

  const outcome = await loadM4WorkspaceContext(workspaceSlug);
  switch (outcome.kind) {
    case "unauthenticated": {
      const target = sanitizeReturnUrl(ownAddress);
      redirect(`/login?next=${encodeURIComponent(target)}`);
    }
    case "not_found":
      notFound();
    case "unavailable":
      return <WorkspaceUnavailable message={outcome.message} />;
    case "ok": {
      const ctx = outcome.context;
      const initialConversationId = ctx.conversations.find(
        ({ id }) => id === askedConversationId,
      )?.id;
      const listed = await listArtefacts(ctx.accessToken, ctx.workspaceId, {
        limit: 50,
        ...(initialConversationId === undefined
          ? {}
          : { conversationId: initialConversationId }),
      });
      if (!listed.ok) {
        if (listed.status === 401) {
          redirect(
            `/login?next=${encodeURIComponent(sanitizeReturnUrl(`/w/${workspaceSlug}/artefacts`))}`,
          );
        }
        return <WorkspaceUnavailable message={listed.message} />;
      }
      return (
        <M4ArtefactsClient
          workspaceSlug={ctx.workspaceSlug}
          viewerParticipantId={ctx.viewerParticipantId}
          canManageWorkspace={ctx.canManageWorkspace}
          conversations={ctx.conversations}
          initialArtefacts={listed.data.artefacts}
          initialHasMore={listed.data.hasMore}
          initialNextCursor={listed.data.nextCursor}
          initialSelectedArtefactId={initialSelectedArtefactId}
          initialConversationId={initialConversationId}
        />
      );
    }
    default: {
      const unhandled: never = outcome;
      return unhandled;
    }
  }
}
