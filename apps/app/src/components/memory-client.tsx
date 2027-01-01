"use client";

import { parseAsString, useQueryStates } from "nuqs";
import * as React from "react";
import { UUID_PATTERN } from "../lib/return-url";
import type { WorkspaceShellView } from "../lib/workspace-shell-model";
import {
  parseMemoryScopeParam,
  type MemoryScope,
  shouldSyncStandaloneMemoryUrl,
} from "./memory/memory-model";
import { MemoryPanelBody } from "./memory/memory-panel-body";

export { ThreadMemoryActions } from "./memory/thread-memory-actions";

interface MemoryPanelProps {
  readonly view: WorkspaceShellView;
  readonly conversationId?: string | undefined;
}

function StandaloneMemoryPanel({
  view,
}: {
  readonly view: WorkspaceShellView;
}): React.JSX.Element {
  const [urlState, setUrlState] = useQueryStates(
    {
      scope: parseAsString.withDefault(""),
      memoryId: parseAsString.withDefault(""),
    },
    { history: "replace" },
  );
  const scope = parseMemoryScopeParam(urlState.scope || null);
  const selectedId = UUID_PATTERN.test(urlState.memoryId)
    ? urlState.memoryId.toLowerCase()
    : null;

  const handleScopeChange = React.useCallback(
    (nextScope: MemoryScope) => {
      void setUrlState({ scope: nextScope, memoryId: null });
    },
    [setUrlState],
  );

  const handleSelect = React.useCallback(
    (nextId: string | null) => {
      void setUrlState({
        memoryId:
          nextId !== null && UUID_PATTERN.test(nextId)
            ? nextId.toLowerCase()
            : null,
      });
    },
    [setUrlState],
  );

  return (
    <MemoryPanelBody
      view={view}
      scope={scope}
      selectedId={selectedId}
      onScopeChange={handleScopeChange}
      onSelect={handleSelect}
    />
  );
}

function EmbeddedMemoryPanel({
  view,
  conversationId,
}: {
  readonly view: WorkspaceShellView;
  readonly conversationId: string;
}): React.JSX.Element {
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  return (
    <MemoryPanelBody
      view={view}
      conversationId={conversationId}
      scope="conversation"
      selectedId={selectedId}
      onScopeChange={() => undefined}
      onSelect={setSelectedId}
    />
  );
}

export function MemoryPanel({
  view,
  conversationId,
}: MemoryPanelProps): React.JSX.Element {
  if (
    !shouldSyncStandaloneMemoryUrl(conversationId) &&
    conversationId !== undefined
  ) {
    return <EmbeddedMemoryPanel view={view} conversationId={conversationId} />;
  }
  return <StandaloneMemoryPanel view={view} />;
}
