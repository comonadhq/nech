"use client";

import type { ArtefactListItemDto } from "@nech/contracts";
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Checkbox,
  Label,
  ScrollArea,
  Select,
  SelectContent,
  SelectItem,
  SelectLabel,
  SelectList,
  SelectTrigger,
  SelectValue,
} from "@nech/ui";
import { RefreshCw } from "lucide-react";
import * as React from "react";
import { fileStateWords } from "../../lib/file-words";
import { artefactScanTone, formatByteSize } from "../../lib/m4-client-model";
import type { M4ConversationOption } from "../../lib/m4-page-context";
import type { ArtefactListFilter } from "./artefacts-model";

interface ArtefactsListCardProps {
  readonly conversations: readonly M4ConversationOption[];
  readonly artefacts: readonly ArtefactListItemDto[];
  readonly selectedId: string | null;
  readonly filter: ArtefactListFilter;
  readonly loadingList: boolean;
  readonly loadingMore: boolean;
  readonly hasMore: boolean;
  readonly listError: string | null;
  readonly onApplyFilter: (next: ArtefactListFilter) => void;
  readonly onRefresh: () => void;
  readonly onSelect: (id: string) => void;
  readonly onLoadMore: () => void;
}

export function ArtefactsListCard({
  conversations,
  artefacts,
  selectedId,
  filter,
  loadingList,
  loadingMore,
  hasMore,
  listError,
  onApplyFilter,
  onRefresh,
  onSelect,
  onLoadMore,
}: ArtefactsListCardProps): React.JSX.Element {
  return (
    <section
      aria-label="Workspace artefacts list"
      className="min-w-0 space-y-4 lg:col-span-5"
    >
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-2">
            <CardTitle>All artefacts ({artefacts.length})</CardTitle>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              disabled={loadingList}
              onClick={onRefresh}
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Refresh</span>
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-3">
            <div>
              <Select
                value={filter.conversationId}
                onValueChange={(val) => {
                  if (typeof val === "string") {
                    onApplyFilter({
                      conversationId: val,
                      includeRevoked: filter.includeRevoked,
                    });
                  }
                }}
              >
                <SelectLabel className="mb-1 block text-xs font-medium text-ink">
                  Conversation filter
                </SelectLabel>
                <SelectTrigger>
                  <SelectValue placeholder="All conversations" />
                </SelectTrigger>
                <SelectContent>
                  <SelectList>
                    <SelectItem value="all">All conversations</SelectItem>
                    {conversations.map((conv) => (
                      <SelectItem key={conv.id} value={conv.id}>
                        {conv.label}
                      </SelectItem>
                    ))}
                  </SelectList>
                </SelectContent>
              </Select>
            </div>

            <div className="flex items-center gap-2">
              <Checkbox
                id="artefacts-include-revoked"
                checked={filter.includeRevoked}
                onCheckedChange={(checked) =>
                  onApplyFilter({
                    conversationId: filter.conversationId,
                    includeRevoked: checked === true,
                  })
                }
              />
              <Label htmlFor="artefacts-include-revoked">
                Include revoked artefacts
              </Label>
            </div>
          </div>

          {listError !== null ? (
            <Alert tone="danger">
              <AlertDescription>{listError}</AlertDescription>
            </Alert>
          ) : null}

          {artefacts.length === 0 ? (
            <p className="text-sm text-ink-muted">
              No artefacts match the current filter.
            </p>
          ) : (
            <ScrollArea className="max-h-144">
              <ul className="space-y-2" data-testid="artefacts-list">
                {artefacts.map((item) => {
                  const active = item.id === selectedId;
                  const scanStatus =
                    item.latestVersion?.scanStatus ?? "pending";
                  const isRevoked =
                    item.revokedAt !== null ||
                    item.latestVersion?.revokedAt !== null;
                  const state = fileStateWords({
                    scanStatus,
                    scanVerdict: item.latestVersion?.scanVerdict ?? null,
                    revoked: isRevoked,
                  });
                  return (
                    <li key={item.id}>
                      <Button
                        type="button"
                        variant={active ? "primary" : "secondary"}
                        className="h-auto w-full flex-col items-start gap-1.5 px-3 py-2.5 text-left"
                        data-testid="artefact-list-item"
                        data-artefact-id={item.id}
                        onClick={() => onSelect(item.id)}
                      >
                        <span className="flex min-w-0 w-full items-center justify-between gap-2">
                          <span className="min-w-0 truncate font-medium">
                            {item.title}
                          </span>
                          <Badge tone={artefactScanTone(scanStatus, isRevoked)}>
                            {state.label}
                          </Badge>
                        </span>
                        {item.latestVersion !== null ? (
                          <span className="max-w-full truncate text-xs opacity-80">
                            {item.latestVersion.filename} · v
                            {item.latestVersion.versionNumber} ·{" "}
                            {formatByteSize(item.latestVersion.sizeBytes)}
                            {item.isInUse === false && !isRevoked
                              ? " · not used in your chats"
                              : null}
                          </span>
                        ) : null}
                      </Button>
                    </li>
                  );
                })}
              </ul>
            </ScrollArea>
          )}

          {hasMore ? (
            <Button
              type="button"
              variant="secondary"
              size="sm"
              className="w-full"
              disabled={loadingList || loadingMore}
              data-testid="load-more-artefacts"
              onClick={onLoadMore}
            >
              {loadingMore ? "Loading more..." : "Load more"}
            </Button>
          ) : null}
        </CardContent>
      </Card>
    </section>
  );
}
