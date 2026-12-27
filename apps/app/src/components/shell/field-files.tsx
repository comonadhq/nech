"use client";

import { announce, CompactButton } from "@nech/ui";
import { X } from "lucide-react";
import * as React from "react";
import {
  chooseAgainWords,
  leftOutWords,
  refuseUnreadable,
} from "../../lib/chosen-files";
import type { Draft } from "../../lib/drafts";
import { FileTile } from "../files/file-tile";

export function FieldFiles({
  draft: { files, missingFiles, leftOutCount },
  onChange,
  onEmptied,
}: {
  readonly draft: Draft;
  readonly onChange: (change: Partial<Draft>) => void;
  readonly onEmptied: () => void;
}): React.JSX.Element | null {
  const listRef = React.useRef<HTMLUListElement>(null);

  function remove(id: string, name: string, index: number): void {
    onChange({ files: files.filter((file) => file.id !== id) });
    announce(`${name} removed.`);
    requestAnimationFrame(() => {
      const buttons = listRef.current?.querySelectorAll("button") ?? [];
      const next = buttons[Math.min(index, buttons.length - 1)];
      if (next === undefined) onEmptied();
      else next.focus();
    });
  }

  const notes = [
    ...(missingFiles.length === 0
      ? []
      : [
          {
            words: chooseAgainWords(missingFiles),
            onClose: () => onChange({ missingFiles: [] }),
          },
        ]),
    ...(leftOutCount === 0
      ? []
      : [
          {
            words: leftOutWords(leftOutCount),
            onClose: () => onChange({ leftOutCount: 0 }),
          },
        ]),
  ];

  if (files.length === 0 && notes.length === 0) return null;
  return (
    <>
      {files.length > 0 ? (
        <ul
          ref={listRef}
          aria-label="Files for this message"
          className="grid gap-1 p-2 pb-0 sm:grid-cols-[repeat(auto-fill,minmax(min(15rem,100%),1fr))] sm:gap-2"
        >
          {files.map((file, index) => (
            <FileTile
              key={file.id}
              file={file}
              state={
                file.refusal === null
                  ? { kind: "chosen" }
                  : { kind: "refused", reason: file.refusal }
              }
              onRemove={() => remove(file.id, file.name, index)}
              onCannotShow={() =>
                onChange({ files: refuseUnreadable(files, file.id) })
              }
            />
          ))}
        </ul>
      ) : null}
      {notes.map(({ words, onClose }) => (
        <div
          key={words}
          className="flex items-center justify-between gap-2 py-1 pr-1.5 pl-3 text-xs/4 text-danger"
        >
          <p className="min-w-0 [overflow-wrap:anywhere]">{words}</p>
          <CompactButton
            type="button"
            size="bar-icon"
            variant="ghost"
            aria-label="Close this note"
            onClick={() => {
              onClose();
              onEmptied();
            }}
          >
            <X className="size-4" aria-hidden="true" />
          </CompactButton>
        </div>
      ))}
    </>
  );
}
