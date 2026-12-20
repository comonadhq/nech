"use client";

import type { RequestSummaryDto } from "@nech/contracts";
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
import { requestStatusTone } from "../../lib/m4-client-model";
import { Check } from "../workspace-chrome";
import {
  formatAssigneeLabel,
  isRoleFilter,
  isStatusFilter,
  type RequestListFilter,
} from "./requests-model";

interface RequestsListCardProps {
  readonly requests: readonly RequestSummaryDto[];
  readonly selectedId: string | null;
  readonly filter: RequestListFilter;
  readonly loadingList: boolean;
  readonly loadingMore: boolean;
  readonly hasMore: boolean;
  readonly listError: string | null;
  readonly participantNames: ReadonlyMap<string, string>;
  readonly onApplyFilter: (next: RequestListFilter) => void;
  readonly onRefresh: () => void;
  readonly onSelect: (id: string) => void;
  readonly onLoadMore: () => void;
}

export function RequestsListCard({
  requests,
  selectedId,
  filter,
  loadingList,
  loadingMore,
  hasMore,
  listError,
  participantNames,
  onApplyFilter,
  onRefresh,
  onSelect,
  onLoadMore,
}: RequestsListCardProps): React.JSX.Element {
  return (
    <section
      aria-label="Workspace requests list"
      className="space-y-4 lg:col-span-5"
    >
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between gap-2">
            <CardTitle>All requests ({requests.length})</CardTitle>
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
          {filter.role === "claimable" ? (
            <Check
              label="Match my capabilities"
              checked={filter.match}
              onChange={(match) => onApplyFilter({ ...filter, match })}
            />
          ) : null}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <Select
                value={filter.role}
                onValueChange={(val) => {
                  if (isRoleFilter(val)) {
                    onApplyFilter({
                      role: val,
                      status: filter.status,
                      match: false,
                    });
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
                    <SelectItem value="requester">Requester</SelectItem>
                    <SelectItem value="claimable">Claimable pool</SelectItem>
                    <SelectItem value="assignee">Assignee</SelectItem>
                  </SelectList>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Select
                value={filter.status}
                onValueChange={(val) => {
                  if (isStatusFilter(val)) {
                    onApplyFilter({ ...filter, status: val });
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
                    <SelectItem value="open">Open</SelectItem>
                    <SelectItem value="terminal">Terminal</SelectItem>
                    <SelectItem value="requested">Requested</SelectItem>
                    <SelectItem value="accepted">Accepted</SelectItem>
                    <SelectItem value="needs_input">Needs input</SelectItem>
                    <SelectItem value="submitted">Submitted</SelectItem>
                    <SelectItem value="completed">Completed</SelectItem>
                    <SelectItem value="declined">Declined</SelectItem>
                    <SelectItem value="failed">Failed</SelectItem>
                    <SelectItem value="cancelled">Cancelled</SelectItem>
                    <SelectItem value="expired">Expired</SelectItem>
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

          {requests.length === 0 ? (
            <p className="text-sm text-ink-muted">
              No requests match the current filter.
            </p>
          ) : (
            <ScrollArea className="max-h-144">
              <ul className="space-y-2" data-testid="requests-list">
                {requests.map((item) => {
                  const active = item.id === selectedId;
                  return (
                    <li key={item.id}>
                      <Button
                        type="button"
                        variant={active ? "primary" : "secondary"}
                        className="h-auto w-full flex-col items-start gap-1.5 px-3 py-2.5 text-left"
                        data-testid="request-list-item"
                        data-request-id={item.id}
                        onClick={() => onSelect(item.id)}
                      >
                        <span className="flex w-full items-center justify-between gap-2">
                          <span className="truncate font-medium">
                            {item.title}
                          </span>
                          <Badge tone={requestStatusTone(item.status)}>
                            {item.status}
                          </Badge>
                        </span>
                        <span className="text-xs opacity-80">
                          Assignee:{" "}
                          {formatAssigneeLabel(item, participantNames)}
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
              data-testid="load-more-requests"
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
