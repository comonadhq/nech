"use client";

import { Button } from "@nech/ui";
import type * as React from "react";
import type { ChatScope } from "../../lib/chat-scope";
import { EMPTY_DRAFT, hasContent } from "../../lib/drafts";
import {
  useChatMemory,
  useDraft,
  useOlderDrafts,
} from "../chat-memory-provider";

export function ClosedReply({
  scope,
}: {
  readonly scope: ChatScope;
}): React.JSX.Element | null {
  const memory = useChatMemory();
  const draft = useDraft(scope);
  const [older] = useOlderDrafts(scope);
  const isInField = hasContent(draft);
  const shown = isInField ? draft : older;
  if (shown === undefined) return null;
  const names = [...shown.files.map(({ name }) => name), ...shown.missingFiles];
  return (
    <div className="mt-2 space-y-2">
      {shown.text === "" ? null : (
        <p className="max-h-40 overflow-y-auto whitespace-pre-wrap text-sm text-ink select-all">
          {shown.text}
        </p>
      )}
      {names.length === 0 ? null : (
        <p className="text-sm text-ink [overflow-wrap:anywhere]">
          {names.join(", ")}
        </p>
      )}
      <Button
        type="button"
        size="sm"
        variant="secondary"
        onClick={() => {
          if (isInField) memory.setDraft(scope, EMPTY_DRAFT);
          else memory.deleteOlder(scope);
        }}
      >
        Delete your reply
      </Button>
    </div>
  );
}
