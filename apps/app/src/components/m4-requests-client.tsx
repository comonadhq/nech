"use client";

import type {
  RequestSummaryDto,
  WorkspaceShellParticipantDto,
} from "@nech/contracts";
import { parseAsString, useQueryState } from "nuqs";
import * as React from "react";
import type { M4ConversationOption } from "../lib/m4-page-context";
import { UUID_PATTERN } from "../lib/return-url";
import { CreateRequestCard } from "./requests/create-request-card";
import { RequestDetailCard } from "./requests/request-detail-card";
import { RequestsListCard } from "./requests/requests-list-card";
import { shouldSyncStandaloneRequestUrl } from "./requests/requests-model";
import { useRequestsData } from "./requests/use-requests-data";

export interface RequestsPanelProps {
  readonly lockedId?: string;
  readonly workspaceSlug: string;
  readonly viewerParticipantId: string;
  readonly canManageWorkspace: boolean;
  readonly conversations: readonly M4ConversationOption[];
  readonly participants: readonly WorkspaceShellParticipantDto[];
  readonly initialRequests: readonly RequestSummaryDto[];
  readonly initialHasMore?: boolean | undefined;
  readonly initialNextCursor?: string | null | undefined;
  readonly initialSelectedRequestId: string | null;
}

interface RequestsPanelBodyProps extends RequestsPanelProps {
  readonly selectedId: string | null;
  readonly onSelectRequest: (nextId: string | null) => void;
}

function RequestsPanelBody({
  lockedId,
  workspaceSlug,
  viewerParticipantId,
  canManageWorkspace,
  conversations,
  participants,
  initialRequests,
  initialHasMore = false,
  initialNextCursor = null,
  selectedId,
  onSelectRequest,
}: RequestsPanelBodyProps): React.JSX.Element {
  const channels = React.useMemo(
    () =>
      conversations.filter(
        (c) =>
          !c.archived &&
          (c.kind === "public_channel" || c.kind === "private_channel"),
      ),
    [conversations],
  );
  const activeConversations = React.useMemo(
    () => conversations.filter((c) => !c.archived),
    [conversations],
  );
  const eligibleAssignees = React.useMemo(
    () => participants.filter((p) => p.participantId !== viewerParticipantId),
    [participants, viewerParticipantId],
  );
  const participantNames = React.useMemo(() => {
    const map = new Map<string, string>();
    for (const p of participants) {
      map.set(p.participantId, p.displayName);
    }
    return map;
  }, [participants]);

  const data = useRequestsData({
    workspaceSlug,
    lockedId,
    initialRequests,
    initialHasMore,
    initialNextCursor,
    selectedId,
    onSelectRequest,
  });

  const Container = lockedId ? "section" : "main";
  return (
    <Container className="bg-canvas px-4 py-6 sm:px-6">
      <div className="mx-auto max-w-6xl space-y-6">
        <h1 className="text-2xl font-semibold text-ink">Requests</h1>

        <CreateRequestCard
          lockedId={lockedId}
          channels={channels}
          activeConversations={activeConversations}
          eligibleAssignees={eligibleAssignees}
          creating={data.creating}
          createError={data.createError}
          onClearError={data.setCreateError}
          onCreate={data.createRequest}
        />

        <div className="grid gap-6 lg:grid-cols-12">
          <RequestsListCard
            requests={data.requests}
            selectedId={selectedId}
            filter={data.filter}
            loadingList={data.loadingList}
            loadingMore={data.loadingMore}
            hasMore={data.hasMore}
            listError={data.listError}
            participantNames={participantNames}
            onApplyFilter={data.applyFilter}
            onRefresh={() => void data.refreshList()}
            onSelect={data.selectRequest}
            onLoadMore={() => void data.loadMore()}
          />

          <RequestDetailCard
            workspaceSlug={workspaceSlug}
            viewerParticipantId={viewerParticipantId}
            canManageWorkspace={canManageWorkspace}
            participantNames={participantNames}
            activeDetail={data.activeDetail}
            loadingDetail={data.loadingDetail}
            actionError={data.actionError}
            actionNotice={data.actionNotice}
            busyAction={data.busyAction}
            changed={data.changed}
            missing={data.missing}
            transitionNote={data.transitionNote}
            responseText={data.responseText}
            onTransitionNoteChange={data.setTransitionNote}
            onResponseTextChange={data.setResponseText}
            onReload={() => void data.reloadDetail(true)}
            onTransition={(id, action, extra) =>
              void data.runTransition(id, action, extra)
            }
          />
        </div>
      </div>
    </Container>
  );
}

function StandaloneRequestsPanel(props: RequestsPanelProps): React.JSX.Element {
  const [urlRequestId, setUrlRequestId] = useQueryState(
    "requestId",
    parseAsString.withDefault("").withOptions({ history: "replace" }),
  );
  const [fallbackSelectedId, setFallbackSelectedId] = React.useState<
    string | null
  >(
    () =>
      props.initialSelectedRequestId ?? props.initialRequests[0]?.id ?? null,
  );
  const selectedId = UUID_PATTERN.test(urlRequestId)
    ? urlRequestId.toLowerCase()
    : fallbackSelectedId;

  const handleSelect = React.useCallback(
    (nextId: string | null) => {
      setFallbackSelectedId(nextId);
      void setUrlRequestId(
        nextId !== null && UUID_PATTERN.test(nextId) ? nextId : "",
      );
    },
    [setUrlRequestId],
  );

  return (
    <RequestsPanelBody
      {...props}
      selectedId={selectedId}
      onSelectRequest={handleSelect}
    />
  );
}

function EmbeddedRequestsPanel(props: RequestsPanelProps): React.JSX.Element {
  const [selectedId, setSelectedId] = React.useState<string | null>(
    props.initialSelectedRequestId ?? props.initialRequests[0]?.id ?? null,
  );
  return (
    <RequestsPanelBody
      {...props}
      selectedId={selectedId}
      onSelectRequest={setSelectedId}
    />
  );
}

export function RequestsPanel(props: RequestsPanelProps): React.JSX.Element {
  if (shouldSyncStandaloneRequestUrl(props.lockedId)) {
    return <StandaloneRequestsPanel {...props} />;
  }
  return <EmbeddedRequestsPanel {...props} />;
}
