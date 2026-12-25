"use client";

import type { GetKnowledgeRequestResponseDto } from "@nech/contracts";
import { Alert, Badge } from "@nech/ui";
import * as React from "react";
import { formatUtcDateTime } from "../../lib/shared";
import { forgetDecidedItem } from "../home/use-agent-reports";
import { useOptionalQueryClient, useOptionalWorkspaceId } from "../providers";
import { ConfirmAction } from "../workspace-chrome";
import { KnowledgeAnswerForm } from "./knowledge-answer-form";
import {
  canAnswerKnowledgeRequest,
  canCancelKnowledgeRequest,
} from "./knowledge-model";
import { SourceList } from "./source-controls";

export function KnowledgeDetailCard({
  workspaceSlug,
  viewerParticipantId,
  detail,
  detailError,
  cancelBusy,
  cancelError,
  onSaved,
  onCancel,
}: {
  readonly workspaceSlug: string;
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
          {response ? (
            <>
              <Badge>{response.outcome}</Badge>
              <p className="whitespace-pre-wrap">{response.answer}</p>
              <p>{response.note}</p>
              {response.asOfAt ? (
                <time>{formatUtcDateTime(response.asOfAt)} UTC</time>
              ) : null}
              <p>{response.uncertainties.join(" · ")}</p>
              <SourceList sources={response.sources} />
            </>
          ) : null}
          {canAnswerKnowledgeRequest(request, viewerParticipantId) ? (
            <KnowledgeAnswerForm
              key={request.id}
              workspaceSlug={workspaceSlug}
              knowledgeRequestId={request.id}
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
