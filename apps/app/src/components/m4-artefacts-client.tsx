"use client";

import type { ArtefactListItemDto } from "@nech/contracts";
import { CompactButton, cn } from "@nech/ui";
import { Upload, RefreshCw } from "lucide-react";
import { parseAsString, useQueryState } from "nuqs";
import * as React from "react";
import { libraryPictureOf } from "../lib/library-picture";
import type { M4ConversationOption } from "../lib/m4-page-context";
import { useClientTimeContext } from "../lib/message-feed-model";
import { UUID_PATTERN } from "../lib/return-url";
import { SinglePicture } from "./files/message-files";
import { PictureLayer } from "./files/picture-gallery";
import { ArtefactDetailCard } from "./artefacts/artefact-detail-card";
import { useLibraryState } from "./chat-memory-provider";
import { useOptionalWorkspaceId } from "./providers";
import { Subpage } from "./chrome/subpage";
import { INITIAL_ARTEFACT_FILTER } from "./artefacts/artefacts-model";
import {
  ArtefactFilters,
  ArtefactsListCard,
} from "./artefacts/artefacts-list-card";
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

  const picture = libraryPictureOf(data.activeDetail);
  const listPictures = () => {
    if (data.loadingDetail && data.activeDetail === null) return null;
    return picture?.file.state === "ready" ? [picture] : [];
  };
  const surface = { kind: "library", workspaceSlug } as const;
  const timeContext = useClientTimeContext();
  const openArtefact = (artefactId: string) => {
    data.selectArtefact(artefactId);
    setOpened({ artefactId });
  };
  const isOpenedLoaded =
    opened?.artefactId === selectedId && !data.loadingDetail;
  React.useEffect(() => {
    if (opened === null || !isOpenedLoaded) return;
    setOpened(null);
    detailRef.current?.scrollIntoView({ block: "start" });
    detailRef.current?.focus({ preventScroll: true });
  }, [opened, isOpenedLoaded]);

  const { draft, upload } = useLibraryState(useOptionalWorkspaceId() ?? "");
  const [showUpload, setShowUpload] = React.useState(false);
  const unfinished =
    upload.kind !== "none" ||
    draft.chosen !== null ||
    draft.title !== "" ||
    draft.description !== "";
  const expanded = showUpload || unfinished;
  const uploadPanel = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    if (showUpload) uploadPanel.current?.scrollIntoView({ block: "start" });
  }, [showUpload]);
  return (
    <main>
      <Subpage
        title="Artefacts"
        actions={
          <CompactButton
            className="md:hidden"
            size="bar-icon"
            aria-label="Upload file"
            aria-expanded={expanded}
            onClick={() => {
              if (unfinished)
                uploadPanel.current?.scrollIntoView({ block: "start" });
              else setShowUpload(!showUpload);
            }}
          >
            <Upload aria-hidden className="size-5" />
          </CompactButton>
        }
        filters={{
          fields: (
            <>
              <ArtefactFilters
                conversations={conversations}
                filter={data.filter}
                onApplyFilter={data.applyFilter}
              />
              <CompactButton
                className="md:hidden"
                variant="ghost"
                disabled={data.loadingList}
                onClick={data.refreshAll}
              >
                <RefreshCw aria-hidden className="size-4" />
                Refresh
              </CompactButton>
            </>
          ),
          count: [
            data.filter.conversationId !== "all",
            data.filter.includeRevoked,
          ].filter(Boolean).length,
          clear: () => data.applyFilter(INITIAL_ARTEFACT_FILTER),
        }}
      >
        <div ref={uploadPanel} className={cn(!expanded && "max-md:hidden")}>
          <UploadFileCard
            workspaceSlug={workspaceSlug}
            viewerParticipantId={viewerParticipantId}
            chats={activeConversations}
            askedChatId={initialConversationId}
            onArrived={data.refreshAll}
            onOpen={openArtefact}
          />
        </div>
        <div className="grid gap-6 lg:grid-cols-12">
          <ArtefactsListCard
            artefacts={data.artefacts}
            selectedId={selectedId}
            loadingList={data.loadingList}
            loadingMore={data.loadingMore}
            hasMore={data.hasMore}
            listError={data.listError}
            onRefresh={data.refreshAll}
            onSelect={openArtefact}
            onLoadMore={() => void data.loadMore()}
          />

          <PictureLayer
            addressName="picture"
            surface={surface}
            timeContext={timeContext}
            goneWords="This picture is no longer available."
            hasMorePictures={false}
            listPictures={listPictures}
          >
            <ArtefactDetailCard
              ref={detailRef}
              picture={
                picture === null ? null : (
                  <SinglePicture picture={picture} surface={surface} />
                )
              }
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
          </PictureLayer>
        </div>
      </Subpage>
    </main>
  );
}
