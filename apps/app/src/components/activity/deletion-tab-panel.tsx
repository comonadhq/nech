"use client";

import { Button } from "@nech/ui";
import * as React from "react";
import {
  exportsBeforeDeletionWords,
  type KnownExports,
} from "../../lib/export-words";
import { formatUtcDateTime } from "../../lib/shared";
import { closeWithOnePress } from "../list-page/late-clicks";
import { DangerQuestion, ignoreHeldEnter } from "./danger-question";

const DAY_MS = 86_400_000;
const GRACE_DAYS = 7;

const formatDay = (atMs: number): string =>
  new Intl.DateTimeFormat("en-GB", { dateStyle: "long" }).format(atMs);

function describeDeletion(dueAt: string): string {
  const days = Math.max(
    0,
    Math.ceil((Date.parse(dueAt) - Date.now()) / DAY_MS),
  );
  return `Nech deletes this Workspace on ${formatUtcDateTime(dueAt)} UTC (${days} days remaining). Until then, nobody can write.`;
}

export function DeletionTabPanel({
  workspaceName,
  deletionDueAt,
  viewerIsOwner,
  viewerParticipantId,
  exports,
  isUnknown,
  busy,
  onAsk,
  onChangeDeletion,
  onLookAgain,
}: {
  readonly workspaceName: string;
  readonly deletionDueAt: string | null;
  readonly viewerIsOwner: boolean;
  readonly viewerParticipantId: string;
  readonly exports: KnownExports;
  readonly isUnknown: boolean;
  readonly busy: boolean;
  readonly onAsk: () => void;
  readonly onChangeDeletion: (cancel: boolean) => Promise<void>;
  readonly onLookAgain: () => void;
}) {
  const [dueMs, setDueMs] = React.useState<number | null>(null);
  if (isUnknown)
    return (
      <div className="space-y-3">
        <p>Nech does not know now if a deletion is planned.</p>
        <Button
          disabled={busy}
          onClick={(event) => closeWithOnePress(event, onLookAgain)}
        >
          Look again
        </Button>
      </div>
    );
  return (
    <div className="space-y-3">
      <p>
        {deletionDueAt === null
          ? "No deletion scheduled."
          : describeDeletion(deletionDueAt)}
      </p>
      {!viewerIsOwner ? (
        <p>Only the workspace owner can change deletion.</p>
      ) : deletionDueAt === null ? (
        <Button
          disabled={busy}
          onKeyDown={ignoreHeldEnter}
          onClick={() => {
            setDueMs(Date.now() + GRACE_DAYS * DAY_MS);
            onAsk();
          }}
        >
          Schedule deletion
        </Button>
      ) : (
        <Button disabled={busy} onClick={() => void onChangeDeletion(true)}>
          Cancel deletion
        </Button>
      )}
      <DangerQuestion
        isOpen={dueMs !== null}
        title={`Delete ${workspaceName}?`}
        text={`On ${formatDay(dueMs ?? 0)}, Nech deletes all chats, files, facts and connections of ${workspaceName}, and the access of all its people, AIs and guests. Nobody can bring them back.`}
        keepLabel="Keep workspace"
        dangerLabel="Delete in 7 days"
        isRunning={busy}
        onKeep={() => setDueMs(null)}
        onConfirm={() =>
          void onChangeDeletion(false).then(() => setDueMs(null))
        }
      >
        <p>
          From now until then, everybody can read, and nobody can write or start
          work. You can stop the deletion on this page until that day.
        </p>
        <p>
          An export keeps a copy, also of the private chats and files of all
          people. It leaves out the personal facts and the handoff ZIP files of
          other people and of all AIs, also of your own. It also leaves out
          files that Nech did not check yet, and texts of AIs that wait for a
          yes. It holds about 100 MB of files. Nech keeps an export for 7 days
          at most, and it deletes the exports with the workspace.
        </p>
        <p>
          {exportsBeforeDeletionWords(exports, viewerParticipantId, Date.now())}
        </p>
      </DangerQuestion>
    </div>
  );
}
