"use client";

import type {
  ArtefactListItemDto,
  HandoffSummaryDto,
  MemoryRecordDto,
  RequestSummaryDto,
  WorkspaceShellParticipantDto,
} from "@nech/contracts";
import { parseAsString, useQueryState } from "nuqs";
import * as React from "react";
import { createLatestRequestGuard } from "../lib/list-sync";
import type { M4ConversationOption } from "../lib/m4-page-context";
import { UUID_PATTERN } from "../lib/return-url";
import { CreateHandoffCard } from "./handoffs/create-handoff-card";
import { HandoffDetailCard } from "./handoffs/handoff-detail-card";
import { HandoffsListCard } from "./handoffs/handoffs-list-card";
import { loadActiveMemoryPins } from "./handoffs/handoffs-api";
import { useHandoffsData } from "./handoffs/use-handoffs-data";

export interface M4HandoffsClientProps {
  readonly workspaceSlug: string;
  readonly viewerParticipantId: string;
  readonly canManageWorkspace: boolean;
  readonly conversations: readonly M4ConversationOption[];
  readonly participants: readonly WorkspaceShellParticipantDto[];
  readonly initialHandoffs: readonly HandoffSummaryDto[];
  readonly initialHasMore?: boolean | undefined;
  readonly initialNextCursor?: string | null | undefined;
  readonly initialRequests: readonly RequestSummaryDto[];
  readonly initialArtefacts: readonly ArtefactListItemDto[];
  readonly initialSelectedHandoffId: string | null;
}

export function M4HandoffsClient({
  workspaceSlug,
  viewerParticipantId,
  canManageWorkspace,
  conversations,
  participants,
  initialHandoffs,
  initialHasMore = false,
  initialNextCursor = null,
  initialRequests,
  initialArtefacts,
  initialSelectedHandoffId,
}: M4HandoffsClientProps): React.JSX.Element {
  const [urlHandoffId, setUrlHandoffId] = useQueryState(
    "handoffId",
    parseAsString.withDefault("").withOptions({ history: "replace" }),
  );
  const [fallbackSelectedId, setFallbackSelectedId] = React.useState<
    string | null
  >(() => initialSelectedHandoffId ?? initialHandoffs[0]?.id ?? null);
  const selectedId = UUID_PATTERN.test(urlHandoffId)
    ? urlHandoffId.toLowerCase()
    : fallbackSelectedId;
  const [pinReview, setPinReview] = React.useState<
    readonly MemoryRecordDto[] | null
  >(null);
  const [pinGuard] = React.useState(createLatestRequestGuard);
  React.useEffect(() => () => pinGuard.cancel(), [pinGuard]);

  const setCreateErrorRef = React.useRef<(message: string | null) => void>(
    () => undefined,
  );

  const handleSelect = React.useCallback(
    (nextId: string | null) => {
      setFallbackSelectedId(nextId);
      void setUrlHandoffId(
        nextId !== null && UUID_PATTERN.test(nextId) ? nextId : "",
      );
    },
    [setUrlHandoffId],
  );

  const handlePinConflict = React.useCallback(
    async (pins: readonly MemoryRecordDto[], currentVersion: number) => {
      const ticket = pinGuard.begin();
      const current = await loadActiveMemoryPins({
        base: `/api/workspaces/${workspaceSlug}/memories`,
        pins,
        signal: ticket.signal,
      });
      if (!ticket.isLatest()) return;
      setPinReview(current);
      setCreateErrorRef.current(
        current.length === pins.length
          ? `This memory changed. It is now version ${currentVersion}. Review it, then save again.`
          : "A pinned memory is no longer available. Remove unavailable pins before saving.",
      );
    },
    [pinGuard, workspaceSlug],
  );

  const data = useHandoffsData({
    workspaceSlug,
    initialHandoffs,
    initialHasMore,
    initialNextCursor,
    initialRequests,
    initialArtefacts,
    selectedId,
    onSelectHandoff: handleSelect,
    onPinConflict: handlePinConflict,
  });

  React.useEffect(() => {
    setCreateErrorRef.current = data.setCreateError;
  }, [data.setCreateError]);

  const activeConversations = React.useMemo(
    () => conversations.filter((c) => !c.archived),
    [conversations],
  );
  const eligibleRecipients = React.useMemo(
    () => participants.filter((p) => p.participantId !== viewerParticipantId),
    [participants, viewerParticipantId],
  );

  return (
    <main className="min-h-screen bg-canvas px-4 py-6 sm:px-6">
      <div className="mx-auto max-w-6xl space-y-6">
        <h1 className="text-2xl font-semibold text-ink">Handoffs</h1>

        <CreateHandoffCard
          workspaceSlug={workspaceSlug}
          activeConversations={activeConversations}
          eligibleRecipients={eligibleRecipients}
          pickerRequests={data.pickerRequests}
          cleanArtefacts={data.cleanArtefacts}
          creating={data.creating}
          createError={data.createError}
          pinReview={pinReview}
          onSetCreateError={data.setCreateError}
          onClearPinReview={() => setPinReview(null)}
          onUpdatePinReview={setPinReview}
          onCancelPinGuard={() => pinGuard.cancel()}
          onCreate={data.createHandoff}
        />

        <div className="grid gap-6 lg:grid-cols-12">
          <HandoffsListCard
            handoffs={data.handoffs}
            selectedId={selectedId}
            filter={data.filter}
            loadingList={data.loadingList}
            loadingMore={data.loadingMore}
            hasMore={data.hasMore}
            listError={data.listError}
            onApplyFilter={data.applyFilter}
            onRefresh={() => void data.refreshList()}
            onSelect={data.selectHandoff}
            onLoadMore={() => void data.loadMore()}
          />

          <HandoffDetailCard
            workspaceSlug={workspaceSlug}
            viewerParticipantId={viewerParticipantId}
            canManageWorkspace={canManageWorkspace}
            activeDetail={data.activeDetail}
            loadingDetail={data.loadingDetail}
            detailTab={data.detailTab}
            actionError={data.actionError}
            actionNotice={data.actionNotice}
            busyAction={data.busyAction}
            transitionNote={data.transitionNote}
            resultSummary={data.resultSummary}
            onDetailTabChange={data.setDetailTab}
            onTransitionNoteChange={data.setTransitionNote}
            onResultSummaryChange={data.setResultSummary}
            onExportZip={(id) => void data.exportZip(id)}
            onRefreshDetail={() => void data.refreshDetail()}
            onTransition={(id, action, extra) =>
              void data.runTransition(id, action, extra)
            }
          />
        </div>
      </div>
    </main>
  );
}
