"use client";

import { announce, CompactButton } from "@nech/ui";
import { X } from "lucide-react";
import * as React from "react";
import type { Draft } from "../../lib/chat-memory";
import { leftOutWords, refuseUnreadable } from "../../lib/chosen-files";
import type { FileCheck } from "../files/use-photo-check";
import { FileTile } from "../files/file-tile";

export function FieldFiles({
  draft: { files, leftOutCount },
  onChange,
  onEmptied,
  check,
}: {
  readonly draft: Draft;
  readonly check: (file: File) => FileCheck;
  readonly onChange: (change: Partial<Draft>) => void;
  readonly onEmptied: () => void;
}): React.JSX.Element | null {
  const listRef = React.useRef<HTMLUListElement>(null);

  const heard = React.useRef(new Set<string>());
  React.useEffect(() => {
    const now = new Set<string>();
    const problems = [];
    for (const { file, name, id, refusal } of files) {
      if (refusal !== null) continue;
      const checked = check(file);
      if (checked.kind !== "refused") continue;
      now.add(id);
      if (!heard.current.has(id)) problems.push(`${name}: ${checked.reason}`);
    }
    heard.current = now;
    if (problems.length > 0) announce(problems.join(" "));
  }, [files, check]);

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

  if (files.length === 0 && leftOutCount === 0) return null;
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
                  ? check(file.file)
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
      {leftOutCount > 0 ? (
        <div className="flex items-center justify-between gap-2 pr-1.5 pl-3 text-xs/4 text-danger">
          <p>{leftOutWords(leftOutCount)}</p>
          <CompactButton
            type="button"
            size="bar-icon"
            variant="ghost"
            aria-label="Close this note"
            onClick={() => {
              onChange({ leftOutCount: 0 });
              onEmptied();
            }}
          >
            <X className="size-4" aria-hidden="true" />
          </CompactButton>
        </div>
      ) : null}
    </>
  );
}
