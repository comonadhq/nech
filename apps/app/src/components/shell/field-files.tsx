"use client";

import { CompactButton } from "@nech/ui";
import { X } from "lucide-react";
import type * as React from "react";
import type { Draft } from "../../lib/chat-memory";
import { leftOutWords } from "../../lib/chosen-files";
import { FileTile } from "../files/file-tile";

export function FieldFiles({
  draft: { files, leftOutCount },
  onChange,
}: {
  readonly draft: Draft;
  readonly onChange: (change: Partial<Draft>) => void;
}): React.JSX.Element {
  return (
    <>
      {files.length > 0 ? (
        <ul
          aria-label="Files for this message"
          className="grid max-h-[min(10rem,25dvh)] gap-1 overflow-y-auto overscroll-contain p-2 pb-0 sm:grid-cols-[repeat(auto-fill,minmax(15rem,1fr))] sm:gap-2"
        >
          {files.map((file) => (
            <FileTile
              key={file.id}
              file={file}
              state={
                file.refusal === null
                  ? { kind: "chosen" }
                  : { kind: "refused", reason: file.refusal }
              }
              onRemove={() =>
                onChange({ files: files.filter(({ id }) => id !== file.id) })
              }
            />
          ))}
        </ul>
      ) : null}
      {leftOutCount > 0 ? (
        <div className="flex items-center justify-between gap-2 pr-1.5 pl-3 text-xs/4 text-danger">
          <p>{leftOutWords(leftOutCount)}</p>
          <CompactButton
            type="button"
            size="bar-icon"
            variant="ghost"
            aria-label="Close this note"
            onClick={() => onChange({ leftOutCount: 0 })}
          >
            <X className="size-4" aria-hidden="true" />
          </CompactButton>
        </div>
      ) : null}
    </>
  );
}
