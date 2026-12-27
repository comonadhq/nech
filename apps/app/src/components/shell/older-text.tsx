"use client";

import { announce, CompactButton } from "@nech/ui";
import type * as React from "react";
import type { ChatScope } from "../../lib/chat-scope";
import type { Draft } from "../../lib/drafts";
import { useChatMemory, useOlderDrafts } from "../chat-memory-provider";

function describe({ text, missingFiles, files, artefactVersionIds }: Draft) {
  if (text.trim() !== "") return `“${text.trim()}”`;
  const count = missingFiles.length + files.length + artefactVersionIds.length;
  return count === 1
    ? "A message with 1 file"
    : `A message with ${count} files`;
}

export function OlderText({
  scope,
  onBroughtBack,
  onDeleted,
}: {
  readonly scope: ChatScope;
  readonly onBroughtBack: () => void;
  readonly onDeleted: () => void;
}): React.JSX.Element | null {
  const memory = useChatMemory();
  const [first, ...others] = useOlderDrafts(scope);
  if (first === undefined) return null;
  return (
    <div
      data-testid="older-text"
      className="mb-2 flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-edge px-3 py-2 text-sm"
    >
      <div className="min-w-0 flex-1 basis-48">
        <p className="text-xs text-ink-muted">
          {others.length === 0
            ? "You wrote this before and did not send it"
            : `You wrote ${others.length + 1} texts before and did not send them`}
        </p>
        <p className="truncate text-ink">{describe(first)}</p>
      </div>
      <div className="flex gap-2">
        <CompactButton
          type="button"
          variant="secondary"
          onClick={() => {
            memory.bringBack(scope);
            announce("Your message is in the field.");
            onBroughtBack();
          }}
        >
          Bring back
        </CompactButton>
        <CompactButton
          type="button"
          variant="ghost"
          onClick={() => {
            memory.deleteOlder(scope);
            announce("You deleted the message.");
            if (others.length === 0) onDeleted();
          }}
        >
          Delete
        </CompactButton>
      </div>
    </div>
  );
}
