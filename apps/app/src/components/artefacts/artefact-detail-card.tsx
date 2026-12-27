"use client";

import {
  WORDS_BEFORE_A_SENDER,
  type GetArtefactResponseDto,
} from "@nech/contracts";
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
  Field,
  FieldLabel,
  Input,
  ScrollArea,
} from "@nech/ui";
import { Download, ShieldOff } from "lucide-react";
import * as React from "react";
import { fileStateWords } from "../../lib/file-words";
import { nameWords } from "../../lib/upload-address";
import { artefactScanTone, formatByteSize } from "../../lib/m4-client-model";
import { formatUtcDateTime } from "../../lib/shared";
import { canDownloadArtefactVersion } from "./artefacts-model";

function previewProblem(
  reason: GetArtefactResponseDto["previewUnavailableReason"],
): string | null {
  switch (reason) {
    case "invalid_utf8":
      return "Download the file to read this text.";
    case "integrity_mismatch":
      return "The file differs from the one that arrived. Ask the sender to upload it again.";
    case "storage_unavailable":
      return "The preview could not load. Press Refresh to try again.";
    default:
      return null;
  }
}

interface ArtefactDetailCardProps {
  readonly ref?: React.Ref<HTMLElement>;
  readonly workspaceSlug: string;
  readonly viewerParticipantId: string;
  readonly canManageWorkspace: boolean;
  readonly activeDetail: GetArtefactResponseDto | null;
  readonly picture?: React.ReactNode;
  readonly loadingDetail: boolean;
  readonly actionError: string | null;
  readonly actionNotice: string | null;
  readonly busyAction: boolean;
  readonly revokeReason: string;
  readonly onRevokeReasonChange: (value: string) => void;
  readonly onRevoke: (
    artefactId: string,
    action: "revoke" | "admin_revoke",
    versionNumber?: number,
  ) => void;
}

