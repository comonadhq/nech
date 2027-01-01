"use client";

import { CompactButton } from "@nech/ui";
import type * as React from "react";
import type { ChosenFile } from "../../lib/chosen-files";
import { hasContentWithout, withoutStoredFiles } from "../../lib/outbox";
import type { PendingSubmission } from "../../lib/pending-send";
import { useFilesProgress } from "../chat-memory-provider";
import { FileTile } from "../files/file-tile";
import { useSaidSteps } from "../files/large-file-steps";
import { pressOnce } from "../list-page/late-clicks";
import { useFocusAfterRemoval } from "../use-focus-after-removal";

export function UnsentFiles({
  files,
}: {
  readonly files: readonly ChosenFile[];
}): React.JSX.Element {
  const progress = useFilesProgress(files);
  useSaidSteps(files, progress, "the message is out");
  return (
    <ul
      aria-label="Files of this message"
      className="mt-1 grid max-w-160 gap-1 sm:grid-cols-[repeat(auto-fill,minmax(min(15rem,100%),1fr))] sm:gap-2"
    >
      {files.map((file, index) => (
        <FileTile
          key={file.id}
          file={file}
          state={progress[index] ?? { kind: "waiting" }}
        />
      ))}
    </ul>
  );
}

export function StopSend({
  files,
  isWaiting,
  onStop,
  onLeave,
}: {
  readonly files: readonly ChosenFile[];
  readonly isWaiting: boolean;
  readonly onStop: () => void;
  readonly onLeave: () => void;
}): React.JSX.Element | null {
  const progress = useFilesProgress(files);
  if (!isWaiting && progress.every(({ kind }) => kind === "ready")) return null;
  return <StopButton onStop={onStop} onLeave={onLeave} />;
}

function StopButton({
  onStop,
  onLeave,
}: {
  readonly onStop: () => void;
  readonly onLeave: () => void;
}): React.JSX.Element {
  const buttonRef = useFocusAfterRemoval(onLeave);
  return (
    <CompactButton
      ref={buttonRef}
      type="button"
      variant="secondary"
      onClick={(press) => pressOnce(press, onStop)}
    >
      Stop
    </CompactButton>
  );
}

const SEND_WITHOUT_CLASS =
  "h-auto min-h-(--nech-size-control) shrink whitespace-normal [overflow-wrap:anywhere]";

export function SendWithoutStoredFiles({
  submission,
  onSendWithout,
}: {
  readonly submission: PendingSubmission;
  readonly onSendWithout: () => void;
}): React.JSX.Element | null {
  const count = submission.artefactVersionIds?.length ?? 0;
  if (count === 0 || !hasContentWithout(withoutStoredFiles(submission), []))
    return null;
  return (
    <CompactButton
      type="button"
      variant="secondary"
      className={SEND_WITHOUT_CLASS}
      onClick={(press) => pressOnce(press, onSendWithout)}
    >
      Send without the {count === 1 ? "file" : `${count} files`} from this chat
    </CompactButton>
  );
}

export function SendWithoutFiles({
  submission,
  onSendWithout,
}: {
  readonly submission: PendingSubmission;
  readonly onSendWithout: (files: readonly ChosenFile[]) => void;
}): React.JSX.Element | null {
  const files = submission.files ?? [];
  const progress = useFilesProgress(files);
  const failed = files.filter((_, index) => progress[index]?.kind === "failed");
  const only = failed.length === 1 ? failed[0] : undefined;
  if (failed.length === 0 || !hasContentWithout(submission, failed))
    return null;
  return (
    <CompactButton
      type="button"
      variant="secondary"
      className={SEND_WITHOUT_CLASS}
      onClick={(press) => pressOnce(press, () => onSendWithout(failed))}
    >
      Send without{" "}
      {only === undefined ? `these ${failed.length} files` : only.name}
    </CompactButton>
  );
}
