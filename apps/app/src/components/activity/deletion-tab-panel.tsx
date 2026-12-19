"use client";

import { Button } from "@nech/ui";

export function DeletionTabPanel({
  deletionDueAt,
  viewerIsOwner,
  confirm,
  setConfirm,
  busy,
  onChangeDeletion,
}: {
  readonly deletionDueAt: string | null;
  readonly viewerIsOwner: boolean;
  readonly confirm: boolean;
  readonly setConfirm: (value: boolean) => void;
  readonly busy: boolean;
  readonly onChangeDeletion: () => Promise<void>;
}) {
  return (
    <div className="space-y-3">
      <p>
        {deletionDueAt
          ? "Deletion due " +
            deletionDueAt +
            " (" +
            Math.max(
              0,
              Math.ceil((Date.parse(deletionDueAt) - Date.now()) / 86400000),
            ) +
            " days remaining)."
          : "No deletion scheduled."}
      </p>
      {viewerIsOwner ? (
        deletionDueAt || confirm ? (
          <>
            <Button disabled={busy} onClick={() => void onChangeDeletion()}>
              {deletionDueAt ? "Cancel deletion" : "Confirm deletion"}
            </Button>
            {confirm && (
              <Button onClick={() => setConfirm(false)}>Keep workspace</Button>
            )}
          </>
        ) : (
          <Button onClick={() => setConfirm(true)}>Schedule deletion</Button>
        )
      ) : (
        <p>Only the workspace owner can change deletion.</p>
      )}
    </div>
  );
}
