"use client";

import { CompactButton } from "@nech/ui";
import * as React from "react";
import type { ChosenFile } from "../../lib/chosen-files";
import { hasContentWithout } from "../../lib/outbox";
import type { PendingSubmission } from "../../lib/pending-send";
import { useFilesProgress } from "../chat-memory-provider";
import { FileTile } from "../files/file-tile";

export function UnsentFiles({
  files,
}: {
  readonly files: readonly ChosenFile[];
}): React.JSX.Element {
  const progress = useFilesProgress(files);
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
  const buttonRef = React.useRef<HTMLButtonElement>(null);
  const leave = React.useEffectEvent(onLeave);
  React.useLayoutEffect(() => {
    const button = buttonRef.current;
    return () => {
      if (button !== null && button === document.activeElement) leave();
    };
  }, []);
  return (
    <CompactButton
      ref={buttonRef}
      type="button"
      variant="secondary"
      onClick={onStop}
    >
      Stop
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
      className="h-auto min-h-(--nech-size-control) shrink whitespace-normal [overflow-wrap:anywhere]"
      onClick={() => onSendWithout(failed)}
    >
      Send without{" "}
      {only === undefined ? `these ${failed.length} files` : only.name}
    </CompactButton>
  );
}
