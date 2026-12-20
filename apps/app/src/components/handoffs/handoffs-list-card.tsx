"use client";

import type { HandoffSummaryDto } from "@nech/contracts";
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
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
import { handoffStatusTone } from "../../lib/m4-client-model";
import {
  isHandoffRoleFilter,
  isHandoffStatusFilter,
  type HandoffListFilter,
} from "./handoffs-model";

interface HandoffsListCardProps {
  readonly handoffs: readonly HandoffSummaryDto[];
  readonly selectedId: string | null;
  readonly filter: HandoffListFilter;
  readonly loadingList: boolean;
  readonly loadingMore: boolean;
  readonly hasMore: boolean;
  readonly listError: string | null;
  readonly onApplyFilter: (next: HandoffListFilter) => void;
  readonly onRefresh: () => void;
  readonly onSelect: (id: string) => void;
  readonly onLoadMore: () => void;
}

export function HandoffsListCard({
  handoffs,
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
}: HandoffsListCardProps): React.JSX.Element {
  return (
    <section
      aria-label="Workspace handoffs list"
      className="space-y-4 lg:col-span-5"
    >
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-2">
            <CardTitle>All handoffs ({handoffs.length})</CardTitle>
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
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <Select
                value={filter.role}
                onValueChange={(val) => {
                  if (isHandoffRoleFilter(val)) {
                    onApplyFilter({ role: val, status: filter.status });
                  }
                }}
              >
                <SelectLabel className="mb-1 block text-xs font-medium text-ink">
                  Role
                </SelectLabel>
                <SelectTrigger>
                  <SelectValue placeholder="Role" />
                </SelectTrigger>
                <SelectContent>
                  <SelectList>
                    <SelectItem value="any">Any role</SelectItem>
                    <SelectItem value="sender">Sender</SelectItem>
                    <SelectItem value="recipient">Recipient</SelectItem>
                  </SelectList>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Select
                value={filter.status}
                onValueChange={(val) => {
                  if (isHandoffStatusFilter(val)) {
                    onApplyFilter({ role: filter.role, status: val });
                  }
                }}
              >
                <SelectLabel className="mb-1 block text-xs font-medium text-ink">
                  Status
                </SelectLabel>
                <SelectTrigger>
                  <SelectValue placeholder="Status" />
                </SelectTrigger>
                <SelectContent>
                  <SelectList>
                    <SelectItem value="all">All statuses</SelectItem>
                    <SelectItem value="active">Active</SelectItem>
                    <SelectItem value="terminal">Terminal</SelectItem>
                    <SelectItem value="open">Open</SelectItem>
                    <SelectItem value="accepted">Accepted</SelectItem>
                    <SelectItem value="needs_clarification">
                      Needs clarification
                    </SelectItem>
                    <SelectItem value="returned">Returned</SelectItem>
                    <SelectItem value="completed">Completed</SelectItem>
                    <SelectItem value="declined">Declined</SelectItem>
                    <SelectItem value="cancelled">Cancelled</SelectItem>
                  </SelectList>
                </SelectContent>
              </Select>
            </div>
          </div>

          {listError !== null ? (
            <Alert tone="danger">
              <AlertDescription>{listError}</AlertDescription>
            </Alert>
          ) : null}

          {handoffs.length === 0 ? (
            <p className="text-sm text-ink-muted">
              No handoffs match the current filter.
            </p>
          ) : (
            <ScrollArea className="max-h-144">
              <ul className="space-y-2" data-testid="handoffs-list">
                {handoffs.map((item) => {
                  const active = item.id === selectedId;
                  return (
                    <li key={item.id}>
                      <Button
                        type="button"
                        variant={active ? "primary" : "secondary"}
                        className="h-auto w-full flex-col items-start gap-1.5 px-3 py-2.5 text-left"
                        data-testid="handoff-list-item"
                        data-handoff-id={item.id}
                        onClick={() => onSelect(item.id)}
                      >
                        <span className="flex w-full items-center justify-between gap-2">
                          <span className="truncate font-medium">
                            {item.title}
                          </span>
                          <Badge tone={handoffStatusTone(item.status)}>
                            {item.status}
                          </Badge>
                        </span>
                        <span className="text-xs opacity-80">
                          {item.senderDisplayName ?? "Sender"} -&gt;{" "}
                          {item.recipientDisplayName ?? "Recipient"}
                        </span>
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
              data-testid="load-more-handoffs"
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