export function ArtefactDetailCard({
  ref,
  workspaceSlug,
  viewerParticipantId,
  canManageWorkspace,
  activeDetail,
  picture,
  loadingDetail,
  actionError,
  actionNotice,
  busyAction,
  revokeReason,
  onRevokeReasonChange,
  onRevoke,
}: ArtefactDetailCardProps): React.JSX.Element {
  const art = activeDetail?.artefact ?? null;
  const problem = previewProblem(
    activeDetail?.previewUnavailableReason ?? null,
  );
  const isAuthor =
    art !== null && art.createdByParticipantId === viewerParticipantId;

  return (
    <section
      ref={ref}
      tabIndex={-1}
      aria-label="Selected artefact details"
      className="min-w-0 scroll-mt-[calc(var(--shell-top)+1rem)] space-y-4 [overflow-wrap:anywhere] outline-none lg:col-span-7"
    >
      <Card>
        <CardHeader>
          <CardTitle>{art !== null ? art.title : "Artefact details"}</CardTitle>
          {art !== null && art.description !== null ? (
            <CardDescription>{art.description}</CardDescription>
          ) : null}
        </CardHeader>
        <CardContent className="space-y-4">
          {actionError !== null ? (
            <Alert tone="danger">
              <AlertDescription>{actionError}</AlertDescription>
            </Alert>
          ) : null}
          {actionNotice !== null ? (
            <Alert tone="success">
              <AlertDescription>{actionNotice}</AlertDescription>
            </Alert>
          ) : null}

          {loadingDetail && activeDetail === null ? (
            <p className="text-sm text-ink-muted">Loading artefact...</p>
          ) : art === null || activeDetail === null ? (
            <p className="text-sm text-ink-muted">
              Select an artefact to inspect versions, scan status, inline
              preview, and download links.
            </p>
          ) : (
            <div className="space-y-4" data-testid="artefact-detail">
              <div className="flex flex-wrap items-center gap-2">
                <Badge
                  tone={art.revokedAt !== null ? "danger" : "neutral"}
                  data-testid="artefact-revoked-badge"
                >
                  {art.revokedAt !== null
                    ? "Revoked"
                    : `Latest v${art.latestVersionNumber}`}
                </Badge>
                <span className="text-xs text-ink-muted">
                  Created {formatUtcDateTime(art.createdAt)} UTC
                </span>
              </div>
              {art.uploadAddressOwner !== undefined ? (
                <p className="text-xs text-ink-muted">
                  This file came through an upload link of{" "}
                  {
                    WORDS_BEFORE_A_SENDER[
                      art.uploadAddressOwner.kind ?? "person"
                    ]
                  }
                  <bdi className="[overflow-wrap:anywhere]">
                    {nameWords(art.uploadAddressOwner.name)}
                  </bdi>
                  .
                </p>
              ) : null}

              {picture ??
                (activeDetail.content !== null ? (
                  <div
                    className="space-y-1.5"
                    data-testid="artefact-inline-preview"
                  >
                    <h2 className="text-sm font-semibold text-ink">
                      Text preview (v{activeDetail.contentVersionNumber})
                      {activeDetail.contentTruncated
                        ? " · first part only"
                        : ""}
                    </h2>
                    <ScrollArea className="max-h-64 rounded-lg border border-edge bg-surface-subtle">
                      <pre className="overflow-x-auto whitespace-pre-wrap break-words p-3 font-mono text-xs text-ink">
                        {activeDetail.content}
                      </pre>
                    </ScrollArea>
                  </div>
                ) : problem !== null ? (
                  <p
                    className="text-xs text-ink-muted"
                    data-testid="artefact-preview-unavailable"
                  >
                    {problem}
                  </p>
                ) : null)}

              <div className="space-y-2">
                <h2 className="text-sm font-semibold text-ink">
                  Versions ({activeDetail.versions.length})
                </h2>
                <ol className="space-y-2">
                  {activeDetail.versions.map((ver) => {
                    const verRevoked =
                      art.revokedAt !== null || ver.revokedAt !== null;
                    const state = fileStateWords({
                      scanStatus: ver.scanStatus,
                      scanVerdict: ver.scanVerdict,
                      revoked: verRevoked,
                    });
                    const canDownload = canDownloadArtefactVersion({
                      artefactRevoked: art.revokedAt !== null,
                      versionRevoked: ver.revokedAt !== null,
                      scanStatus: ver.scanStatus,
                    });
                    return (
                      <li
                        key={ver.id}
                        data-testid="artefact-version-item"
                        data-version-number={ver.versionNumber}
                        data-scan-status={ver.scanStatus}
                        className="space-y-2 rounded-lg border border-edge p-3 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-medium text-ink">
                            v{ver.versionNumber} · {ver.filename}
                          </span>
                          <Badge
                            tone={artefactScanTone(ver.scanStatus, verRevoked)}
                            data-testid="artefact-version-status"
                          >
                            {state.label}
                          </Badge>
                        </div>
                        {state.reason !== null ? (
                          <p className="text-sm text-ink">{state.reason}</p>
                        ) : null}
                        <p className="text-ink-muted">
                          {ver.detectedMimeType} ·{" "}
                          {formatByteSize(ver.sizeBytes)} · SHA-256:{" "}
                          <span className="font-mono">
                            {ver.sha256.slice(0, 16)}...
                          </span>
                        </p>
                        <div className="flex flex-wrap gap-2">
                          {canDownload ? (
                            <Button
                              variant="primary"
                              size="sm"
                              className="h-7 px-2.5 text-xs"
                              data-testid="artefact-download-link"
                              render={
                                <a
                                  href={`/api/workspaces/${encodeURIComponent(workspaceSlug)}/artefacts/${encodeURIComponent(art.id)}/download?version=${ver.versionNumber}`}
                                  download={ver.filename}
                                />
                              }
                            >
                              <Download
                                className="h-3.5 w-3.5"
                                aria-hidden="true"
                              />
                              <span>Download</span>
                            </Button>
                          ) : null}
                          {!verRevoked && (isAuthor || canManageWorkspace) ? (
                            <Button
                              type="button"
                              variant="secondary"
                              size="sm"
                              className="h-7 px-2.5 text-xs"
                              disabled={busyAction}
                              onClick={() =>
                                onRevoke(
                                  art.id,
                                  isAuthor ? "revoke" : "admin_revoke",
                                  ver.versionNumber,
                                )
                              }
                            >
                              <ShieldOff
                                className="h-3.5 w-3.5"
                                aria-hidden="true"
                              />
                              <span>Revoke v{ver.versionNumber}</span>
                            </Button>
                          ) : null}
                        </div>
                      </li>
                    );
                  })}
                </ol>
              </div>

              {art.revokedAt === null && (isAuthor || canManageWorkspace) ? (
                <div className="space-y-2 rounded-lg border border-edge p-3">
                  <h2 className="text-sm font-semibold text-ink">
                    Revoke artefact
                  </h2>
                  <Field>
                    <FieldLabel htmlFor="artefact-revoke-reason">
                      Reason (optional)
                    </FieldLabel>
                    <Input
                      id="artefact-revoke-reason"
                      value={revokeReason}
                      onChange={(e) => onRevokeReasonChange(e.target.value)}
                      placeholder="Superseded or sensitive content"
                      disabled={busyAction}
                    />
                  </Field>
                  <div className="flex flex-wrap gap-2">
                    {isAuthor ? (
                      <Button
                        type="button"
                        variant="danger"
                        size="sm"
                        disabled={busyAction}
                        onClick={() => onRevoke(art.id, "revoke")}
                      >
                        <ShieldOff className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Revoke artefact</span>
                      </Button>
                    ) : null}
                    {canManageWorkspace && !isAuthor ? (
                      <Button
                        type="button"
                        variant="danger"
                        size="sm"
                        disabled={busyAction}
                        onClick={() => onRevoke(art.id, "admin_revoke")}
                      >
                        <ShieldOff className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Admin revoke artefact</span>
                      </Button>
                    ) : null}
                  </div>
                </div>
              ) : null}
            </div>
          )}
        </CardContent>
      </Card>
    </section>
  );
}
