"use client";

import { ChannelSyncProvider } from "./channel-sync/sync-context";
import { ProjectAgentConnectPanel } from "./conversations/project-agent-connect-panel";
import {
  Alert,
  AlertDescription,
  AlertTitle,
  Button,
  CompactButton,
  Label,
  Resizable,
  ResizableHandle,
  ResizablePanel,
  ScrollArea,
  ShellMain,
  Tabs,
  TabsPanel,
  Textarea,
} from "@nech/ui";
import { RotateCcw, Send } from "lucide-react";
import Link from "next/link";
import { parseAsString, useQueryStates } from "nuqs";
import * as React from "react";
import { firstPlaceOf } from "../lib/first-place";
import { isInFeed } from "../lib/read-position";
import type { WorkspaceShellView } from "../lib/workspace-shell-model";
import { ChannelAuditPanel } from "./channel-audit-panel";
import { ConversationMembersPanel } from "./conversation-panels";
import { KnowledgePanel } from "./knowledge-client";
import { MemoryPanel } from "./memory-client";
import { MessageRevisionsDialog } from "./message-revisions-dialog";
import { FirstPlaceScript } from "./feed/first-place-script";
import { useKnownStore } from "./home/decision-store";
import { ConversationHeader } from "./shell/conversation-header";
import {
  ConversationTabs,
  conversationTabs,
  type ConversationTab,
} from "./shell/conversation-tabs";
import { useConversationView } from "./shell/use-conversation-view";
import { useConversationReader } from "./shell/use-conversation-reader";

export type WorkspaceShellRouteKind = "channel" | "dm" | "empty";

interface WorkspaceShellClientProps {
  readonly apiOrigin?: string;
  readonly initialView: WorkspaceShellView;
  readonly routeKind?: WorkspaceShellRouteKind | undefined;
}

