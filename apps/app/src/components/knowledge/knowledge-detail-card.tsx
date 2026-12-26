"use client";

import type { GetKnowledgeRequestResponseDto } from "@nech/contracts";
import { Alert, Badge } from "@nech/ui";
import Link from "next/link";
import * as React from "react";
import type { ItemMemory } from "../../lib/item-memory";
import { formatUtcDateTime } from "../../lib/shared";
import { forgetDecidedItem } from "../home/use-agent-reports";
import { useOptionalQueryClient, useOptionalWorkspaceId } from "../providers";
import { ConfirmAction } from "../workspace-chrome";
import { citedFactText } from "../memory/fact-text";
import {
  KnowledgeAnswerForm,
  type KnowledgeDraft,
} from "./knowledge-answer-form";
import {
  canAnswerKnowledgeRequest,
  canCancelKnowledgeRequest,
  questionThreadHref,
  type ChatNames,
} from "./knowledge-model";
import { decisionText } from "./pending-answer-text";
import { SourceList } from "./source-controls";

export function KnowledgeDetailCard({
  answers,
  workspaceSlug,
  chats,
  viewerParticipantId,
  detail,
  detailError,
  cancelBusy,
  cancelError,
  onSaved,
  onCancel,
}: {
  readonly answers: ItemMemory<KnowledgeDraft>;
  readonly workspaceSlug: string;
  readonly chats: ChatNames;
  readonly viewerParticipantId: string;
  readonly detail: GetKnowledgeRequestResponseDto | undefined;
  readonly detailError: string;
  readonly cancelBusy: boolean;
  readonly cancelError: string;
  readonly onSaved: () => void;
  readonly onCancel: (knowledgeRequestId: string) => Promise<void>;
}): React.JSX.Element {
  const queryClient = useOptionalQueryClient();
  const workspaceScope = useOptionalWorkspaceId() ?? workspaceSlug;
  const request = detail?.request;
  const response = detail?.response;

  return (
    <section className="space-y-3 rounded-xl border border-edge bg-surface p-5">
      {request ? (
        <>
          <h2 className="text-xl font-semibold">{request.question}</h2>
          <p>{request.purpose}</p>
          <Badge>{request.status}</Badge>
          {request.waitsForPerson ? (
            <p>The answer waits for the yes of the person of this AI.</p>
          ) : null}
          {response ? (
            <>
              <Badge>{response.outcome}</Badge>
              {response.personDecision ? (
                <p className="text-sm text-ink-muted">
                  {decisionText(response.personDecision)}
                </p>
              ) : null}
              <p className="whitespace-pre-wrap">{response.answer}</p>
              {response.laterReplyMessageId === undefined ? null : (
                <p className="text-sm">
                  A later reply is in the thread.{" "}
                  <Link
                    className="underline"
                    href={questionThreadHref(workspaceSlug, request, chats)}
                  >
                    Open the thread
                  </Link>
                </p>
              )}
              <p>{response.note}</p>
              {response.asOfAt ? (
                <time>{formatUtcDateTime(response.asOfAt)} UTC</time>
              ) : null}
              <p>{response.uncertainties.join(" · ")}</p>
              <SourceList sources={response.sources} />
              {(detail?.citedFacts ?? []).map((fact) => (
                <p key={fact.memoryId} className="text-sm">
                  <Link
                    className="underline"
                    href={`/w/${encodeURIComponent(workspaceSlug)}/memory?scope=conversation&memoryId=${fact.memoryId}`}
                  >
                    {citedFactText(fact)}
                  </Link>
                </p>
              ))}
            </>
          ) : null}
          {request.recipientParticipantId === viewerParticipantId ? (
            <KnowledgeAnswerForm
              key={request.id}
              memory={answers}
              workspaceSlug={workspaceSlug}
              knowledgeRequestId={request.id}
              isClosed={
                !canAnswerKnowledgeRequest(request, viewerParticipantId)
              }
              response={response ?? null}
              onSaved={() => {
                void forgetDecidedItem(queryClient, workspaceScope, request.id);
                onSaved();
              }}
            />
          ) : null}
          {canCancelKnowledgeRequest(request, viewerParticipantId) ? (
            <ConfirmAction
              label="Cancel"
              disabled={cancelBusy}
              onConfirm={() => onCancel(request.id)}
            />
          ) : null}
          {cancelError ? <Alert tone="danger">{cancelError}</Alert> : null}
        </>
      ) : (
        <p>{detailError || "Select a question to see its details."}</p>
      )}
    </section>
  );
}
