"use client";

import { Button } from "@nech/ui";
import type * as React from "react";
import type { ChosenFile } from "../../lib/chosen-files";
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
      className="mt-1 grid max-w-160 gap-1 sm:grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] sm:gap-2"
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
}: {
  readonly files: readonly ChosenFile[];
  readonly isWaiting: boolean;
  readonly onStop: () => void;
}): React.JSX.Element | null {
  const progress = useFilesProgress(files);
  if (!isWaiting && progress.every(({ kind }) => kind === "ready")) return null;
  return (
    <Button type="button" size="sm" variant="secondary" onClick={onStop}>
      Stop
    </Button>
  );
}

export function SendWithoutFiles({
  files,
  onSendWithout,
}: {
  readonly files: readonly ChosenFile[];
  readonly onSendWithout: (files: readonly ChosenFile[]) => void;
}): React.JSX.Element | null {
  const progress = useFilesProgress(files);
  const failed = files.filter((_, index) => progress[index]?.kind === "failed");
  const only = failed.length === 1 ? failed[0] : undefined;
  if (failed.length === 0) return null;
  return (
    <Button
      type="button"
      size="sm"
      variant="secondary"
      className="h-auto min-h-8 whitespace-normal [overflow-wrap:anywhere]"
      onClick={() => onSendWithout(failed)}
    >
      Send without{" "}
      {only === undefined ? `these ${failed.length} files` : only.name}
    </Button>
  );
}