export function WorkspaceShellClient({
  initialView,
  routeKind = "channel",
  apiOrigin,
}: WorkspaceShellClientProps): React.JSX.Element {
  const store = useKnownStore(
    initialView.workspace.id,
    initialView.viewer.participantId,
  );
  const state = useConversationView(initialView, routeKind);
  const {
    router,
    refreshPage,
    queryClient,
    workspaceSlug,
    workspaceId,
    isMobile,
    shellQuery,
    view,
    activeConversation,
    activeChannel,
    auditConversationId,
    activeConvId,
    isStaleChannelRoute,
    activeLabel,
    openChat,
    activeIsArchived,
    canManageActiveChannel,
  } = state;
  const [urlState, setUrlState] = useQueryStates(
    {
      view: parseAsString.withDefault(""),
      ai: parseAsString,
      label: parseAsString.withDefault(""),
      thread: parseAsString.withDefault(""),
      message: parseAsString.withDefault(""),
    },
    { history: "replace", shallow: true },
  );

  const isTabShown = (tab: ConversationTab): boolean =>
    (tab !== "audit" || auditConversationId !== undefined) &&
    (tab !== "instructions" || activeChannel !== null);
  const activeTab =
    conversationTabs.find((tab) => tab === urlState.view && isTabShown(tab)) ??
    "threads";

  const {
    revisionsMessageId,
    setRevisionsMessageId,
    revisionsRefreshTick,
    activeMemberOptions,
    reading,
    refreshShell,
    handleSelectSearchHit,
    showThreadPanel,
    feedAndComposer,
    threadDrawerNode,
  } = useConversationReader(
    state,
    activeTab,
    urlState,
    (patch) => void setUrlState(patch),
  );
  const content = (
    <ShellMain className="relative h-[calc(100dvh-var(--shell-top)-var(--shell-bottom))] min-h-0 overflow-hidden">
      <ConversationHeader
        workspaceSlug={workspaceSlug}
        activeLabel={activeLabel}
        activeConvId={activeConvId}
        chat={openChat}
        members={activeMemberOptions}
        viewerParticipantId={view.viewer.participantId}
        messages={view.messages}
        canManageActiveChannel={canManageActiveChannel}
        isMobile={isMobile}
        onSelectSearchHit={handleSelectSearchHit}
        onChannelUpdated={(nextSlug) => {
          void queryClient.invalidateQueries({
            queryKey: ["workspace-shell", workspaceId],
          });
          if (
            activeChannel !== null &&
            (nextSlug !== activeChannel.slug || isStaleChannelRoute)
          ) {
            router.push(
              `/w/${encodeURIComponent(workspaceSlug)}/channels/${encodeURIComponent(nextSlug)}`,
            );
          } else {
            refreshPage();
          }
        }}
        onChannelArchived={() => {
          void refreshShell();
        }}
        onRefresh={() => {
          void refreshShell();
        }}
      />

      {shellQuery.isError ? (
        <div className="p-5">
          <Alert tone="danger">
            <AlertTitle>Unable to refresh conversation</AlertTitle>
            <AlertDescription>
              {shellQuery.error instanceof Error
                ? shellQuery.error.message
                : "Conversation request failed."}
            </AlertDescription>
            <div className="mt-3">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => void shellQuery.refetch()}
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Retry</span>
              </Button>
            </div>
          </Alert>
        </div>
      ) : null}

      {activeConversation !== null ? (
        <Tabs
          value={activeTab}
          onValueChange={(next) => {
            const tab = conversationTabs.find((item) => item === next);
            if (tab !== undefined && isTabShown(tab)) {
              void setUrlState({ view: tab === "threads" ? "" : tab });
            }
          }}
          className="flex min-h-0 flex-1 flex-col"
        >
          <ConversationTabs
            active={activeTab}
            shown={conversationTabs.filter(isTabShown)}
          />

          <TabsPanel
            value="threads"
            className="mt-0 flex min-h-0 flex-1 flex-row"
          >
            <Resizable orientation="horizontal" className="min-h-0 flex-1">
              <ResizablePanel
                id="workspace-feed-panel"
                minSize={35}
                className="flex min-h-0 flex-col"
              >
                {feedAndComposer}
              </ResizablePanel>
              {showThreadPanel && !isMobile ? (
                <>
                  <ResizableHandle
                    aria-label="Resize thread panel"
                    className="max-md:hidden"
                  />
                  <ResizablePanel
                    id="workspace-thread-panel"
                    defaultSize={40}
                    minSize={25}
                    maxSize={55}
                    className="flex min-h-0 flex-col border-l border-edge max-md:hidden"
                  >
                    {threadDrawerNode}
                  </ResizablePanel>
                </>
              ) : null}
            </Resizable>
            <FirstPlaceScript
              place={firstPlaceOf({
                messages: view.messages,
                target: reading.unseen.find(isInFeed) ?? null,
                hasOlder: view.nextBeforeSequence !== null,
              })}
            />
            {isMobile ? threadDrawerNode : null}
          </TabsPanel>

          {activeConvId ? (
            <>
              <TabsPanel value="knowledge" className="mt-0 overflow-auto">
                {activeTab === "knowledge" ? (
                  <KnowledgePanel view={view} conversationId={activeConvId} />
                ) : null}
              </TabsPanel>
              <TabsPanel value="memory" className="mt-0 overflow-auto">
                {activeTab === "memory" ? (
                  <MemoryPanel view={view} conversationId={activeConvId} />
                ) : null}
              </TabsPanel>
            </>
          ) : null}
          <TabsPanel
            value="members"
            className="mt-0 min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5"
          >
            <ConversationMembersPanel
              view={view}
              onMutated={refreshShell}
              onLeft={() => {
                void queryClient.invalidateQueries({
                  queryKey: ["workspace-shell", workspaceId],
                });
                router.push(`/w/${encodeURIComponent(workspaceSlug)}`);
              }}
            />
          </TabsPanel>

          {activeConversation.kind === "channel" ? (
            <TabsPanel
              value="instructions"
              className="mt-0 min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6 sm:py-5"
            >
              <ProjectAgentConnectPanel
                initialClientId={urlState.ai}
                key={activeConversation.channel.conversationId}
                apiOrigin={apiOrigin}
                workspaceId={view.workspace.id}
                workspaceSlug={workspaceSlug}
                channel={activeConversation.channel}
                channels={view.channels}
                participants={view.participants}
                members={activeConversation.members}
                viewerParticipantId={view.viewer.participantId}
                instructions={activeConversation.instructions}
                canPublish={view.viewer.canManageWorkspace}
                isArchived={activeIsArchived}
                memory={store?.instructions}
                onPublished={refreshShell}
              />
            </TabsPanel>
          ) : null}
          {auditConversationId ? (
            <TabsPanel
              value="audit"
              className="mt-0 min-h-0 flex-1 overflow-y-auto"
            >
              <ChannelAuditPanel
                key={auditConversationId}
                workspaceSlug={workspaceSlug}
                conversationId={auditConversationId}
              />
            </TabsPanel>
          ) : null}
        </Tabs>
      ) : (
        <div className="flex flex-1 flex-col justify-between">
          <ScrollArea className="flex-1 px-4 py-4 sm:px-6 sm:py-5">
            <div className="rounded-xl border border-edge bg-surface p-5 sm:p-8 text-center">
              <h2 className="text-base font-semibold text-ink">
                No accessible channels
              </h2>
              <p className="mt-1 text-sm text-ink-muted">
                Create a channel or join a public channel to view and post
                messages.
              </p>
              <CompactButton
                variant="secondary"
                className="mt-4"
                render={<Link href={`/w/${view.workspace.slug}/chats`} />}
              >
                Open Chats
              </CompactButton>
            </div>
          </ScrollArea>

          <footer className="border-t border-edge bg-surface px-4 py-3 sm:px-6 sm:py-4">
            <form
              method="post"
              onSubmit={(e) => e.preventDefault()}
              className="space-y-3"
            >
              <Label htmlFor="channel-message-input">Message</Label>
              <Textarea
                id="channel-message-input"
                name="message"
                rows={3}
                placeholder="Select a channel first..."
                value=""
                readOnly
                disabled
              />
              <div className="flex justify-end">
                <Button type="submit" variant="primary" disabled>
                  <Send className="h-4 w-4" aria-hidden="true" />
                  <span>Send message</span>
                </Button>
              </div>
            </form>
          </footer>
        </div>
      )}
      {activeConvId !== null ? (
        <MessageRevisionsDialog
          workspaceSlug={workspaceSlug}
          accessibleChannelSlugs={view.channels.map((channel) => channel.slug)}
          conversationId={activeConvId}
          messageId={revisionsMessageId}
          refreshTick={revisionsRefreshTick}
          onClose={() => setRevisionsMessageId(null)}
        />
      ) : null}
    </ShellMain>
  );
  return activeChannel && apiOrigin && view.viewer.kind === "human" ? (
    <ChannelSyncProvider
      key={activeChannel.conversationId}
      channel={activeChannel}
      view={view}
      apiOrigin={apiOrigin}
    >
      {content}
    </ChannelSyncProvider>
  ) : (
    content
  );
}
