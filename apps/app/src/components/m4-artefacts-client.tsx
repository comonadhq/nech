"use client";

import type { ArtefactListItemDto } from "@nech/contracts";
import { parseAsString, useQueryState } from "nuqs";
import * as React from "react";
import type { M4ConversationOption } from "../lib/m4-page-context";
import { UUID_PATTERN } from "../lib/return-url";
import { ArtefactDetailCard } from "./artefacts/artefact-detail-card";
import { ArtefactsListCard } from "./artefacts/artefacts-list-card";
import { UploadFileCard } from "./artefacts/upload-file-card";
import { useArtefactsData } from "./artefacts/use-artefacts-data";

export interface M4ArtefactsClientProps {
  readonly workspaceSlug: string;
  readonly viewerParticipantId: string;
  readonly canManageWorkspace: boolean;
  readonly conversations: readonly M4ConversationOption[];
  readonly initialArtefacts: readonly ArtefactListItemDto[];
  readonly initialHasMore?: boolean | undefined;
  readonly initialNextCursor?: string | null | undefined;
  readonly initialSelectedArtefactId: string | null;
  readonly initialConversationId?: string | undefined;
}

export function M4ArtefactsClient({
  workspaceSlug,
  viewerParticipantId,
  canManageWorkspace,
  conversations,
  initialArtefacts,
  initialHasMore = false,
  initialNextCursor = null,
  initialSelectedArtefactId,
  initialConversationId,
}: M4ArtefactsClientProps): React.JSX.Element {
  const [urlArtefactId, setUrlArtefactId] = useQueryState(
    "artefactId",
    parseAsString.withDefault("").withOptions({ history: "replace" }),
  );
  const [fallbackSelectedId, setFallbackSelectedId] = React.useState<
    string | null
  >(() => initialSelectedArtefactId ?? initialArtefacts[0]?.id ?? null);
  const selectedId = UUID_PATTERN.test(urlArtefactId)
    ? urlArtefactId.toLowerCase()
    : fallbackSelectedId;

  const handleSelect = React.useCallback(
    (nextId: string | null) => {
      setFallbackSelectedId(nextId);
      void setUrlArtefactId(
        nextId !== null && UUID_PATTERN.test(nextId) ? nextId : "",
      );
    },
    [setUrlArtefactId],
  );

  const activeConversations = React.useMemo(
    () => conversations.filter((c) => !c.archived),
    [conversations],
  );

  const detailRef = React.useRef<HTMLElement>(null);
  const [opened, setOpened] = React.useState<{
    readonly artefactId: string;
  } | null>(null);
  const data = useArtefactsData({
    workspaceSlug,
    initialArtefacts,
    initialHasMore,
    initialNextCursor,
    initialConversationId,
    selectedId,
    onSelectArtefact: handleSelect,
  });

  const isOpenedLoaded =
    opened?.artefactId === selectedId && !data.loadingDetail;
  React.useEffect(() => {
    if (opened === null || !isOpenedLoaded) return;
    setOpened(null);
    detailRef.current?.scrollIntoView({ block: "start" });
    detailRef.current?.focus({ preventScroll: true });
  }, [opened, isOpenedLoaded]);

  return (
    <main className="min-h-screen bg-canvas px-4 py-6 sm:px-6">
      <div className="mx-auto max-w-6xl space-y-6">
        <h1 className="text-2xl font-semibold text-ink">Artefacts</h1>

        <UploadFileCard
          workspaceSlug={workspaceSlug}
          viewerParticipantId={viewerParticipantId}
          chats={activeConversations}
          askedChatId={initialConversationId}
          onArrived={() => void data.refreshList()}
          onOpen={(artefactId) => {
            data.selectArtefact(artefactId);
            setOpened({ artefactId });
          }}
        />

        <div className="grid gap-6 lg:grid-cols-12">
          <ArtefactsListCard
            conversations={conversations}
            artefacts={data.artefacts}
            selectedId={selectedId}
            filter={data.filter}
            loadingList={data.loadingList}
            loadingMore={data.loadingMore}
            hasMore={data.hasMore}
            listError={data.listError}
            onApplyFilter={data.applyFilter}
            onRefresh={() => void data.refreshList()}
            onSelect={data.selectArtefact}
            onLoadMore={() => void data.loadMore()}
          />

          <ArtefactDetailCard
            ref={detailRef}
            workspaceSlug={workspaceSlug}
            viewerParticipantId={viewerParticipantId}
            canManageWorkspace={canManageWorkspace}
            activeDetail={data.activeDetail}
            loadingDetail={data.loadingDetail}
            actionError={data.actionError}
            actionNotice={data.actionNotice}
            busyAction={data.busyAction}
            revokeReason={data.revokeReason}
            onRevokeReasonChange={data.setRevokeReason}
            onRevoke={(id, action, version) =>
              void data.revokeArtefact(id, action, version)
            }
          />
        </div>
      </div>
    </main>
  );
}
