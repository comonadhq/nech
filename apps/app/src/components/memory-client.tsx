"use client";

import type { MemoryRecordDto } from "@nech/contracts";
import { Alert, Button, Tabs, TabsList, TabsPanel, TabsTab } from "@nech/ui";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import { parseAsString, useQueryStates } from "nuqs";
import * as React from "react";
import { mergePaginatedItems } from "../lib/list-sync";
import * as model from "../lib/m5-client-model";
import { UUID_PATTERN } from "../lib/return-url";
import { EMPTY_TAG_LIST } from "../lib/tag-list";
import type { WorkspaceShellView } from "../lib/workspace-shell-model";
import { TagListField } from "./chrome/tag-field";
import { CreateMemoryDialog } from "./memory/create-memory-dialog";
import { fetchMemoriesPage } from "./memory/memory-api";
import { MemoryDetail } from "./memory/memory-detail";
import {
  MEMORY_KINDS,
  MEMORY_STATUSES,
  parseMemoryScopeParam,
  shouldSyncStandaloneMemoryUrl,
  type MemoryDestination,
  type MemoryScope,
} from "./memory/memory-model";
import { ThreadMemoryActions } from "./memory/thread-memory-actions";
import {
  Check,
  Choice,
  conversationOptions,
  TextField,
  useWorkspaceEvent,
} from "./workspace-chrome";

export { ThreadMemoryActions };

interface MemoryPanelProps {
  readonly view: WorkspaceShellView;
  readonly conversationId?: string | undefined;
}

interface MemoryPanelBodyProps extends MemoryPanelProps {
  readonly scope: MemoryScope;
  readonly selectedId: string | null;
  readonly onScopeChange: (nextScope: MemoryScope) => void;
  readonly onSelect: (nextId: string | null) => void;
}

