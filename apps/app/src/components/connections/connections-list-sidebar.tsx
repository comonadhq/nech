"use client";

import {
  resolveAgentHarness,
  type ConnectionSummaryDto,
} from "@nech/contracts";
import { Badge, Button, Card, CardContent, HarnessIcon } from "@nech/ui";
import type * as React from "react";

export interface ConnectionsListSidebarProps {
  readonly heading?: string | undefined;
  readonly connections: readonly ConnectionSummaryDto[];
  readonly selectedConnectionId: string | null;
  readonly onSelect: (connectionId: string) => void;
}

export function ConnectionsListSidebar({
  heading = "Workspace connections",
  connections,
  selectedConnectionId,
  onSelect,
}: ConnectionsListSidebarProps): React.JSX.Element {
  return (
    <div className="space-y-3 lg:col-span-4">
      <h2 className="text-sm font-semibold uppercase tracking-wider text-ink-muted">
        {heading}
      </h2>
      {connections.length === 0 ? (
        <Card>
          <CardContent className="py-6 text-sm text-ink-muted">
            No connections yet. Create one above or authorize an MCP OAuth
            client.
          </CardContent>
        </Card>
      ) : (
        <ul className="space-y-2">
          {connections.map((conn) => {
            const isSelected = conn.connectionId === selectedConnectionId;
            return (
              <li key={conn.connectionId}>
                <Button
                  type="button"
                  variant={isSelected ? "primary" : "secondary"}
                  className="h-auto w-full flex-col items-start gap-1 px-3 py-2.5 text-left"
                  onClick={() => onSelect(conn.connectionId)}
                >
                  <span className="flex min-w-0 w-full items-center justify-between gap-2">
                    <span className="min-w-0 truncate font-semibold">
                      {conn.participantDisplayName}
                    </span>
                    <Badge
                      tone={conn.status === "active" ? "success" : "danger"}
                    >
                      {conn.status}
                    </Badge>
                  </span>
                  <span className="flex flex-wrap items-center gap-1.5 text-xs opacity-80">
                    <span>{conn.transport}</span>
                    <span>·</span>
                    <span className="inline-flex items-center gap-1">
                      <HarnessIcon
                        harness={conn.provider}
                        colorMode={isSelected ? "monochrome" : "brand"}
                        className="h-3.5 w-3.5"
                      />
                      <span>
                        {resolveAgentHarness(conn.provider)?.displayName ??
                          conn.provider}
                      </span>
                    </span>
                    <span>·</span>
                    <span>
                      secrets: {conn.activeInboundSecretCount} in /{" "}
                      {conn.activeOutboundSecretCount} out
                    </span>
                  </span>
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
