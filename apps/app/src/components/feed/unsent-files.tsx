"use client";

import { announce, CompactButton } from "@nech/ui";
import * as React from "react";
import { needsOpenApp, type ChosenFile } from "../../lib/chosen-files";
import { hasContentWithout, withoutStoredFiles } from "../../lib/outbox";
import type { PendingSubmission } from "../../lib/pending-send";
import { saidStep } from "../../lib/said-steps";
import { useFilesProgress } from "../chat-memory-provider";
import { FileTile } from "../files/file-tile";
import { pressOnce } from "../list-page/late-clicks";
import { useIsTouchScreen } from "./use-touch-screen";

export function UnsentFiles({
  files,
}: {
  readonly files: readonly ChosenFile[];
}): React.JSX.Element {
  const progress = useFilesProgress(files);
  const isTouch = useIsTouchScreen();
  const heard = React.useRef(progress);
  React.useEffect(() => {
    const before = heard.current;
    heard.current = progress;
    for (const [index, now] of progress.entries()) {
      const name = files[index]?.name;
      const words =
        name === undefined
          ? null
          : saidStep(name, before[index] ?? now, now, isTouch);
      if (words !== null) announce(words);
    }
  }, [files, isTouch, progress]);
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

export function KeepAppOpen({
  files,
}: {
  readonly files: readonly ChosenFile[];
}): React.JSX.Element | null {
  const isTouch = useIsTouchScreen();
  return isTouch && needsOpenApp(files) ? (
    <p className="mt-1 text-xs text-ink-muted">
      Keep the app open until the message is out.
    </p>
  ) : null;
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