function MemoryPanelBody({
  view,
  conversationId,
  scope,
  selectedId,
  onScopeChange,
  onSelect,
}: MemoryPanelBodyProps): React.JSX.Element {
  const queryClient = useQueryClient();
  const choices = conversationOptions(view);
  const [conversation, setConversation] = React.useState(
    conversationId ?? choices[0]?.id ?? "",
  );
  React.useEffect(() => {
    if (conversationId !== undefined) {
      setConversation(conversationId);
    }
  }, [conversationId]);

  const [checked, setChecked] = React.useState<
    readonly MemoryRecordDto["status"][]
  >(["proposed", "active", "disputed"]);
  const [filterKinds, setKinds] = React.useState<
    readonly MemoryRecordDto["kind"][]
  >([]);
  const [tagFilter, setTagFilter] = React.useState(EMPTY_TAG_LIST);
  const [domainFilter, setDomainFilter] = React.useState(EMPTY_TAG_LIST);
  const { tags } = tagFilter;
  const { tags: domains } = domainFilter;
  const [query, setQuery] = React.useState("");
  const [creating, setCreating] = React.useState(false);

  const activeConversation = conversationId ?? conversation;
  const destination: MemoryDestination =
    scope === "conversation"
      ? { scope, conversationId: activeConversation }
      : { scope };
  const trimmedQuery = query.trim();
  const filters = {
    ...destination,
    statuses: checked,
    ...(filterKinds.length ? { kinds: filterKinds } : {}),
    ...(tags.length ? { tags } : {}),
    ...(domains.length ? { knowledgeDomains: domains } : {}),
    ...(trimmedQuery ? { text: trimmedQuery } : {}),
  };
  const filterKey = model.memoryFilterKey(filters);
  const isSearch = trimmedQuery !== "";
  const listEnabled =
    checked.length > 0 &&
    (scope !== "conversation" || activeConversation !== "");

  const listQuery = useInfiniteQuery({
    queryKey: [
      "memories-list",
      view.workspace.id,
      isSearch ? "search" : "list",
      filterKey,
    ] as const,
    initialPageParam: "",
    enabled: listEnabled,
    retry: false,
    queryFn: ({ pageParam, signal }) =>
      fetchMemoriesPage({
        workspaceSlug: view.workspace.slug,
        filterKey,
        isSearch,
        cursor: pageParam !== "" ? pageParam : undefined,
        signal,
      }),
    getNextPageParam: (lastPage) =>
      lastPage.nextCursor !== null ? lastPage.nextCursor : undefined,
  });

  const rows = React.useMemo<readonly MemoryRecordDto[]>(() => {
    if (!listEnabled) return [];
    const pages = listQuery.data?.pages ?? [];
    let merged: readonly MemoryRecordDto[] = [];
    for (const page of pages) {
      merged = mergePaginatedItems(merged, page.records, (item) => item.id);
    }
    return merged;
  }, [listEnabled, listQuery.data]);

  const reloadList = React.useCallback(() => {
    void queryClient.invalidateQueries({
      queryKey: ["memories-list", view.workspace.id],
    });
  }, [queryClient, view.workspace.id]);

  useWorkspaceEvent(["memory"], reloadList);

  const listLoading =
    listEnabled && (listQuery.isPending || listQuery.isFetching);

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-4 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-2xl font-semibold">Memory</h1>
        <Button
          disabled={scope === "conversation" && !activeConversation}
          onClick={() => setCreating(true)}
        >
          Create memory
        </Button>
      </div>
      {creating ? (
        <CreateMemoryDialog
          destination={destination}
          onClose={() => setCreating(false)}
          onSaved={(id) => {
            onSelect(id);
            reloadList();
          }}
        />
      ) : null}
      {!conversationId ? (
        <Tabs
          value={scope}
          onValueChange={(value) => {
            if (
              value === "personal" ||
              value === "workspace" ||
              value === "conversation"
            ) {
              onScopeChange(value);
            }
          }}
        >
          <TabsList aria-label="Memory scope">
            <TabsTab value="personal">Personal</TabsTab>
            <TabsTab value="conversation">Conversation</TabsTab>
            <TabsTab value="workspace">Workspace</TabsTab>
          </TabsList>
          <TabsPanel value="personal">
            <p className="text-sm text-ink-muted">
              Only you can see personal memories. Workspace owners and admins
              cannot read them. They are erased when your participant is
              revoked.
            </p>
          </TabsPanel>
          <TabsPanel value="conversation">
            <Choice
              label="Conversation"
              value={activeConversation}
              options={choices}
              onChange={(id) => {
                setConversation(id);
                onSelect(null);
              }}
            />
          </TabsPanel>
          <TabsPanel value="workspace">
            Workspace members can see shared memories.
          </TabsPanel>
        </Tabs>
      ) : null}
      <div className="grid gap-3 md:grid-cols-3">
        <TextField
          label="Search memories"
          value={query}
          onChange={(value) => {
            setQuery(value);
            onSelect(null);
          }}
        />
        <TagListField
          label="Filter tags"
          limit={16}
          list={tagFilter}
          onChange={(list) => {
            setTagFilter(list);
            if (list.tags !== tags) onSelect(null);
          }}
        />
        <TagListField
          label="Filter knowledge domains"
          list={domainFilter}
          onChange={(list) => {
            setDomainFilter(list);
            if (list.tags !== domains) onSelect(null);
          }}
        />
      </div>
      <fieldset className="flex flex-wrap gap-3">
        <legend className="mb-1 text-sm font-semibold">Status</legend>
        {MEMORY_STATUSES.map((status) => (
          <Check
            key={status}
            label={status}
            checked={checked.includes(status)}
            onChange={(on) => {
              onSelect(null);
              setChecked(
                on
                  ? [...checked, status]
                  : checked.filter((item) => item !== status),
              );
            }}
          />
        ))}
      </fieldset>
      <fieldset className="flex flex-wrap gap-3">
        <legend className="mb-1 text-sm font-semibold">Kinds</legend>
        {MEMORY_KINDS.map((kind) => (
          <Check
            key={kind}
            label={kind}
            checked={filterKinds.includes(kind)}
            onChange={(on) => {
              onSelect(null);
              setKinds(
                on
                  ? [...filterKinds, kind]
                  : filterKinds.filter((item) => item !== kind),
              );
            }}
          />
        ))}
      </fieldset>
      <div className="grid gap-4 lg:grid-cols-[2fr_3fr]">
        <div className="space-y-2">
          {listQuery.isError ? (
            <Alert tone="danger">{listQuery.error.message}</Alert>
          ) : null}
          {!checked.length ? (
            <p>Select at least one status.</p>
          ) : !listLoading && !rows.length ? (
            <p>No matching memories.</p>
          ) : null}
          {rows.map((item) => (
            <Button
              data-testid="memory-row"
              key={item.id}
              className="h-auto w-full justify-start whitespace-normal text-left"
              variant={item.id === selectedId ? "secondary" : "ghost"}
              onClick={() => onSelect(item.id)}
            >
              {item.title} · {item.status} · v{item.currentVersion}
            </Button>
          ))}
          {listQuery.hasNextPage ? (
            <Button
              disabled={listQuery.isFetchingNextPage}
              onClick={() => void listQuery.fetchNextPage()}
            >
              Load more memories
            </Button>
          ) : null}
        </div>
        {selectedId ? (
          <MemoryDetail
            key={selectedId}
            id={selectedId}
            human={view.viewer.kind === "human"}
            onChange={reloadList}
          />
        ) : null}
      </div>
    </div>
  );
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
