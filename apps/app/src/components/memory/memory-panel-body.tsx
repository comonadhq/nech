"use client";

import type { MemoryRecordDto } from "@nech/contracts";
import { Alert, Button, Tabs, TabsList, TabsPanel, TabsTab } from "@nech/ui";
import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query";
import * as React from "react";
import { mergePaginatedItems } from "../../lib/list-sync";
import * as model from "../../lib/m5-client-model";
import { EMPTY_TAG_LIST } from "../../lib/tag-list";
import type { WorkspaceShellView } from "../../lib/workspace-shell-model";
import { CreateButton, Subpage } from "../chrome/subpage";
import { TagListField } from "../chrome/tag-field";
import { CreateMemoryDialog } from "./create-memory-dialog";
import { fetchMemoriesPage } from "./memory-api";
import { MemoryDetail } from "./memory-detail";
import {
  MEMORY_KINDS,
  MEMORY_STATUSES,
  type MemoryDestination,
  type MemoryScope,
} from "./memory-model";

import {
  Check,
  Choice,
  conversationOptions,
  TextField,
  useWorkspaceEvent,
} from "../workspace-chrome";

const DEFAULT_STATUSES = ["proposed", "active", "disputed"] as const;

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

export function MemoryPanelBody({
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

  const [checked, setChecked] =
    React.useState<readonly MemoryRecordDto["status"][]>(DEFAULT_STATUSES);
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

  const changedStatus =
    checked.length !== DEFAULT_STATUSES.length ||
    DEFAULT_STATUSES.some((status) => !checked.includes(status));
  return (
    <Subpage
      title="Memory"
      embedded={conversationId !== undefined}
      actions={
        <CreateButton
          label="Create memory"
          disabled={scope === "conversation" && !activeConversation}
          onClick={() => setCreating(true)}
        />
      }
      filters={{
        count: [
          isSearch,
          tags.length,
          domains.length,
          filterKinds.length,
          changedStatus,
          !conversationId && scope !== "personal",
        ].filter(Boolean).length,
        clear: () => {
          setQuery("");
          setTagFilter(EMPTY_TAG_LIST);
          setDomainFilter(EMPTY_TAG_LIST);
          setKinds([]);
          setChecked(DEFAULT_STATUSES);
          if (!conversationId && scope !== "personal")
            onScopeChange("personal");
        },
        fields: (
          <>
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
                    Only you can see personal memories. Workspace owners and
                    admins cannot read them. They are erased when your
                    participant is revoked.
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
                onChange={setQuery}
              />
              <TagListField
                label="Filter tags"
                isFilter
                limit={16}
                list={tagFilter}
                onChange={setTagFilter}
              />
              <TagListField
                label="Filter knowledge domains"
                isFilter
                list={domainFilter}
                onChange={setDomainFilter}
              />
            </div>
            <fieldset className="flex flex-wrap gap-3">
              <legend className="mb-1 text-sm font-semibold">Status</legend>
              {MEMORY_STATUSES.map((status) => (
                <Check
                  key={status}
                  label={status}
                  checked={checked.includes(status)}
                  onChange={(on) =>
                    setChecked(
                      on
                        ? [...checked, status]
                        : checked.filter((item) => item !== status),
                    )
                  }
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
                  onChange={(on) =>
                    setKinds(
                      on
                        ? [...filterKinds, kind]
                        : filterKinds.filter((item) => item !== kind),
                    )
                  }
                />
              ))}
            </fieldset>
          </>
        ),
      }}
    >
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
              size="lg"
              className="h-auto w-full justify-start whitespace-normal text-left [overflow-wrap:anywhere]"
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
    </Subpage>
  );
}
