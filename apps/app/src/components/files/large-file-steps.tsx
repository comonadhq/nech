"use client";

import { announce } from "@nech/ui";
import * as React from "react";
import { needsOpenApp, type ChosenFile } from "../../lib/chosen-files";
import type { FileProgress } from "../../lib/file-sending";
import { openAppWords, saidStep } from "../../lib/said-steps";
import { useIsTouchScreen } from "../feed/use-touch-screen";

export function useSaidSteps(
  files: readonly ChosenFile[],
  progress: readonly FileProgress[],
  until: string,
): void {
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
          : saidStep(name, before[index] ?? now, now, isTouch ? until : null);
      if (words !== null) announce(words);
    }
  }, [files, isTouch, progress, until]);
}

export function KeepAppOpen({
  files,
  until,
}: {
  readonly files: readonly ChosenFile[];
  readonly until: string;
}): React.JSX.Element | null {
  const isTouch = useIsTouchScreen();
  return isTouch && needsOpenApp(files) ? (
    <p className="mt-1 text-xs text-ink-muted">{openAppWords(until)}</p>
  ) : null;
}
