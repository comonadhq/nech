"use client";

import type { GetHandoffResponseDto } from "@nech/contracts";
import { Badge, Button } from "@nech/ui";
import { Download, RefreshCw } from "lucide-react";
import * as React from "react";
import {
  artefactScanTone,
  formatByteSize,
  handoffExportTone,
} from "../../lib/m4-client-model";

interface HandoffExportsTabProps {
  readonly workspaceSlug: string;
  readonly handoffId: string;
  readonly exports: GetHandoffResponseDto["exports"];
  readonly onRefresh: () => void;
}

export function HandoffExportsTab({
  workspaceSlug,
  handoffId,
  exports,
  onRefresh,
}: HandoffExportsTabProps): React.JSX.Element {
  return (
    <div className="mt-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-ink-muted">
          Exports are scoped strictly to the requester and scanned before
          download.
        </p>
        <Button type="button" variant="secondary" size="sm" onClick={onRefresh}>
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Refresh exports</span>
        </Button>
      </div>

      {exports.length === 0 ? (
        <p className="text-sm text-ink-muted">
          No ZIP exports requested yet. Click &ldquo;Export ZIP&rdquo; above to
          build a deterministic archive.
        </p>
      ) : (
        <ol className="space-y-2" data-testid="handoff-exports-list">
          {exports.map((exp) => {
            const downloadable =
              exp.status === "ready" &&
              exp.artefactId !== null &&
              exp.artefactScanStatus === "clean";
            return (
              <li
                key={exp.id}
                data-testid="handoff-export-item"
                data-export-id={exp.id}
                data-export-status={exp.status}
                data-scan-status={exp.artefactScanStatus ?? "none"}
                className="space-y-2 rounded-lg border border-edge p-3 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-ink">
                    Export {exp.id.slice(0, 8)}
                  </span>
                  <div className="flex items-center gap-1.5">
                    <Badge tone={handoffExportTone(exp.status)}>
                      {exp.status}
                    </Badge>
                    {exp.artefactScanStatus !== null ? (
                      <Badge
                        tone={artefactScanTone(exp.artefactScanStatus, false)}
                      >
                        scan: {exp.artefactScanStatus}
                      </Badge>
                    ) : null}
                  </div>
                </div>
                <p className="text-ink-muted">
                  {exp.archiveSizeBytes !== null
                    ? `${formatByteSize(exp.archiveSizeBytes)} · `
                    : ""}
                  Redacted items: {exp.redactedItemCount}
                  {exp.archiveSha256 !== null
                    ? ` · SHA-256: ${exp.archiveSha256.slice(0, 16)}...`
                    : ""}
                </p>
                {exp.errorReason !== null ? (
                  <p className="text-danger">Error: {exp.errorReason}</p>
                ) : null}
                {downloadable && exp.artefactId !== null ? (
                  <Button
                    variant="primary"
                    size="sm"
                    className="h-7 px-2.5 text-xs"
                    data-testid="download-handoff-zip-link"
                    render={
                      <a
                        href={`/api/workspaces/${encodeURIComponent(workspaceSlug)}/artefacts/${encodeURIComponent(exp.artefactId)}/download`}
                        download={`handoff-${handoffId.slice(0, 8)}.zip`}
                      />
                    }
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Download ZIP</span>
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
