"use client";

import { announce, CompactButton } from "@nech/ui";
import type * as React from "react";
import type { ChatScope } from "../../lib/chat-memory";
import { closeWithOnePress } from "../list-page/late-clicks";
import {
  useChatMemory,
  useDraft,
  useOlderDrafts,
} from "../chat-memory-provider";

export function FieldNotes({
  scope,
  perhapsId,
  focusAfter,
}: {
  readonly scope: ChatScope;
  readonly perhapsId: string;
  readonly focusAfter: () => void;
}): React.JSX.Element {
  const memory = useChatMemory();
  const { mayHaveArrived } = useDraft(scope);
  const [older, ...others] = useOlderDrafts(scope);
  return (
    <>
      {older === undefined ? null : (
        <div
          data-testid="older-text"
          className="mb-2 flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-edge px-3 py-2 text-sm"
        >
          <div className="min-w-0 flex-1 basis-48">
            <p className="text-xs text-ink-muted">
              {others.length === 0
                ? "Another text waits here"
                : `${others.length + 1} other texts wait here`}
            </p>
            <p className="truncate text-ink">
              {older.text.trim() ||
                older.files.map(({ name }) => name).join(", ") ||
                "Files from this chat"}
            </p>
          </div>
          <div className="flex gap-2">
            <CompactButton
              type="button"
              variant="secondary"
              onClick={(event) =>
                closeWithOnePress(event, () => {
                  memory.bringBack(scope);
                  announce("The other text is in the field.");
                  focusAfter();
                })
              }
            >
              Bring back
            </CompactButton>
            <CompactButton
              type="button"
              variant="ghost"
              onClick={(event) =>
                closeWithOnePress(event, () => {
                  memory.deleteOlder(scope);
                  announce("You deleted the other text.");
                  focusAfter();
                })
              }
            >
              Delete
            </CompactButton>
          </div>
        </div>
      )}
      {mayHaveArrived ? (
        <p id={perhapsId} className="mb-2 shrink-0 text-xs text-ink-secondary">
          This text perhaps arrived already. Send is safe, because one message
          arrives only once.
        </p>
      ) : null}
    </>
  );
}
