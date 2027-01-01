"use client";

import { EXPORT_REQUESTER_ONLY } from "@nech/contracts";
import type { ListWorkspaceExportsResponseDto } from "@nech/contracts/schemas";
import { Button } from "@nech/ui";
import { exportFailureWords, exportGapWords } from "../../lib/export-words";
import { complianceBase } from "./activity-api";

export function ExportsTabPanel({
  workspaceSlug,
  viewerParticipantId,
  exportsList,
  busy,
  onCreate,
  onRefresh,
}: {
  readonly workspaceSlug: string;
  readonly viewerParticipantId: string;
  readonly exportsList: ListWorkspaceExportsResponseDto["exports"] | null;
  readonly busy: boolean;
  readonly onCreate: () => Promise<void>;
  readonly onRefresh: () => Promise<void>;
}) {
  const base = complianceBase(workspaceSlug);
  return (
    <div className="space-y-3">
      <Button disabled={busy} onClick={() => void onCreate()}>
        Create export
      </Button>
      <Button disabled={busy} onClick={() => void onRefresh()}>
        Refresh exports
      </Button>
      {exportsList === null && (
        <p>
          {busy
            ? "Loading the exports."
            : "The list of exports is not available now."}
        </p>
      )}
      {exportsList?.map((row) => {
        const isOwn = row.requestedByParticipantId === viewerParticipantId;
        const gap = exportGapWords(row, isOwn);
        return (
          <section key={row.exportId}>
            <h2>{row.status}</h2>
            {row.status === "failed" ? (
              <p>{exportFailureWords(row.errorCode, exportsList)}</p>
            ) : null}
            <p>
              Created {row.createdAt}. Expires {row.expiresAt ?? "pending"}.
            </p>
            <p className="break-all">SHA-256 {row.sha256 ?? "pending"}</p>
            {gap === null ? null : <p>{gap}</p>}
            {row.status === "ready" &&
              (isOwn ? (
                <Button
                  render={
                    <a
                      href={base + "/exports/" + row.exportId + "/download"}
                      download
                    />
                  }
                >
                  Download ZIP
                </Button>
              ) : (
                <p>{EXPORT_REQUESTER_ONLY}</p>
              ))}
          </section>
        );
      })}
    </div>
  );
}
