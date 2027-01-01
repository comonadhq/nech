"use client";

import { Alert, Button } from "@nech/ui";
import { parseAsString, useQueryState } from "nuqs";
import * as React from "react";
import { UUID_PATTERN } from "../lib/return-url";
import type { WorkspaceShellView } from "../lib/workspace-shell-model";
import { CreateButton, Subpage } from "./chrome/subpage";
import { useDecisionStores } from "./home/decision-store";
import { forgetDecidedItem } from "./home/use-agent-reports";
import { AskQuestion } from "./knowledge/ask-question-dialog";
import { ensureDirectMessage } from "./knowledge/knowledge-api";
import { KnowledgeDetailCard } from "./knowledge/knowledge-detail-card";
import {
  KNOWLEDGE_ROLES,
  KNOWLEDGE_STATUSES,
  shouldSyncStandaloneKnowledgeUrl,
  type Source,
} from "./knowledge/knowledge-model";
import { PendingAnswers } from "./knowledge/pending-answers";
import { SourceEditor, SourceList } from "./knowledge/source-controls";
import { useQuestionDialog } from "./knowledge/use-question-dialog";
import { useKnowledgeData } from "./knowledge/use-knowledge-data";
import { useOptionalQueryClient, useOptionalWorkspaceId } from "./providers";
import { Choice, conversationOptions } from "./workspace-chrome";

export { AskQuestion, ensureDirectMessage, SourceEditor, SourceList };
export type { Source };

interface KnowledgePanelProps {
  readonly view: WorkspaceShellView;
  readonly conversationId?: string | undefined;
}

interface KnowledgePanelBodyProps extends KnowledgePanelProps {
  readonly selectedId: string | null;
  readonly onSelect: (nextId: string | null) => void;
}

function KnowledgePanelBody({
  view,
  conversationId,
  selectedId,
  onSelect,
}: KnowledgePanelBodyProps): React.JSX.Element {
  const [asking, setAsking] = useQuestionDialog(
    view.workspace.id,
    conversationId,
  );
  const stores = useDecisionStores();
  const queryClient = useOptionalQueryClient();
  const workspaceScope = useOptionalWorkspaceId() ?? view.workspace.slug;
  const { heldTexts, questions } = stores.find(
    view.workspace.id,
    view.viewer.participantId,
  );
  const data = useKnowledgeData({
    workspaceSlug: view.workspace.slug,
    conversationId,
    selectedId,
    onSelect,
  });

  return (
    <Subpage
      title="Knowledge"
      embedded={conversationId !== undefined}
      actions={
        <CreateButton label="Ask question" onClick={() => setAsking(true)} />
      }
      filters={{
        count: [
          data.role !== "any",
          data.status !== "all",
          !conversationId && data.conversation !== "all",
        ].filter(Boolean).length,
        clear: () => {
          data.setRole("any");
          data.setStatus("all");
          if (!conversationId) data.setConversation("all");
        },
        fields: (
          <div className="grid gap-4 sm:grid-cols-3">
            <div>
              <Choice
                label="Role"
                value={data.role}
                options={KNOWLEDGE_ROLES}
                onChange={data.setRole}
              />
            </div>
            <div>
              <Choice
                label="Status"
                value={data.status}
                options={KNOWLEDGE_STATUSES}
                onChange={data.setStatus}
              />
            </div>
            {!conversationId ? (
              <div>
                <Choice
                  label="Conversation"
                  value={data.conversation}
                  options={[
                    { id: "all", label: "All conversations" },
                    ...conversationOptions(view),
                  ]}
                  onChange={data.setConversation}
                />
              </div>
            ) : null}
          </div>
        ),
      }}
    >
      {asking ? (
        <AskQuestion
          view={view}
          {...(conversationId ? { conversationId } : {})}
          onCreated={(next) => {
            onSelect(next);
            data.refreshAll();
          }}
          onClose={() => setAsking(false)}
        />
      ) : null}
      {conversationId === undefined ? (
        <PendingAnswers
          view={view}
          memory={heldTexts}
          onDecided={(itemId) => {
            stores.forgetNotDecided({
              workspaceId: view.workspace.id,
              itemId,
            });
            void forgetDecidedItem(queryClient, workspaceScope, itemId);
            data.refreshAll();
          }}
          onChanged={data.refreshAll}
        />
      ) : null}
      <div className="grid gap-5 lg:grid-cols-[2fr_3fr]">
        <div className="space-y-2">
          {data.listError ? (
            <Alert tone="danger">{data.listError}</Alert>
          ) : null}
          {data.rows.map((item) => (
            <Button
              key={item.id}
              variant={data.activeId === item.id ? "secondary" : "ghost"}
              size="lg"
              className="h-auto w-full justify-start whitespace-normal text-left [overflow-wrap:anywhere]"
              onClick={() => onSelect(item.id)}
            >
              {item.question} · {item.status}
            </Button>
          ))}
          {data.hasMore ? (
            <Button disabled={data.loadingMore} onClick={data.loadMore}>
              Load more questions
            </Button>
          ) : null}
        </div>
        <KnowledgeDetailCard
          answers={questions}
          workspaceSlug={view.workspace.slug}
          chats={view}
          viewerParticipantId={view.viewer.participantId}
          detail={data.detailData}
          detailError={data.detailError}
          cancelBusy={data.cancelBusy}
          cancelError={data.cancelError}
          onSaved={data.refreshAll}
          onCancel={data.cancelRequest}
        />
      </div>
    </Subpage>
  );
}

function StandaloneKnowledgePanel({
  view,
}: {
  readonly view: WorkspaceShellView;
}): React.JSX.Element {
  const [urlKnowledgeId, setUrlKnowledgeId] = useQueryState(
    "knowledgeRequestId",
    parseAsString.withDefault("").withOptions({ history: "replace" }),
  );
  const selectedId = UUID_PATTERN.test(urlKnowledgeId)
    ? urlKnowledgeId.toLowerCase()
    : null;

  const handleSelect = React.useCallback(
    (nextId: string | null) => {
      void setUrlKnowledgeId(
        nextId !== null && UUID_PATTERN.test(nextId)
          ? nextId.toLowerCase()
          : null,
      );
    },
    [setUrlKnowledgeId],
  );

  return (
    <KnowledgePanelBody
      view={view}
      selectedId={selectedId}
      onSelect={handleSelect}
    />
  );
}

function EmbeddedKnowledgePanel({
  view,
  conversationId,
}: {
  readonly view: WorkspaceShellView;
  readonly conversationId: string;
}): React.JSX.Element {
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  return (
    <KnowledgePanelBody
      view={view}
      conversationId={conversationId}
      selectedId={selectedId}
      onSelect={setSelectedId}
    />
  );
}

export function KnowledgePanel({
  view,
  conversationId,
}: KnowledgePanelProps): React.JSX.Element {
  if (
    !shouldSyncStandaloneKnowledgeUrl(conversationId) &&
    conversationId !== undefined
  ) {
    return (
      <EmbeddedKnowledgePanel view={view} conversationId={conversationId} />
    );
  }
  return <StandaloneKnowledgePanel view={view} />;
}
