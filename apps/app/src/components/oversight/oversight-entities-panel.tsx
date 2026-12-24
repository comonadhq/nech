"use client";

import type { OversightListEntitiesResponseDto } from "@nech/contracts";
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@nech/ui";
import { Download, Lock } from "lucide-react";
import * as React from "react";
import {
  describeQuestionState,
  resolveQuestionState,
} from "../../lib/ai-questions-model";
import { canDownloadOversightArtefact } from "../../lib/oversight-model";
import { formatUtcDateTime } from "../../lib/shared";

interface OversightEntitiesPanelProps {
  readonly workspaceSlug: string;
  readonly tab:
    | "requests"
    | "handoffs"
    | "approvals"
    | "knowledge"
    | "memory"
    | "artefacts";
  readonly entities: OversightListEntitiesResponseDto | null;
  readonly loading: boolean;
  readonly error: string | null;
  readonly onRetry?: (() => void) | undefined;
}

export function OversightEntitiesPanel({
  workspaceSlug,
  tab,
  entities,
  loading,
  error,
  onRetry,
}: OversightEntitiesPanelProps): React.JSX.Element {
  const encodedSlug = encodeURIComponent(workspaceSlug);

  if (loading && entities === null) {
    return (
      <p className="text-sm text-ink-muted">Loading conversation data...</p>
    );
  }
  if (error !== null) {
    return (
      <Alert tone="danger">
        <AlertDescription>{error}</AlertDescription>
        {onRetry === undefined ? null : (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            className="mt-3"
            onClick={onRetry}
          >
            Try again
          </Button>
        )}
      </Alert>
    );
  }
  if (entities === null) {
    return <p className="text-sm text-ink-muted">No data available.</p>;
  }

  switch (tab) {
    case "requests":
      return entities.requests.length === 0 ? (
        <p className="text-sm text-ink-muted">
          No requests recorded in this conversation.
        </p>
      ) : (
        <div className="space-y-3">
          {entities.requests.map((req) => (
            <Card key={req.id}>
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle as="h3">{req.title}</CardTitle>
                  <Badge tone={req.overdue ? "warning" : "neutral"}>
                    {req.status}
                  </Badge>
                </div>
                <CardDescription>
                  Updated {formatUtcDateTime(req.updatedAt)} UTC ·{" "}
                  {req.transitionCount} transitions
                </CardDescription>
              </CardHeader>
            </Card>
          ))}
        </div>
      );

    case "handoffs":
      return entities.handoffs.length === 0 ? (
        <p className="text-sm text-ink-muted">
          No handoffs recorded in this conversation.
        </p>
      ) : (
        <div className="space-y-3">
          {entities.handoffs.map((handoff) => (
            <Card key={handoff.id}>
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle as="h3">{handoff.title}</CardTitle>
                  <Badge tone="neutral">{handoff.status}</Badge>
                </div>
                <CardDescription>{handoff.objective}</CardDescription>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-ink-secondary">{handoff.summary}</p>
              </CardContent>
            </Card>
          ))}
        </div>
      );

    case "approvals":
      return entities.approvals.length === 0 ? (
        <p className="text-sm text-ink-muted">
          No approvals recorded in this conversation.
        </p>
      ) : (
        <div className="space-y-3">
          {entities.approvals.map((approval) => (
            <Card key={approval.approvalId}>
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle as="h3">{approval.action}</CardTitle>
                  <Badge tone="neutral">{approval.status}</Badge>
                </div>
                <CardDescription>{approval.reason}</CardDescription>
              </CardHeader>
              <CardContent className="space-y-1 text-xs text-ink-muted">
                <p>Consequences: {approval.consequences}</p>
                <p>Expires {formatUtcDateTime(approval.expiresAt)} UTC</p>
              </CardContent>
            </Card>
          ))}
        </div>
      );

    case "knowledge":
      return entities.knowledgeRequests.length === 0 ? (
        <p className="text-sm text-ink-muted">
          No knowledge requests recorded in this conversation.
        </p>
      ) : (
        <div className="space-y-3">
          {entities.knowledgeRequests.map((kr) => {
            const state = describeQuestionState(
              resolveQuestionState({
                stored: kr,
                storedRead: "read",
                thread: { status: "loading" },
                hasEnded: false,
              }),
            );
            return (
              <Card key={kr.id}>
                <CardHeader>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <CardTitle as="h3">{kr.question}</CardTitle>
                    <Badge tone={state.tone}>{state.label}</Badge>
                  </div>
                  <CardDescription>{kr.purpose}</CardDescription>
                </CardHeader>
              </Card>
            );
          })}
        </div>
      );

    case "memory":
      return entities.memories.length === 0 ? (
        <p className="text-sm text-ink-muted">
          No workspace or conversation memories visible for this conversation.
        </p>
      ) : (
        <div className="space-y-3">
          {entities.memories.map((memory) => (
            <Card key={memory.id}>
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <CardTitle as="h3">{memory.title}</CardTitle>
                  <div className="flex items-center gap-1.5">
                    <Badge tone="neutral">{memory.scope}</Badge>
                    <Badge tone="neutral">{memory.status}</Badge>
                  </div>
                </div>
                {memory.summary !== null ? (
                  <CardDescription>{memory.summary}</CardDescription>
                ) : null}
              </CardHeader>
              {memory.body !== null ? (
                <CardContent>
                  <p className="whitespace-pre-wrap text-sm text-ink-secondary">
                    {memory.body}
                  </p>
                </CardContent>
              ) : null}
            </Card>
          ))}
        </div>
      );

    case "artefacts":
      return entities.artefacts.length === 0 ? (
        <p className="text-sm text-ink-muted">
          No artefacts recorded in this conversation.
        </p>
      ) : (
        <div className="space-y-3">
          {entities.artefacts.map((artefact) => {
            const downloadable = canDownloadOversightArtefact(artefact);
            const downloadHref = `/api/workspaces/${encodedSlug}/oversight/artefacts/${encodeURIComponent(artefact.id)}/download`;
            return (
              <Card
                key={artefact.id}
                data-testid={`oversight-artefact-${artefact.id}`}
              >
                <CardHeader>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <CardTitle as="h3">{artefact.title}</CardTitle>
                    <div className="flex flex-wrap items-center gap-1.5">
                      {artefact.restricted ? (
                        <Badge tone="warning">Restricted</Badge>
                      ) : null}
                      {artefact.latestVersion !== null ? (
                        <Badge tone="neutral">
                          v{artefact.latestVersion.versionNumber} ·{" "}
                          {artefact.latestVersion.scanStatus}
                        </Badge>
                      ) : null}
                      {artefact.revokedAt !== null ? (
                        <Badge tone="danger">Revoked</Badge>
                      ) : null}
                    </div>
                  </div>
                  {artefact.description !== null ? (
                    <CardDescription>{artefact.description}</CardDescription>
                  ) : null}
                </CardHeader>
                <CardContent className="flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs text-ink-muted">
                    {artefact.latestVersion !== null ? (
                      <span>
                        {artefact.latestVersion.filename} (
                        {artefact.latestVersion.sizeBytes} bytes)
                      </span>
                    ) : (
                      <span>No uploaded version</span>
                    )}
                  </div>
                  {downloadable ? (
                    <Button
                      variant="secondary"
                      size="sm"
                      data-testid="oversight-artefact-download"
                      render={<a href={downloadHref} />}
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Download</span>
                    </Button>
                  ) : artefact.restricted && !artefact.canDownload ? (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled
                      data-testid="oversight-artefact-restricted"
                    >
                      <Lock className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Restricted binary</span>
                    </Button>
                  ) : (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      disabled
                    >
                      <span>Download unavailable</span>
                    </Button>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      );

    default: {
      const unhandled: never = tab;
      return unhandled;
    }
  }
}
